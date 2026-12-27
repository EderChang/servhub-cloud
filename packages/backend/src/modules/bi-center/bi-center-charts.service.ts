import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Workbook } from 'exceljs';
import dayjs from 'dayjs';
import { PrismaService } from '../../prisma/prisma.service';
import { BiCenterQueryService } from './bi-center-query.service';
import { parseJson, toJson, uniqueName } from './bi-center.util';
import {
  AGGREGATIONS,
  Aggregation,
  CHART_TYPES,
  ChartConfig,
  ChartType,
  MAX_DETAIL_LIMIT,
  MAX_QUERY_LIMIT,
  QueryInput,
} from './bi-center.types';

@Injectable()
export class BiCenterChartsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: BiCenterQueryService,
  ) {}

  private assertChartType(chartType: any): ChartType {
    if (!CHART_TYPES.includes(chartType)) {
      throw new BadRequestException(`不支持的图表类型：${String(chartType)}`);
    }
    return chartType as ChartType;
  }

  private async loadTableAndFields(tableId: string) {
    const table = await this.prisma.biTable.findUnique({ where: { id: tableId } });
    if (!table) throw new BadRequestException('数据集不存在或已被删除');
    const fields = await this.prisma.biTableField.findMany({
      where: { tableId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return { table, fields };
  }

  /** 根据图表类型与数据集字段生成默认配置 */
  buildDefaultQuery(chartType: ChartType, fields: Array<{ name: string; role: string; dataType: string; visible: boolean }>): QueryInput {
    const visible = fields.filter((field) => field.visible);
    const dimensions = visible.filter((field) => field.role === 'dimension');
    const measures = visible.filter((field) => field.role === 'measure');
    const firstDim = dimensions[0]?.name;
    const firstMeasure = measures[0]?.name;
    const dim = (field: string | undefined) => (field ? [{ field }] : []);
    const meas = (list: Array<string | undefined>) =>
      list.filter(Boolean).map((field) => ({ field: field as string, agg: 'sum' as Aggregation }));

    switch (chartType) {
      case 'indicator':
      case 'gauge':
        return {
          tableId: '',
          dimensions: [],
          measures: meas(measures.slice(0, 3).map((f) => f.name)),
        };
      case 'table':
      case 'gallery':
        return {
          tableId: '',
          dimensions: visible.slice(0, 6).map((field) => ({ field: field.name })),
          measures: [],
        };
      case 'nps': {
        const scoreMeasureField = firstMeasure ?? dimensions[0]?.name ?? '';
        return {
          tableId: '',
          dimensions: dim(firstDim),
          measures: scoreMeasureField
            ? [{ field: scoreMeasureField, agg: (firstMeasure ? 'sum' : 'count') as Aggregation }]
            : [],
        };
      }
      case 'calendar': {
        const firstDate = dimensions.find((field) => field.dataType === 'date') ?? dimensions[0];
        return {
          tableId: '',
          dimensions: firstDate ? [{ field: firstDate.name, granularity: 'day' }] : [],
          measures: meas([firstMeasure]),
        };
      }
      case 'gantt': {
        const dateDims = dimensions.filter((field) => field.dataType === 'date');
        const ordinary = dimensions.filter((field) => field.dataType !== 'date');
        const picked = [...dateDims.slice(0, 2), ...ordinary].slice(0, 3);
        const ordered = ordinary[0] && dateDims.length >= 2
          ? [ordinary[0], dateDims[0], dateDims[1]]
          : picked;
        return {
          tableId: '',
          dimensions: ordered.map((field) => ({ field: field.name })),
          measures: [],
        };
      }
      case 'kanban':
        return {
          tableId: '',
          dimensions: dimensions.slice(0, 3).map((field) => ({ field: field.name })),
          measures: meas(measures.slice(0, 2).map((f) => f.name)),
        };
      case 'pivot':
        return {
          tableId: '',
          dimensions: dim(dimensions[0]?.name).concat(dim(dimensions[1]?.name)),
          measures: meas([firstMeasure]),
        };
      case 'pie':
      case 'ring':
      case 'rose':
      case 'funnel':
      case 'radar':
      case 'wordCloud':
      case 'ranking':
      case 'progress':
        return { tableId: '', dimensions: dim(firstDim), measures: meas([firstMeasure]) };
      case 'scatter':
        return { tableId: '', dimensions: dim(firstDim), measures: meas([firstMeasure, measures[1]?.name]).slice(0, 2) };
      default:
        return { tableId: '', dimensions: dim(firstDim), measures: meas([firstMeasure]) };
    }
  }

  private normalizeConfig(tableId: string, chartType: ChartType, rawConfig: any): ChartConfig {
    const raw = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
    const rawQuery = raw.query && typeof raw.query === 'object' ? raw.query : {};
    const nextQuery: QueryInput = {
      tableId,
      dimensions: Array.isArray(rawQuery.dimensions)
        ? rawQuery.dimensions
          .filter((dim: any) => dim && typeof dim.field === 'string')
          .map((dim: any) => ({
            field: dim.field,
            ...(dim.granularity && dim.granularity !== 'none' ? { granularity: dim.granularity } : {}),
          }))
        : [],
      measures: Array.isArray(rawQuery.measures)
        ? rawQuery.measures
          .filter((measure: any) => measure && typeof measure === 'object' && (
            (typeof measure.formula === 'string' && measure.formula.trim() !== '')
            || typeof measure.field === 'string'
          ))
          .map((measure: any) => {
            const formula = typeof measure.formula === 'string' ? measure.formula.trim() : '';
            if (formula) {
              // 组合计算（公式指标）：保留公式、展示名、格式与稳定 key
              const label = String(measure.label ?? '').trim().slice(0, 60);
              const format = ['percent', 'currency', 'integer', 'decimal1', 'decimal2'].includes(measure.format)
                ? measure.format
                : null;
              const key = typeof measure.key === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(measure.key)
                ? measure.key
                : undefined;
              return {
                field: '',
                agg: 'sum' as Aggregation,
                formula,
                ...(label ? { label } : {}),
                format,
                ...(key ? { key } : {}),
              };
            }
            if (!AGGREGATIONS.includes(measure.agg)) {
              throw new BadRequestException(`不支持的聚合方式：${String(measure.agg)}`);
            }
            return { field: measure.field, agg: measure.agg as Aggregation };
          })
        : [],
      ...(rawQuery.filters ? { filters: rawQuery.filters } : {}),
      ...(Array.isArray(rawQuery.sort) ? { sort: rawQuery.sort } : {}),
      ...(rawQuery.limit !== undefined && rawQuery.limit !== null ? { limit: Number(rawQuery.limit) || undefined } : {}),
      ...(chartType === 'table' || chartType === 'gallery' ? { detail: true } : {}),
    };
    const style = raw.style && typeof raw.style === 'object' && !Array.isArray(raw.style) ? raw.style : {};
    return { query: nextQuery, style };
  }

  private async validateConfig(tableId: string, chartType: ChartType, config: ChartConfig) {
    const { table, fields } = await this.loadTableAndFields(tableId);
    this.queryService.validateQuery(table, fields, config.query);
    if (config.query.limit !== undefined) {
      if (!Number.isFinite(config.query.limit) || config.query.limit <= 0) {
        throw new BadRequestException('数据条数上限必须是正整数');
      }
      const maxLimit = chartType === 'table' || chartType === 'gallery' ? MAX_DETAIL_LIMIT : MAX_QUERY_LIMIT;
      config.query.limit = Math.min(Math.floor(config.query.limit), maxLimit);
    }
    // 明细类视图强制明细模式；其他类型不允许明细模式
    if (chartType === 'table' || chartType === 'gallery') config.query.detail = true;
    else delete config.query.detail;
  }

  private chartSummary(chart: any, tableName?: string) {
    const config = parseJson<ChartConfig>(chart.config, { query: { tableId: chart.tableId }, style: {} });
    return {
      id: chart.id,
      name: chart.name,
      description: chart.description ?? '',
      chartType: chart.chartType,
      tableId: chart.tableId,
      tableName: tableName ?? chart.table?.name ?? '',
      dimensionCount: config.query?.dimensions?.length ?? 0,
      measureCount: config.query?.measures?.length ?? 0,
      createdAt: chart.createdAt,
      updatedAt: chart.updatedAt,
    };
  }

  async list(search?: string, tableId?: string) {
    const keyword = String(search ?? '').trim();
    const charts = await this.prisma.biChart.findMany({
      where: {
        ...(keyword ? { name: { contains: keyword } } : {}),
        ...(tableId ? { tableId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      include: { table: { select: { name: true } } },
    });
    return charts.map((chart) => this.chartSummary(chart));
  }

  async get(id: string) {
    const chart = await this.prisma.biChart.findUnique({ where: { id } });
    if (!chart) throw new NotFoundException('图表不存在或已被删除');
    const { table, fields } = await this.loadTableAndFields(chart.tableId);
    const config = parseJson<ChartConfig>(chart.config, { query: { tableId: chart.tableId }, style: {} });
    return {
      ...this.chartSummary(chart, table.name),
      config,
      table: {
        id: table.id,
        name: table.name,
        rowCount: table.rowCount,
        fields: fields.map((field) => ({
          id: field.id,
          name: field.name,
          displayName: field.displayName,
          dataType: field.dataType,
          role: field.role,
          isCalculated: field.isCalculated,
          visible: field.visible,
          format: field.format,
        })),
      },
    };
  }

  async create(
    dto: { name?: string; description?: string; tableId?: string; chartType?: string; config?: any },
    userId?: string,
  ) {
    const name = String(dto.name ?? '').trim();
    if (!name) throw new BadRequestException('请填写图表名称');
    if (name.length > 80) throw new BadRequestException('图表名称不能超过 80 个字符');
    const tableId = String(dto.tableId ?? '').trim();
    if (!tableId) throw new BadRequestException('请选择数据集');
    const chartType = this.assertChartType(dto.chartType ?? 'bar');
    const { table, fields } = await this.loadTableAndFields(tableId);
    const rawConfig = dto.config ?? {
      query: this.buildDefaultQuery(chartType, fields as any),
      style: {},
    };
    const config = this.normalizeConfig(tableId, chartType, rawConfig);
    await this.validateConfig(tableId, chartType, config);
    const created = await this.prisma.biChart.create({
      data: {
        name,
        description: String(dto.description ?? '').trim() || null,
        tableId,
        chartType,
        config: toJson(config),
        createdById: userId ?? null,
      },
    });
    return { ...this.chartSummary({ ...created, table }), config };
  }

  async update(
    id: string,
    dto: { name?: string; description?: string; chartType?: string; config?: any },
  ) {
    const existing = await this.prisma.biChart.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('图表不存在或已被删除');
    let name = existing.name;
    if (dto.name !== undefined) {
      const nextName = String(dto.name).trim();
      if (!nextName) throw new BadRequestException('请填写图表名称');
      if (nextName.length > 80) throw new BadRequestException('图表名称不能超过 80 个字符');
      name = nextName;
    }
    const chartType = dto.chartType !== undefined
      ? this.assertChartType(dto.chartType)
      : this.assertChartType(existing.chartType);
    const currentConfig = parseJson<ChartConfig>(existing.config, { query: { tableId: existing.tableId }, style: {} });
    const mergedConfig = dto.config !== undefined
      ? dto.config
      : { ...currentConfig, query: { ...currentConfig.query, tableId: existing.tableId } };
    const config = this.normalizeConfig(existing.tableId, chartType, mergedConfig);
    await this.validateConfig(existing.tableId, chartType, config);
    const updated = await this.prisma.biChart.update({
      where: { id },
      data: {
        name,
        description: dto.description !== undefined ? (String(dto.description).trim() || null) : existing.description,
        chartType,
        config: toJson(config),
      },
      include: { table: { select: { name: true } } },
    });
    return { ...this.chartSummary(updated), config };
  }

  async remove(id: string) {
    const existing = await this.prisma.biChart.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('图表不存在或已被删除');
    await this.prisma.biChart.delete({ where: { id } });
    return { success: true };
  }

  async duplicate(id: string, userId?: string) {
    const existing = await this.prisma.biChart.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('图表不存在或已被删除');
    const siblings = await this.prisma.biChart.findMany({ where: { tableId: existing.tableId }, select: { name: true } });
    const name = uniqueName(`${existing.name} 副本`, siblings.map((item) => item.name));
    const created = await this.prisma.biChart.create({
      data: {
        name,
        description: existing.description,
        tableId: existing.tableId,
        chartType: existing.chartType,
        config: existing.config,
        createdById: userId ?? null,
      },
      include: { table: { select: { name: true } } },
    });
    return this.chartSummary(created);
  }

  async getData(id: string) {
    const chart = await this.prisma.biChart.findUnique({ where: { id } });
    if (!chart) throw new NotFoundException('图表不存在或已被删除');
    const config = parseJson<ChartConfig>(chart.config, { query: { tableId: chart.tableId }, style: {} });
    const query: QueryInput = { ...config.query, tableId: chart.tableId };
    const result = await this.queryService.runQuery(query);
    return { chartId: chart.id, chartType: chart.chartType, style: config.style ?? {}, result };
  }

  async exportXlsx(id: string) {
    const chart = await this.prisma.biChart.findUnique({ where: { id } });
    if (!chart) throw new NotFoundException('图表不存在或已被删除');
    const config = parseJson<ChartConfig>(chart.config, { query: { tableId: chart.tableId }, style: {} });
    const result = await this.queryService.runQuery({ ...config.query, tableId: chart.tableId });
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('图表数据');
    sheet.columns = result.columns.map((column) => ({
      header: column.label,
      key: column.key,
      width: Math.min(32, Math.max(12, column.label.length * 2 + 4)),
    }));
    sheet.getRow(1).font = { bold: true };
    for (const row of result.rows) sheet.addRow(row);
    const buffer = await workbook.xlsx.writeBuffer();
    const safeName = chart.name.replace(/[\\/:*?"<>|]/g, '_');
    return {
      filename: `${safeName}_${dayjs().format('YYYYMMDD_HHmm')}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: Buffer.from(buffer as ArrayBuffer),
    };
  }
}
