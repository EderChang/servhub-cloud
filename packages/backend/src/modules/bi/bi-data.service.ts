import { currentTenantId, isMultiTenant } from '../../common/tenant';
import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma } from '@prisma/client';
import { fromJsonString } from '../../common/utils';
import dayjs from 'dayjs';
import isBetween from 'dayjs/plugin/isBetween';
import { biTodayEnd, biTodayStart } from './bi-time';
import { ALL_BI_SHOPS, UNASSIGNED_BI_PROJECT, BI_DIMENSION_LABELS, SHOP_FIELD_KEYS, PROJECT_FIELD_KEYS, AGENT_NAME_FIELD_KEYS, AGENT_ID_FIELD_KEYS, isDimensionField, isFreeTextField, isDateValue, matchesBiFilter, metricAggregation, metricWeight, normalizeFieldType, pickFieldValue } from './bi-semantics';
import type {
  AnalyzeBiDataDto,
  BiAnalysisAggregation,
  FieldFilter,
} from './dto';

dayjs.extend(isBetween);

type PeriodType = 'daily' | 'weekly' | 'monthly';

interface FieldFilterItem {
  field: string;
  operator: 'eq' | 'ne' | 'gt' | 'lt' | 'gte' | 'lte' | 'in' | 'contains';
  value: string | number | string[];
}

interface MetricStats {
  recommendedAggregation: 'sum' | 'avg';
  sum: number;
  avg: number;
  max: number;
  min: number;
  count: number;
  prevSum: number;
  prevAvg: number;
  prevMax: number;
  prevMin: number;
  prevCount: number;
  changePercent: number | null;
  changeStatus: 'up' | 'down' | 'no_data';
}

interface KpiSummaryResult {
  periodType: PeriodType;
  totalRows: number;
  currentPeriodRows: number;
  previousPeriodRows: number;
  metrics: Record<string, MetricStats>;
}

interface TrendSeries {
  name: string;
  data: number[];
}

interface TrendDataResult {
  periodType: PeriodType;
  metricField: string;
  groupField: string | null;
  categories: string[];
  series: TrendSeries[];
}

interface SubjectRankItem {
  subjectKey: string | null;
  subjectName: string | null;
  totalCount: number;
  metrics: Record<string, number>;
}

interface SubjectListResult {
  items: SubjectRankItem[];
  total: number;
  limit: number;
  offset: number;
}

interface AnomalyItem {
  date: string;
  field: string;
  currentValue: number;
  previousValue: number;
  changePercent: number;
  direction: 'up' | 'down';
  subjectKey?: string | null;
  subjectName?: string | null;
}

interface AnomaliesResult {
  anomalies: AnomalyItem[];
  total: number;
  threshold: number;
  hasSpendNoConversion: boolean;
}

interface DashboardMetaResult {
  subjectCount: number;
  dateRange: { start: string; end: string };
  dataSourceInfo: { datasetCount: number; lastUpdate: string | null };
  generatedAt: string;
}

interface AnalysisAccumulator {
  sum: number;
  count: number;
  numericCount: number;
  min: number;
  max: number;
  distinct: Set<string>;
  weightedSum: number;
  weightSum: number;
  weightCount: number;
}

export interface CustomerServiceOverviewMetrics {
  recordCount: number;
  response: {
    avgResponseMins: number;
    medianResponseMins: number;
    slaComplianceRate: number;
    sampleCount: number;
    dataAvailable: boolean;
    sourceFields: string[];
  };
  satisfaction: {
    rate: number;
    responseCount: number;
    dataAvailable: boolean;
    sourceFields: string[];
  };
}

interface DataRecordWithData {
  id: string;
  shopId: string;
  datasetId: string;
  recordDate: Date;
  subjectKey: string | null;
  subjectName: string | null;
  groupKey: string | null;
  data: string;
  createdAt: Date;
  parsedData: Record<string, unknown>;
}

// 平台维度的取值是系统编码，筛选下拉要显示中文，避免出现 douyin/other 这类原始值
const PLATFORM_LABELS: Record<string, string> = {
  douyin: '抖音',
  taobao: '淘宝',
  tmall: '天猫',
  jd: '京东',
  pdd: '拼多多',
  kuaishou: '快手',
  xiaohongshu: '小红书',
  other: '其他',
};

@Injectable()
export class BiDataService {
  private readonly logger = new Logger(BiDataService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getCustomerServiceOverviewMetrics(
    shopId: string,
    start: Date,
    end: Date,
    mapping?: { responseField?: string | null; satisfactionField?: string | null },
    projectId?: string,
  ): Promise<CustomerServiceOverviewMetrics> {
    const records = this.mergeDetailRecords(
      await this.fetchRecordsInRange(shopId, 'service', start, end, undefined, projectId),
    );
    const responseMetrics = this.collectOverviewMetric(records, [
      ...(mapping?.responseField ? [mapping.responseField] : []),
      'avg_response_mins',
      'avgResponseMins',
      'averageResponseMins',
      'firstResponseMins',
      'responseMins',
      'responseTime',
      '平均响应时长',
      '平均响应时效',
      '首次响应时长',
      '客服响应时效',
      '响应时长',
    ], 'duration');
    const slaMetrics = this.collectOverviewMetric(records, [
      'sla_compliance_rate',
      'slaComplianceRate',
      'responseSlaRate',
      'responseComplianceRate',
      '响应SLA达成率',
      '客服响应达成率',
      'SLA达成率',
      '响应达成率',
    ], 'percent');
    const satisfactionMetrics = this.collectOverviewMetric(records, [
      ...(mapping?.satisfactionField ? [mapping.satisfactionField] : []),
      'satisfaction_rate',
      'satisfactionRate',
      'customerSatisfaction',
      'satisfactionScore',
      '客服满意度',
      '客户满意度',
      '满意度',
      '满意率',
    ], 'satisfaction');
    const sortedResponse = [...responseMetrics.values].sort((left, right) => left - right);
    const middle = Math.floor(sortedResponse.length / 2);
    const medianResponseMins = sortedResponse.length === 0
      ? 0
      : sortedResponse.length % 2 === 0
        ? (sortedResponse[middle - 1] + sortedResponse[middle]) / 2
        : sortedResponse[middle];
    const average = (values: number[]) => values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : 0;

    return {
      recordCount: records.length,
      response: {
        avgResponseMins: this.roundOverviewMetric(average(responseMetrics.values), 1),
        medianResponseMins: this.roundOverviewMetric(medianResponseMins, 1),
        slaComplianceRate: this.roundOverviewMetric(average(slaMetrics.values), 1),
        sampleCount: responseMetrics.values.length,
        dataAvailable: responseMetrics.values.length > 0,
        sourceFields: Array.from(new Set([...responseMetrics.fields, ...slaMetrics.fields])),
      },
      satisfaction: {
        rate: this.roundOverviewMetric(average(satisfactionMetrics.values), 1),
        responseCount: satisfactionMetrics.values.length,
        dataAvailable: satisfactionMetrics.values.length > 0,
        sourceFields: Array.from(new Set(satisfactionMetrics.fields)),
      },
    };
  }

  private roundOverviewMetric(value: number, digits = 2) {
    const scale = 10 ** digits;
    return Math.round((Number.isFinite(value) ? value : 0) * scale) / scale;
  }

  private normalizeOverviewFieldKey(value: string) {
    return value.toLowerCase().replace(/[\s_\-()（）]/g, '');
  }

  private collectOverviewMetric(
    records: DataRecordWithData[],
    aliases: string[],
    kind: 'duration' | 'percent' | 'satisfaction',
  ) {
    const normalizedAliases = aliases.map((alias) => this.normalizeOverviewFieldKey(alias));
    const values: number[] = [];
    const fields: string[] = [];
    for (const record of records) {
      const entries = Object.entries(record.parsedData);
      const matched = entries.find(([field]) => {
        const normalizedField = this.normalizeOverviewFieldKey(field);
        return normalizedAliases.some((alias) => normalizedField === alias);
      }) ?? entries.find(([field]) => {
        const normalizedField = this.normalizeOverviewFieldKey(field);
        return normalizedAliases.some((alias) => alias.length >= 4 && normalizedField.includes(alias));
      });
      if (!matched) continue;
      const [field, rawValue] = matched;
      let numeric = this.parseOverviewNumber(rawValue);
      if (numeric === null) continue;
      if (kind === 'duration') {
        const unitHint = `${field} ${String(rawValue ?? '')}`;
        if (/秒|second|sec/i.test(unitHint)) numeric /= 60;
        if (/小时|hour/i.test(unitHint)) numeric *= 60;
      } else if (kind === 'percent') {
        if (numeric >= 0 && numeric <= 1) numeric *= 100;
      } else if (kind === 'satisfaction') {
        if (numeric >= 0 && numeric <= 1) numeric *= 100;
        else if (numeric > 1 && numeric <= 5) numeric *= 20;
      }
      if (!Number.isFinite(numeric) || numeric < 0) continue;
      values.push(numeric);
      fields.push(field);
    }
    return { values, fields };
  }

  private parseOverviewNumber(value: unknown): number | null {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string') return this.tryGetNumericValue(value);
    const text = value.trim();
    if (!text) return null;
    const cleaned = text
      .replace(/[,，\s]/g, '')
      .replace(/(分钟|分|秒钟|秒|小时|时|minutes?|mins?|seconds?|secs?|hours?|hrs?)$/i, '')
      .replace(/%$/, '');
    const numeric = Number(cleaned);
    if (!Number.isFinite(numeric)) return null;
    // 百分号已在上面去掉；0~1 的比例由 collectOverviewMetric 统一 ×100，
    // 此处保持原数值，不要再除以 100（会让 >100% 的指标失真）。
    return numeric;
  }

  async getKpiSummary(
    shopId: string,
    dashboardType: string,
    metricFields: string[],
    periodType: PeriodType = 'daily',
    startDate?: string,
    endDate?: string,
    filters?: FieldFilterItem[],
    datasetId?: string,
    projectId?: string,
    dimensionField?: string,
  ): Promise<KpiSummaryResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    const { currentStart, currentEnd, previousStart, previousEnd } = this.calculatePeriodRanges(
      periodType,
      startDate,
      endDate,
    );

    // 没有日期范围时查全部数据
    const allRecords = this.applyFilters(
      this.mergeDetailRecords(
        await this.fetchRecordsInRange(
          shopId,
          dashboardType,
          previousStart || currentStart,
          currentEnd,
          datasetId,
          projectId,
          dimensionField,
        ),
      ),
      filters,
    );

    // 如果有日期范围，过滤当前/上期记录；否则全部为当前记录
    const currentRecords = currentStart && currentEnd
      ? allRecords.filter((r) => dayjs(r.recordDate).isBetween(currentStart, currentEnd, 'day', '[]'))
      : allRecords;
    const previousRecords = previousStart && previousEnd
      ? allRecords.filter((r) => dayjs(r.recordDate).isBetween(previousStart, previousEnd, 'day', '[]'))
      : [];

    const metrics: Record<string, MetricStats> = {};
    const fieldsToCompute = metricFields?.length > 0 ? metricFields : this.inferNumericFields(allRecords);

    for (const field of fieldsToCompute) {
      const currentValues = this.extractNumericValues(currentRecords, field);
      const prevValues = this.extractNumericValues(previousRecords, field);

      const currentStats = this.computeStats(currentValues);
      const previousStats = this.computeStats(prevValues);
      currentStats.avg = this.averageMetric(currentRecords, field);
      previousStats.avg = this.averageMetric(previousRecords, field);
      const prevSum = previousStats.sum;

      const hasComparison =
        currentValues.length > 0 &&
        prevValues.length > 0 &&
        prevSum !== 0;
      const changePercent = hasComparison
        ? ((currentStats.sum - prevSum) / prevSum) * 100
        : null;

      metrics[field] = {
        recommendedAggregation: metricAggregation(field),
        sum: currentStats.sum,
        avg: currentStats.avg,
        max: currentStats.max,
        min: currentStats.min,
        count: currentStats.count,
        prevSum,
        prevAvg: previousStats.avg,
        prevMax: previousStats.max,
        prevMin: previousStats.min,
        prevCount: previousStats.count,
        changePercent,
        changeStatus: changePercent === null
          ? 'no_data'
          : changePercent >= 0
            ? 'up'
            : 'down',
      };
    }

    return {
      periodType,
      totalRows: allRecords.length,
      currentPeriodRows: currentRecords.length,
      previousPeriodRows: previousRecords.length,
      metrics,
    };
  }

  async getTrendData(
    shopId: string,
    dashboardType: string,
    metricField: string,
    groupField: string | null,
    periodType: PeriodType = 'daily',
    startDate?: string,
    endDate?: string,
    filters?: FieldFilterItem[],
    datasetId?: string,
    projectId?: string,
    dimensionField?: string,
  ): Promise<TrendDataResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    if (!metricField) {
      throw new BadRequestException('缺少 metricField 参数');
    }

    const { currentStart, currentEnd } = this.calculatePeriodRanges(
      periodType,
      startDate,
      endDate,
    );

    const records = this.applyFilters(
      this.mergeDetailRecords(
        await this.fetchRecordsInRange(shopId, dashboardType, currentStart, currentEnd, datasetId, projectId, dimensionField),
      ),
      filters,
    );

    // 没有日期范围时，从记录中动态生成 categories
    let categories: string[];
    if (currentStart && currentEnd) {
      categories = this.generatePeriodCategories(periodType, currentStart, currentEnd);
    } else {
      // 从记录中提取实际的周期 categories
      const periodKeys = new Set<string>();
      for (const r of records) {
        periodKeys.add(this.getPeriodKey(r.recordDate, periodType));
      }
      categories = Array.from(periodKeys).sort((a, b) => String(a).localeCompare(String(b)));
    }
    const categoryIndex = new Map(categories.map((c, i) => [c, i]));

    const seriesMap = new Map<string, number[]>();
    const seriesBuckets = new Map<string, Map<number, DataRecordWithData[]>>();

    for (const record of records) {
      const periodKey = this.getPeriodKey(record.recordDate, periodType);
      const idx = categoryIndex.get(periodKey);
      if (idx === undefined) continue;

      const value = this.getNumericValue(record.parsedData[metricField]);
      // 分组名：先取「字段名 + Name」的展示列，再回退到原值。
      // 注意空串也要落到「未分组」——用 ?? 只能兜住 null/undefined，
      // 分组字段为空字符串时会在图例里生成一个空名字的系列。
      const rawGroupName = groupField
        ? (record.parsedData[`${groupField}Name`] ?? this.getRecordField(record, groupField))
        : null;
      const groupName = groupField
        ? (String(rawGroupName ?? '').trim() || '未分组')
        : '总计';

      if (!seriesMap.has(groupName)) {
        seriesMap.set(groupName, new Array(categories.length).fill(0));
      }
      const seriesData = seriesMap.get(groupName)!;
      seriesData[idx] += value;
      const buckets = seriesBuckets.get(groupName) ?? new Map<number, DataRecordWithData[]>();
      const bucket = buckets.get(idx) ?? [];
      bucket.push(record);
      buckets.set(idx, bucket);
      seriesBuckets.set(groupName, buckets);
    }

    if (metricAggregation(metricField) === 'avg') {
      for (const [name, buckets] of seriesBuckets) {
        for (const [index, rows] of buckets) seriesMap.get(name)![index] = this.averageMetric(rows, metricField);
      }
    }

    const series = Array.from(seriesMap.entries())
      .map(([name, data]) => ({ name, data }))
      .sort((a, b) => {
        const sumA = a.data.reduce((s, v) => s + v, 0);
        const sumB = b.data.reduce((s, v) => s + v, 0);
        return sumB - sumA;
      });

    return {
      periodType,
      metricField,
      groupField,
      categories,
      series,
    };
  }

  async getSubjectList(
    shopId: string,
    dashboardType: string,
    sortBy: string = 'totalCount',
    sortOrder: 'asc' | 'desc' = 'desc',
    limit: number = 20,
    offset: number = 0,
    startDate?: string,
    endDate?: string,
    filters?: FieldFilterItem[],
    datasetId?: string,
    projectId?: string,
    metricFields?: string[],
    dimensionField?: string,
  ): Promise<SubjectListResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    const start = startDate ? dayjs(startDate).startOf('day').toDate() : biTodayStart().subtract(30, 'day').toDate();
    const end = endDate ? dayjs(endDate).endOf('day').toDate() : biTodayEnd().toDate();

    const records = this.applyFilters(
      this.mergeDetailRecords(
        await this.fetchRecordsInRange(shopId, dashboardType, start, end, datasetId, projectId, dimensionField),
      ),
      filters,
    );

    const subjectMap = new Map<string, SubjectRankItem>();
    const inferredFields = this.inferNumericFields(records);
    // 调用方显式指定指标时并入推断结果：字段在 schema 里是数值，
    // 但可能因为采样区间内取值稀疏而没被推断到，只靠推断会让主体指标全是 0。
    const numericFields = metricFields?.length
      ? Array.from(new Set([...metricFields.filter(Boolean), ...inferredFields]))
      : inferredFields;
    const subjectRecords = new Map<string, DataRecordWithData[]>();
    // 通用维度：按字段值跨店铺/项目汇总主体，不再用 shopId 拆分同名主体
    const genericDimension = Boolean(dimensionField?.trim());

    for (const record of records) {
      const key = genericDimension
        ? (record.subjectKey ?? record.subjectName ?? '__null__')
        : JSON.stringify([record.shopId, record.subjectKey ?? record.subjectName ?? '__null__']);
      if (!subjectMap.has(key)) {
        subjectMap.set(key, {
          subjectKey: record.subjectKey,
          // 运营看板的主体就是店铺，直接显示店铺名；客服看板跨店铺时补上店铺前缀便于区分同名客服
          subjectName: genericDimension
            ? (record.subjectName ?? record.subjectKey ?? '未分类')
            : dashboardType === 'service' && shopId === ALL_BI_SHOPS
              ? `${record.parsedData.__bi_shopName ?? record.shopId} / ${record.subjectName ?? record.subjectKey ?? '未命名成员'}`
              : (record.subjectName ?? record.subjectKey ?? '未命名'),
          totalCount: 0,
          metrics: {},
        });
      }
      const item = subjectMap.get(key)!;
      const subjectRows = subjectRecords.get(key) ?? [];
      subjectRows.push(record);
      subjectRecords.set(key, subjectRows);
      item.totalCount += 1;

      for (const field of numericFields) {
        const val = this.getNumericValue(record.parsedData[field]);
        item.metrics[field] = (item.metrics[field] ?? 0) + val;
      }
    }

    for (const [key, rows] of subjectRecords) {
      for (const field of numericFields) {
        if (metricAggregation(field) === 'avg') subjectMap.get(key)!.metrics[field] = this.averageMetric(rows, field);
      }
    }

    let items = Array.from(subjectMap.values());

    if (sortBy === 'totalCount') {
      items.sort((a, b) => sortOrder === 'desc' ? b.totalCount - a.totalCount : a.totalCount - b.totalCount);
    } else if (items.length > 0 && items[0].metrics[sortBy] !== undefined) {
      items.sort((a, b) => {
        const va = a.metrics[sortBy] ?? 0;
        const vb = b.metrics[sortBy] ?? 0;
        return sortOrder === 'desc' ? vb - va : va - vb;
      });
    }

    const total = items.length;
    const paginatedItems = items.slice(offset, offset + limit);

    return {
      items: paginatedItems,
      total,
      limit,
      offset,
    };
  }

  async getDetailRecords(
    shopId: string,
    dashboardType: string,
    limit: number = 50,
    offset: number = 0,
    startDate?: string,
    endDate?: string,
    sortBy: string = 'recordDate',
    sortOrder: 'asc' | 'desc' = 'desc',
    filters?: FieldFilterItem[],
    periodType: PeriodType = 'daily',
    datasetId?: string,
    projectId?: string,
    dimensionField?: string,
  ): Promise<{
    items: Array<{
      id: string;
      recordDate: string;
      subjectKey: string | null;
      subjectName: string | null;
      groupKey: string | null;
      data: Record<string, unknown>;
      compare?: {
        [field: string]: {
          value: number | null;
          status: 'up' | 'down' | 'no_data';
        };
      };
    }>;
    total: number;
    limit: number;
    offset: number;
  }> {
    if (!shopId) throw new BadRequestException('缺少 shopId 参数');
    if (!dashboardType) throw new BadRequestException('缺少 dashboardType 参数');

    const safeLimit = Number.isFinite(limit)
      ? Math.min(100, Math.max(1, Math.floor(limit)))
      : 50;
    const safeOffset = Number.isFinite(offset)
      ? Math.max(0, Math.floor(offset))
      : 0;

    const {
      currentStart: start,
      currentEnd: end,
      previousStart: prevStart,
      previousEnd: prevEnd,
    } = this.calculatePeriodRanges(periodType, startDate, endDate);
    const detailPrevStart = periodType === 'daily' && start
      ? dayjs(start).subtract(1, 'day').startOf('day').toDate()
      : prevStart;
    const detailPrevEnd = periodType === 'daily' && end
      ? dayjs(end).subtract(1, 'day').endOf('day').toDate()
      : prevEnd;

    // 多个数据集可能分别提供同一业务行的不同字段。先合并再筛选，
    // 避免同一日期在明细表中重复展示，也确保筛选器能访问合并后的字段。
    const records = this.applyFilters(
      this.mergeDetailRecords(
        await this.fetchRecordsInRange(shopId, dashboardType, start, end, datasetId, projectId, dimensionField),
      ),
      filters,
    );

    const prevRecords = detailPrevStart && detailPrevEnd
      ? this.applyFilters(
          this.mergeDetailRecords(
            await this.fetchRecordsInRange(
              shopId,
              dashboardType,
              detailPrevStart,
              detailPrevEnd,
              datasetId,
              projectId,
              dimensionField,
            ),
          ),
          filters,
        )
      : [];

    const buildCompareKey = (r: DataRecordWithData, date: dayjs.Dayjs) => {
      return JSON.stringify([
        r.shopId,
        date.format('YYYY-MM-DD'),
        r.subjectKey ?? '',
        r.subjectName ?? '',
        r.groupKey ?? '',
      ]);
    };

    const buildCurrentCompareKey = (r: DataRecordWithData) => {
      const dateD = dayjs(r.recordDate);
      if (periodType === 'daily') {
        return buildCompareKey(r, dateD.subtract(1, 'day'));
      }
      if (periodType === 'weekly') {
        return buildCompareKey(r, dateD.subtract(1, 'week'));
      }
      return buildCompareKey(r, dateD.subtract(1, 'month'));
    };

    const prevRecordMap = new Map<string, DataRecordWithData>();
    for (const r of prevRecords) {
      const key = buildCompareKey(r, dayjs(r.recordDate));
      prevRecordMap.set(key, r);
    }

    // 识别数值字段
    const allRecords = [...records, ...prevRecords];
    const numericFields = new Set<string>();
    for (const r of allRecords) {
      for (const [k, v] of Object.entries(r.parsedData)) {
        if (this.tryGetNumericValue(v) !== null) {
          numericFields.add(k);
        }
      }
    }
    records.sort((a, b) => {
      let av: unknown, bv: unknown;
      if (sortBy === 'recordDate') {
        av = a.recordDate.getTime();
        bv = b.recordDate.getTime();
      } else if (sortBy === 'subjectKey') {
        av = a.subjectKey ?? '';
        bv = b.subjectKey ?? '';
      } else if (sortBy === 'subjectName') {
        av = a.subjectName ?? '';
        bv = b.subjectName ?? '';
      } else {
        av = a.parsedData[sortBy];
        bv = b.parsedData[sortBy];
      }
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortOrder === 'asc' ? av - bv : bv - av;
      }
      const as = String(av);
      const bs = String(bv);
      return sortOrder === 'asc' ? as.localeCompare(bs) : bs.localeCompare(as);
    });

    const total = records.length;
    const items = records.slice(safeOffset, safeOffset + safeLimit).map((r) => {
      const compare: Record<string, { value: number | null; status: 'up' | 'down' | 'no_data' }> = {};
      const prevKey = buildCurrentCompareKey(r);
      const prevRecord = prevRecordMap.get(prevKey);

      for (const field of numericFields) {
        const currentVal = this.tryGetNumericValue(r.parsedData[field]);
        const prevVal = this.tryGetNumericValue(prevRecord?.parsedData?.[field]);

        if (
          currentVal === null ||
          prevVal === null ||
          prevVal === 0
        ) {
          compare[field] = { value: null, status: 'no_data' };
        } else {
          const change = ((currentVal - prevVal) / prevVal) * 100;
          compare[field] = {
            value: change,
            status: change >= 0 ? 'up' : 'down',
          };
        }
      }

      return {
        id: r.id,
        recordDate: dayjs(r.recordDate).format('YYYY-MM-DD'),
        subjectKey: r.subjectKey,
        subjectName: r.subjectName,
        groupKey: r.groupKey,
        data: r.parsedData,
        compare,
      };
    });

    return { items, total, limit: safeLimit, offset: safeOffset };
  }

  async getAnomalies(
    shopId: string,
    dashboardType: string,
    threshold: number = 25,
    startDate?: string,
    endDate?: string,
    filters?: FieldFilterItem[],
    datasetId?: string,
    projectId?: string,
    dimensionField?: string,
  ): Promise<AnomaliesResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    const anomalyRules = await this.prisma.biAnomalyRule.findMany({
      where: { shopId, dashboardType, isEnabled: true },
      orderBy: { sortOrder: 'asc' },
    });

    const end = endDate ? dayjs(endDate).endOf('day') : biTodayEnd();
    const start = startDate ? dayjs(startDate).startOf('day') : end.subtract(30, 'day').startOf('day');
    const extendedStart = start.subtract(1, 'day').startOf('day');

    const records = this.applyFilters(
      this.mergeDetailRecords(
        await this.fetchRecordsInRange(
          shopId,
          dashboardType,
          extendedStart.toDate(),
          end.toDate(),
          datasetId,
          projectId,
          dimensionField,
        ),
      ),
      filters,
    );

    const anomalies: AnomalyItem[] = [];
    const numericFields = anomalyRules.length > 0
      ? anomalyRules.map((r) => r.fieldKey)
      : this.inferNumericFields(records).slice(0, 5);

    const dailyByField = new Map<string, Map<string, number>>();

    for (const record of records) {
      const dateStr = dayjs(record.recordDate).format('YYYY-MM-DD');
      for (const field of numericFields) {
        const val = this.getNumericValue(record.parsedData[field]);
        if (!dailyByField.has(field)) {
          dailyByField.set(field, new Map());
        }
        const dayMap = dailyByField.get(field)!;
        dayMap.set(dateStr, (dayMap.get(dateStr) ?? 0) + val);
      }
    }

    const sortedDates = Array.from(
      new Set(records.map((r) => dayjs(r.recordDate).format('YYYY-MM-DD'))),
    ).sort((a, b) => a.localeCompare(b));

    for (const field of numericFields) {
      const dayMap = dailyByField.get(field);
      if (!dayMap) continue;

      const rule = anomalyRules.find((r) => r.fieldKey === field);
      const effectiveThreshold = rule?.threshold ?? threshold;
      const direction = rule?.direction ?? 'both';
      const minValue = rule?.minValue ?? 0;

      for (let i = 1; i < sortedDates.length; i++) {
        const currDate = sortedDates[i];
        const prevDate = sortedDates[i - 1];
        const currentValue = dayMap.get(currDate) ?? 0;
        const previousValue = dayMap.get(prevDate) ?? 0;

        if (currentValue < minValue && previousValue < minValue) continue;
        if (previousValue === 0 && currentValue === 0) continue;

        const changePercent = previousValue !== 0
          ? ((currentValue - previousValue) / Math.abs(previousValue)) * 100
          : currentValue > 0 ? 100 : -100;

        const absChange = Math.abs(changePercent);
        if (absChange < effectiveThreshold) continue;

        const dir: 'up' | 'down' = changePercent > 0 ? 'up' : 'down';
        if (direction !== 'both' && direction !== dir) continue;

        anomalies.push({
          date: currDate,
          field,
          currentValue,
          previousValue,
          changePercent,
          direction: dir,
        });
      }
    }

    anomalies.sort((a, b) => dayjs(b.date).valueOf() - dayjs(a.date).valueOf());

    let hasSpendNoConversion = false;
    const spendFields = ['spend', 'cost', '花费', '支出', '消费'];
    const conversionFields = ['conversion', 'order', 'deal', '成交', '订单', '转化'];
    const availableFields = this.inferNumericFields(records);

    const spendField = spendFields.find((f) => availableFields.includes(f));
    const convField = conversionFields.find((f) => availableFields.includes(f));

    if (spendField && convField) {
      hasSpendNoConversion = records.some((r) => {
        const spend = this.getNumericValue(r.parsedData[spendField]);
        const conv = this.getNumericValue(r.parsedData[convField]);
        return spend > 0 && conv === 0;
      });
    }

    return {
      anomalies,
      total: anomalies.length,
      threshold,
      hasSpendNoConversion,
    };
  }

  async getDashboardMeta(
    shopId: string,
    dashboardType: string,
    datasetId?: string,
    projectId?: string,
    dimensionField?: string,
  ): Promise<DashboardMetaResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    await this.validateShopScope(shopId);
    const scope = await this.buildShopScope(shopId, projectId);

    const datasets = await this.prisma.biDataset.findMany({
      where: datasetId
        ? { id: datasetId, ...scope, dashboardType, status: 'completed' }
        : { ...scope, dashboardType, status: 'completed' },
      select: { id: true, updatedAt: true },
    });
    const datasetIds = datasets.map((dataset) => dataset.id);
    // 主体口径随看板变化（运营=店铺、客服=客服），必须走同一套记录增强逻辑，
    // 不能直接用 DB 里的 subjectKey 统计。
    const [dateRangeResult, subjectRecords] = await Promise.all([
      this.prisma.biDataRecord.aggregate({
        where: { ...scope, datasetId: { in: datasetIds } },
        _min: { recordDate: true },
        _max: { recordDate: true },
      }),
      this.fetchRecordsInRange(shopId, dashboardType, undefined, undefined, datasetId, projectId, dimensionField),
    ]);

    const lastDataset = await this.prisma.biDataset.findFirst({
      where: { ...scope, ...(datasetId ? { id: datasetId } : {}), dashboardType, status: 'completed' },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });

    const subjectKeys = new Set(
      subjectRecords.map((record) => record.subjectKey ?? record.subjectName ?? '__null__'),
    );
    const minDate = dateRangeResult._min?.recordDate;
    const maxDate = dateRangeResult._max?.recordDate;

    return {
      subjectCount: subjectKeys.size,
      dateRange: {
        start: minDate ? dayjs(minDate).format('YYYY-MM-DD') : '',
        end: maxDate ? dayjs(maxDate).format('YYYY-MM-DD') : '',
      },
      dataSourceInfo: {
        datasetCount: datasets.length,
        lastUpdate: lastDataset?.updatedAt
          ? dayjs(lastDataset.updatedAt).format('YYYY-MM-DD HH:mm:ss')
          : null,
      },
      generatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    };
  }

  async getAnalysisSchema(
    shopId: string,
    dashboardType: string,
    datasetId?: string,
    projectId?: string,
  ) {
    const shop = await this.validateShopScope(shopId);
    const scope = await this.buildShopScope(shopId, projectId);

    const datasets = await this.prisma.biDataset.findMany({
      where: { ...scope, dashboardType, status: 'completed' },
      select: {
        id: true,
        name: true,
        sourceType: true,
        sourceName: true,
        rowCount: true,
        updatedAt: true,
        apiSource: { select: { id: true, name: true, sourceType: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const records = this.mergeDetailRecords(
      await this.fetchRecordsInRange(shopId, dashboardType, undefined, undefined, datasetId, projectId),
    );
    const mappings = await this.prisma.biFieldMapping.findMany({
      where: { ...scope, dashboardType },
      orderBy: { sortOrder: 'asc' },
    });
    const mappingByTarget = new Map(mappings.map((item) => [item.targetField, item]));
    const profileMap = new Map<string, {
      nonNullCount: number;
      numericCount: number;
      booleanCount: number;
      dateCount: number;
      distinct: Set<string>;
      samples: unknown[];
      numericMin: number;
      numericMax: number;
      numericSum: number;
    }>();
    const ensureProfile = (field: string) => {
      let profile = profileMap.get(field);
      if (!profile) {
        profile = {
          nonNullCount: 0,
          numericCount: 0,
          booleanCount: 0,
          dateCount: 0,
          distinct: new Set<string>(),
          samples: [],
          numericMin: Infinity,
          numericMax: -Infinity,
          numericSum: 0,
        };
        profileMap.set(field, profile);
      }
      return profile;
    };
    const addValue = (field: string, value: unknown) => {
      const profile = ensureProfile(field);
      if (value == null || value === '') return;
      profile.nonNullCount += 1;
      const distinctKey = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (profile.distinct.size < 10_000) profile.distinct.add(distinctKey);
      if (profile.samples.length < 5 && !profile.samples.some((item) => String(item) === String(value))) {
        profile.samples.push(value);
      }
      if (typeof value === 'boolean') profile.booleanCount += 1;
      const numeric = this.tryGetNumericValue(value);
      if (numeric !== null) {
        profile.numericCount += 1;
        profile.numericMin = Math.min(profile.numericMin, numeric);
        profile.numericMax = Math.max(profile.numericMax, numeric);
        profile.numericSum += numeric;
      }
      if (isDateValue(value) && dayjs(String(value)).isValid()) {
        profile.dateCount += 1;
      }
    };

    for (const record of records) {
      addValue('recordDate', dayjs(record.recordDate).format('YYYY-MM-DD'));
      addValue('subjectKey', record.subjectKey);
      addValue('subjectName', record.subjectName);
      addValue('groupKey', record.groupKey);
      for (const [field, value] of Object.entries(record.parsedData)) {
        if (!['recordDate', 'subjectKey', 'subjectName', 'groupKey'].includes(field)) addValue(field, value);
      }
    }

    const systemLabels: Record<string, string> = {
      recordDate: '记录日期',
      subjectKey: '主体标识',
      subjectName: '主体名称',
      groupKey: '分组',
      ...BI_DIMENSION_LABELS,
      __bi_projectName: '项目名称',
      __bi_shopName: '店铺名称',
      __bi_agentName: '成员名称',
    };
    const fieldNames = Array.from(new Set([
      'recordDate',
      'subjectKey',
      'subjectName',
      'groupKey',
      ...mappings.map((item) => item.targetField),
      ...profileMap.keys(),
    ])).filter((field) => !/^__bi_.*Name$/.test(field)
      // 项目/店铺/客服的内部标识（客服还是 JSON 复合键）不对外暴露，统一用上传表里的名称列和顶部筛选器
      && !['__bi_project', '__bi_shop', '__bi_agent'].includes(field));
    const totalRows = records.length;
    // 当前数据集里完全没有值的字段不进入字段列表，避免用户选到永远查不出结果的空字段
    const fields = fieldNames.filter((field) => ensureProfile(field).nonNullCount > 0).map((field) => {
      const profile = ensureProfile(field);
      const mapping = mappingByTarget.get(field);
      // 上传时的字段类型（如百分比、带千分位的数字常被标成文本）不应盖过实际数据：
      // 非空值里 95% 以上能解析为数字时按数值处理，否则筛选只能用文本比较，结果会不符预期。
      const numericRatio = profile.nonNullCount > 0 ? profile.numericCount / profile.nonNullCount : 0;
      const dateRatio = profile.nonNullCount > 0 ? profile.dateCount / profile.nonNullCount : 0;
      const looksLikeCode = profile.samples.some((value) => /^0\d+$/.test(String(value).trim()));
      // 字段映射允许选细分类型（金额/百分比/日期时间等），这里统一归一到四大语义类型
      const rawMappedType = mapping ? normalizeFieldType(mapping.fieldType) : undefined;
      // 上传时的字段类型只是按列名猜的（如列名含「商品」被当成数值），
      // 实际值绝大多数不是数字时以数据为准，按文本维度处理，否则文本列会被当成指标求和。
      const mappedType = rawMappedType === 'number' && numericRatio < 0.5 ? undefined : rawMappedType;
      // 布尔列（是否…）在 JSON 里是 true/false，tryGetNumericValue 会把它当成 1/0，
      // 必须先按布尔判定，否则会被当成数值指标去求和。
      const allBoolean = profile.nonNullCount > 0 && profile.booleanCount === profile.nonNullCount;
      const inferredType = field === 'recordDate'
        ? 'date'
        : allBoolean
          ? 'boolean'
          : isDimensionField(field) || ['subjectKey', 'subjectName', 'groupKey'].includes(field)
            ? 'string'
            : numericRatio >= 0.95 && !looksLikeCode && mappedType !== 'date'
              ? 'number'
              : mappedType === 'string' && dateRatio >= 0.95
                ? 'date'
                : mappedType
            ?? (profile.nonNullCount > 0 && profile.booleanCount === profile.nonNullCount
              ? 'boolean'
              // 前导零的编号（工号 001、订单号 0001）即使全是数字也必须留在文本维度，
              // 否则会被当成数值指标参与求和，筛选也会退化成数值区间。
              : profile.nonNullCount > 0 && profile.numericCount / profile.nonNullCount >= 0.8 && !looksLikeCode
                ? 'number'
                : profile.nonNullCount > 0 && profile.dateCount / profile.nonNullCount >= 0.8
                  ? 'date'
                  : 'string');
      const nullRate = totalRows > 0
        ? Math.round((1 - profile.nonNullCount / totalRows) * 10_000) / 100
        : 0;
      const selectable = inferredType === 'boolean' || (inferredType === 'string' && !isFreeTextField(field) && (
        isDimensionField(field) || ['subjectKey', 'subjectName', 'groupKey'].includes(field)
        || (profile.distinct.size > 0 && profile.distinct.size <= 100)
      ));
      const labels = new Map<string, string>();
      if (field in BI_DIMENSION_LABELS) {
        const nameField = `${field}Name`;
        for (const record of records) {
          const raw = record.parsedData[field];
          if (raw != null) labels.set(String(raw), String(record.parsedData[nameField] ?? raw));
        }
      }
      return {
        field,
        label: systemLabels[field] || mapping?.sourceField || field,
        type: inferredType,
        role: inferredType === 'number' ? 'metric' : 'dimension',
        filterControl: selectable ? 'select' : inferredType === 'number' ? 'number' : inferredType === 'date' ? 'date' : 'input',
        options: selectable ? [...profile.distinct].sort((a, b) => String(a).localeCompare(String(b))).slice(0, 200).map((value) => ({
          value,
          label: labels.get(value) ?? (inferredType === 'boolean' ? value === 'true' ? '是' : '否' : field === '__bi_platform' ? PLATFORM_LABELS[value] ?? value : value),
        })) : [],
        optionsTruncated: selectable && profile.distinct.size > 200,
        recommendedAggregation: inferredType === 'number' ? metricAggregation(field) : null,
        nonNullCount: profile.nonNullCount,
        nullRate,
        distinctCount: profile.distinct.size,
        samples: profile.samples,
        numericStats: inferredType === 'number' && profile.numericCount > 0
          ? {
              min: profile.numericMin,
              max: profile.numericMax,
              avg: profile.numericSum / profile.numericCount,
            }
          : null,
        sourceField: mapping?.sourceField ?? null,
        // 原始字段类型（number / percent / currency / date …）。上面的 type 已归一成
        // 四大语义类型，百分比会退化成 number，明细表需要这个原始类型才能按百分比渲染。
        fieldType: mapping?.fieldType ?? null,
        required: mapping?.isRequired ?? false,
      };
    });

    const totalCells = totalRows * fields.length;
    const populatedCells = fields.reduce((sum, field) => sum + field.nonNullCount, 0);
    const completeness = totalCells > 0
      ? Math.round((populatedCells / totalCells) * 10_000) / 100
      : 0;
    const identitySet = new Set<string>();
    let duplicateRows = 0;
    for (const record of records) {
      const identity = JSON.stringify([
        record.shopId,
        dayjs(record.recordDate).format('YYYY-MM-DD'),
        record.subjectKey,
        record.subjectName,
        record.groupKey,
        record.parsedData,
      ]);
      if (identitySet.has(identity)) duplicateRows += 1;
      else identitySet.add(identity);
    }
    const newestRecordAt = records.length > 0
      ? records.reduce((latest, record) => record.recordDate > latest ? record.recordDate : latest, records[0].recordDate)
      : null;
    const freshnessDays = newestRecordAt
      ? Math.max(0, dayjs().startOf('day').diff(dayjs(newestRecordAt).startOf('day'), 'day'))
      : null;
    const warnings: string[] = [];
    if (totalRows === 0) warnings.push('当前范围没有可分析数据');
    if (completeness < 80 && totalRows > 0) warnings.push(`字段完整率仅 ${completeness}%`);
    if (duplicateRows > 0) warnings.push(`检测到 ${duplicateRows} 条完全重复记录`);
    if (freshnessDays !== null && freshnessDays > 7) warnings.push(`最新业务数据距今 ${freshnessDays} 天`);
    const sparseFields = fields.filter((field) => field.nullRate >= 50).length;
    if (sparseFields > 0) warnings.push(`${sparseFields} 个字段的空值率不低于 50%`);

    return {
      shop,
      dashboardType,
      datasetId: datasetId ?? null,
      fields,
      datasets: datasets.map((item) => ({
        id: item.id,
        name: item.name,
        sourceType: item.sourceType,
        sourceName: item.sourceName,
        rowCount: item.rowCount,
        updatedAt: item.updatedAt,
        apiSource: item.apiSource,
      })),
      quality: {
        totalRows,
        fieldCount: fields.length,
        completeness,
        duplicateRows,
        newestRecordAt: newestRecordAt ? dayjs(newestRecordAt).format('YYYY-MM-DD') : null,
        freshnessDays,
        warningCount: warnings.length,
        warnings,
      },
      generatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    };
  }

  async analyze(dto: AnalyzeBiDataDto) {
    const start = dto.startDate ? dayjs(dto.startDate).startOf('day').toDate() : undefined;
    const end = dto.endDate ? dayjs(dto.endDate).endOf('day').toDate() : undefined;
    const records = this.applyFilters(
      this.mergeDetailRecords(
          await this.fetchRecordsInRange(
          dto.shopId,
          dto.dashboardType,
          start,
          end,
          dto.datasetId,
          dto.projectId,
          dto.dimensionField,
        ),
      ),
      dto.filters,
    );
    const dimensions = Array.from(new Set(dto.dimensions ?? [])).slice(0, 3);
    const metrics = dto.metrics.slice(0, 8).map((metric, index) => ({
      ...metric,
      alias: metric.alias?.trim() || `${metric.aggregation}_${metric.field}_${index + 1}`,
    }));
    const groups = new Map<string, {
      dimensions: Record<string, unknown>;
      labels: Record<string, unknown>;
      metrics: Map<string, AnalysisAccumulator>;
      rowCount: number;
    }>();
    const globalMetrics = new Map<string, AnalysisAccumulator>();
    const createAccumulator = (): AnalysisAccumulator => ({
      sum: 0,
      count: 0,
      numericCount: 0,
      min: Infinity,
      max: -Infinity,
      distinct: new Set<string>(),
      weightedSum: 0,
      weightSum: 0,
      weightCount: 0,
    });
    const getFieldValue = (record: DataRecordWithData, field: string) => {
      if (field === 'recordDate') {
        return this.getPeriodKey(record.recordDate, dto.dateGranularity ?? 'daily');
      }
      if (field === 'subjectKey') return record.subjectKey;
      if (field === 'subjectName') return record.subjectName;
      if (field === 'groupKey') return record.groupKey;
      return record.parsedData[field];
    };
    const applyMetric = (
      accumulator: AnalysisAccumulator,
      rawValue: unknown,
      field: string,
      record: DataRecordWithData,
    ) => {
      if (field === '__rows') {
        accumulator.count += 1;
        accumulator.numericCount += 1;
        accumulator.sum += 1;
        accumulator.min = Math.min(accumulator.min, 1);
        accumulator.max = Math.max(accumulator.max, 1);
        return;
      }
      if (rawValue == null || rawValue === '') return;
      accumulator.count += 1;
      const distinctKey = typeof rawValue === 'object' ? JSON.stringify(rawValue) : String(rawValue);
      if (accumulator.distinct.size < 100_000) accumulator.distinct.add(distinctKey);
      const numeric = this.tryGetNumericValue(rawValue);
      if (numeric !== null) {
        accumulator.numericCount += 1;
        accumulator.sum += numeric;
        accumulator.min = Math.min(accumulator.min, numeric);
        accumulator.max = Math.max(accumulator.max, numeric);
        const weight = metricWeight(field, record.parsedData);
        if (weight !== null) {
          accumulator.weightedSum += numeric * weight;
          accumulator.weightSum += weight;
          accumulator.weightCount += 1;
        }
      }
    };
    const finishMetric = (accumulator: AnalysisAccumulator, aggregation: BiAnalysisAggregation) => {
      if (aggregation === 'count') return accumulator.count;
      if (aggregation === 'distinct_count') return accumulator.distinct.size;
      if (accumulator.numericCount === 0) return null;
      if (aggregation === 'avg') return accumulator.weightCount === accumulator.numericCount && accumulator.weightSum > 0
        ? accumulator.weightedSum / accumulator.weightSum : accumulator.sum / accumulator.numericCount;
      if (aggregation === 'max') return accumulator.max === -Infinity ? null : accumulator.max;
      if (aggregation === 'min') return accumulator.min === Infinity ? null : accumulator.min;
      return accumulator.sum;
    };

    for (const record of records) {
      const dimensionValues = Object.fromEntries(
        dimensions.map((dimension) => [dimension, getFieldValue(record, dimension) ?? '未填写']),
      );
      const groupKey = JSON.stringify(dimensions.map((dimension) => dimensionValues[dimension]));
      let group = groups.get(groupKey);
      if (!group) {
        group = { dimensions: dimensionValues, labels: Object.fromEntries(dimensions.map((field) => [field, record.parsedData[`${field}Name`] ?? dimensionValues[field]])), metrics: new Map(), rowCount: 0 };
        groups.set(groupKey, group);
      }
      group.rowCount += 1;
      for (const metric of metrics) {
        const groupAccumulator = group.metrics.get(metric.alias) ?? createAccumulator();
        const globalAccumulator = globalMetrics.get(metric.alias) ?? createAccumulator();
        const rawValue = getFieldValue(record, metric.field);
        applyMetric(groupAccumulator, rawValue, metric.field, record);
        applyMetric(globalAccumulator, rawValue, metric.field, record);
        group.metrics.set(metric.alias, groupAccumulator);
        globalMetrics.set(metric.alias, globalAccumulator);
      }
    }

    let rows = Array.from(groups.values()).map((group) => ({
      ...group.dimensions,
      __dimensionLabels: group.labels,
      ...Object.fromEntries(metrics.map((metric) => [
        metric.alias,
        finishMetric(group.metrics.get(metric.alias) ?? createAccumulator(), metric.aggregation),
      ])),
      __rowCount: group.rowCount,
    }));
    const orderBy = dto.orderBy && (dimensions.includes(dto.orderBy) || metrics.some((metric) => metric.alias === dto.orderBy))
      ? dto.orderBy
      : metrics[0]?.alias;
    if (orderBy) {
      rows.sort((left, right) => {
        const leftValue = left[orderBy as keyof typeof left];
        const rightValue = right[orderBy as keyof typeof right];
        const leftNumber = Number(leftValue);
        const rightNumber = Number(rightValue);
        const comparison = Number.isFinite(leftNumber) && Number.isFinite(rightNumber)
          ? leftNumber - rightNumber
          : String(leftValue ?? '').localeCompare(String(rightValue ?? ''), 'zh-CN');
        return dto.orderDir === 'asc' ? comparison : -comparison;
      });
    }
    const totalGroups = rows.length;
    rows = rows.slice(0, dto.limit ?? 200);

    return {
      columns: [
        ...dimensions.map((field) => ({ key: field, field, kind: 'dimension' as const })),
        ...metrics.map((metric) => ({
          key: metric.alias,
          field: metric.field,
          aggregation: metric.aggregation,
          kind: 'metric' as const,
        })),
      ],
      rows,
      totals: Object.fromEntries(metrics.map((metric) => [
        metric.alias,
        finishMetric(globalMetrics.get(metric.alias) ?? createAccumulator(), metric.aggregation),
      ])),
      meta: {
        sourceRowCount: records.length,
        totalGroups,
        returnedRows: rows.length,
        truncated: rows.length < totalGroups,
        dimensions,
        dateGranularity: dto.dateGranularity ?? 'daily',
        generatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      },
    };
  }

  private applyFilters(
    records: DataRecordWithData[],
    filters?: FieldFilterItem[],
  ): DataRecordWithData[] {
    if (!filters || filters.length === 0) return records;

    return records.filter((record) => {
      return filters.every((filter) => {
        const { field, operator, value } = filter;
        return matchesBiFilter(this.getRecordField(record, field), operator, value);
      });
    });
  }

  private getRecordField(record: DataRecordWithData, field: string): unknown {
    if (field === 'recordDate') return dayjs(record.recordDate).format('YYYY-MM-DD');
    if (field === 'subjectKey') return record.subjectKey;
    if (field === 'subjectName') return record.subjectName;
    if (field === 'groupKey') return record.groupKey;
    return record.parsedData[field];
  }

  async getFilterOptions(shopId: string, dashboardType: string, field: string, search = '', datasetId?: string, projectId?: string, dimensionField?: string) {
    const records = this.mergeDetailRecords(await this.fetchRecordsInRange(shopId, dashboardType, undefined, undefined, datasetId, projectId, dimensionField));
    const values = new Map<string, string>();
    const needle = search.trim().toLocaleLowerCase();
    for (const record of records) {
      const raw = this.getRecordField(record, field);
      if (raw == null || raw === '' || typeof raw === 'object') continue;
      const value = String(raw);
      const label = field in BI_DIMENSION_LABELS ? String(record.parsedData[`${field}Name`] ?? raw) : value;
      if (!needle || `${value} ${label}`.toLocaleLowerCase().includes(needle)) values.set(value, label);
    }
    return { options: [...values].sort(([a], [b]) => a.localeCompare(b)).slice(0, 200).map(([value, label]) => ({ value, label })), total: values.size };
  }

  async getExportRecords(shopId: string, dashboardType: string, startDate?: string, endDate?: string, filters?: FieldFilterItem[], datasetId?: string, projectId?: string, dimensionField?: string) {
    return this.applyFilters(this.mergeDetailRecords(await this.fetchRecordsInRange(
      shopId, dashboardType,
      startDate ? dayjs(startDate).startOf('day').toDate() : undefined,
      endDate ? dayjs(endDate).endOf('day').toDate() : undefined,
      datasetId,
      projectId,
      dimensionField,
    )), filters).map((record) => ({
      ...record.parsedData,
      id: record.id,
      recordDate: dayjs(record.recordDate).format('YYYY-MM-DD'),
      subjectKey: record.subjectKey,
      subjectName: record.subjectName,
      groupKey: record.groupKey,
    }));
  }

  private async validateShopScope(shopId: string) {
    if (!shopId) throw new BadRequestException('缺少 shopId 参数');
    if (shopId === ALL_BI_SHOPS) return { id: ALL_BI_SHOPS, name: '全部店铺' };
    const shop = await this.prisma.biShop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true, tenantId: true },
    });
    if (!shop) throw new NotFoundException('店铺不存在');
    // 双重保险：Prisma 中间件在 multi 模式下已按 tenantId 过滤，
    // 这里再显式比对一次，防止将来有查询走 raw SQL 绕过中间件时出现越权。
    if (isMultiTenant() && shop.tenantId && shop.tenantId !== currentTenantId()) {
      throw new NotFoundException('店铺不存在');
    }
    return { id: shop.id, name: shop.name };
  }

  /**
   * 合并不同数据集中代表同一业务行的记录。
   *
   * - 日期相同且主体/分组维度兼容时，把动态字段合并到同一行。
   * - 没有主体维度的日汇总数据，在每个数据集当天只有一行时按日期合并。
   * - 同一数据集中的记录永不互相合并，避免把源文件中的真实多行压成一行。
   * - 字段冲突时使用较新记录中的非空值，空值不会覆盖已有数据。
   */
  private mergeDetailRecords(records: DataRecordWithData[]): DataRecordWithData[] {
    if (records.length <= 1) return records;

    type MergeGroup = {
      record: DataRecordWithData;
      datasetIds: Set<string>;
    };

    const recordsByDate = new Map<string, DataRecordWithData[]>();
    for (const record of records) {
      const dateKey = JSON.stringify([record.shopId, record.parsedData.__bi_project, dayjs(record.recordDate).format('YYYY-MM-DD')]);
      const dateRecords = recordsByDate.get(dateKey) ?? [];
      dateRecords.push(record);
      recordsByDate.set(dateKey, dateRecords);
    }

    const result: DataRecordWithData[] = [];
    for (const dateRecords of recordsByDate.values()) {
      const sortedRecords = [...dateRecords].sort((a, b) => {
        const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
        return createdDiff !== 0 ? createdDiff : a.id.localeCompare(b.id);
      });
      const dimensionedRecords = sortedRecords.filter((record) => this.hasDetailDimensions(record));
      const dateOnlyRecords = sortedRecords.filter((record) => !this.hasDetailDimensions(record));
      const groups: MergeGroup[] = [];

      for (const record of dimensionedRecords) {
        const matches = groups
          .map((group, index) => ({
            index,
            score: group.datasetIds.has(record.datasetId)
              ? -1
              : this.getDetailIdentityMatchScore(group.record, record),
          }))
          .filter((candidate) => candidate.score > 0)
          .sort((a, b) => b.score - a.score);

        // 如果最高分同时匹配多个主体，无法可靠判断归属，保留为独立行。
        const bestMatch = matches[0];
        const hasAmbiguousMatch = Boolean(
          bestMatch && matches[1] && matches[1].score === bestMatch.score,
        );
        if (!bestMatch || hasAmbiguousMatch) {
          groups.push({ record, datasetIds: new Set([record.datasetId]) });
          continue;
        }

        const group = groups[bestMatch.index];
        group.record = this.mergeDetailRecordValues(group.record, record);
        group.datasetIds.add(record.datasetId);
      }

      if (dateOnlyRecords.length > 0) {
        const datasetCounts = new Map<string, number>();
        for (const record of dateOnlyRecords) {
          datasetCounts.set(record.datasetId, (datasetCounts.get(record.datasetId) ?? 0) + 1);
        }
        const canMergeDateOnly = Array.from(datasetCounts.values()).every((count) => count === 1);

        if (canMergeDateOnly) {
          const canAttachToOnlyDimensionedGroup =
            groups.length === 1 &&
            dateOnlyRecords.every((record) => !groups[0].datasetIds.has(record.datasetId));
          const targetGroup = canAttachToOnlyDimensionedGroup
            ? groups[0]
            : { record: dateOnlyRecords[0], datasetIds: new Set([dateOnlyRecords[0].datasetId]) };
          const recordsToMerge = canAttachToOnlyDimensionedGroup
            ? dateOnlyRecords
            : dateOnlyRecords.slice(1);

          for (const record of recordsToMerge) {
            targetGroup.record = this.mergeDetailRecordValues(targetGroup.record, record);
            targetGroup.datasetIds.add(record.datasetId);
          }
          if (!canAttachToOnlyDimensionedGroup) groups.push(targetGroup);
        } else {
          // 同一数据集同一天存在多条无主体记录时无法安全配对，保持原始行。
          for (const record of dateOnlyRecords) {
            groups.push({ record, datasetIds: new Set([record.datasetId]) });
          }
        }
      }

      result.push(...groups.map((group) => group.record));
    }

    return result;
  }

  private hasDetailDimensions(record: DataRecordWithData): boolean {
    return Boolean(record.subjectKey || record.subjectName || record.groupKey || record.parsedData.__bi_agent);
  }

  private getDetailIdentityMatchScore(
    left: DataRecordWithData,
    right: DataRecordWithData,
  ): number {
    if (left.shopId !== right.shopId) return -1;
    for (const field of ['__bi_project', '__bi_agent']) {
      const a = left.parsedData[field];
      const b = right.parsedData[field];
      if (a != null && b != null && a !== b) return -1;
    }
    const dimensions: Array<[string | null, string | null, number]> = [
      [left.subjectKey, right.subjectKey, 4],
      [left.subjectName, right.subjectName, 2],
      [left.groupKey, right.groupKey, 1],
    ];
    let score = 0;
    if (left.parsedData.__bi_agent && left.parsedData.__bi_agent === right.parsedData.__bi_agent) score += 4;

    for (const [leftValue, rightValue, weight] of dimensions) {
      if (!leftValue || !rightValue) continue;
      if (leftValue.trim().toLowerCase() !== rightValue.trim().toLowerCase()) return -1;
      score += weight;
    }

    return score;
  }

  private mergeDetailRecordValues(
    older: DataRecordWithData,
    newer: DataRecordWithData,
  ): DataRecordWithData {
    const mergedData = { ...older.parsedData };
    for (const [field, value] of Object.entries(newer.parsedData)) {
      const existing = mergedData[field];
      const existingIsEmpty = existing == null || existing === '';
      const valueIsEmpty = value == null || value === '';
      if (!(field in mergedData) || existingIsEmpty || !valueIsEmpty) {
        mergedData[field] = valueIsEmpty && !existingIsEmpty ? existing : value;
      }
    }

    return {
      ...older,
      datasetId: newer.datasetId,
      subjectKey: newer.subjectKey ?? older.subjectKey,
      subjectName: newer.subjectName ?? older.subjectName,
      groupKey: newer.groupKey ?? older.groupKey,
      data: JSON.stringify(mergedData),
      createdAt: newer.createdAt > older.createdAt ? newer.createdAt : older.createdAt,
      parsedData: mergedData,
    };
  }

  private async fetchRecordsInRange(
    shopId: string,
    dashboardType: string,
    start?: Date,
    end?: Date,
    datasetId?: string,
    projectId?: string,
    dimensionField?: string,
  ): Promise<DataRecordWithData[]> {
    await this.validateShopScope(shopId);
    const shopScope = shopId === ALL_BI_SHOPS ? {} : { shopId };
    const datasetWhere: Prisma.BiDatasetWhereInput = datasetId
      ? { id: datasetId, ...shopScope, dashboardType, status: 'completed' }
      : { ...(await this.buildRecordDatasetScope(shopScope, projectId)), dashboardType, status: 'completed' };
    const datasets = await this.prisma.biDataset.findMany({
      where: datasetWhere,
      select: { id: true, projectId: true },
    });

    if (datasets.length === 0) {
      return [];
    }

    const datasetIds = datasets.map((d) => d.id);
    const datasetProjectMap = new Map(datasets.map((d) => [d.id, d.projectId ?? null]));

    const records = await this.prisma.biDataRecord.findMany({
      where: {
        datasetId: { in: datasetIds },
        ...(start || end ? { recordDate: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
      },
      orderBy: { recordDate: 'asc' },
    });

    const dimensionMapping = await this.loadDimensionMapping(dashboardType, projectId);
    const shops = await this.prisma.biShop.findMany({
      where: shopId === ALL_BI_SHOPS ? {} : { id: shopId },
    });
    const shopMap = new Map(shops.map((shop) => [shop.id, shop]));
    const configs = new Map(shops.map((shop) => [shop.id, fromJsonString<Record<string, unknown>>(shop.config, {})]));
    const parsedList = records.map((r) => fromJsonString<Record<string, unknown>>(r.data, {}));
    const rowProjectValues = new Set<string>();
    for (const data of parsedList) {
      const raw = pickFieldValue(data, PROJECT_FIELD_KEYS) ?? pickFieldValue(data, ['projectId', 'project_id', '项目ID']);
      if (raw) rowProjectValues.add(raw);
    }
    const projectCandidates = [...new Set([
      ...[...configs.values()].map((config) => (typeof config.projectId === 'string' ? config.projectId : null)),
      ...datasets.map((d) => d.projectId),
      ...rowProjectValues,
    ].filter((id): id is string => typeof id === 'string' && id.length > 0))];
    const projects = projectCandidates.length
      ? await this.prisma.hrmsProject.findMany({
          where: { OR: [{ id: { in: projectCandidates } }, { name: { in: projectCandidates } }] },
          select: { id: true, name: true },
        })
      : [];
    const projectNameById = new Map(projects.map((project) => [project.id, project.name]));
    const projectIdByName = new Map(projects.map((project) => [project.name, project.id]));

    const enriched = records.map((r, index) => {
      const data = parsedList[index];
      const shop = shopMap.get(r.shopId);
      const config = configs.get(r.shopId) ?? {};
      const firstValue = (keys: string[]) => keys.map((key) => data[key]).find((value) => value != null && value !== '');
      // 店铺维度：优先「维度映射」指定的列，其次自动识别上传表格里的店铺列
      // （店铺名称是数据字段，不在系统里维护）
      const rowShop = pickFieldValue(
        data,
        dimensionMapping.shopName ? [dimensionMapping.shopName] : [],
      ) ?? pickFieldValue(data, SHOP_FIELD_KEYS);
      const shopKey = rowShop ?? r.shopId;
      const shopName = rowShop ?? shop?.name ?? r.shopId;
      // 项目维度：数据行项目列 > 数据集所属项目（上传时选择） > 店铺配置的旧关联
      const rowProjectRaw = pickFieldValue(data, PROJECT_FIELD_KEYS) ?? pickFieldValue(data, ['projectId', 'project_id', '项目ID']);
      const rowProjectIsName = rowProjectRaw != null && !projectNameById.has(rowProjectRaw);
      const rowProjectId = rowProjectRaw
        ? projectIdByName.get(rowProjectRaw) ?? (projectNameById.has(rowProjectRaw) ? rowProjectRaw : null)
        : null;
      const resolvedProjectId =
        rowProjectId
        ?? datasetProjectMap.get(r.datasetId)
        ?? (typeof config.projectId === 'string' && config.projectId ? config.projectId : null);
      const projectName =
        (rowProjectIsName ? rowProjectRaw : null)
        ?? (resolvedProjectId ? projectNameById.get(resolvedProjectId) ?? null : null)
        ?? firstValue(['projectName', 'project_name', '项目名称', '项目']);
      const projectKey = resolvedProjectId ?? (projectName ? `name:${String(projectName)}` : UNASSIGNED_BI_PROJECT);
      // 客服维度：优先「维度映射」指定的客服名称/工号列，其次按常见列名自动识别
      const agentId = pickFieldValue(
        data,
        dimensionMapping.agentId ? [dimensionMapping.agentId] : [],
      ) ?? firstValue(AGENT_ID_FIELD_KEYS) ?? (dashboardType === 'service' ? r.subjectKey : undefined);
      const agentName = pickFieldValue(
        data,
        dimensionMapping.agentName ? [dimensionMapping.agentName] : [],
      ) ?? firstValue(AGENT_NAME_FIELD_KEYS) ?? (dashboardType === 'service' ? r.subjectName : undefined);
      const isServiceDashboard = dashboardType === 'service';
      const agentKey = agentId != null ? String(agentId) : agentName != null ? String(agentName) : undefined;
      // 通用看板维度：任意数据列作为分析主体（如渠道/地区/商品/部门），不再绑定店铺或客服语义
      const genericField = dimensionField?.trim();
      let genericDimensionValue: string | undefined;
      if (genericField) {
        const rawGeneric = genericField === 'subjectName'
          ? (agentName ?? shopName)
          : genericField === 'subjectKey'
            ? (agentKey ?? shopKey)
            : genericField === '__bi_shopName'
              ? shopName
              : genericField === '__bi_agentName'
                ? agentName
                : (data[genericField] ?? (data[`${genericField}Name`] as unknown));
        const text = rawGeneric == null ? '' : String(rawGeneric).trim();
        genericDimensionValue = text || '未分类';
      }
      // 主体口径：通用维度 > 客服看板以客服为维度 > 默认（运营=店铺）
      const subjectKey = genericDimensionValue != null
        ? genericDimensionValue
        : isServiceDashboard
          ? (agentKey ? `${shopKey}::${agentKey}` : (r.subjectKey ?? shopKey))
          : shopKey;
      const subjectName = genericDimensionValue != null
        ? genericDimensionValue
        : isServiceDashboard
          ? (agentName != null ? String(agentName) : (r.subjectName ?? agentKey ?? '未命名成员'))
          : shopName;
      return { ...r, subjectKey, subjectName, parsedData: {
        ...data,
        ...(genericDimensionValue != null ? { __bi_dimension: genericDimensionValue } : {}),
        __bi_project: projectKey,
        __bi_projectName: projectName ? String(projectName) : '未关联项目',
        __bi_shop: shopKey,
        __bi_shopName: shopName,
        __bi_platform: shop?.platform ?? 'other',
        ...(agentKey != null ? {
          __bi_agent: JSON.stringify([shopKey, agentKey]),
          __bi_agentName: String(agentName ?? agentKey),
        } : {}),
      } };
    });

    // 项目模式：记录层面再按项目过滤，兼容「数据集未挂项目但数据行自带项目列」的场景
    if (!projectId) return enriched;
    const targetProjectName = projectNameById.get(projectId);
    return enriched.filter((record) => this.matchesProject(record.parsedData, projectId, targetProjectName));
  }

  /**
   * 读取维度字段映射（店铺名称 / 客服名称 / 客服工号）。
   * 项目级配置优先于该看板的全局默认配置。
   */
  private async loadDimensionMapping(
    dashboardType: string,
    projectId?: string,
  ): Promise<{ shopName?: string; agentName?: string; agentId?: string }> {
    if (!dashboardType) return {};
    const rows = await this.prisma.biDimensionMapping.findMany({
      where: {
        dashboardType,
        projectId: projectId ? { in: [projectId, ''] } : '',
      },
      orderBy: { projectId: 'desc' },
    });
    const result: { shopName?: string; agentName?: string; agentId?: string } = {};
    for (const row of rows) {
      if (row.projectId && projectId && row.projectId !== projectId) continue;
      if (row.dimension === 'shopName' || row.dimension === 'agentName' || row.dimension === 'agentId') {
        if (!result[row.dimension]) result[row.dimension] = row.sourceField;
      }
    }
    return result;
  }

  // 判断一条记录是否归属指定项目
  private matchesProject(data: Record<string, unknown>, projectId: string, projectName?: string): boolean {
    const value = data.__bi_project;
    if (projectId === UNASSIGNED_BI_PROJECT) {
      return value == null || value === UNASSIGNED_BI_PROJECT;
    }
    return value === projectId || data.__bi_projectName === projectId || (projectName ? data.__bi_projectName === projectName : false);
  }

  // 解析项目下已关联的店铺 ID（兼容 config.projectId 旧关联方式）
  private async resolveProjectShopIds(projectId: string): Promise<string[]> {
    const shops = await this.prisma.biShop.findMany({ select: { id: true, projectId: true, config: true } });
    return shops
      .filter((shop) => {
        if (shop.projectId === projectId) return true;
        const config = fromJsonString<Record<string, unknown>>(shop.config, {});
        return config.projectId != null && String(config.projectId) === projectId;
      })
      .map((shop) => shop.id);
  }

  /**
   * 记录查询的数据集范围（项目模式）。
   * 项目下已关联店铺的数据集 + 数据行自带该项目标识的数据集，
   * 后者兼容「店铺未挂项目，但上传数据里带项目列」的场景。
   */
  private async buildRecordDatasetScope(
    shopScope: { shopId?: string },
    projectId?: string,
  ): Promise<Prisma.BiDatasetWhereInput> {
    if (!projectId) return shopScope;
    const [projectShops, project] = await Promise.all([
      this.resolveProjectShopIds(projectId),
      this.prisma.hrmsProject.findUnique({ where: { id: projectId }, select: { name: true } }),
    ]);
    const conditions: Prisma.BiDatasetWhereInput[] = [{ projectId }];
    if (projectShops.length > 0) {
      conditions.push({ shopId: { in: projectShops } });
    }
    conditions.push({ records: { some: { data: { contains: projectId } } } });
    if (project?.name) {
      conditions.push({ records: { some: { data: { contains: project.name } } } });
    }
    return { ...shopScope, OR: conditions };
  }

  /**
   * 生成店铺范围过滤条件。
   * - 未指定项目：沿用原店铺范围。
   * - 指定项目：收敛到该项目下的店铺；若项目尚未关联任何店铺，
   *   则退回店铺范围并由记录层面的项目标识兜底过滤。
   */
  private async buildShopScope(shopId: string, projectId?: string): Promise<{ shopId?: string | { in: string[] } }> {
    const base = shopId && shopId !== ALL_BI_SHOPS ? shopId : null;
    if (!projectId) return base ? { shopId: base } : {};
    const projectShops = await this.resolveProjectShopIds(projectId);
    const ids = base ? projectShops.filter((id) => id === base) : projectShops;
    if (!ids.length) return base ? { shopId: base } : {};
    return { shopId: { in: ids } };
  }

  private calculatePeriodRanges(
    periodType: PeriodType,
    startDate?: string,
    endDate?: string,
  ) {
    // 如果没有传日期范围，返回 undefined，查询全部数据
    if (!startDate && !endDate) {
      return {
        currentStart: undefined as Date | undefined,
        currentEnd: undefined as Date | undefined,
        previousStart: undefined as Date | undefined,
        previousEnd: undefined as Date | undefined,
      };
    }

    const anchor = dayjs(endDate || startDate || undefined);
    let currentStart: dayjs.Dayjs;
    let currentEnd: dayjs.Dayjs;
    let shiftUnit: 'day' | 'week' | 'month';

    switch (periodType) {
      case 'weekly': {
        // 周期固定为周一至周日，避免按“当前日期”截断本周。
        const daysSinceMonday = (anchor.day() + 6) % 7;
        currentStart = anchor.subtract(daysSinceMonday, 'day').startOf('day');
        currentEnd = currentStart.add(6, 'day').endOf('day');
        shiftUnit = 'week';
        break;
      }
      case 'monthly':
        // 月周期固定为自然月，环比对应上一个完整自然月。
        currentStart = anchor.startOf('month');
        currentEnd = anchor.endOf('month');
        shiftUnit = 'month';
        break;
      case 'daily':
      default:
        // 日周期保留用户选择的日期范围；单日时就是当天对比前一天。
        currentStart = startDate ? dayjs(startDate).startOf('day') : anchor.startOf('day');
        currentEnd = endDate ? dayjs(endDate).endOf('day') : anchor.endOf('day');
        shiftUnit = 'day';
        break;
    }

    const dailyDayCount = Math.max(
      1,
      currentEnd.startOf('day').diff(currentStart.startOf('day'), 'day') + 1,
    );
    const previousStart = periodType === 'daily'
      ? currentStart.subtract(dailyDayCount, 'day').startOf('day')
      : currentStart.subtract(1, shiftUnit).startOf('day');
    const previousEnd = periodType === 'monthly'
      ? previousStart.endOf('month')
      : periodType === 'weekly'
        ? previousStart.add(6, 'day').endOf('day')
        : currentStart.subtract(1, 'day').endOf('day');

    return {
      currentStart: currentStart.toDate(),
      currentEnd: currentEnd.toDate(),
      previousStart: previousStart.toDate(),
      previousEnd: previousEnd.toDate(),
    };
  }

  private generatePeriodCategories(
    periodType: PeriodType,
    start: Date,
    end: Date,
  ): string[] {
    const categories: string[] = [];
    const startD = dayjs(start);
    const endD = dayjs(end);

    switch (periodType) {
      case 'daily': {
        let current = startD.startOf('day');
        while (current.isBefore(endD) || current.isSame(endD, 'day')) {
          categories.push(current.format('YYYY-MM-DD'));
          current = current.add(1, 'day');
        }
        break;
      }
      case 'weekly': {
        let current = this.getIsoWeekStart(startD);
        const endWeek = this.getIsoWeekStart(endD);
        while (current.isBefore(endWeek) || current.isSame(endWeek, 'day')) {
          categories.push(this.getPeriodKey(current.toDate(), 'weekly'));
          current = current.add(1, 'week');
        }
        break;
      }
      case 'monthly': {
        let current = startD.startOf('month');
        const endMonth = endD.endOf('month');
        while (current.isBefore(endMonth) || current.isSame(endMonth, 'month')) {
          categories.push(current.format('YYYY-MM'));
          current = current.add(1, 'month');
        }
        break;
      }
    }

    return categories;
  }

  private getPeriodKey(date: Date, periodType: PeriodType): string {
    const d = dayjs(date);
    switch (periodType) {
      case 'daily':
        return d.format('YYYY-MM-DD');
      case 'weekly':
        return this.getIsoWeekKey(d);
      case 'monthly':
        return d.format('YYYY-MM');
      default:
        return d.format('YYYY-MM-DD');
    }
  }

  private getIsoWeekStart(value: dayjs.Dayjs): dayjs.Dayjs {
    const daysSinceMonday = (value.day() + 6) % 7;
    return value.subtract(daysSinceMonday, 'day').startOf('day');
  }

  private getIsoWeekKey(value: dayjs.Dayjs): string {
    const weekStart = this.getIsoWeekStart(value);
    const weekYear = weekStart.add(3, 'day').year();
    const januaryFourth = dayjs(`${weekYear}-01-04`).startOf('day');
    const firstWeekStart = this.getIsoWeekStart(januaryFourth);
    const weekNumber = Math.floor(weekStart.diff(firstWeekStart, 'day') / 7) + 1;
    return `${weekYear}年第${String(weekNumber).padStart(2, '0')}周`;
  }

  private extractNumericValues(
    records: DataRecordWithData[],
    field: string,
  ): number[] {
    const values: number[] = [];
    for (const record of records) {
      const val = this.tryGetNumericValue(record.parsedData[field]);
      if (val !== null) values.push(val);
    }
    return values;
  }

  private averageMetric(records: DataRecordWithData[], field: string): number {
    const samples = records.map((record) => ({ value: this.tryGetNumericValue(record.parsedData[field]), weight: metricWeight(field, record.parsedData) })).filter((sample) => sample.value !== null);
    if (!samples.length) return 0;
    const totalWeight = samples.reduce((sum, sample) => sum + (sample.weight ?? 0), 0);
    if (totalWeight > 0 && samples.every((sample) => sample.weight !== null)) {
      return samples.reduce((sum, sample) => sum + sample.value! * sample.weight!, 0) / totalWeight;
    }
    return samples.reduce((sum, sample) => sum + sample.value!, 0) / samples.length;
  }

  private tryGetNumericValue(value: unknown): number | null {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') {
      const cleaned = value.replace(/[,，\s]/g, '').trim();
      if (!cleaned) return null;
      const isPercent = cleaned.endsWith('%');
      const num = Number(isPercent ? cleaned.slice(0, -1) : cleaned);
      if (!Number.isFinite(num)) return null;
      return isPercent ? num / 100 : num;
    }
    if (typeof value === 'boolean') return value ? 1 : 0;
    return null;
  }

  private getNumericValue(value: unknown): number {
    return this.tryGetNumericValue(value) ?? 0;
  }

  private computeStats(values: number[]): {
    sum: number;
    avg: number;
    max: number;
    min: number;
    count: number;
  } {
    if (values.length === 0) {
      return { sum: 0, avg: 0, max: 0, min: 0, count: 0 };
    }
    let sum = 0;
    let max = -Infinity;
    let min = Infinity;
    for (const v of values) {
      sum += v;
      if (v > max) max = v;
      if (v < min) min = v;
    }
    return {
      sum,
      avg: sum / values.length,
      max: max === -Infinity ? 0 : max,
      min: min === Infinity ? 0 : min,
      count: values.length,
    };
  }

  private inferNumericFields(records: DataRecordWithData[]): string[] {
    const fieldScore = new Map<string, number>();
    const sampleSize = Math.min(records.length, 50);

    for (let i = 0; i < sampleSize; i++) {
      const data = records[i].parsedData;
      for (const [key, value] of Object.entries(data)) {
        if (isDimensionField(key) || isDateValue(value)) continue;
        if (typeof value === 'number') {
          fieldScore.set(key, (fieldScore.get(key) ?? 0) + 1);
        } else if (typeof value === 'string' && this.tryGetNumericValue(value) !== null) {
          fieldScore.set(key, (fieldScore.get(key) ?? 0) + 0.5);
        }
      }
    }

    return Array.from(fieldScore.entries())
      .filter(([, score]) => score >= sampleSize * 0.3)
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => key);
  }
}
