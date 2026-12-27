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
import { SHOP_FIELD_KEYS, pickFieldValue, BI_LAYOUT_ANCHOR_PREFIX } from './bi-semantics';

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

  /**
   * 项目总览：BI 中心按项目组织。
   * 店铺名称来自上传表格的店铺列，因此项目下的店铺数从数据记录中统计；
   * 数据集归属以 BiDataset.projectId（上传时选择的项目）为准。
   */
  async projectOverview() {
    const [projects, datasets] = await Promise.all([
      this.prisma.hrmsProject.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.biDataset.findMany({
        where: { status: 'completed' },
        select: { id: true, projectId: true, shopId: true },
      }),
    ]);
    const datasetsByProject = new Map<string, string[]>();
    for (const dataset of datasets) {
      if (!dataset.projectId) continue;
      const list = datasetsByProject.get(dataset.projectId) ?? [];
      list.push(dataset.id);
      datasetsByProject.set(dataset.projectId, list);
    }

    const recordCounts = datasets.length
      ? await this.prisma.biDataRecord.groupBy({
          by: ['datasetId'],
          where: { datasetId: { in: datasets.map((d) => d.id) } },
          _count: { _all: true },
        })
      : [];
    const countByDataset = new Map(recordCounts.map((row) => [row.datasetId, row._count._all]));

    // 店铺名称来自上传表格的列，因此项目下的店铺从数据样本里统计
    const shopNamesByProject = new Map<string, Set<string>>();
    for (const [pid, datasetIds] of datasetsByProject) {
      const sample = await this.prisma.biDataRecord.findMany({
        where: { datasetId: { in: datasetIds } },
        select: { data: true },
        take: 2000,
      });
      const names = new Set<string>();
      for (const record of sample) {
        const data = fromJsonString<Record<string, unknown>>(record.data, {});
        const value = pickFieldValue(data, SHOP_FIELD_KEYS);
        if (value) names.add(value);
      }
      shopNamesByProject.set(pid, names);
    }

    return projects.map((project) => {
      const datasetIds = datasetsByProject.get(project.id) ?? [];
      return {
        id: project.id,
        name: project.name,
        shopCount: shopNamesByProject.get(project.id)?.size ?? 0,
        datasetCount: datasetIds.length,
        recordCount: datasetIds.reduce((sum, id) => sum + (countByDataset.get(id) ?? 0), 0),
      };
    });
  }

  /**
   * 通用看板的数据承载店铺：上传时未选择项目/店铺，统一落到这家内部店铺。
   * 沿用全局看板承载店铺 key（layout:all），不出现在店铺列表，也不受项目归属限制。
   */
  async resolveGenericShop(): Promise<string> {
    const shopKey = `${BI_LAYOUT_ANCHOR_PREFIX}all`;
    const existing = await this.prisma.biShop.findFirst({
      where: { shopKey },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return existing.id;
    await this.prisma.biShop.create({
      data: {
        name: '通用数据（全局）',
        shopKey,
        platform: 'other',
        projectId: null,
        autoCreated: true,
        status: 'active',
        config: toJsonString({ layoutAnchor: true, genericData: true }),
      },
    });
    const created = await this.prisma.biShop.findFirst({
      where: { shopKey },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!created) throw new BadRequestException('通用数据承载店铺创建失败，请重试');
    return created.id;
  }

  /**
   * 上传时按项目解析承载店铺：店铺真实维度来自表格列，
   * 这里仅为满足数据集/记录的外键约束，按项目自动创建并复用一个店铺。
   */
  async resolveAutoShop(projectId: string): Promise<string> {
    const project = await this.prisma.hrmsProject.findUnique({ where: { id: projectId }, select: { id: true, name: true } });
    if (!project) throw new BadRequestException('所属项目不存在');
    const shopKey = `auto_project_${project.id}`;
    const existing = await this.prisma.biShop.findFirst({ where: { shopKey }, select: { id: true } });
    if (existing) return existing.id;
    const created = await this.prisma.biShop.create({
      data: {
        name: project.name,
        shopKey,
        platform: 'other',
        projectId: project.id,
        autoCreated: true,
        status: 'active',
        config: toJsonString({ projectId: project.id, auto: true }),
      },
      select: { id: true },
    });
    return created.id;
  }

  async findAll(query: PaginationDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderByField = query.orderBy && ALLOWED_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'createdAt';
    const orderDir = query.orderDir ?? 'desc';

    const where = {
      // 看板配置承载店铺（layout:*）是内部锚点，不参与店铺列表与选择器
      NOT: { shopKey: { startsWith: BI_LAYOUT_ANCHOR_PREFIX } },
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
    const exists = await this.prisma.biShop.findFirst({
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

  async remove(id: string, options?: { force?: boolean }) {
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
      select: { id: true, shopKey: true },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }
    if (shop.shopKey?.startsWith(BI_LAYOUT_ANCHOR_PREFIX)) {
      // 锚点店铺只用来挂布局，删掉等于把所有看板配置一起清空
      throw new BadRequestException('看板配置承载店铺不可删除');
    }
    if (!options?.force) {
      // BiDataset.shop 是级联删除：直接删店铺会连数据和布局一起清掉，
      // 而承载店铺是上传/回传自动建的，客户在列表里很容易误点
      const datasetCount = await this.prisma.biDataset.count({ where: { shopId: id } });
      if (datasetCount > 0) {
        throw new BadRequestException(
          `这家店铺还挂着 ${datasetCount} 个数据集，删除会连带清空这些数据；请先在数据管理里删除数据集，或确认后再强制删除`,
        );
      }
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
    autoCreated?: boolean;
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
      autoCreated: shop.autoCreated ?? false,
      config,
      createdById: shop.createdById,
      createdAt: shop.createdAt,
      updatedAt: shop.updatedAt,
    };
  }
}
