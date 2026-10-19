import {
  ConflictException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { buildWhereClause, calculatePagination, fromJsonString, toJsonString } from '../../common/utils';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CreateShopDto, UpdateShopDto } from './dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

const ALLOWED_ORDER_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'name',
  'platform',
  'status',
]);

const SEARCH_FIELDS = ['name', 'shopKey', 'platform'];

@Injectable()
export class BiShopService {
  constructor(private readonly prisma: PrismaService) {}

  async projectOptions() {
    const projects = await this.prisma.hrmsProject.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
    return projects.map((project) => ({ value: project.id, label: project.name }));
  }

  // 项目总览：BI 中心按项目组织，返回项目及其下店铺/数据集数量
  async projectOverview() {
    const [projects, shops, datasets] = await Promise.all([
      this.prisma.hrmsProject.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.biShop.findMany({ select: { id: true, projectId: true, status: true } }),
      this.prisma.biDataset.findMany({ select: { id: true, shopId: true, status: true } }),
    ]);
    const shopsByProject = new Map<string, { total: number; active: number }>();
    const datasetsByShop = new Map(datasets.map((d) => [d.shopId, datasets.filter((x) => x.shopId === d.shopId).length]));
    for (const shop of shops) {
      if (!shop.projectId) continue;
      const entry = shopsByProject.get(shop.projectId) ?? { total: 0, active: 0 };
      entry.total += 1;
      if (shop.status === 'active') entry.active += 1;
      shopsByProject.set(shop.projectId, entry);
    }
    return projects.map((project) => {
      const counts = shopsByProject.get(project.id) ?? { total: 0, active: 0 };
      const projectShopIds = shops.filter((s) => s.projectId === project.id).map((s) => s.id);
      const datasetCount = projectShopIds.reduce((sum, id) => sum + (datasetsByShop.get(id) ?? 0), 0);
      return {
        id: project.id,
        name: project.name,
        shopCount: counts.total,
        activeShopCount: counts.active,
        datasetCount,
      };
    });
  }

  async findAll(query: PaginationDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderByField = query.orderBy && ALLOWED_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'createdAt';
    const orderDir = query.orderDir ?? 'desc';

    const where = {
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(buildWhereClause(query.filters, SEARCH_FIELDS, query.search) as Record<
        string,
        unknown
      >),
    } as Prisma.BiShopWhereInput;

    const [total, rows] = await Promise.all([
      this.prisma.biShop.count({ where }),
      this.prisma.biShop.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
      }),
    ]);

    const items = await this.withProjectNames(rows.map((shop) => this.transformShop(shop)));
    return {
      items,
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // 批量补全项目名称
  private async withProjectNames<T extends { projectId?: string | null }>(shops: T[]) {
    const projectIds = [...new Set(shops.map((shop) => shop.projectId).filter(Boolean) as string[])];
    if (!projectIds.length) return shops.map((shop) => ({ ...shop, projectName: null }));
    const projects = await this.prisma.hrmsProject.findMany({
      where: { id: { in: projectIds } },
      select: { id: true, name: true },
    });
    const names = new Map(projects.map((project) => [project.id, project.name]));
    return shops.map((shop) => ({
      ...shop,
      projectName: shop.projectId ? names.get(shop.projectId) ?? null : null,
    }));
  }

  async findOne(id: string) {
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    const [transformed] = await this.withProjectNames([this.transformShop(shop)]);
    return transformed;
  }

  async create(dto: CreateShopDto, user: AuthenticatedUser) {
    const projectId = await this.resolveProjectId(dto.projectId, dto.config);
    const exists = await this.prisma.biShop.findUnique({
      where: { shopKey: dto.shopKey },
      select: { id: true },
    });

    if (exists) {
      throw new ConflictException('店铺标识已存在');
    }

    const shop = await this.prisma.biShop.create({
      data: {
        name: dto.name,
        shopKey: dto.shopKey,
        platform: dto.platform,
        projectId,
        status: dto.status !== undefined ? String(dto.status) : 'active',
        config: this.mergeConfigProject(dto.config, projectId),
        createdById: user.id,
      },
    });

    return this.transformShop(shop);
  }

  async update(id: string, dto: UpdateShopDto) {
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
      select: { id: true, name: true, projectId: true, config: true },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    const updateData: Prisma.BiShopUpdateInput = {};
    const currentConfig = fromJsonString<Record<string, unknown> | null>(shop.config, null);
    // 项目变更：支持顶层 projectId（null 表示解除关联），并兼容 config.projectId 旧传法
    let nextProjectId: string | null = shop.projectId;
    let projectTouched = false;
    if (dto.projectId !== undefined) {
      nextProjectId = dto.projectId ? await this.requireProject(dto.projectId) : null;
      projectTouched = true;
    } else if (dto.config?.projectId !== undefined) {
      nextProjectId = dto.config.projectId ? await this.requireProject(String(dto.config.projectId)) : null;
      projectTouched = true;
    }

    if (dto.name !== undefined) {
      updateData.name = dto.name;
    }
    if (dto.platform !== undefined) {
      updateData.platform = dto.platform;
    }
    if (dto.status !== undefined) {
      updateData.status = String(dto.status);
    }
    if (projectTouched) {
      updateData.projectId = nextProjectId;
    }
    // config 中的 projectId 镜像必须与顶层保持一致，否则解除关联后数据仍会被算进项目
    if (dto.config !== undefined || projectTouched) {
      updateData.config = this.mergeConfigProject(dto.config ?? currentConfig, nextProjectId);
    }

    const updated = await this.prisma.biShop.update({
      where: { id },
      data: updateData,
    });

    return this.transformShop(updated);
  }

  async remove(id: string) {
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    await this.prisma.biShop.delete({ where: { id } });

    return { id, deleted: true };
  }

  // 解析新建时的项目归属：优先顶层 projectId，其次 config.projectId
  private async resolveProjectId(projectId?: string, config?: Record<string, unknown> | null): Promise<string | null> {
    const raw = projectId ?? (config?.projectId != null ? String(config.projectId) : null);
    if (!raw) return null;
    return this.requireProject(raw);
  }

  private async requireProject(projectId: string): Promise<string> {
    const project = await this.prisma.hrmsProject.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new BadRequestException('所属项目不存在');
    return project.id;
  }

  // config 中镜像 projectId，兼容旧版读取逻辑
  private mergeConfigProject(config: Record<string, unknown> | null | undefined, projectId: string | null): string | null {
    if (!config && projectId == null) return null;
    return toJsonString({ ...(config ?? {}), projectId });
  }

  private transformShop(shop: {
    id: string;
    name: string;
    shopKey: string;
    platform: string;
    status: string;
    projectId?: string | null;
    config: string | null;
    createdById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const config = fromJsonString<Record<string, unknown> | null>(shop.config, null);
    const projectId = shop.projectId ?? (typeof config?.projectId === 'string' ? config.projectId : null);
    return {
      id: shop.id,
      name: shop.name,
      shopKey: shop.shopKey,
      platform: shop.platform,
      status: shop.status,
      projectId,
      config,
      createdById: shop.createdById,
      createdAt: shop.createdAt,
      updatedAt: shop.updatedAt,
    };
  }
}
