import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { QueryAttachmentDto } from './dto';
import { calculatePagination } from '../../common/utils/index';
import { promises as fs } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { diskStorage, StorageEngine } from 'multer';
import { SettingsService } from '../settings/settings.service';

const ATTACHMENT_MAX_SIZE_KEY = 'attachment.maxSizeMb';
const DEFAULT_MAX_SIZE_MB = 10;
const HARD_MAX_SIZE_MB = 200;

// 读取上传根目录 (优先环境变量)
export function getUploadDir(): string {
  return process.env.UPLOAD_DIR || './uploads';
}

// 构造日期子目录 (YYYY/MM/DD), 并确保目录存在
export async function ensureDateDir(): Promise<{ dir: string; subdir: string }> {
  const now = new Date();
  const yyyy = now.getFullYear().toString();
  const mm = (now.getMonth() + 1).toString().padStart(2, '0');
  const dd = now.getDate().toString().padStart(2, '0');
  const subdir = path.join(yyyy, mm, dd);
  const dir = path.join(getUploadDir(), subdir);
  await fs.mkdir(dir, { recursive: true });
  return { dir, subdir };
}
export function generateFilename(originalName: string): string {
  return `${randomUUID()}_${originalName}`;
}

// 拼接绝对路径
export function resolveAbsolutePath(relativePath: string): string {
  return path.join(getUploadDir(), relativePath);
}

// multer 默认将中文文件名按 latin1 存储, 这里转回 utf8 以避免乱码
export function decodeFilename(name: string): string {
  try {
    return Buffer.from(name, 'latin1').toString('utf8');
  } catch {
    return name;
  }
}

// multer 磁盘存储引擎: 文件保存到 ${UPLOAD_DIR}/${YYYY}/${MM}/${DD}/${uuid}_${原文件名}
export function buildMulterStorage(): StorageEngine {
  return diskStorage({
    destination: (_req, _file, cb) => {
      ensureDateDir()
        .then(({ dir }) => cb(null, dir))
        .catch((err) => cb(err as Error, ''));
    },
    filename: (_req, file, cb) => {
      cb(null, generateFilename(decodeFilename(file.originalname)));
    },
  });
}

// multer 上传选项
export const multerUploadOptions = {
  storage: buildMulterStorage(),
  limits: {
    fileSize: HARD_MAX_SIZE_MB * 1024 * 1024,
  },
};

@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
  ) {}

  async getConfig() {
    const maxSizeMb = await this.settingsService.get<number>(
      ATTACHMENT_MAX_SIZE_KEY,
      DEFAULT_MAX_SIZE_MB,
    );
    return {
      maxSizeMb: Math.min(HARD_MAX_SIZE_MB, Math.max(1, Number(maxSizeMb) || DEFAULT_MAX_SIZE_MB)),
      hardMaxSizeMb: HARD_MAX_SIZE_MB,
      maxFilesPerUpload: 10,
    };
  }

  async updateConfig(maxSizeMb: number) {
    await this.settingsService.set(ATTACHMENT_MAX_SIZE_KEY, maxSizeMb, 'number');
    return this.getConfig();
  }

  // 创建附件记录 (单文件, 文件已由 multer 保存到磁盘)
  async create(
    file: Express.Multer.File,
    relatedEntityType: string,
    relatedEntityId: string,
    user: AuthenticatedUser,
  ) {
    if (!file) {
      throw new BadRequestException('未提供文件');
    }
    if (!relatedEntityType || !relatedEntityId) {
      throw new BadRequestException('缺少关联实体类型或 ID');
    }
    await this.assertFilesWithinLimit([file]);

    // 计算相对路径 (相对于 UPLOAD_DIR)
    const relativePath = path.relative(getUploadDir(), file.path);

    try {
      const attachment = await this.prisma.attachment.create({
        data: {
          name: file.originalname,
          mimeType: file.mimetype,
          size: file.size,
          path: relativePath,
          relatedEntityType,
          relatedEntityId,
          uploadedById: user.id,
        },
        include: { uploadedBy: true },
      });
      return attachment;
    } catch (err) {
      await fs.unlink(file.path).catch(() => undefined);
      throw err;
    }
  }

  // 创建多条附件记录 (多文件)
  async createMany(
    files: Express.Multer.File[],
    relatedEntityType: string,
    relatedEntityId: string,
    user: AuthenticatedUser,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('未提供文件');
    }
    if (!relatedEntityType || !relatedEntityId) {
      throw new BadRequestException('缺少关联实体类型或 ID');
    }
    await this.assertFilesWithinLimit(files);

    const results: Awaited<ReturnType<AttachmentsService['create']>>[] = [];
    for (const file of files) {
      results.push(await this.create(file, relatedEntityType, relatedEntityId, user));
    }
    return results;
  }

  private async assertFilesWithinLimit(files: Express.Multer.File[]) {
    const { maxSizeMb } = await this.getConfig();
    const maxBytes = maxSizeMb * 1024 * 1024;
    const oversized = files.find((file) => file.size > maxBytes);
    if (!oversized) return;

    await Promise.all(files.map((file) => fs.unlink(file.path).catch(() => undefined)));
    throw new BadRequestException(
      `文件“${oversized.originalname}”超过 ${maxSizeMb}MB 的上传限制`,
    );
  }

  // 列表查询 (支持按 relatedEntityType + relatedEntityId 过滤)
  async findAll(query: QueryAttachmentDto) {
    const {
      page = 1,
      pageSize = 20,
      relatedEntityType,
      relatedEntityId,
      uploadedById,
    } = query;
    const where: Record<string, unknown> = {};
    if (relatedEntityType) where.relatedEntityType = relatedEntityType;
    if (relatedEntityId) where.relatedEntityId = relatedEntityId;
    if (uploadedById) where.uploadedById = uploadedById;

    const [items, total] = await Promise.all([
      this.prisma.attachment.findMany({
        where,
        include: { uploadedBy: true },
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.attachment.count({ where }),
    ]);

    return {
      items,
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // 获取单条
  async findOne(id: string) {
    const attachment = await this.prisma.attachment.findUnique({
      where: { id },
      include: { uploadedBy: true },
    });
    if (!attachment) {
      throw new NotFoundException('附件不存在');
    }
    return attachment;
  }

  // 获取文件绝对路径与附件信息 (下载/预览使用)
  async getFilePath(id: string) {
    const attachment = await this.findOne(id);
    const absolutePath = resolveAbsolutePath(attachment.path);
    return { absolutePath, attachment };
  }

  async getBrandingBackgroundPath(id: string) {
    const result = await this.getFilePath(id);
    if (result.attachment.relatedEntityType !== 'BrandingBackground') {
      throw new NotFoundException('背景文件不存在');
    }
    if (
      !result.attachment.mimeType.startsWith('image/') &&
      !result.attachment.mimeType.startsWith('video/')
    ) {
      throw new BadRequestException('背景文件格式不受支持');
    }
    return result;
  }

  // 删除附件 (同时删除物理文件)
  async remove(id: string, user: AuthenticatedUser) {
    const attachment = await this.findOne(id);

    // 仅上传者或管理员可删除
    const isOwner = attachment.uploadedById === user.id;
    const isAdmin = user.roles.includes('admin');
    if (!isOwner && !isAdmin) {
      throw new ForbiddenException('无权删除此附件');
    }

    const absolutePath = resolveAbsolutePath(attachment.path);
    await fs.unlink(absolutePath).catch((err: NodeJS.ErrnoException) => {
      // 文件不存在忽略, 其他错误记录
      if (err.code !== 'ENOENT') {
        this.logger.warn(`删除附件文件失败: ${err.message}`);
      }
    });

    await this.prisma.attachment.delete({ where: { id } });
    return { success: true, message: '附件已删除' };
  }
}
