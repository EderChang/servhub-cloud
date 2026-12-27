import { getCurrentStorageRoot } from '../../common/file-storage/storage-root';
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
import { existsSync } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import { diskStorage, StorageEngine } from 'multer';
import { SettingsService } from '../settings/settings.service';
import { MediaDurationService } from '../media/media-duration.service';
import { assertUploadAllowed } from '../../common/security/upload-guard';

const ATTACHMENT_MAX_SIZE_KEY = 'attachment.maxSizeMb';
const DEFAULT_MAX_SIZE_MB = 10;
const HARD_MAX_SIZE_MB = 200;
const FFMPEG_CANDIDATES = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg'];
function resolveFfmpegPath(): string {
  const configured = String(process.env.FFMPEG_PATH ?? '').trim();
  if (configured.startsWith('/') && existsSync(configured)) return configured;
  for (const candidate of FFMPEG_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return '/usr/bin/ffmpeg';
}
const SETTINGS_ATTACHMENT_TYPES = new Set([
  'BrandingBackground',
  'NotificationSound',
  'TicketReminderSound',
]);
const AUTHENTICATED_READ_ATTACHMENT_TYPES = new Set([
  'NotificationSound',
  'TicketReminderSound',
]);

// 读取上传根目录：由「系统设置 → 存储设置」决定，未配置时回落环境变量
export function getUploadDir(): string {
  return getCurrentStorageRoot();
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

// 拼接绝对路径（UPLOAD_DIR 可能配成相对路径，这里统一解析成绝对路径，
// 否则 res.sendFile 会报 "path must be absolute"）
export function resolveAbsolutePath(relativePath: string): string {
  return path.resolve(getUploadDir(), relativePath);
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
    private readonly mediaDuration: MediaDurationService,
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
    try {
      await assertUploadAllowed(file, relatedEntityType);
      await this.assertRelatedEntityAccess(
        user,
        relatedEntityType,
        relatedEntityId,
        'create',
        ['update'],
      );
      await this.assertFilesWithinLimit([file]);
    } catch (error) {
      await fs.unlink(file.path).catch(() => undefined);
      throw error;
    }

    return this.createStoredFile(
      file,
      relatedEntityType,
      relatedEntityId,
      user,
    );
  }

  private async createStoredFile(
    file: Express.Multer.File,
    relatedEntityType: string,
    relatedEntityId: string,
    user: AuthenticatedUser,
  ) {
    const relativePath = path.relative(getUploadDir(), file.path);
    try {
      // 音视频自动探测时长：探测失败不影响上传，只是 durationSec 留空
      const durationSec = await this.probeDuration(file);
      const attachment = await this.prisma.attachment.create({
        data: {
          name: file.originalname,
          mimeType: file.mimetype,
          size: file.size,
          path: relativePath,
          durationSec,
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

  /**
   * 探测音视频时长（秒）。非媒体文件或探测失败返回 null。
   * 探测放在入库之前，失败也不阻断上传。
   */
  private async probeDuration(file: Express.Multer.File): Promise<number | null> {
    const isMedia =
      file.mimetype.startsWith('video/') || file.mimetype.startsWith('audio/');
    if (!isMedia) return null;
    try {
      const { seconds } = await this.mediaDuration.probe(file.path);
      return seconds;
    } catch {
      return null;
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
    try {
      for (const file of files) {
        await assertUploadAllowed(file, relatedEntityType);
      }
      await this.assertRelatedEntityAccess(
        user,
        relatedEntityType,
        relatedEntityId,
        'create',
        ['update'],
      );
      await this.assertFilesWithinLimit(files);
    } catch (error) {
      await Promise.all(
        files.map((file) => fs.unlink(file.path).catch(() => undefined)),
      );
      throw error;
    }

    const results: Awaited<ReturnType<AttachmentsService['create']>>[] = [];
    for (const file of files) {
      results.push(
        await this.createStoredFile(
          file,
          relatedEntityType,
          relatedEntityId,
          user,
        ),
      );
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
  async findAll(query: QueryAttachmentDto, user: AuthenticatedUser) {
    const {
      page = 1,
      pageSize = 20,
      relatedEntityType,
      relatedEntityId,
      uploadedById,
    } = query;
    if (relatedEntityType && relatedEntityId) {
      await this.assertRelatedEntityAccess(
        user,
        relatedEntityType,
        relatedEntityId,
        'read',
        ['read'],
      );
    } else {
      this.assertGlobalAttachmentPermission(user, 'read');
    }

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

  async getFilePathForUser(id: string, user: AuthenticatedUser) {
    const result = await this.getFilePath(id);
    await this.assertRelatedEntityAccess(
      user,
      result.attachment.relatedEntityType,
      result.attachment.relatedEntityId,
      'read',
      ['read'],
    );
    return result;
  }

  /**
   * 铃声：转成 96kbps 单声道 mp3 再返回。
   *
   * 通知铃声对音质要求不高，但体积直接决定"能不能及时响"。
   * 原文件常见是 wav/m4a（几百 KB 到几 MB），转码后一般只有几十 KB，
   * 弱网下也能在几百毫秒内取回。转码结果按附件 id 缓存在 uploads/ringtone-cache，
   * 同一附件只转一次；转码失败或没有 ffmpeg 时回退原文件，不影响可用性。
   */
  async getRingtonePathForUser(id: string, user: AuthenticatedUser) {
    const { absolutePath, attachment } = await this.getFilePathForUser(id, user);
    const mime = attachment.mimeType || '';
    if (!mime.startsWith('audio/')) {
      return { absolutePath, mimeType: mime || 'application/octet-stream' };
    }

    const cacheDir = path.join(getCurrentStorageRoot(), 'ringtone-cache');
    const cachedPath = path.join(cacheDir, `${attachment.id}.mp3`);
    try {
      await fs.access(cachedPath);
      return { absolutePath: cachedPath, mimeType: 'audio/mpeg' };
    } catch {
      // 还没有缓存，继续转码
    }

    try {
      await fs.mkdir(cacheDir, { recursive: true });
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(
          resolveFfmpegPath(),
          ['-y', '-i', absolutePath, '-vn', '-ac', '1', '-ar', '44100', '-b:a', '96k', '-f', 'mp3', cachedPath],
          { stdio: 'ignore' },
        );
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg exited with ${code}`));
        });
      });
      return { absolutePath: cachedPath, mimeType: 'audio/mpeg' };
    } catch (error) {
      this.logger.warn(`铃声转码失败，回退原文件: ${String(error)}`);
      return { absolutePath, mimeType: mime };
    }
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

  // 培训课时视频（<video> 标签无法携带 JWT，参照登录页背景走公开流式端点，附件 ID 本身即随机凭证）
  async getTrainingVideoPath(id: string) {
    const result = await this.getFilePath(id);
    if (result.attachment.relatedEntityType !== 'TrainingLesson') {
      throw new NotFoundException('课时视频不存在');
    }
    if (!result.attachment.mimeType.startsWith('video/')) {
      throw new BadRequestException('该附件不是视频文件');
    }
    return result;
  }

  /**
   * 培训课时 HTML 课件（<iframe src> 无法携带 JWT，同视频走公开端点；
   * 附件 ID 本身即随机凭证，仅允许挂到课时上的 text/html 附件）
   */
  async getTrainingDocPath(id: string) {
    const result = await this.getFilePath(id);
    if (result.attachment.relatedEntityType !== 'TrainingLesson') {
      throw new NotFoundException('课时课件不存在');
    }
    const mime = (result.attachment.mimeType ?? '').toLowerCase();
    if (!mime.includes('html')) {
      throw new BadRequestException('该附件不是 HTML 课件');
    }
    return result;
  }

  /**
   * 培训相关图片（课程卡背景 / 首页横幅 / 课时配图）。
   * 与 HTML 课件相同：<img>/CSS background 无法携带 JWT，走公开端点；
   * 附件 ID 本身即随机凭证，仅允许培训实体的图片附件。
   */
  async getTrainingImagePath(id: string) {
    const result = await this.getFilePath(id);
    const allowed = ['TrainingLesson', 'TrainingCourse', 'TrainingHomeBanner'];
    if (!allowed.includes(result.attachment.relatedEntityType)) {
      throw new NotFoundException('培训图片不存在');
    }
    const mime = (result.attachment.mimeType ?? '').toLowerCase();
    if (!mime.startsWith('image/')) {
      throw new BadRequestException('该附件不是图片');
    }
    return result;
  }

  // 删除附件 (同时删除物理文件)
  async remove(id: string, user: AuthenticatedUser) {
    const attachment = await this.findOne(id);
    await this.assertRelatedEntityAccess(
      user,
      attachment.relatedEntityType,
      attachment.relatedEntityId,
      'delete',
      ['update', 'delete'],
    );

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

  private assertGlobalAttachmentPermission(
    user: AuthenticatedUser,
    action: string,
  ) {
    if (user.roles.includes('admin')) return;
    const matching = this.getMatchingPermissions(user, 'Attachment', [action]);
    if (
      matching.length === 0 ||
      !matching.some((permission) => permission.scope === 'all')
    ) {
      throw new ForbiddenException('权限不足，无法访问附件');
    }
  }

  private async assertRelatedEntityAccess(
    user: AuthenticatedUser,
    relatedEntityType: string,
    relatedEntityId: string,
    attachmentAction: string,
    entityActions: string[],
  ) {
    if (user.roles.includes('admin')) return;
    if (
      attachmentAction === 'read' &&
      AUTHENTICATED_READ_ATTACHMENT_TYPES.has(relatedEntityType)
    ) {
      return;
    }

    if (relatedEntityType === 'Comment') {
      const comment = await this.prisma.comment.findUnique({
        where: { id: relatedEntityId },
        select: { entityType: true, entityId: true },
      });
      if (!comment) {
        throw new NotFoundException('关联处理动态不存在');
      }
      await this.assertRelatedEntityAccess(
        user,
        comment.entityType,
        comment.entityId,
        attachmentAction,
        entityActions,
      );
      return;
    }

    const attachmentPermissions = this.getMatchingPermissions(
      user,
      'Attachment',
      [attachmentAction],
    );

    if (SETTINGS_ATTACHMENT_TYPES.has(relatedEntityType)) {
      const settingActions =
        attachmentAction === 'read' ? ['read'] : ['update'];
      const settingPermissions = this.getMatchingPermissions(
        user,
        'Setting',
        settingActions,
      );
      if (
        attachmentPermissions.length === 0 &&
        settingPermissions.length === 0
      ) {
        throw new ForbiddenException('权限不足，无法访问系统附件');
      }
      return;
    }

    const entityPermissions = this.getMatchingPermissions(
      user,
      relatedEntityType,
      entityActions,
    );
    const matchingPermissions = [
      ...attachmentPermissions,
      ...entityPermissions,
    ];
    if (matchingPermissions.length === 0) {
      throw new ForbiddenException('权限不足，无法访问附件');
    }

    const effectiveScope = matchingPermissions.reduce<'self' | 'team' | 'all'>(
      (widest, permission) =>
        this.scopeRank(permission.scope) > this.scopeRank(widest)
          ? (permission.scope as 'team' | 'all')
          : widest,
      'self',
    );

    const record = await this.prisma.record.findFirst({
      where: {
        id: relatedEntityId,
        deletedAt: null,
        entity: { name: relatedEntityType },
      },
      select: {
        assignedTeamId: true,
        assignedToId: true,
        createdById: true,
      },
    });
    if (!record) {
      throw new NotFoundException('关联记录不存在');
    }
    if (effectiveScope === 'all') return;

    if (
      effectiveScope === 'self' &&
      record.assignedToId !== user.id &&
      record.createdById !== user.id
    ) {
      throw new ForbiddenException('无权访问此记录的附件');
    }
    if (effectiveScope === 'team') {
      const teamIds = await this.getUserTeamIds(user.id);
      const teamMemberIds = await this.getTeamMemberUserIds(teamIds, user.id);
      const allowed =
        (record.assignedTeamId != null &&
          teamIds.includes(record.assignedTeamId)) ||
        (record.assignedToId != null &&
          teamMemberIds.includes(record.assignedToId)) ||
        (record.createdById != null &&
          teamMemberIds.includes(record.createdById));
      if (!allowed) {
        throw new ForbiddenException('无权访问此记录的附件');
      }
    }
  }

  private getMatchingPermissions(
    user: AuthenticatedUser,
    entity: string,
    actions: string[],
  ) {
    return user.permissions.filter(
      (permission) =>
        (permission.entity === entity || permission.entity === '*') &&
        (actions.includes(permission.action) || permission.action === '*'),
    );
  }

  private scopeRank(scope: string | null | undefined) {
    return scope === 'all' ? 2 : scope === 'team' ? 1 : 0;
  }

  private async getUserTeamIds(userId: string): Promise<string[]> {
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId },
      select: { teamId: true },
    });
    return memberships.map((membership) => membership.teamId);
  }

  private async getTeamMemberUserIds(
    teamIds: string[],
    currentUserId: string,
  ): Promise<string[]> {
    if (teamIds.length === 0) return [currentUserId];
    const memberships = await this.prisma.teamMember.findMany({
      where: { teamId: { in: teamIds } },
      select: { userId: true },
    });
    return Array.from(
      new Set([
        currentUserId,
        ...memberships.map((membership) => membership.userId),
      ]),
    );
  }
}
