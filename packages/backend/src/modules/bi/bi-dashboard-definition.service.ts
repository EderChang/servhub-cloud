import { currentTenantId } from '../../common/tenant';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';
import {
  CreateDashboardDefinitionDto,
  UpdateDashboardDefinitionDto,
} from './dto/dashboard-definition.dto';

const BUILTIN_DASHBOARD_DEFINITIONS = [
  {
    key: 'operation',
    name: '运营看板',
    description: '店铺运营核心指标',
    icon: 'fund',
    color: '#1677ff',
    primaryMetric: 'gmv',
    metrics: [
      { field: 'gmv', title: '总成交金额', color: '#1677ff', aliases: ['销售额', '成交金额', '支付金额', '净销售额', '下单金额'], aggregation: 'sum' },
      { field: 'orders', title: '成交订单', color: '#52c41a', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数', '销售量'], aggregation: 'sum' },
      { field: 'impressions', title: '展现量', color: '#722ed1', aliases: ['展现量', '浏览量', '商品浏览量'], aggregation: 'sum' },
      { field: 'clicks', title: '点击量', color: '#fa8c16', aliases: ['点击量', '访客数', '商品访客数'], aggregation: 'sum' },
    ],
  },
  {
    key: 'service',
    name: '成员看板',
    description: '成员服务与转化指标',
    icon: 'customer-service',
    color: '#52c41a',
    primaryMetric: 'orders',
    metrics: [
      { field: 'orders', title: '成交订单', color: '#52c41a', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数'], aggregation: 'sum' },
      { field: 'gmv', title: '总成交金额', color: '#1677ff', aliases: ['销售额', '成交金额', '支付金额', '净销售额'], aggregation: 'sum' },
      { field: 'conversions', title: '转化数', color: '#722ed1', aliases: ['转化数', '销售人数', '支付买家数'], aggregation: 'sum' },
      { field: 'clicks', title: '点击量', color: '#fa8c16', aliases: ['点击量', '访客数', '咨询人数'], aggregation: 'sum' },
    ],
  },
] as const;

@Injectable()
export class BiDashboardDefinitionService implements OnModuleInit {
  private readonly logger = new Logger(BiDashboardDefinitionService.name);

  constructor(private readonly prisma: PrismaService) {}

  // 内置定义是幂等初始化，进程内只需成功跑一次：
  // 原先 list()/getByKey() 每次都跑一遍事务（还带 5 条 deleteMany），
  // 看板每刷一次就白打一串写入。
  private builtinReady = false;

  async onModuleInit() {
    try {
      await this.ensureBuiltinDefinitionsOnce();
    } catch (err) {
      this.logger.error(`初始化内置看板定义失败: ${err}`);
    }
  }

  private async ensureBuiltinDefinitionsOnce() {
    if (this.builtinReady) return;
    await this.ensureBuiltinDefinitions();
    this.builtinReady = true;
  }

  async list(includeInactive = false) {
    await this.ensureBuiltinDefinitionsOnce();
    const items = await this.prisma.biDashboardDefinition.findMany({
      where: includeInactive
        ? { key: { not: 'ad' } }
        : { isActive: true, key: { not: 'ad' } },
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
    });
    return items.map((item) => this.transform(item));
  }

  async getByKey(key: string) {
    if (key === 'ad') {
      throw new NotFoundException('看板实体不存在');
    }
    await this.ensureBuiltinDefinitionsOnce();
    const item = await this.prisma.biDashboardDefinition.findFirst({
      where: { key },
    });
    if (!item) {
      throw new NotFoundException('看板实体不存在');
    }
    return this.transform(item);
  }

  async create(dto: CreateDashboardDefinitionDto, user: AuthenticatedUser) {
    if (dto.key === 'ad') {
      throw new BadRequestException('该看板标识已停用');
    }
    const exists = await this.prisma.biDashboardDefinition.findFirst({
      where: { key: dto.key },
      select: { id: true },
    });
    if (exists) {
      throw new ConflictException('看板标识已存在');
    }

    const item = await this.prisma.biDashboardDefinition.create({
      data: {
        key: dto.key,
        name: dto.name,
        description: dto.description ?? null,
        icon: dto.icon ?? 'bar-chart',
        color: dto.color ?? '#1677ff',
        primaryMetric: dto.primaryMetric ?? null,
        metrics: dto.metrics ? toJsonString(dto.metrics) : null,
        isActive: dto.isActive ?? true,
        isSystem: false,
        createdById: user.id,
      },
    });
    return this.transform(item);
  }

  async update(id: string, dto: UpdateDashboardDefinitionDto) {
    const existing = await this.prisma.biDashboardDefinition.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('看板实体不存在');
    }

    const data: Prisma.BiDashboardDefinitionUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description || null;
    if (dto.icon !== undefined) data.icon = dto.icon;
    if (dto.color !== undefined) data.color = dto.color;
    if (dto.primaryMetric !== undefined) data.primaryMetric = dto.primaryMetric || null;
    if (dto.metrics !== undefined) data.metrics = toJsonString(dto.metrics);
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.biDashboardDefinition.update({
      where: { id },
      data,
    });
    return this.transform(updated);
  }

  async remove(id: string) {
    const item = await this.prisma.biDashboardDefinition.findUnique({
      where: { id },
    });
    if (!item) {
      throw new NotFoundException('看板实体不存在');
    }
    if (item.isSystem) {
      throw new BadRequestException('系统看板不能删除');
    }

    const [datasetCount, sourceCount, layoutCount, mappingCount] = await Promise.all([
      this.prisma.biDataset.count({ where: { dashboardType: item.key } }),
      this.prisma.biApiSource.count({ where: { dashboardType: item.key } }),
      this.prisma.biDashboardLayout.count({ where: { dashboardType: item.key } }),
      this.prisma.biFieldMapping.count({ where: { dashboardType: item.key } }),
    ]);
    const relationCount = datasetCount + sourceCount + layoutCount + mappingCount;
    if (relationCount > 0) {
      throw new BadRequestException('该看板已有关联数据，请先停用或清理关联数据');
    }

    await this.prisma.biDashboardDefinition.delete({ where: { id } });
    return { id, deleted: true };
  }

  private async ensureBuiltinDefinitions() {
    await this.prisma.$transaction([
      this.prisma.biDashboardDefinition.deleteMany({ where: { key: 'ad' } }),
      this.prisma.biDashboardLayout.deleteMany({ where: { dashboardType: 'ad' } }),
      this.prisma.biFieldMapping.deleteMany({ where: { dashboardType: 'ad' } }),
      this.prisma.biAnomalyRule.deleteMany({ where: { dashboardType: 'ad' } }),
      this.prisma.biApiSource.deleteMany({ where: { dashboardType: 'ad' } }),
    ]);
    await Promise.all(BUILTIN_DASHBOARD_DEFINITIONS.map((definition) =>
      this.prisma.biDashboardDefinition.upsert({
        where: { tenantId_key: { tenantId: currentTenantId(), key: definition.key } },
        update: {},
        create: {
          key: definition.key,
          name: definition.name,
          description: definition.description,
          icon: definition.icon,
          color: definition.color,
          primaryMetric: definition.primaryMetric,
          metrics: toJsonString(definition.metrics),
          isActive: true,
          isSystem: true,
        },
      })
    ));
  }

  private transform(item: {
    id: string;
    key: string;
    name: string;
    description: string | null;
    icon: string;
    color: string;
    primaryMetric: string | null;
    metrics: string | null;
    isActive: boolean;
    isSystem: boolean;
    createdById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      ...item,
      metrics: fromJsonString<Array<Record<string, unknown>>>(item.metrics, []),
    };
  }
}
