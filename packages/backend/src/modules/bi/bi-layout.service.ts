import { tenantSingletonId } from '../../common/tenant';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';
import { BI_LAYOUT_ANCHOR_PREFIX } from './bi-semantics';

export interface WidgetPosition {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WidgetConfig {
  metricField?: string;
  groupField?: string;
  chartStyle?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface LayoutWidget {
  id: string;
  title: string;
  widgetType: 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'number';
  position: WidgetPosition;
  config: WidgetConfig;
}

export interface LayoutConfig {
  columns?: number;
  gap?: number;
  [key: string]: unknown;
}

/**
 * 看板布局的「配置承载店铺」前缀。
 *
 * 布局表的外键指向 BiShop，但布局属于「这个看板」，不属于「这家店」——
 * 店铺在 BI 里是数据维度（来自表格里的店铺列），而承载店铺是上传/回传流程
 * 顺手建出来的空壳。早先直接拿店铺列表的第一家当锚点，回传新建分组店铺后
 * 列表顺序一变，锚点就跟着漂，看板看起来像"设置被重置"。
 *
 * 现在锚点固定成专用的承载店铺：
 *   全局看板       layout:all
 *   某个项目的看板 layout:project:<projectId>
 * 这两家只放布局，永远不由上传/回传流程创建或删除，页面与数据怎么变都不漂。
 */
const ANCHOR_GLOBAL_KEY = `${BI_LAYOUT_ANCHOR_PREFIX}all`;
const ANCHOR_PROJECT_PREFIX = `${BI_LAYOUT_ANCHOR_PREFIX}project:`;

@Injectable()
export class BiLayoutService {
  constructor(private readonly prisma: PrismaService) {}

  private anchorShopKey(projectId?: string | null) {
    return projectId ? `${ANCHOR_PROJECT_PREFIX}${projectId}` : ANCHOR_GLOBAL_KEY;
  }

  /** 取（必要时创建）看板配置承载店铺，返回它的主键 */
  async resolveAnchorShopId(projectId?: string | null): Promise<string> {
    const shopKey = this.anchorShopKey(projectId);
    const existing = await this.prisma.biShop.findFirst({
      where: { shopKey },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return existing.id;

    let name = '看板配置（全局）';
    if (projectId) {
      const project = await this.prisma.hrmsProject.findUnique({
        where: { id: projectId },
        select: { id: true, name: true },
      });
      if (!project) throw new BadRequestException('所属项目不存在');
      name = `看板配置（${project.name}）`;
    }

    await this.prisma.biShop.create({
      data: {
        name,
        shopKey,
        platform: 'other',
        projectId: projectId ?? null,
        autoCreated: true,
        status: 'active',
        config: toJsonString({ layoutAnchor: true, projectId: projectId ?? null }),
      },
    });

    // 并发下可能重复建出同 key 的空壳，统一取最早那家，避免锚点忽左忽右
    const created = await this.prisma.biShop.findFirst({
      where: { shopKey },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!created) throw new BadRequestException('看板配置承载店铺创建失败，请重试');
    return created.id;
  }

  async listLayouts(shopId: string, dashboardType: string, userId?: string) {
    const where: Prisma.BiDashboardLayoutWhereInput = {
      shopId,
      dashboardType,
      OR: [
        { userId: null },
        ...(userId ? [{ userId }] : []),
      ],
    };

    const layouts = await this.prisma.biDashboardLayout.findMany({
      where,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    return layouts.map((layout) => this.transformLayout(layout));
  }

  async getDefaultLayout(
    shopId: string,
    dashboardType: string,
    userId?: string,
    scope?: string,
    projectId?: string | null,
  ) {
    const anchorShopId = shopId || (await this.resolveAnchorShopId(projectId));
    let layouts = (await this.listLayouts(anchorShopId, dashboardType, userId))
      .filter((item) => (item.layout?.scope === 'all') === (scope === 'all'));

    // 锚点换了地方（历史布局还挂在当初的承载店铺上）：把最近改过的那份收编过来。
    // 这样升级后用户刷新一下就能看到自己原来的看板，不需要手工迁移数据。
    if (!layouts.length) {
      const adopted = await this.adoptLegacyLayout(anchorShopId, dashboardType, userId, scope, projectId);
      if (adopted) layouts = [adopted];
    }

    // 本账号保存过的默认布局优先，保证「每个账号的个性化互不影响」
    const personal = layouts.find((item) => userId && item.userId === userId && item.isDefault && !item.isTemplate);
    if (personal) return personal;
    const templates = layouts.filter((item) => item.isTemplate && item.isDefault);
    const globalDefault = layouts.find((item) => item.userId === null && item.isDefault && !item.isTemplate);
    // 管理员下发开关关闭时忽略模板，回落到各自最近调整过的布局
    if (!(await this.isAdminTemplateEnabled())) {
      return globalDefault ?? this.pickLatest(layouts.filter((item) => !item.isTemplate)) ?? null;
    }
    return templates[0] ?? globalDefault ?? null;
  }

  /** 最近调整过的那份（历史实现按 createdAt 取最早，等于永远回落到最旧的一份） */
  private pickLatest<T extends { updatedAt?: Date | null; createdAt?: Date | null }>(items: T[]): T | undefined {
    const ts = (item: T) =>
      (item.updatedAt ? new Date(item.updatedAt).getTime() : 0)
      || (item.createdAt ? new Date(item.createdAt).getTime() : 0);
    return items.slice().sort((a, b) => ts(b) - ts(a))[0];
  }

  /**
   * 把挂在旧承载店铺上的布局收编到看板锚点。
   *
   * 只认「同一作用域」的布局：全局看板只收 scope=all，项目看板只收带同一
   * projectId 的；老数据没有 projectId 字段时按全局处理（历史版本只有全局布局）。
   * 收编 = 改 shopId，不复制，避免同一份布局被多个锚点反复认领。
   */
  private async adoptLegacyLayout(
    anchorShopId: string,
    dashboardType: string,
    userId: string | undefined,
    scope: string | undefined,
    projectId?: string | null,
  ) {
    const rows = await this.prisma.biDashboardLayout.findMany({
      where: {
        dashboardType,
        shopId: { not: anchorShopId },
        ...(userId ? { OR: [{ userId: null }, { userId }] } : { userId: null }),
      },
      orderBy: { updatedAt: 'desc' },
    });

    const wanted = scope === 'all' ? 'all' : 'shop';
    // 明确写了作用域的优先；没写作用域的老数据只作候补，
    // 并且只在全局看板下、且仅有一份时收编 —— 否则可能是某个项目的布局，认错更糟
    const ambiguous: typeof rows = [];
    for (const row of rows) {
      const cfg = fromJsonString<LayoutConfig | null>(row.layout, null);
      const cfgProject = typeof cfg?.projectId === 'string' ? cfg.projectId : null;
      if (!cfg || (cfg.scope === undefined && !cfgProject)) {
        ambiguous.push(row);
        continue;
      }
      const rowScope = cfg.scope === 'all' ? 'all' : 'shop';
      if (rowScope !== wanted) continue;
      if (wanted === 'shop' && cfgProject !== (projectId ?? null)) continue;
      const adopted = await this.prisma.biDashboardLayout.update({
        where: { id: row.id },
        data: { shopId: anchorShopId },
      });
      return this.transformLayout(adopted);
    }

    if (wanted === 'all' && ambiguous.length === 1) {
      const adopted = await this.prisma.biDashboardLayout.update({
        where: { id: ambiguous[0].id },
        data: { shopId: anchorShopId },
      });
      return this.transformLayout(adopted);
    }
    return null;
  }

  async getSettings() {
    const setting = await this.prisma.biSetting.findUnique({ where: { id: tenantSingletonId() } });
    return { adminTemplateEnabled: setting?.adminTemplateEnabled ?? false, updatedAt: setting?.updatedAt ?? null };
  }

  async updateSettings(adminTemplateEnabled: boolean, userId: string) {
    const setting = await this.prisma.biSetting.upsert({
      where: { id: tenantSingletonId() },
      create: { id: tenantSingletonId(), adminTemplateEnabled, updatedById: userId },
      update: { adminTemplateEnabled, updatedById: userId },
    });
    return { adminTemplateEnabled: setting.adminTemplateEnabled, updatedAt: setting.updatedAt };
  }

  // 管理员把当前看板配置下发为全局模板：userId 为空，所有未自定义的员工默认使用
  async publishTemplate(dto: {
    shopId?: string;
    projectId?: string | null;
    dashboardType: string;
    name?: string;
    layout?: LayoutConfig;
    widgets?: LayoutWidget[];
  }, isAdmin: boolean) {
    if (!isAdmin) {
      throw new ForbiddenException('只有管理员可以下发看板模板');
    }
    if (!dto.dashboardType) {
      throw new BadRequestException('缺少看板类型');
    }
    const shopId = dto.shopId || (await this.resolveAnchorShopId(dto.projectId));
    const existing = await this.prisma.biDashboardLayout.findFirst({
      where: { shopId, dashboardType: dto.dashboardType, userId: null, isTemplate: true },
      select: { id: true },
    });
    const data = {
      name: dto.name ?? `${dto.dashboardType} 管理模板`,
      layout: toJsonString(this.withScope(dto.layout, dto.projectId)),
      widgets: dto.widgets ? toJsonString(dto.widgets) : null,
      isDefault: true,
      isTemplate: true,
      userId: null,
    };
    const template = existing
      ? await this.prisma.biDashboardLayout.update({ where: { id: existing.id }, data })
      : await this.prisma.biDashboardLayout.create({
        data: { ...data, shopId, dashboardType: dto.dashboardType },
      });
    if (existing) {
      await this.prisma.biDashboardLayout.updateMany({
        where: { shopId, dashboardType: dto.dashboardType, userId: null, isTemplate: true, id: { not: template.id } },
        data: { isDefault: false },
      });
    }
    return this.transformLayout(template);
  }

  private async isAdminTemplateEnabled() {
    const setting = await this.prisma.biSetting.findUnique({
      where: { id: tenantSingletonId() },
      select: { adminTemplateEnabled: true },
    });
    return setting?.adminTemplateEnabled ?? false;
  }

  async getLayout(id: string) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    return this.transformLayout(layout);
  }

  async createLayout(dto: {
    shopId?: string;
    projectId?: string | null;
    dashboardType: string;
    name: string;
    layout?: LayoutConfig;
    widgets?: LayoutWidget[];
    isDefault?: boolean;
  }, userId?: string) {
    if (dto.dashboardType === 'overview') {
      throw new BadRequestException('保留看板标识 overview 不可保存布局');
    }
    // 前端只传 projectId：店铺锚点由后端解析，避免页面把「列表第一家店」当成看板归属
    const shopId = dto.shopId || (await this.resolveAnchorShopId(dto.projectId));
    const shop = await this.prisma.biShop.findUnique({
      where: { id: shopId },
      select: { id: true },
    });
    if (!shop) {
      // 前端选中的「店铺」可能来自数据里的店铺名，不是店铺主键
      throw new BadRequestException('布局所属店铺不存在，请刷新页面后重试');
    }
    const payload = this.withScope(dto.layout, dto.projectId);
    if (dto.isDefault) {
      await this.clearDefault(shopId, dto.dashboardType, userId, payload.scope as string | undefined);
    }

    const layout = await this.prisma.biDashboardLayout.create({
      data: {
        shopId,
        dashboardType: dto.dashboardType,
        name: dto.name,
        userId: userId ?? null,
        isDefault: dto.isDefault ?? false,
        layout: toJsonString(payload),
        widgets: dto.widgets ? toJsonString(dto.widgets) : null,
      },
    });

    return this.transformLayout(layout);
  }

  /** 布局 JSON 里统一记下作用域与项目归属，供按作用域取用、以及旧数据收编时辨认 */
  private withScope(layout: LayoutConfig | undefined, projectId?: string | null): LayoutConfig {
    const base: LayoutConfig = { ...(layout ?? {}) };
    if (projectId) {
      base.projectId = projectId;
      if (base.scope === undefined) base.scope = 'shop';
    } else if (base.scope === undefined) {
      base.scope = 'all';
    }
    return base;
  }

  async updateLayout(id: string, dto: {
    name?: string;
    layout?: LayoutConfig;
    widgets?: LayoutWidget[];
    isDefault?: boolean;
  }) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
      select: { id: true, shopId: true, dashboardType: true, userId: true, layout: true },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    if (dto.isDefault !== undefined && dto.isDefault) {
      const scope = (dto.layout?.scope as string | undefined)
        ?? (fromJsonString<LayoutConfig | null>(layout.layout, null)?.scope as string | undefined);
      await this.clearDefault(layout.shopId, layout.dashboardType, layout.userId ?? undefined, scope);
    }

    const updateData: Prisma.BiDashboardLayoutUpdateInput = {};

    if (dto.name !== undefined) {
      updateData.name = dto.name;
    }
    if (dto.layout !== undefined) {
      updateData.layout = dto.layout ? toJsonString(dto.layout) : null;
    }
    if (dto.widgets !== undefined) {
      updateData.widgets = dto.widgets ? toJsonString(dto.widgets) : null;
    }
    if (dto.isDefault !== undefined) {
      updateData.isDefault = dto.isDefault;
    }

    const updated = await this.prisma.biDashboardLayout.update({
      where: { id },
      data: updateData,
    });

    return this.transformLayout(updated);
  }

  async deleteLayout(id: string) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    await this.prisma.biDashboardLayout.delete({ where: { id } });

    return { id, deleted: true };
  }

  async setDefault(id: string, userId?: string) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
      select: { id: true, shopId: true, dashboardType: true, userId: true, layout: true },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    const scope = fromJsonString<LayoutConfig | null>(layout.layout, null)?.scope as string | undefined;
    await this.clearDefault(layout.shopId, layout.dashboardType, layout.userId ?? userId, scope);

    await this.prisma.biDashboardLayout.update({
      where: { id },
      data: { isDefault: true },
    });

    return { id, isDefault: true };
  }

  private async clearDefault(shopId: string, dashboardType: string, userId?: string, scope?: string) {
    // 按作用域隔离：跨项目汇总（scope=all）与单项目布局各自保留默认，互不清除
    const layouts = await this.prisma.biDashboardLayout.findMany({
      where: {
        shopId,
        dashboardType,
        userId: userId ?? null,
        isDefault: true,
      },
      select: { id: true, layout: true },
    });
    const ids = layouts
      .filter((layout) => {
        const layoutScope = fromJsonString<LayoutConfig | null>(layout.layout, null)?.scope;
        return (layoutScope === 'all') === (scope === 'all');
      })
      .map((layout) => layout.id);
    if (ids.length === 0) return;
    await this.prisma.biDashboardLayout.updateMany({
      where: { id: { in: ids } },
      data: { isDefault: false },
    });
  }

  private transformLayout(layout: {
    id: string;
    shopId: string;
    userId: string | null;
    dashboardType: string;
    name: string;
    isDefault: boolean;
    isTemplate: boolean;
    layout: string | null;
    widgets: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: layout.id,
      shopId: layout.shopId,
      userId: layout.userId,
      dashboardType: layout.dashboardType,
      name: layout.name,
      isDefault: layout.isDefault,
      isTemplate: layout.isTemplate,
      layout: fromJsonString<LayoutConfig | null>(layout.layout, null),
      widgets: fromJsonString<LayoutWidget[]>(layout.widgets, []),
      createdAt: layout.createdAt,
      updatedAt: layout.updatedAt,
    };
  }
}
