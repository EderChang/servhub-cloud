import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import dayjs from 'dayjs';
import { PrismaService } from '../../prisma/prisma.service';
import { BiCenterBoardsService } from './bi-center-boards.service';
import { BiCenterChartsService } from './bi-center-charts.service';
import { BiCenterTablesService } from './bi-center-tables.service';
import { normalizeRecords } from './bi-center.ingest';
import { uniqueName } from './bi-center.util';
import { BoardContent, BoardWidget, ChartConfig } from './bi-center.types';

export const DEMO_TABLE_NAME = '示例数据 · 门店销售';

export const BI_TEMPLATES = [
  {
    key: 'sales-dashboard',
    name: '销售运营看板',
    description: '趋势 + 渠道占比 + 地区排行 + 品类渠道透视 + 核心指标的标准运营看板',
    kind: 'dashboard',
    width: 1440,
    height: 900,
    theme: 'classic',
    tags: ['销售分析', '运营周报'],
  },
  {
    key: 'commerce-screen',
    name: '电商实时大屏',
    description: '深色科技风数据大屏：核心指标总览 + 销售趋势 + 渠道占比 + 地区排行 + 客单价仪表盘',
    kind: 'screen',
    width: 1920,
    height: 1080,
    theme: 'tech',
    tags: ['数据大屏', '经营监控'],
  },
] as const;

/** 生成确定性的示例门店销售数据（近 120 天 × 4 渠道 × 3 地区） */
function buildDemoRows() {
  const channels = ['天猫', '京东', '抖音', '线下门店'];
  const regions = ['华东', '华北', '华南'];
  const categories = ['家用电器', '数码配件', '生活家居', '个护美妆'];
  const rows: Array<Record<string, any>> = [];
  const today = dayjs().startOf('day');
  let seed = 20261224;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let offset = 119; offset >= 0; offset -= 1) {
    const date = today.subtract(offset, 'day');
    const dateStr = date.format('YYYY-MM-DD');
    const weekendBoost = [0, 6].includes(date.day()) ? 1.22 : 1;
    const monthBoost = [10, 11, 0].includes(date.month()) ? 1.15 : 1;
    channels.forEach((channel, ci) => {
      regions.forEach((region, ri) => {
        const category = categories[(ci + ri * 2 + date.date()) % categories.length];
        const baseOrders = (26 + ci * 9 + ri * 5 + (date.date() % 7) * 2) * weekendBoost * monthBoost;
        const orders = Math.max(3, Math.round(baseOrders * (0.8 + random() * 0.45)));
        const unitPrice = 168 + ci * 26 + ri * 18 + (date.month() % 5) * 9;
        const sales = Math.round(orders * unitPrice * (0.9 + random() * 0.2));
        const visitors = Math.round(orders * (11 + ri * 2.5 + random() * 3));
        rows.push({
          日期: dateStr,
          渠道: channel,
          地区: region,
          品类: category,
          销售额: sales,
          订单数: orders,
          访客数: visitors,
        });
      });
    });
  }
  return rows;
}

@Injectable()
export class BiCenterWorkbenchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tablesService: BiCenterTablesService,
    private readonly chartsService: BiCenterChartsService,
    private readonly boardsService: BiCenterBoardsService,
  ) {}

  // ── 示例模板：按 DataEase「模板中心」思路提供可一键套用的看板 ──────

  listTemplates() {
    return BI_TEMPLATES.map((item) => ({ ...item, tags: [...item.tags] }));
  }

  /**
   * 幂等地准备示例数据：数据集 → 计算字段 → 示例图表 → 已发布示例看板/大屏。
   * 用于模板套用与工作台「载入示例」。
   */
  async ensureDemoSeed(userId?: string) {
    let table = await this.prisma.biTable.findFirst({ where: { sourceType: 'demo' } });
    if (!table) {
      const rawRows = buildDemoRows();
      const { fields, records } = normalizeRecords(rawRows);
      const created = await this.tablesService.persistTable({
        name: DEMO_TABLE_NAME,
        description: '系统内置示例数据：近 120 天各渠道/地区/品类的销售额、订单数与访客数',
        sourceType: 'demo',
        sourceConfig: { demo: true },
        fields,
        records,
        userId,
      });
      table = await this.prisma.biTable.findUnique({ where: { id: created.id } });
      if (!table) throw new BadRequestException('示例数据创建失败');
      await this.ensureDemoCalcFields(table.id);
    } else {
      await this.ensureDemoCalcFields(table.id);
    }
    const tableId = table.id;
    const allFields = await this.prisma.biTableField.findMany({
      where: { tableId },
      orderBy: { sortOrder: 'asc' },
    });
    const fieldNameByDisplay = (displayName: string) =>
      allFields.find((field) => field.displayName === displayName)?.name;
    const unitPriceField = fieldNameByDisplay('客单价') ?? '销售额';
    const conversionField = fieldNameByDisplay('转化率') ?? '订单数';

    const chartDefs: Array<{
      name: string;
      chartType: string;
      query: ChartConfig['query'];
      style: Record<string, any>;
    }> = [
      {
        name: '销售额趋势',
        chartType: 'line',
        query: {
          tableId,
          dimensions: [{ field: '日期', granularity: 'month' }],
          measures: [{ field: '销售额', agg: 'sum' }],
          // 时间趋势图按月份升序，避免默认「指标降序」导致 X 轴月份乱序
          sort: [{ field: 'd_日期__month', order: 'asc' }],
        },
        style: { smooth: true, showLabel: false, showLegend: false },
      },
      {
        name: '渠道销售占比',
        chartType: 'ring',
        query: {
          tableId,
          dimensions: [{ field: '渠道' }],
          measures: [{ field: '销售额', agg: 'sum' }],
        },
        style: { showLegend: true, showLabel: true, legendPosition: 'bottom' },
      },
      {
        name: '地区销售额排行',
        chartType: 'bar-horizontal',
        query: {
          tableId,
          dimensions: [{ field: '地区' }],
          measures: [{ field: '销售额', agg: 'sum' }],
        },
        style: { showLabel: true, showLegend: false },
      },
      {
        name: '品类渠道销售透视',
        chartType: 'pivot',
        query: {
          tableId,
          dimensions: [{ field: '品类' }, { field: '渠道' }],
          measures: [{ field: '销售额', agg: 'sum' }],
        },
        style: {},
      },
      {
        name: '核心指标总览',
        chartType: 'indicator',
        query: {
          tableId,
          dimensions: [],
          measures: [
            { field: '销售额', agg: 'sum' },
            { field: '订单数', agg: 'sum' },
            { field: '访客数', agg: 'sum' },
          ],
        },
        style: { showLabel: true },
      },
      {
        name: '平均客单价',
        chartType: 'gauge',
        query: {
          tableId,
          dimensions: [],
          measures: [{ field: unitPriceField, agg: 'avg' }],
        },
        style: { max: 400, unit: '元' },
      },
      {
        name: '订单转化率',
        chartType: 'indicator',
        query: {
          tableId,
          dimensions: [],
          measures: [{ field: conversionField, agg: 'avg' }],
        },
        style: { showLabel: true },
      },
    ];

    const charts: Array<{ id: string; name: string; chartType: string; query: any; style: any }> = [];
    for (const def of chartDefs) {
      let chart = await this.prisma.biChart.findFirst({ where: { tableId, name: def.name } });
      if (!chart) {
        const created = await this.chartsService.create(
          { name: def.name, tableId, chartType: def.chartType, config: { query: def.query, style: def.style } },
          userId,
        );
        charts.push({ id: created.id, name: def.name, chartType: def.chartType, query: def.query, style: def.style });
      } else {
        charts.push({
          id: chart.id,
          name: chart.name,
          chartType: chart.chartType,
          query: def.query,
          style: parseStyle(chart.config, def.style),
        });
      }
    }
    const chartByName = new Map(charts.map((chart) => [chart.name, chart]));

    const widget = (
      id: string,
      chartName: string,
      x: number,
      y: number,
      w: number,
      h: number,
      overrides: Partial<BoardWidget> = {},
    ): BoardWidget => {
      const chart = chartByName.get(chartName);
      if (!chart) throw new BadRequestException(`示例图表缺失：${chartName}`);
      return {
        id,
        chartId: chart.id,
        name: chart.name,
        chartType: chart.chartType,
        query: chart.query,
        style: chart.style,
        showTitle: true,
        x,
        y,
        w,
        h,
        ...overrides,
      };
    };

    const dashboardContent: BoardContent = {
      widgets: [
        widget('w_kpi', '核心指标总览', 24, 24, 1392, 132),
        widget('w_trend', '销售额趋势', 24, 172, 880, 324),
        widget('w_channel', '渠道销售占比', 920, 172, 496, 324),
        widget('w_region', '地区销售额排行', 24, 512, 680, 364),
        widget('w_pivot', '品类渠道销售透视', 720, 512, 696, 364),
      ],
    };
    const screenContent: BoardContent = {
      widgets: [
        widget('w_kpi', '核心指标总览', 40, 36, 1840, 150),
        widget('w_trend', '销售额趋势', 40, 204, 1180, 390),
        widget('w_channel', '渠道销售占比', 1240, 204, 640, 390),
        widget('w_region', '地区销售额排行', 40, 612, 600, 432),
        widget('w_gauge', '平均客单价', 660, 612, 600, 432),
        widget('w_pivot', '品类渠道销售透视', 1280, 612, 600, 432),
      ],
    };

    const ensureBoard = async (name: string, kind: 'dashboard' | 'screen', content: BoardContent) => {
      let board = await this.prisma.biBoard.findFirst({ where: { name, kind } });
      let createdNow = false;
      if (!board) {
        const created = await this.boardsService.create(
          kind === 'screen'
            ? { name, kind, width: 1920, height: 1080, theme: 'tech', description: '深色科技风经营大屏（示例模板）' }
            : { name, kind, width: 1440, height: 900, theme: 'classic', description: '销售运营综合分析看板（示例模板）' },
          userId,
        );
        board = await this.prisma.biBoard.findUnique({ where: { id: created.id } });
        createdNow = true;
      }
      if (!board) throw new BadRequestException('示例看板创建失败');
      // 仅新建时写入示例布局；已存在的示例看板保留用户后续编辑
      if (createdNow) {
        await this.boardsService.update(board.id, { content });
        await this.boardsService.publish(board.id);
      } else if (!board.publishedAt) {
        await this.boardsService.publish(board.id);
      }
      return board.id;
    };

    const dashboardId = await ensureBoard('销售运营看板', 'dashboard', dashboardContent);
    const screenId = await ensureBoard('电商实时大屏', 'screen', screenContent);

    return {
      tableId,
      chartIds: charts.map((chart) => chart.id),
      dashboardId,
      screenId,
    };
  }

  private async ensureDemoCalcFields(tableId: string) {
    const fields = await this.prisma.biTableField.findMany({ where: { tableId } });
    const hasDisplay = (displayName: string) => fields.some((field) => field.displayName === displayName);
    if (!hasDisplay('客单价')) {
      await this.tablesService.addCalculatedField(tableId, {
        displayName: '客单价',
        expression: '销售额 / 订单数',
        dataType: 'number',
        role: 'measure',
        format: 'currency',
      });
    }
    if (!hasDisplay('转化率')) {
      await this.tablesService.addCalculatedField(tableId, {
        displayName: '转化率',
        expression: '订单数 / 访客数',
        dataType: 'number',
        role: 'measure',
        format: 'percent',
      });
    }
  }

  async applyTemplate(key: string, userId?: string) {
    const template = BI_TEMPLATES.find((item) => item.key === key);
    if (!template) throw new NotFoundException('模板不存在');
    const seed = await this.ensureDemoSeed(userId);
    const seedBoardId = template.kind === 'screen' ? seed.screenId : seed.dashboardId;
    const seedBoard = await this.boardsService.get(seedBoardId);
    const names = (await this.prisma.biBoard.findMany({ where: { kind: template.kind }, select: { name: true } }))
      .map((item) => item.name);
    const name = uniqueName(`${template.name} 副本`, names);
    const created = await this.boardsService.create(
      {
        name,
        description: template.description,
        kind: template.kind,
        width: template.width,
        height: template.height,
        theme: template.theme,
      },
      userId,
    );
    await this.boardsService.update(created.id, { content: seedBoard.content });
    return { boardId: created.id, tableId: seed.tableId };
  }

  // ── 工作台：统计、最近使用、收藏 ─────────────────────────────────

  private async resolveVisits(visits: Array<{ id: string; resourceType: string; resourceId: string; favorite: boolean; visitedAt: Date }>) {
    const idsByType = new Map<string, string[]>();
    for (const visit of visits) {
      const list = idsByType.get(visit.resourceType) ?? [];
      list.push(visit.resourceId);
      idsByType.set(visit.resourceType, list);
    }
    const [tables, charts, boards, connectors] = await Promise.all([
      idsByType.get('table')?.length
        ? this.prisma.biTable.findMany({ where: { id: { in: idsByType.get('table')! } }, select: { id: true, name: true, rowCount: true, sourceType: true } })
        : Promise.resolve([]),
      idsByType.get('chart')?.length
        ? this.prisma.biChart.findMany({ where: { id: { in: idsByType.get('chart')! } }, select: { id: true, name: true, chartType: true, tableId: true } })
        : Promise.resolve([]),
      idsByType.get('board')?.length
        ? this.prisma.biBoard.findMany({ where: { id: { in: idsByType.get('board')! } }, select: { id: true, name: true, kind: true, width: true, height: true, publishedAt: true } })
        : Promise.resolve([]),
      idsByType.get('connector')?.length
        ? this.prisma.biConnector.findMany({ where: { id: { in: idsByType.get('connector')! } }, select: { id: true, name: true, type: true } })
        : Promise.resolve([]),
    ]);
    const meta = new Map<string, { name: string; subtitle: string; exists: boolean }>();
    for (const item of tables) {
      meta.set(`table:${item.id}`, { name: item.name, subtitle: `${item.rowCount} 条数据`, exists: true });
    }
    for (const item of charts) {
      meta.set(`chart:${item.id}`, { name: item.name, subtitle: `图表 · ${item.chartType}`, exists: true });
    }
    for (const item of boards) {
      meta.set(`board:${item.id}`, {
        name: item.name,
        subtitle: item.kind === 'screen' ? '数据大屏' : '仪表板',
        exists: true,
      });
    }
    for (const item of connectors) {
      meta.set(`connector:${item.id}`, { name: item.name, subtitle: `数据源 · ${item.type}`, exists: true });
    }
    return visits
      .map((visit) => {
        const info = meta.get(`${visit.resourceType}:${visit.resourceId}`);
        return {
          id: visit.id,
          resourceType: visit.resourceType,
          resourceId: visit.resourceId,
          favorite: visit.favorite,
          visitedAt: visit.visitedAt,
          name: info?.name ?? '（已删除）',
          subtitle: info?.subtitle ?? '',
          exists: Boolean(info),
        };
      })
      .filter((item) => item.exists);
  }

  async overview(userId: string) {
    const [connectors, tables, charts, boards, screens, shares] = await Promise.all([
      this.prisma.biConnector.count(),
      this.prisma.biTable.count(),
      this.prisma.biChart.count(),
      this.prisma.biBoard.count({ where: { kind: 'dashboard' } }),
      this.prisma.biBoard.count({ where: { kind: 'screen' } }),
      this.prisma.biShare.count(),
    ]);
    const visits = await this.prisma.biResourceVisit.findMany({
      where: { userId },
      orderBy: { visitedAt: 'desc' },
      take: 40,
    });
    const resolved = await this.resolveVisits(visits);
    const hasDemo = tables > 0
      ? (await this.prisma.biTable.count({ where: { sourceType: 'demo' } })) > 0
      : false;

    // 最近更新的资源（即使未访问过也能快速进入）
    const [recentBoards, recentCharts] = await Promise.all([
      this.prisma.biBoard.findMany({ orderBy: { updatedAt: 'desc' }, take: 4, select: { id: true, name: true, kind: true, updatedAt: true, publishedAt: true } }),
      this.prisma.biChart.findMany({ orderBy: { updatedAt: 'desc' }, take: 4, select: { id: true, name: true, chartType: true, updatedAt: true } }),
    ]);

    return {
      counts: { connectors, tables, charts, boards, screens, shares },
      recent: resolved.filter((item) => !item.favorite).slice(0, 8),
      favorites: resolved.filter((item) => item.favorite).slice(0, 12),
      recentBoards,
      recentCharts,
      hasDemo,
    };
  }

  async touchVisit(
    userId: string,
    dto: { resourceType?: string; resourceId?: string; favorite?: boolean },
  ) {
    const resourceType = String(dto.resourceType ?? '');
    if (!['connector', 'table', 'chart', 'board'].includes(resourceType)) {
      throw new BadRequestException('资源类型不合法');
    }
    const resourceId = String(dto.resourceId ?? '').trim();
    if (!resourceId) throw new BadRequestException('缺少资源 ID');
    const exists = await this.resourceExists(resourceType, resourceId);
    if (!exists) throw new NotFoundException('资源不存在或已被删除');
    const favorite = typeof dto.favorite === 'boolean' ? dto.favorite : undefined;
    const existing = await this.prisma.biResourceVisit.findUnique({
      where: { userId_resourceType_resourceId: { userId, resourceType, resourceId } },
    });
    if (existing) {
      return this.prisma.biResourceVisit.update({
        where: { id: existing.id },
        data: { visitedAt: new Date(), ...(favorite !== undefined ? { favorite } : {}) },
      });
    }
    return this.prisma.biResourceVisit.create({
      data: { userId, resourceType, resourceId, favorite: favorite ?? false, visitedAt: new Date() },
    });
  }

  private async resourceExists(resourceType: string, resourceId: string) {
    if (resourceType === 'table') return Boolean(await this.prisma.biTable.findUnique({ where: { id: resourceId }, select: { id: true } }));
    if (resourceType === 'chart') return Boolean(await this.prisma.biChart.findUnique({ where: { id: resourceId }, select: { id: true } }));
    if (resourceType === 'board') return Boolean(await this.prisma.biBoard.findUnique({ where: { id: resourceId }, select: { id: true } }));
    if (resourceType === 'connector') return Boolean(await this.prisma.biConnector.findUnique({ where: { id: resourceId }, select: { id: true } }));
    return false;
  }
}

function parseStyle(raw: string, fallback: Record<string, any>) {
  try {
    const config = JSON.parse(raw) as ChartConfig;
    return config?.style ?? fallback;
  } catch {
    return fallback;
  }
}
