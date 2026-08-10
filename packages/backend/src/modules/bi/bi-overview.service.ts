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

interface OverviewDataRecord {
  id: string;
  datasetId: string;
  shopId: string;
  recordDate: Date;
  subjectKey: string | null;
  subjectName: string | null;
  groupKey: string | null;
  data: string;
  createdAt: Date;
  dataset: { dashboardType: string };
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
];

@Injectable()
export class BiOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(query: BiOverviewQuery) {
    const filters = this.normalizeQuery(query);
    const datasetWhere = this.buildDatasetWhere(filters);
    const recordWhere = this.buildRecordWhere(filters);

    const previousFilters = this.getPreviousFilters(filters);
    const [definitions, shops, datasets, dateRange, currentRawRecords, previousRawRecords] = await Promise.all([
      this.prisma.biDashboardDefinition.findMany({
        where: { isActive: true, key: { notIn: ['overview', 'ad'] } },
        orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
        select: { key: true, name: true, color: true, isSystem: true, primaryMetric: true, metrics: true },
      }),
      this.prisma.biShop.findMany({
        where: {
          status: 'active',
          datasets: { some: { status: 'completed', dashboardType: { notIn: ['overview', 'ad'] } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, platform: true },
      }),
      this.prisma.biDataset.findMany({
        where: datasetWhere,
        select: { id: true, dashboardType: true, shopId: true },
      }),
      this.prisma.biDataRecord.aggregate({
        where: recordWhere,
        _min: { recordDate: true },
        _max: { recordDate: true },
      }),
      this.prisma.biDataRecord.findMany({
        where: recordWhere,
        select: {
          id: true,
          datasetId: true,
          shopId: true,
          recordDate: true,
          subjectKey: true,
          subjectName: true,
          groupKey: true,
          data: true,
          createdAt: true,
          dataset: { select: { dashboardType: true } },
        },
      }),
      previousFilters
        ? this.prisma.biDataRecord.findMany({
            where: this.buildRecordWhere(previousFilters),
            select: {
              id: true,
              datasetId: true,
              shopId: true,
              recordDate: true,
              subjectKey: true,
              subjectName: true,
              groupKey: true,
              data: true,
              createdAt: true,
              dataset: { select: { dashboardType: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const effectiveDefinitions = this.withBuiltinDefinitions(definitions);
    const definitionMap = new Map(effectiveDefinitions.map((item) => [item.key, item]));
    const currentMetricRecords = this.mergeMetricRecords(currentRawRecords);
    const previousMetricRecords = this.mergeMetricRecords(previousRawRecords);
    const recordCountByDashboard = new Map<string, number>();
    for (const record of currentMetricRecords) {
      const key = record.dataset.dashboardType;
      recordCountByDashboard.set(key, (recordCountByDashboard.get(key) ?? 0) + 1);
    }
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
      distributionMap.set(dataset.dashboardType, current);
    }

    for (const [key, count] of recordCountByDashboard) {
      const definition = definitionMap.get(key);
      const current = distributionMap.get(key) ?? {
        key,
        name: definition?.name ?? key,
        color: definition?.color ?? '#1677ff',
        datasetCount: 0,
        recordCount: 0,
      };
      current.recordCount = count;
      distributionMap.set(key, current);
    }

    const dashboardDistribution = Array.from(distributionMap.values())
      .sort((left, right) => right.recordCount - left.recordCount);
    const shopCount = new Set(datasets.map((item) => item.shopId)).size;
    const subjectCount = new Set(currentMetricRecords
      .filter((item) => item.subjectKey !== null || item.subjectName !== null)
      .map((item) => `${item.shopId}\u0000${item.subjectKey ?? ''}\u0000${item.subjectName ?? ''}`))
      .size;
    const dashboardCards = this.buildDashboardCards(
      effectiveDefinitions,
      currentMetricRecords,
      previousMetricRecords,
    );

    return {
      totals: {
        datasetCount: datasets.length,
        recordCount: currentMetricRecords.length,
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

  async getLayout(userId: string, shopId?: string, dashboardType?: string) {
    const scope = this.normalizeLayoutScope(shopId, dashboardType);
    const scopedKey = scope
      ? this.buildLayoutSettingKey(userId, scope.shopId, scope.dashboardType)
      : null;
    const [setting, legacySetting] = await Promise.all([
      scopedKey
        ? this.prisma.setting.findUnique({ where: { key: scopedKey } })
        : Promise.resolve(null),
      this.prisma.setting.findUnique({ where: { key: `bi.overview.layout.${userId}` } }),
    ]);
    const effectiveSetting = setting ?? legacySetting;
    return {
      widgets: effectiveSetting
        ? fromJsonString<Array<Record<string, unknown>>>(effectiveSetting.value, [])
        : [],
      scoped: Boolean(scope),
    };
  }

  async saveLayout(
    userId: string,
    shopId: string | undefined,
    dashboardType: string | undefined,
    widgets: Array<Record<string, unknown>>,
  ) {
    const scope = this.normalizeLayoutScope(shopId, dashboardType);
    if (!scope) {
      throw new BadRequestException('请先选择店铺和看板后再保存数据卡片');
    }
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
    const key = this.buildLayoutSettingKey(userId, scope.shopId, scope.dashboardType);
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: JSON.stringify(normalized), type: 'json' },
      update: { value: JSON.stringify(normalized), type: 'json' },
    });
    return { widgets: normalized, scoped: true };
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
      const inferredMetrics = this.inferMetricConfigs(current, definition.primaryMetric);
      const configuredFields = new Set(configuredMetrics.map((metric) =>
        this.resolveMetricField(current, metric).toLowerCase()
      ));
      const metricConfigs = [
        ...configuredMetrics,
        ...inferredMetrics.filter((metric) => !configuredFields.has(metric.field.toLowerCase())),
      ];

      return {
        key: definition.key,
        name: definition.name,
        color: definition.color,
        cards: metricConfigs
          .filter((metric) => metric.showInOverview !== false)
          .slice(0, 100)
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

  private normalizeLayoutScope(shopId?: string, dashboardType?: string) {
    const normalizedShopId = shopId?.trim();
    const normalizedDashboardType = dashboardType?.trim();
    if (!normalizedShopId || !normalizedDashboardType || normalizedDashboardType === 'all') {
      return null;
    }
    if (normalizedDashboardType === 'overview' || normalizedDashboardType === 'ad') {
      throw new BadRequestException('看板类型不支持数据纵览卡片配置');
    }
    return { shopId: normalizedShopId, dashboardType: normalizedDashboardType };
  }

  private buildLayoutSettingKey(userId: string, shopId: string, dashboardType: string) {
    const scope = Buffer.from(JSON.stringify([userId, shopId, dashboardType]))
      .toString('base64url');
    return `bi.overview.layout.v2.${scope}`;
  }

  private mergeMetricRecords(records: OverviewDataRecord[]): OverviewDataRecord[] {
    if (records.length <= 1) return records;

    type MergeGroup = { record: OverviewDataRecord; datasetIds: Set<string> };
    const recordsByScope = new Map<string, OverviewDataRecord[]>();
    for (const record of records) {
      const scopeKey = [
        record.shopId,
        record.dataset.dashboardType,
        dayjs(record.recordDate).format('YYYY-MM-DD'),
      ].join('\u0000');
      const scopedRecords = recordsByScope.get(scopeKey) ?? [];
      scopedRecords.push(record);
      recordsByScope.set(scopeKey, scopedRecords);
    }

    const result: OverviewDataRecord[] = [];
    for (const scopedRecords of recordsByScope.values()) {
      const sortedRecords = [...scopedRecords].sort((left, right) => {
        const createdDiff = left.createdAt.getTime() - right.createdAt.getTime();
        return createdDiff !== 0 ? createdDiff : left.id.localeCompare(right.id);
      });
      const groups: MergeGroup[] = [];

      for (const record of sortedRecords) {
        const matches = groups
          .map((group, index) => ({
            index,
            score: group.datasetIds.has(record.datasetId)
              ? -1
              : this.getMetricIdentityScore(group.record, record),
          }))
          .filter((candidate) => candidate.score >= 0)
          .sort((left, right) => right.score - left.score);
        const bestMatch = matches[0];
        const ambiguous = Boolean(
          bestMatch && matches[1] && matches[1].score === bestMatch.score,
        );
        if (!bestMatch || ambiguous) {
          groups.push({ record, datasetIds: new Set([record.datasetId]) });
          continue;
        }
        const group = groups[bestMatch.index];
        group.record = this.mergeMetricRecordValues(group.record, record);
        group.datasetIds.add(record.datasetId);
      }
      result.push(...groups.map((group) => group.record));
    }
    return result;
  }

  private getMetricIdentityScore(left: OverviewDataRecord, right: OverviewDataRecord) {
    const dimensions: Array<[string | null, string | null, number]> = [
      [left.subjectKey, right.subjectKey, 4],
      [left.subjectName, right.subjectName, 2],
      [left.groupKey, right.groupKey, 1],
    ];
    let score = 0;
    const leftHasDimension = Boolean(left.subjectKey || left.subjectName || left.groupKey);
    const rightHasDimension = Boolean(right.subjectKey || right.subjectName || right.groupKey);
    for (const [leftValue, rightValue, weight] of dimensions) {
      if (!leftValue || !rightValue) continue;
      if (leftValue.trim().toLowerCase() !== rightValue.trim().toLowerCase()) return -1;
      score += weight;
    }
    if (!leftHasDimension && !rightHasDimension) return 0;
    return score > 0 ? score : -1;
  }

  private mergeMetricRecordValues(
    older: OverviewDataRecord,
    newer: OverviewDataRecord,
  ): OverviewDataRecord {
    const olderData = fromJsonString<Record<string, unknown>>(older.data, {});
    const newerData = fromJsonString<Record<string, unknown>>(newer.data, {});
    const mergedData = { ...olderData };
    for (const [field, value] of Object.entries(newerData)) {
      const existing = mergedData[field];
      const existingIsEmpty = existing == null || existing === '';
      const valueIsEmpty = value == null || value === '';
      if (!(field in mergedData) || existingIsEmpty || !valueIsEmpty) {
        mergedData[field] = valueIsEmpty && !existingIsEmpty ? existing : value;
      }
    }
    return {
      ...older,
      id: newer.id,
      datasetId: newer.datasetId,
      subjectKey: newer.subjectKey ?? older.subjectKey,
      subjectName: newer.subjectName ?? older.subjectName,
      groupKey: newer.groupKey ?? older.groupKey,
      data: JSON.stringify(mergedData),
      createdAt: newer.createdAt > older.createdAt ? newer.createdAt : older.createdAt,
      dataset: newer.dataset,
    };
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
    const [items, total, definitions, fieldMappings] = await Promise.all([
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
      this.prisma.biFieldMapping.findMany({
        where: {
          ...(filters.shopId ? { shopId: filters.shopId } : {}),
          ...(filters.dashboardType ? { dashboardType: filters.dashboardType } : {}),
        },
        orderBy: { sortOrder: 'asc' },
        select: { targetField: true, fieldType: true },
      }),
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
    const fields = Array.from(new Set([
      ...fieldMappings.map((item) => item.targetField),
      ...parsedItems.flatMap((item) => Object.keys(item.data)),
    ]));
    const fieldTypes = Object.fromEntries(
      fieldMappings.map((item) => [item.targetField, item.fieldType]),
    );

    return {
      items: parsedItems,
      fields,
      fieldTypes,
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
    if (dashboardType === 'ad') {
      throw new BadRequestException('投放看板已停用');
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
        : { notIn: ['overview', 'ad'] },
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
            : { notIn: ['overview', 'ad'] },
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
      where: { key: { not: 'ad' } },
      select: { key: true, name: true },
    });
    return new Map(definitions.map((item) => [item.key, item.name]));
  }
}
