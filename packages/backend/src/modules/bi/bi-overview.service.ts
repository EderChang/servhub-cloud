import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import dayjs from 'dayjs';
import { Workbook } from 'exceljs';

import { fromJsonString } from '../../common/utils';
import { PrismaService } from '../../prisma/prisma.service';

export interface BiOverviewQuery {
  dashboardType?: string;
  shopId?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
}

interface OverviewMetricConfig {
  field: string;
  title?: string;
  color?: string;
  aliases?: string[];
  aggregation?: 'sum' | 'avg' | 'count' | 'max' | 'min';
  showInOverview?: boolean;
}

const BUILTIN_DASHBOARD_DEFINITIONS = [
  {
    key: 'operation',
    name: '运营看板',
    color: '#1677ff',
    isSystem: true,
    primaryMetric: 'gmv',
    metrics: JSON.stringify([
      { field: 'gmv', title: '总成交金额', color: '#1677ff', aliases: ['销售额', '成交金额', '支付金额', '净销售额', '下单金额'] },
      { field: 'orders', title: '成交订单', color: '#52c41a', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数', '销售量'] },
      { field: 'impressions', title: '展现量', color: '#722ed1', aliases: ['展现量', '浏览量', '商品浏览量'] },
      { field: 'clicks', title: '点击量', color: '#fa8c16', aliases: ['点击量', '访客数', '商品访客数'] },
    ]),
  },
  {
    key: 'service',
    name: '客服看板',
    color: '#52c41a',
    isSystem: true,
    primaryMetric: 'orders',
    metrics: JSON.stringify([
      { field: 'orders', title: '成交订单', color: '#52c41a', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数'] },
      { field: 'gmv', title: '总成交金额', color: '#1677ff', aliases: ['销售额', '成交金额', '支付金额', '净销售额'] },
      { field: 'conversions', title: '转化数', color: '#722ed1', aliases: ['转化数', '销售人数', '支付买家数'] },
      { field: 'clicks', title: '点击量', color: '#fa8c16', aliases: ['点击量', '访客数', '咨询人数'] },
    ]),
  },
  {
    key: 'ad',
    name: '投放看板',
    color: '#722ed1',
    isSystem: true,
    primaryMetric: 'spend',
    metrics: JSON.stringify([
      { field: 'spend', title: '总花费', color: '#722ed1', aliases: ['花费', '消耗', '推广花费', '全站推广花费'] },
      { field: 'gmv', title: '总成交金额', color: '#1677ff', aliases: ['成交金额', '销售额', '支付金额'] },
      { field: 'clicks', title: '点击量', color: '#fa8c16', aliases: ['点击量', '点击数', '访客数'] },
      { field: 'impressions', title: '展现量', color: '#52c41a', aliases: ['展现量', '曝光量', '浏览量'] },
    ]),
  },
];

@Injectable()
export class BiOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(query: BiOverviewQuery) {
    const filters = this.normalizeQuery(query);
    const datasetWhere = this.buildDatasetWhere(filters);
    const recordWhere = this.buildRecordWhere(filters);

    const previousFilters = this.getPreviousFilters(filters);
    const [definitions, shops, datasets, recordGroups, subjects, dateRange, recordCount, currentMetricRecords, previousMetricRecords] = await Promise.all([
      this.prisma.biDashboardDefinition.findMany({
        where: { isActive: true, key: { not: 'overview' } },
        orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
        select: { key: true, name: true, color: true, isSystem: true, primaryMetric: true, metrics: true },
      }),
      this.prisma.biShop.findMany({
        where: {
          status: 'active',
          datasets: { some: { status: 'completed', dashboardType: { not: 'overview' } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, platform: true },
      }),
      this.prisma.biDataset.findMany({
        where: datasetWhere,
        select: { id: true, dashboardType: true, shopId: true },
      }),
      this.prisma.biDataRecord.groupBy({
        by: ['datasetId'],
        where: recordWhere,
        _count: { _all: true },
      }),
      this.prisma.biDataRecord.groupBy({
        by: ['subjectKey', 'subjectName'],
        where: recordWhere,
        _count: { _all: true },
      }),
      this.prisma.biDataRecord.aggregate({
        where: recordWhere,
        _min: { recordDate: true },
        _max: { recordDate: true },
      }),
      this.prisma.biDataRecord.count({ where: recordWhere }),
      this.prisma.biDataRecord.findMany({
        where: recordWhere,
        select: { recordDate: true, data: true, dataset: { select: { dashboardType: true } } },
      }),
      previousFilters
        ? this.prisma.biDataRecord.findMany({
            where: this.buildRecordWhere(previousFilters),
            select: { recordDate: true, data: true, dataset: { select: { dashboardType: true } } },
          })
        : Promise.resolve([]),
    ]);

    const effectiveDefinitions = this.withBuiltinDefinitions(definitions);
    const definitionMap = new Map(effectiveDefinitions.map((item) => [item.key, item]));
    const recordCountByDataset = new Map(
      recordGroups.map((item) => [item.datasetId, item._count._all]),
    );
    const distributionMap = new Map<string, {
      key: string;
      name: string;
      color: string;
      datasetCount: number;
      recordCount: number;
    }>();

    for (const dataset of datasets) {
      const definition = definitionMap.get(dataset.dashboardType);
      const current = distributionMap.get(dataset.dashboardType) ?? {
        key: dataset.dashboardType,
        name: definition?.name ?? dataset.dashboardType,
        color: definition?.color ?? '#1677ff',
        datasetCount: 0,
        recordCount: 0,
      };
      current.datasetCount += 1;
      current.recordCount += recordCountByDataset.get(dataset.id) ?? 0;
      distributionMap.set(dataset.dashboardType, current);
    }

    const dashboardDistribution = Array.from(distributionMap.values())
      .sort((left, right) => right.recordCount - left.recordCount);
    const shopCount = new Set(datasets.map((item) => item.shopId)).size;
    const subjectCount = subjects.filter(
      (item) => item.subjectKey !== null || item.subjectName !== null,
    ).length;
    const dashboardCards = this.buildDashboardCards(
      effectiveDefinitions,
      currentMetricRecords,
      previousMetricRecords,
    );

    return {
      totals: {
        datasetCount: datasets.length,
        recordCount,
        subjectCount,
        dashboardCount: dashboardDistribution.length,
        shopCount,
      },
      dateRange: {
        start: dateRange._min.recordDate
          ? dayjs(dateRange._min.recordDate).format('YYYY-MM-DD')
          : null,
        end: dateRange._max.recordDate
          ? dayjs(dateRange._max.recordDate).format('YYYY-MM-DD')
          : null,
      },
      dashboardDistribution,
      dashboardCards,
      recordTrend: this.buildRecordTrend(currentMetricRecords, definitionMap),
      options: {
        dashboards: effectiveDefinitions.map((item) => ({
          key: item.key,
          name: item.name,
          color: item.color,
          isSystem: item.isSystem,
        })),
        shops,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  private buildRecordTrend(
    records: Array<{ recordDate: Date; dataset: { dashboardType: string } }>,
    definitions: Map<string, { name: string; color: string }>,
  ) {
    const categories = Array.from(new Set(
      records.map((record) => dayjs(record.recordDate).format('YYYY-MM-DD')),
    )).sort();
    const dashboardKeys = Array.from(new Set(records.map((record) => record.dataset.dashboardType)));
    const counts = new Map<string, number>();
    for (const record of records) {
      const date = dayjs(record.recordDate).format('YYYY-MM-DD');
      const key = `${record.dataset.dashboardType}\u0000${date}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return {
      categories,
      series: dashboardKeys.map((key) => ({
        key,
        name: definitions.get(key)?.name ?? key,
        color: definitions.get(key)?.color ?? '#1677ff',
        data: categories.map((date) => counts.get(`${key}\u0000${date}`) ?? 0),
      })),
    };
  }

  async getLayout(userId: string) {
    const setting = await this.prisma.setting.findUnique({
      where: { key: `bi.overview.layout.${userId}` },
    });
    return {
      widgets: setting ? fromJsonString<Array<Record<string, unknown>>>(setting.value, []) : [],
    };
  }

  async saveLayout(userId: string, widgets: Array<Record<string, unknown>>) {
    if (!Array.isArray(widgets) || widgets.length > 100) {
      throw new BadRequestException('数据纵览组件配置无效');
    }
    const normalized = widgets.map((widget, index) => ({
      id: String(widget.id || `widget-${index}`),
      type: String(widget.type || 'kpi'),
      title: String(widget.title || '未命名组件').slice(0, 100),
      x: Number(widget.x) || 0,
      y: Number(widget.y) || 0,
      w: Number(widget.w) || 12,
      h: Number(widget.h) || 5,
      config: widget.config && typeof widget.config === 'object' ? widget.config : {},
    })).filter((widget) => ['kpi', 'line', 'bar', 'pie', 'table'].includes(widget.type));
    const key = `bi.overview.layout.${userId}`;
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: JSON.stringify(normalized), type: 'json' },
      update: { value: JSON.stringify(normalized), type: 'json' },
    });
    return { widgets: normalized };
  }

  async exportRecords(query: BiOverviewQuery) {
    const filters = this.normalizeQuery(query);
    const where = this.buildRecordWhere(filters);
    const [records, definitions] = await Promise.all([
      this.prisma.biDataRecord.findMany({
        where,
        orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          shop: { select: { name: true, platform: true } },
          dataset: { select: { name: true, dashboardType: true, sourceType: true } },
        },
      }),
      this.getDashboardNameMap(),
    ]);
    if (!records.length) throw new BadRequestException('没有符合条件的数据可导出');
    const parsed = records.map((record) => ({
      dashboardName: definitions.get(record.dataset.dashboardType) ?? record.dataset.dashboardType,
      shopName: record.shop.name,
      platform: record.shop.platform,
      datasetName: record.dataset.name,
      sourceType: record.dataset.sourceType,
      recordDate: dayjs(record.recordDate).format('YYYY-MM-DD'),
      subjectKey: record.subjectKey ?? '',
      subjectName: record.subjectName ?? '',
      groupKey: record.groupKey ?? '',
      data: fromJsonString<Record<string, unknown>>(record.data, {}),
    }));
    const dataFields = Array.from(new Set(parsed.flatMap((item) => Object.keys(item.data))));
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('数据纵览');
    const fixedColumns = [
      ['dashboardName', '看板'], ['shopName', '店铺'], ['platform', '平台'],
      ['datasetName', '数据集'], ['sourceType', '来源类型'], ['recordDate', '日期'],
      ['subjectName', '主体'], ['subjectKey', '主体标识'], ['groupKey', '分组'],
    ] as const;
    worksheet.columns = [
      ...fixedColumns.map(([key, header]) => ({ key, header, width: 18 })),
      ...dataFields.map((field) => ({ key: `data.${field}`, header: field, width: 18 })),
    ];
    for (const item of parsed) {
      const row: Record<string, unknown> = { ...item };
      for (const field of dataFields) row[`data.${field}`] = item.data[field] as any;
      worksheet.addRow(row);
    }
    worksheet.getRow(1).font = { bold: true };
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    return {
      filename: `bi_overview_${dayjs().format('YYYYMMDD_HHmmss')}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content,
    };
  }

  private withBuiltinDefinitions<
    T extends {
      key: string;
      name: string;
      color: string;
      isSystem: boolean;
      primaryMetric: string | null;
      metrics: string | null;
    },
  >(definitions: T[]) {
    const existingKeys = new Set(definitions.map((item) => item.key));
    return [
      ...definitions,
      ...BUILTIN_DASHBOARD_DEFINITIONS.filter((item) => !existingKeys.has(item.key)),
    ];
  }

  private buildDashboardCards(
    definitions: Array<{
      key: string;
      name: string;
      color: string;
      primaryMetric: string | null;
      metrics: string | null;
    }>,
    currentRecords: Array<{ data: string; dataset: { dashboardType: string } }>,
    previousRecords: Array<{ data: string; dataset: { dashboardType: string } }>,
  ) {
    const currentByDashboard = this.groupMetricRecords(currentRecords);
    const previousByDashboard = this.groupMetricRecords(previousRecords);

    return definitions.map((definition) => {
      const current = currentByDashboard.get(definition.key) ?? [];
      const previous = previousByDashboard.get(definition.key) ?? [];
      const configuredMetrics = fromJsonString<OverviewMetricConfig[]>(definition.metrics, []);
      const metricConfigs = definition.metrics !== null
        ? configuredMetrics
        : this.inferMetricConfigs(current, definition.primaryMetric);

      return {
        key: definition.key,
        name: definition.name,
        color: definition.color,
        cards: metricConfigs
          .filter((metric) => metric.showInOverview !== false)
          .slice(0, 12)
          .map((metric, index) => {
          const field = this.resolveMetricField(current, metric);
          const values = this.numericValues(current, field);
          const previousValues = this.numericValues(previous, field);
          const aggregation = metric.aggregation ?? 'sum';
          const valueCount = aggregation === 'count'
            ? this.nonEmptyValueCount(current, field)
            : values.length;
          const previousValueCount = aggregation === 'count'
            ? this.nonEmptyValueCount(previous, field)
            : previousValues.length;
          const value = aggregation === 'count'
            ? valueCount
            : this.aggregateValues(values, aggregation);
          const previousValue = aggregation === 'count'
            ? previousValueCount
            : this.aggregateValues(previousValues, aggregation);
          const hasComparison = valueCount > 0 && previousValueCount > 0 && previousValue !== 0;
          const changePercent = hasComparison
            ? ((value - previousValue) / previousValue) * 100
            : null;

          return {
            field,
            title: metric.title || field,
            color: metric.color || ['#1677ff', '#52c41a', '#722ed1', '#fa8c16'][index % 4],
            value,
            avg: values.length
              ? values.reduce((sum, item) => sum + item, 0) / values.length
              : 0,
            count: valueCount,
            aggregation,
            changePercent,
            changeStatus: changePercent === null ? 'no_data' : changePercent >= 0 ? 'up' : 'down',
          };
        }),
      };
    }).filter((item) => item.cards.length > 0);
  }

  private groupMetricRecords(
    records: Array<{ data: string; dataset: { dashboardType: string } }>,
  ) {
    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const record of records) {
      const items = grouped.get(record.dataset.dashboardType) ?? [];
      items.push(fromJsonString<Record<string, unknown>>(record.data, {}));
      grouped.set(record.dataset.dashboardType, items);
    }
    return grouped;
  }

  private inferMetricConfigs(
    records: Array<Record<string, unknown>>,
    primaryMetric?: string | null,
  ): OverviewMetricConfig[] {
    const fields = new Set<string>();
    for (const record of records) {
      for (const [field, value] of Object.entries(record)) {
        if (this.toNumericValue(value) !== null) fields.add(field);
      }
    }
    const ordered = Array.from(fields);
    if (primaryMetric && ordered.includes(primaryMetric)) {
      return [primaryMetric, ...ordered.filter((field) => field !== primaryMetric)]
        .map((field) => ({ field }));
    }
    return ordered.map((field) => ({ field }));
  }

  private resolveMetricField(
    records: Array<Record<string, unknown>>,
    metric: OverviewMetricConfig,
  ) {
    const candidates = [metric.field, ...(metric.aliases ?? [])].filter(Boolean);
    const keys = new Set(records.flatMap((record) => Object.keys(record)));
    return candidates.find((candidate) =>
      Array.from(keys).some((key) => key.toLowerCase() === candidate.toLowerCase())
    ) ?? metric.field;
  }

  private numericValues(records: Array<Record<string, unknown>>, field: string) {
    const actualKey = records
      .flatMap((record) => Object.keys(record))
      .find((key) => key.toLowerCase() === field.toLowerCase()) ?? field;
    return records
      .map((record) => this.toNumericValue(record[actualKey]))
      .filter((value): value is number => value !== null);
  }

  private nonEmptyValueCount(
    records: Array<Record<string, unknown>>,
    field: string,
  ) {
    const actualKey = records
      .flatMap((record) => Object.keys(record))
      .find((key) => key.toLowerCase() === field.toLowerCase()) ?? field;
    return records.filter((record) => {
      const value = record[actualKey];
      return value !== null && value !== undefined && value !== '';
    }).length;
  }

  private aggregateValues(
    values: number[],
    aggregation: NonNullable<OverviewMetricConfig['aggregation']>,
  ) {
    if (values.length === 0) return 0;
    if (aggregation === 'count') return values.length;
    if (aggregation === 'avg') {
      return values.reduce((sum, item) => sum + item, 0) / values.length;
    }
    if (aggregation === 'max') return Math.max(...values);
    if (aggregation === 'min') return Math.min(...values);
    return values.reduce((sum, item) => sum + item, 0);
  }

  private toNumericValue(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string') return null;
    const normalized = value.replace(/[,，\s]/g, '').replace(/%$/, '');
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private getPreviousFilters(
    filters: ReturnType<BiOverviewService['normalizeQuery']>,
  ) {
    if (!filters.startDate || !filters.endDate) return null;
    const currentStart = dayjs(filters.startDate).startOf('day');
    const currentEnd = dayjs(filters.endDate).endOf('day');
    const days = currentEnd.startOf('day').diff(currentStart.startOf('day'), 'day') + 1;
    const previousEnd = currentStart.subtract(1, 'day').endOf('day');
    const previousStart = previousEnd.subtract(days - 1, 'day').startOf('day');
    return { ...filters, startDate: previousStart.toDate(), endDate: previousEnd.toDate() };
  }

  async getDatasets(query: BiOverviewQuery, page = 1, pageSize = 10) {
    const filters = this.normalizeQuery(query);
    const where = this.buildDatasetWhere(filters);
    const pagination = this.normalizePagination(page, pageSize);
    const [items, total, definitions] = await Promise.all([
      this.prisma.biDataset.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        skip: pagination.skip,
        take: pagination.pageSize,
        include: {
          shop: { select: { id: true, name: true, platform: true } },
          apiSource: { select: { id: true, name: true, sourceType: true } },
        },
      }),
      this.prisma.biDataset.count({ where }),
      this.getDashboardNameMap(),
    ]);

    return {
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        dashboardType: item.dashboardType,
        dashboardName: definitions.get(item.dashboardType) ?? item.dashboardType,
        shopId: item.shopId,
        shopName: item.shop.name,
        platform: item.shop.platform,
        sourceType: item.sourceType,
        sourceName: item.sourceName,
        apiSourceName: item.apiSource?.name ?? null,
        rowCount: item.rowCount,
        status: item.status,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      total,
      page: pagination.page,
      pageSize: pagination.pageSize,
    };
  }

  async getRecords(query: BiOverviewQuery, page = 1, pageSize = 20) {
    const filters = this.normalizeQuery(query);
    const where = this.buildRecordWhere(filters);
    const pagination = this.normalizePagination(page, pageSize, 100);
    const [items, total, definitions] = await Promise.all([
      this.prisma.biDataRecord.findMany({
        where,
        orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
        skip: pagination.skip,
        take: pagination.pageSize,
        include: {
          shop: { select: { id: true, name: true, platform: true } },
          dataset: {
            select: {
              id: true,
              name: true,
              dashboardType: true,
              sourceType: true,
              sourceName: true,
            },
          },
        },
      }),
      this.prisma.biDataRecord.count({ where }),
      this.getDashboardNameMap(),
    ]);

    const parsedItems = items.map((item) => ({
      id: item.id,
      dashboardType: item.dataset.dashboardType,
      dashboardName: definitions.get(item.dataset.dashboardType) ?? item.dataset.dashboardType,
      shopId: item.shopId,
      shopName: item.shop.name,
      platform: item.shop.platform,
      datasetId: item.datasetId,
      datasetName: item.dataset.name,
      sourceType: item.dataset.sourceType,
      sourceName: item.dataset.sourceName,
      recordDate: dayjs(item.recordDate).format('YYYY-MM-DD'),
      subjectKey: item.subjectKey,
      subjectName: item.subjectName,
      groupKey: item.groupKey,
      data: fromJsonString<Record<string, unknown>>(item.data, {}),
    }));
    const fields = Array.from(
      new Set(parsedItems.flatMap((item) => Object.keys(item.data))),
    );

    return {
      items: parsedItems,
      fields,
      total,
      page: pagination.page,
      pageSize: pagination.pageSize,
    };
  }

  private normalizeQuery(query: BiOverviewQuery) {
    const dashboardType = query.dashboardType && query.dashboardType !== 'all'
      ? query.dashboardType.trim()
      : undefined;
    const shopId = query.shopId?.trim() || undefined;
    const search = query.search?.trim().slice(0, 100) || undefined;
    const start = query.startDate ? dayjs(query.startDate).startOf('day') : null;
    const end = query.endDate ? dayjs(query.endDate).endOf('day') : null;

    if (start && !start.isValid()) throw new BadRequestException('开始日期格式不正确');
    if (end && !end.isValid()) throw new BadRequestException('结束日期格式不正确');
    if (start && end && start.isAfter(end)) {
      throw new BadRequestException('开始日期不能晚于结束日期');
    }
    if (dashboardType === 'overview') {
      throw new BadRequestException('数据纵览不是业务数据来源');
    }

    return {
      dashboardType,
      shopId,
      search,
      startDate: start?.toDate(),
      endDate: end?.toDate(),
    };
  }

  private buildDatasetWhere(
    filters: ReturnType<BiOverviewService['normalizeQuery']>,
  ): Prisma.BiDatasetWhereInput {
    const dateRecordWhere = this.buildNestedRecordWhere(filters);
    const and: Prisma.BiDatasetWhereInput[] = [];

    if (filters.startDate || filters.endDate) {
      and.push({ records: { some: dateRecordWhere } });
    }
    if (filters.search) {
      const recordSearch = this.buildRecordSearch(filters.search);
      and.push({
        OR: [
          { name: { contains: filters.search } },
          { sourceName: { contains: filters.search } },
          { apiSource: { is: { name: { contains: filters.search } } } },
          { records: { some: { ...dateRecordWhere, OR: recordSearch } } },
        ],
      });
    }

    return {
      status: 'completed',
      dashboardType: filters.dashboardType
        ? filters.dashboardType
        : { not: 'overview' },
      ...(filters.shopId ? { shopId: filters.shopId } : {}),
      ...(and.length ? { AND: and } : {}),
    };
  }

  private buildRecordWhere(
    filters: ReturnType<BiOverviewService['normalizeQuery']>,
  ): Prisma.BiDataRecordWhereInput {
    return {
      ...(filters.shopId ? { shopId: filters.shopId } : {}),
      ...this.buildNestedRecordWhere(filters),
      dataset: {
        is: {
          status: 'completed',
          dashboardType: filters.dashboardType
            ? filters.dashboardType
            : { not: 'overview' },
          ...(filters.shopId ? { shopId: filters.shopId } : {}),
        },
      },
      ...(filters.search ? {
        OR: [
          ...this.buildRecordSearch(filters.search),
          { dataset: { is: { name: { contains: filters.search } } } },
          { dataset: { is: { sourceName: { contains: filters.search } } } },
          { shop: { is: { name: { contains: filters.search } } } },
        ],
      } : {}),
    };
  }

  private buildNestedRecordWhere(
    filters: ReturnType<BiOverviewService['normalizeQuery']>,
  ): Prisma.BiDataRecordWhereInput {
    if (!filters.startDate && !filters.endDate) return {};
    return {
      recordDate: {
        ...(filters.startDate ? { gte: filters.startDate } : {}),
        ...(filters.endDate ? { lte: filters.endDate } : {}),
      },
    };
  }

  private buildRecordSearch(search: string): Prisma.BiDataRecordWhereInput[] {
    return [
      { subjectKey: { contains: search } },
      { subjectName: { contains: search } },
      { groupKey: { contains: search } },
      { data: { contains: search } },
    ];
  }

  private normalizePagination(page: number, pageSize: number, maxPageSize = 50) {
    const normalizedPage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
    const normalizedPageSize = Number.isFinite(pageSize)
      ? Math.min(maxPageSize, Math.max(1, Math.floor(pageSize)))
      : 10;
    return {
      page: normalizedPage,
      pageSize: normalizedPageSize,
      skip: (normalizedPage - 1) * normalizedPageSize,
    };
  }

  private async getDashboardNameMap() {
    const definitions = await this.prisma.biDashboardDefinition.findMany({
      select: { key: true, name: true },
    });
    return new Map(definitions.map((item) => [item.key, item.name]));
  }
}
