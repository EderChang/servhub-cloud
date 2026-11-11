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

/** 布局作用域：跨店铺汇总（all） / 单个项目（shop） */
type LayoutScope = 'all' | 'shop';

/** 平台化后的布局行（layout / widgets 已从 JSON 字符串解析） */
type LayoutRow = {
  id: string;
  shopId: string;
  userId: string | null;
  dashboardType: string;
  name: string;
  isDefault: boolean;
  isTemplate: boolean;
  layout: LayoutConfig | null;
  widgets: LayoutWidget[];
  createdAt: Date;
  updatedAt: Date;
};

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
  ): Promise<LayoutRow | null> {
    const wanted: LayoutScope = scope === 'all' ? 'all' : 'shop';
    const globalAnchorId = await this.resolveAnchorShopId(null);
    let anchorShopId = shopId || (await this.resolveAnchorShopId(projectId));

    let layouts = await this.readScoped(anchorShopId, globalAnchorId, dashboardType, userId, wanted, projectId);

    // 老版本前端会把「店铺列表第一家店」当归属传上来。那种店铺上不会有看板布局，
    // 若浏览器还缓存着旧脚本，这里就会读到空 → 回落成默认卡片。改按锚点再读一次。
    if (!layouts.length && shopId && shopId !== globalAnchorId) {
      const resolved = await this.resolveAnchorShopId(projectId);
      if (resolved !== anchorShopId) {
        anchorShopId = resolved;
        layouts = await this.readScoped(anchorShopId, globalAnchorId, dashboardType, userId, wanted, projectId);
      }
    }

    // 锚点换了地方（历史布局还挂在当初的承载店铺上）：把兼容的历史布局整批搬过来。
    // 只在「本账号自己还没有布局」时搬，搬完就没有候选了，重复执行是幂等的。
    if (!this.hasPersonalLayout(layouts, userId)) {
      const moved = await this.adoptLegacyLayouts(anchorShopId, globalAnchorId, dashboardType, userId, wanted, projectId);
      if (moved > 0) {
        layouts = await this.readScoped(anchorShopId, globalAnchorId, dashboardType, userId, wanted, projectId);
      }
    }

    return this.pickEffective(layouts, userId, await this.isAdminTemplateEnabled());
  }

  /**
   * 取某个作用域下的候选布局。
   *
   * 显式标了作用域的排在前面；没标作用域的老数据排后面 ——
   * 升级前的版本保存布局时根本不写 scope（layout 字段甚至是空的），
   * 这类行如果直接按「不等于 all 就算单店铺」过滤掉，用户的看板就会回落成默认卡片，
   * 这正是「回传之后看板设置像被重置了」的另一半原因。
   */
  private async readScoped(
    anchorShopId: string,
    globalAnchorId: string,
    dashboardType: string,
    userId: string | undefined,
    wanted: LayoutScope,
    projectId?: string | null,
  ): Promise<LayoutRow[]> {
    const rows = await this.listLayouts(anchorShopId, dashboardType, userId);
    let picked = this.orderByScope(rows.filter((row) => this.hasWidgets(row)), wanted, projectId);
    if (!picked.length) picked = this.orderByScope(rows, wanted, projectId);
    if (picked.length || wanted === 'all' || anchorShopId === globalAnchorId) return picked;
    // 项目看板还没有自己的布局：沿用挂在全局锚点上的历史布局
    //（升级前两个视图读的是同一份，列表第一家店当锚点时它们就是共用的）
    const legacy = await this.listLayouts(globalAnchorId, dashboardType, userId);
    picked = this.orderByScope(legacy.filter((row) => this.hasWidgets(row)), wanted, projectId);
    return picked.length ? picked : this.orderByScope(legacy, wanted, projectId);
  }

  /**
   * 作用域优先级：显式标了本作用域的优先；一份都没有时，才退回「没标作用域」的老数据。
   * 老数据（layout 字段为空）在升级前是全局、项目两个视图共用的，只能当后备，不能反客为主。
   */
  private orderByScope(rows: LayoutRow[], wanted: LayoutScope, projectId?: string | null): LayoutRow[] {
    const explicit = rows.filter((row) => {
      const scope = this.scopeOf(row.layout);
      if (wanted === 'all') return scope === 'all';
      return scope === 'shop' && this.projectOf(row.layout) === (projectId ?? null);
    });
    if (explicit.length) return explicit;
    return rows.filter((row) => this.scopeOf(row.layout) === null);
  }

  private hasWidgets(row: LayoutRow) {
    return Array.isArray(row.widgets) && row.widgets.length > 0;
  }

  /**
   * 判断布局属于哪个作用域。
   *
   * null = 老数据，没写 scope 也没写 projectId，认不出是全局还是项目看板。
   * 这类行在全局看板下按全局用（历史版本默认就是全局），在项目看板下只作后备。
   */
  private scopeOf(layout: LayoutConfig | null | undefined): LayoutScope | null {
    if (!layout) return null;
    if (typeof layout.projectId === 'string' && layout.projectId) return 'shop';
    if (layout.scope === 'all') return 'all';
    if (layout.scope === 'shop') return 'shop';
    return null;
  }

  private projectOf(layout: LayoutConfig | null | undefined): string | null {
    return layout && typeof layout.projectId === 'string' && layout.projectId ? layout.projectId : null;
  }

  private hasPersonalLayout(rows: LayoutRow[], userId?: string) {
    return !!userId && rows.some((row) => row.userId === userId && !row.isTemplate);
  }

  /**
   * 从候选里挑实际生效的那一份。
   *
   * 有组件的优先：0 组件的布局在页面上等于「还没配过」，会回落成默认卡片。
   * 线上就有这样一行（11-05 保存时清空了组件），不把它排后面就会顶掉用户真正的看板。
   */
  private pickEffective(rows: LayoutRow[], userId: string | undefined, templateEnabled: boolean): LayoutRow | null {
    const pick = (pool: LayoutRow[]) => {
      // 本账号保存过的默认布局优先，保证「每个账号的个性化互不影响」
      const personal = pool.find((item) => userId && item.userId === userId && item.isDefault && !item.isTemplate);
      if (personal) return personal;
      const templates = pool.filter((item) => item.isTemplate && item.isDefault);
      const globalDefault = pool.find((item) => item.userId === null && item.isDefault && !item.isTemplate);
      // 管理员下发开关关闭时忽略模板，回落到最近调整过的那份
      if (!templateEnabled) {
        return globalDefault ?? this.pickLatest(pool.filter((item) => !item.isTemplate)) ?? null;
      }
      return templates[0] ?? globalDefault ?? null;
    };
    const filled = rows.filter((item) => Array.isArray(item.widgets) && item.widgets.length > 0);
    return pick(filled) ?? pick(rows);
  }

  /** 最近调整过的那份（历史实现按 createdAt 取最早，等于永远回落到最旧的一份） */
  private pickLatest<T extends { updatedAt?: Date | null; createdAt?: Date | null }>(items: T[]): T | undefined {
    const ts = (item: T) =>
      (item.updatedAt ? new Date(item.updatedAt).getTime() : 0)
      || (item.createdAt ? new Date(item.createdAt).getTime() : 0);
    return items.slice().sort((a, b) => ts(b) - ts(a))[0];
  }

  /**
   * 把挂在旧承载店铺上的布局搬到看板锚点。
   *
   * 收编 = 改 shopId，不复制，避免同一份布局被多个锚点反复认领。
   *   - 全局看板：搬 scope=all 的，以及认不出作用域的老数据（历史版本只有全局看板）
   *   - 项目看板：只搬明确写了同一个 projectId 的，认不出的不搬（宁缺勿错）
   * 返回搬动的行数，0 表示没有可搬的。
   */
  private async adoptLegacyLayouts(
    anchorShopId: string,
    globalAnchorId: string,
    dashboardType: string,
    userId: string | undefined,
    wanted: LayoutScope,
    projectId?: string | null,
  ): Promise<number> {
    // 全局锚点上的老布局是项目看板的后备来源，不要再搬走
    const ownedByAnchor = Array.from(new Set([anchorShopId, globalAnchorId]));
    const rows = await this.prisma.biDashboardLayout.findMany({
      where: {
        dashboardType,
        shopId: { notIn: ownedByAnchor },
        ...(userId ? { OR: [{ userId: null }, { userId }] } : { userId: null }),
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!rows.length) return 0;

    const ids: string[] = [];
    for (const row of rows) {
      const cfg = fromJsonString<LayoutConfig | null>(row.layout, null);
      const rowScope = this.scopeOf(cfg);
      if (wanted === 'all') {
        if (rowScope === 'shop') continue;
      } else {
        if (rowScope !== 'shop' || this.projectOf(cfg) !== (projectId ?? null)) continue;
      }
      ids.push(row.id);
    }
    if (!ids.length) return 0;

    await this.prisma.biDashboardLayout.updateMany({
      where: { id: { in: ids } },
      data: { shopId: anchorShopId },
    });
    return ids.length;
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
    // 前端只传 projectId：店铺锚点由后端解析，避免页面把「列表第一家店」当成看板归属。
    // 老版本前端还会传 shopId，但传的是数据里的承载店铺，布局存上去就再也读不到了，
    // 所以只有「确实是锚点店铺」时才认这个 id。
    const requestedShop = dto.shopId
      ? await this.prisma.biShop.findUnique({
        where: { id: dto.shopId },
        select: { id: true, shopKey: true },
      })
      : null;
    const shopId = requestedShop && requestedShop.shopKey.startsWith(BI_LAYOUT_ANCHOR_PREFIX)
      ? requestedShop.id
      : await this.resolveAnchorShopId(dto.projectId);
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
  }): LayoutRow {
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
