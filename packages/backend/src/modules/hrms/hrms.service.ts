import { tenantSingletonId } from '../../common/tenant';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import dayjs from 'dayjs';
import { fromJsonString, toJsonString } from '../../common/utils';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { BiApiSourceService } from '../bi/bi-api-source.service';
import { BiCenterQueryService } from '../bi-center/bi-center-query.service';
import {
  CreateHrmsBindingDto,
  HrmsPredictDto,
  HrmsSourceFieldsQueryDto,
  UpdateHrmsBindingDto,
  UpdateHrmsSettingsDto,
} from './dto';
import {
  HRMS_INDUSTRY_META,
  capacityBaseManpower,
  erlangCServiceLevel,
  erlangCStaffing,
  isErlangCIndustry,
  normalizeIndustry,
  type HrmsIndustry,
} from './hrms-forecast';
import type { HrmsPredictionSetting } from '@prisma/client';

type Dimension = 'daily' | 'weekly' | 'monthly';
type HrmsSourceKind = 'bi_center' | 'bi_dashboard' | 'external_api';

interface BiCenterFieldMeta {
  name: string;
  displayName: string;
  dataType: string;
  role: string;
  isCalculated: boolean;
}

interface BiCenterRowRecord {
  id: string;
  recordDate: Date;
  subjectKey: string | null;
  subjectName: string | null;
  groupKey: string | null;
  data: string;
}

interface SourceRecord {
  id: string;
  recordDate: Date;
  subjectKey: string | null;
  subjectName: string | null;
  groupKey: string | null;
  data: string;
}

interface NormalizedRecord {
  bindingId: string;
  bindingName: string;
  date: string;
  brand: string;
  sales: number;
  orders: number;
  reception: number;
  /** 历史平均处理时长（原始字段值，仅用于参考展示） */
  handleTime: number | null;
}

interface RawMetricRecord {
  bindingId: string;
  bindingName: string;
  metricRole: string;
  date: string;
  brand: string;
  sales: number | null;
  orders: number;
  reception: number | null;
  handleTime?: number | null;
}

interface BrandStats {
  brand: string;
  days: number;
  totalSales: number;
  totalOrders: number;
  totalReception: number;
  salesShare: number;
  avgPrice: number | null;
  receptionPerOrder: number | null;
  receptionSalesRatio: number | null;
}

interface ShopStats {
  shop: string;
  bindingId: string;
  days: number;
  totalSales: number;
  totalOrders: number;
  totalReception: number;
  salesShare: number;
  avgPrice: number | null;
  receptionPerOrder: number | null;
  receptionSalesRatio: number | null;
}

interface CalculationStep {
  id: string;
  title: string;
  description: string;
  formula?: string;
  values?: Array<{ label: string; value: string; highlight?: boolean }>;
  subSteps?: CalculationStep[];
}

@Injectable()
export class HrmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly biApiSourceService: BiApiSourceService,
    private readonly biCenterQueryService: BiCenterQueryService,
  ) {}

  async listBindings() {
    const bindings = await this.prisma.hrmsDataBinding.findMany({
      orderBy: [{ isEnabled: 'desc' }, { createdAt: 'desc' }],
    });
    const legacyBindings = bindings.filter(
      (item) => this.normalizeSourceKind(item.sourceKind) !== 'bi_center',
    );
    const [shops, dashboards, apiSources, tables] = await Promise.all([
      this.prisma.biShop.findMany({
        where: {
          id: {
            in: [
              ...new Set(
                legacyBindings
                  .map((item) => item.shopId)
                  .filter((id) => id && id !== '__all__'),
              ),
            ],
          },
        },
        select: { id: true, name: true, platform: true },
      }),
      this.prisma.biDashboardDefinition.findMany({
        where: {
          key: {
            in: [
              ...new Set(
                legacyBindings
                  .map((item) => item.dashboardType)
                  .filter((key) => key && key !== '__external__'),
              ),
            ],
          },
        },
        select: { key: true, name: true },
      }),
      this.prisma.biApiSource.findMany({
        where: {
          id: {
            in: bindings
              .map((item) => item.apiSourceId)
              .filter((value): value is string => Boolean(value)),
          },
        },
        select: {
          id: true,
          name: true,
          sourceType: true,
          syncStatus: true,
          lastSyncAt: true,
          lastSyncCount: true,
          lastError: true,
        },
      }),
      this.prisma.biTable.findMany({
        where: {
          id: {
            in: bindings
              .map((item) => item.tableId)
              .filter((value): value is string => Boolean(value)),
          },
        },
        select: { id: true, name: true, rowCount: true, updatedAt: true },
      }),
    ]);
    const shopMap = new Map(shops.map((item) => [item.id, item]));
    const dashboardMap = new Map(dashboards.map((item) => [item.key, item]));
    const sourceMap = new Map(apiSources.map((item) => [item.id, item]));
    const tableMap = new Map(tables.map((item) => [item.id, item]));
    return bindings.map((binding) => {
      const sourceKind = this.normalizeSourceKind(binding.sourceKind);
      return {
        ...binding,
        sourceKind,
        shop:
          sourceKind !== 'bi_center' && binding.shopScope !== 'all'
            ? shopMap.get(binding.shopId) ?? null
            : null,
        dashboard:
          sourceKind === 'bi_center'
            ? null
            : dashboardMap.get(binding.dashboardType) ?? null,
        table: binding.tableId ? tableMap.get(binding.tableId) ?? null : null,
        apiSource: binding.apiSourceId
          ? sourceMap.get(binding.apiSourceId) ?? null
          : null,
      };
    });
  }

  async createBinding(
    dto: CreateHrmsBindingDto,
    user: AuthenticatedUser,
  ) {
    const normalized = await this.normalizeBindingInput(dto);
    return this.prisma.hrmsDataBinding.create({
      data: {
        ...normalized,
        createdById: user.id,
      },
    });
  }

  async updateBinding(id: string, dto: UpdateHrmsBindingDto) {
    const current = await this.getBinding(id);
    const merged = {
      name: dto.name ?? current.name,
      sourceKind: dto.sourceKind ?? current.sourceKind,
      industry: dto.industry ?? current.industry,
      metricRole: dto.metricRole ?? current.metricRole,
      shopScope: dto.shopScope ?? current.shopScope,
      shopId: dto.shopId ?? current.shopId,
      dashboardType: dto.dashboardType ?? current.dashboardType,
      tableId: dto.tableId === undefined ? current.tableId : dto.tableId,
      apiSourceId:
        dto.apiSourceId === undefined ? current.apiSourceId : dto.apiSourceId,
      dateField:
        dto.dateField === undefined ? current.dateField : dto.dateField,
      brandField:
        dto.brandField === undefined ? current.brandField : dto.brandField,
      salesField: dto.salesField ?? current.salesField,
      ordersField:
        dto.ordersField === undefined ? current.ordersField : dto.ordersField,
      receptionField: dto.receptionField ?? current.receptionField,
      handleTimeField:
        dto.handleTimeField === undefined
          ? current.handleTimeField
          : dto.handleTimeField,
      isEnabled: dto.isEnabled ?? current.isEnabled,
    };
    const normalized = await this.normalizeBindingInput(merged);
    return this.prisma.hrmsDataBinding.update({
      where: { id },
      data: {
        ...normalized,
      },
    });
  }

  async deleteBinding(id: string) {
    await this.getBinding(id);
    await this.prisma.hrmsDataBinding.delete({ where: { id } });
    return { id };
  }

  async syncBinding(id: string, user: AuthenticatedUser) {
    const binding = await this.getBinding(id);
    const sourceKind = this.normalizeSourceKind(binding.sourceKind);
    if (sourceKind === 'bi_center') {
      throw new BadRequestException(
        '新版 BI 数据集无需在 HRMS 单独同步，请到「数据看板 → BI 工作台 → 数据集」刷新数据',
      );
    }
    if (sourceKind === 'bi_dashboard' || !binding.apiSourceId) {
      throw new BadRequestException('数据看板来源无需单独同步');
    }
    const result = await this.biApiSourceService.syncSource(
      binding.apiSourceId,
      user,
    );
    return { bindingId: id, ...result };
  }

  /** 读取新版 BI 中心数据集字段与样例数据，并给出指标映射建议 */
  private async getBiCenterSourceFields(tableId?: string) {
    if (!tableId) throw new BadRequestException('请选择新版 BI 数据集');
    const table = await this.prisma.biTable.findUnique({ where: { id: tableId } });
    if (!table) throw new BadRequestException('所选 BI 数据集不存在或已删除');
    const fields = await this.prisma.biTableField.findMany({
      where: { tableId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const rawRows = await this.prisma.biTableRow.findMany({
      where: { tableId },
      orderBy: [{ rowIndex: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { data: true },
    });
    const rows = this.biCenterQueryService.materializeRows(
      rawRows.map((row) => fromJsonString<Record<string, unknown>>(row.data, {})),
      fields,
    );
    const discovered = fields.map((field) => {
      const sample =
        rows
          .map((row) => row[field.name])
          .find((value) => value !== undefined && value !== null && value !== '') ??
        null;
      const numeric =
        field.dataType === 'number' ||
        (field.dataType !== 'date' && sample !== null && this.toNumber(sample) !== null);
      return {
        key: field.name,
        label: field.displayName || field.name,
        dataType: field.dataType,
        role: field.role,
        numeric,
        sample,
      };
    });
    return {
      fields: discovered,
      preview: rows.slice(0, 8).map((row) => ({ ...row })),
      recordCount: table.rowCount || rows.length,
      shopCount: 1,
      sourceName: table.name,
      hasData: rows.length > 0,
      dataset: {
        id: table.id,
        name: table.name,
        rowCount: table.rowCount,
        updatedAt: table.updatedAt,
      },
      suggestedMapping: this.suggestBiCenterMapping(fields),
    };
  }

  /** 按字段名/展示名猜指标映射（日期、分组、销售额、订单、业务量、处理时长） */
  private suggestBiCenterMapping(
    fields: Array<{ name: string; displayName?: string | null; dataType: string }>,
  ) {
    const list = fields.map((field) => ({
      name: field.name,
      text: `${field.name} ${field.displayName ?? ''}`.toLowerCase(),
      dataType: field.dataType,
    }));
    const pick = (patterns: RegExp[], exclude?: RegExp): string | null => {
      const hit = list.find(
        (field) => !(exclude && exclude.test(field.text)) && patterns.some((re) => re.test(field.text)),
      );
      return hit?.name ?? null;
    };
    const dateField =
      list.find((field) => field.dataType === 'date')?.name ??
      pick([/日期|时间|date|day/]) ??
      null;
    const salesField = pick(
      [/销售额|销售金额|成交金额|营收|营业收入|gmv|sales|revenue|amount/],
      /退款|退货|成本|单价|均价|优惠/,
    );
    const ordersField = pick([/订单数|订单量|单量|成交单|orders|order_count/]);
    const volumeField = pick(
      [
        /接待量|接待数|话务量|呼入量|来电量|进线量|通话量|工单量|工单数|会话量|会话数|咨询量|请求量|业务量|服务量|受理量|访客数|访问量|处理量/,
        /calls|tickets|sessions|volume|requests/,
      ],
      /时长|单价|金额|满意度/,
    );
    const handleTimeField = pick(
      [/处理时长|平均处理时长|通话时长|时长|耗时|aht|handle[\s_-]?time|duration/],
      /日期$/,
    );
    const groupField = pick(
      [/渠道|队列|技能组|品牌|店铺|地区|区域|大区|部门|业务线|分组|类型|平台|团队|组别/],
      /编号$|id$/,
    ) ??
      pick([/queue|channel|region|brand|team|group/], /编号$|id$/);
    return {
      dateField,
      groupField,
      salesField,
      ordersField,
      volumeField,
      handleTimeField,
    };
  }

  async getSourceFields(query: HrmsSourceFieldsQueryDto) {
    const sourceKind = this.normalizeSourceKind(query.sourceKind);
    if (sourceKind === 'bi_center') {
      return this.getBiCenterSourceFields(query.tableId);
    }
    const source = await this.validateSourceReference({
      sourceKind,
      shopScope: query.shopScope ?? 'all',
      shopId: query.shopId,
      dashboardType: query.dashboardType,
      apiSourceId: query.apiSourceId,
    });
    const latest = await this.getLatestDatasetIds({
      sourceKind,
      shopScope: query.shopScope ?? 'all',
      shopId: query.shopId,
      dashboardType: query.dashboardType,
      apiSourceId: query.apiSourceId,
    });
    const recordCount = latest.ids.length
      ? await this.prisma.biDataRecord.count({
          where: { datasetId: { in: latest.ids } },
        })
      : 0;
    const records = await this.prisma.biDataRecord.findMany({
      where: {
        datasetId: { in: latest.ids },
      },
      orderBy: { recordDate: 'desc' },
      take: 30,
    });
    const specialFields = [
      { key: '__recordDate', label: '记录日期', numeric: false },
      { key: '__subjectKey', label: '主体标识', numeric: false },
      { key: '__subjectName', label: '主体名称', numeric: false },
      { key: '__groupKey', label: '分组字段', numeric: false },
    ];
    const discovered = new Map<
      string,
      { key: string; label: string; sample: unknown; numeric: boolean }
    >();
    for (const record of records) {
      const data = fromJsonString<Record<string, unknown>>(record.data, {});
      for (const [key, value] of Object.entries(data)) {
        const current = discovered.get(key);
        if (!current || current.sample === null || current.sample === '') {
          discovered.set(key, {
            key,
            label: key,
            sample: value,
            numeric: this.toNumber(value) !== null,
          });
        } else if (this.toNumber(value) !== null) {
          current.numeric = true;
        }
      }
    }
    return {
      fields: [
        ...specialFields,
        ...Array.from(discovered.values()).sort((a, b) =>
          a.label.localeCompare(b.label, 'zh-CN'),
        ),
      ],
      preview: records.slice(0, 8).map((record) => ({
        __recordDate: dayjs(record.recordDate).format('YYYY-MM-DD'),
        __subjectKey: record.subjectKey,
        __subjectName: record.subjectName,
        __groupKey: record.groupKey,
        ...fromJsonString<Record<string, unknown>>(record.data, {}),
      })),
      recordCount,
      shopCount: latest.shopCount,
      sourceName:
        sourceKind === 'external_api'
          ? source?.name ?? '第三方 API'
          : '数据看板',
      hasData: records.length > 0,
    };
  }

  async getHistorySummary(dimension: Dimension, industryInput?: string) {
    const settings = await this.getSettings();
    const industry = normalizeIndustry(industryInput ?? settings.industry);
    const meta = HRMS_INDUSTRY_META[industry];
    const sourceCount = await this.prisma.hrmsDataBinding.count({
      where: { isEnabled: true, industry },
    });
    if (industry === 'ecommerce') {
      const records = await this.loadEcommerceRecords(dimension, settings);
      const byDay = new Map<
        string,
        { date: string; sales: number; orders: number; reception: number; volume: number }
      >();
      for (const record of records) {
        const current = byDay.get(record.date) ?? {
          date: record.date,
          sales: 0,
          orders: 0,
          reception: 0,
          volume: 0,
        };
        current.sales += record.sales;
        current.orders += record.orders;
        current.reception += record.reception;
        current.volume += record.reception;
        byDay.set(record.date, current);
      }
      const trend = Array.from(byDay.values()).sort((a, b) =>
        a.date.localeCompare(b.date),
      );
      const totalReception = trend.reduce((sum, item) => sum + item.reception, 0);
      return {
        industry,
        dimension,
        volumeLabel: meta.workloadLabel,
        sourceCount,
        recordCount: records.length,
        dayCount: byDay.size,
        dateRange: {
          start: trend[0]?.date ?? null,
          end: trend[trend.length - 1]?.date ?? null,
        },
        totals: {
          sales: trend.reduce((sum, item) => sum + item.sales, 0),
          orders: trend.reduce((sum, item) => sum + item.orders, 0),
          reception: totalReception,
          volume: totalReception,
          handleTimeAvg: null as number | null,
        },
        trend: trend.slice(-120),
      };
    }
    const records = await this.loadWorkloadRecords(dimension, settings, industry);
    const byDay = new Map<
      string,
      { date: string; volume: number; handleSum: number; handleWeight: number }
    >();
    let handleSum = 0;
    let handleWeight = 0;
    for (const record of records) {
      const current = byDay.get(record.date) ?? {
        date: record.date,
        volume: 0,
        handleSum: 0,
        handleWeight: 0,
      };
      current.volume += record.reception;
      if (record.handleTime !== null && record.reception > 0) {
        current.handleSum += record.handleTime * record.reception;
        current.handleWeight += record.reception;
      }
      byDay.set(record.date, current);
      if (record.handleTime !== null && record.reception > 0) {
        handleSum += record.handleTime * record.reception;
        handleWeight += record.reception;
      }
    }
    const trend = Array.from(byDay.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((item) => ({
        date: item.date,
        sales: 0,
        orders: 0,
        reception: item.volume,
        volume: item.volume,
        handleTimeAvg:
          item.handleWeight > 0
            ? this.round(item.handleSum / item.handleWeight, 2)
            : null,
      }));
    const totalVolume = trend.reduce((sum, item) => sum + item.reception, 0);
    return {
      industry,
      dimension,
      volumeLabel: meta.workloadLabel,
      sourceCount,
      recordCount: records.length,
      dayCount: byDay.size,
      dateRange: {
        start: trend[0]?.date ?? null,
        end: trend[trend.length - 1]?.date ?? null,
      },
      totals: {
        sales: 0,
        orders: 0,
        reception: totalVolume,
        volume: totalVolume,
        handleTimeAvg:
          handleWeight > 0 ? this.round(handleSum / handleWeight, 2) : null,
      },
      trend: trend.slice(-120),
    };
  }

  async predict(dto: HrmsPredictDto, user: AuthenticatedUser) {
    const settings = await this.getSettings();
    const industry = normalizeIndustry(dto.industry ?? settings.industry);
    if (industry !== 'ecommerce') {
      return this.predictWorkload(dto, user, settings, industry);
    }
    return this.predictEcommerce(dto, user, settings);
  }

  /** 电商客服模型：销售额 → 客单价法/接待比法 → 接待量 → 人力（保留原有口径） */
  private async predictEcommerce(
    dto: HrmsPredictDto,
    user: AuthenticatedUser,
    settings: HrmsPredictionSetting,
  ) {
    if (typeof dto.estimatedSales !== 'number' || !(dto.estimatedSales > 0)) {
      throw new BadRequestException('请输入预估总销售额');
    }
    const estimatedSalesInput = dto.estimatedSales;
    const dimension = dto.dimension;
    // 日维度代表单日，不能按多周期拆分，否则置信区间会被错误除以 periods。
    const periods = dimension === 'daily' ? 1 : dto.periods ?? 1;
    const maxPerPerson = dto.maxPerPerson ?? settings.maxPerPerson;
    const priceWeight = dto.priceWeight ?? settings.priceWeight;
    const bufferRate = dto.bufferRate ?? settings.bufferRate;
    const records = await this.loadEcommerceRecords(dimension, settings);
    if (records.length === 0) {
      throw new BadRequestException(
        '暂无可用于测算的历史数据，请在「数据接入」绑定新版 BI 数据集并映射销售额/接待量字段',
      );
    }

    const brandStats = this.buildBrandStats(records);
    if (brandStats.length === 0) {
      throw new BadRequestException(
        '历史数据不足：每个品牌至少需要 3 天有效的销售额与接待量数据',
      );
    }
    const calculate = (estimatedSales: number) =>
      this.calculateBrandPrediction(brandStats, estimatedSales, priceWeight);
    const totalPrediction = calculate(estimatedSalesInput);
    const capacityDays =
      dimension === 'weekly' ? 7 : dimension === 'monthly' ? 30 : 1;

    const periodShares = this.buildPeriodShares(records, dimension, periods);
    const byPeriod = periodShares.map((period, index) => {
      const estimatedSales = estimatedSalesInput * period.share;
      const prediction = calculate(estimatedSales);
      return {
        key: period.key,
        label:
          dimension === 'daily'
            ? '本期'
            : `第 ${index + 1}${dimension === 'weekly' ? '周' : '月'}`,
        sharePercent: this.round(period.share * 100, 1),
        estimatedSales: Math.round(estimatedSales),
        estimatedReception: prediction.totalReception,
        ...this.calculateManpower(
          prediction.totalReception,
          maxPerPerson,
          bufferRate,
          capacityDays,
        ),
      };
    });
    const manpower = this.peakManpower(byPeriod);
    const dailyTotals = new Map<string, number>();
    for (const record of records) {
      dailyTotals.set(
        record.date,
        (dailyTotals.get(record.date) ?? 0) + record.reception,
      );
    }
    const dailyReceptions = Array.from(dailyTotals.values());
    const margin = 1.96 * this.stddev(dailyReceptions) * Math.sqrt(capacityDays);
    const typicalPeriodReception =
      totalPrediction.totalReception / Math.max(periods, 1);
    const confidenceLow = Math.max(
      0,
      Math.round(typicalPeriodReception - margin),
    );
    const confidenceHigh = Math.round(typicalPeriodReception + margin);

    const shopStats = this.buildShopStats(records);
    const shopPrediction = this.calculateShopPrediction(
      shopStats,
      estimatedSalesInput,
      priceWeight,
    );

    const calculationSteps = this.buildCalculationSteps(
      { ...dto, estimatedSales: estimatedSalesInput },
      dimension,
      periods,
      capacityDays,
      maxPerPerson,
      priceWeight,
      bufferRate,
      totalPrediction,
      shopPrediction,
      manpower,
      byPeriod,
      confidenceLow,
      confidenceHigh,
      margin,
    );

    const formula = {
      pathA: '预估销售额 ÷ 历史客单价 × 历史每单接待量',
      pathB: '预估销售额 × 历史每日接待/销售额中位数',
      blend: `客单价法 ${this.round(priceWeight * 100, 0)}% + 接待比法 ${this.round((1 - priceWeight) * 100, 0)}%`,
      manpower: `周期人力 = 向上取整(周期接待量 ÷ (${maxPerPerson} × ${capacityDays}天))，再增加 ${this.round(bufferRate * 100, 0)}% 弹性；多周期取最高部署`,
    };
    const result = {
      industry: 'ecommerce' as HrmsIndustry,
      industryLabel: HRMS_INDUSTRY_META.ecommerce.label,
      volumeLabel: HRMS_INDUSTRY_META.ecommerce.volumeLabel,
      workloadLabel: HRMS_INDUSTRY_META.ecommerce.workloadLabel,
      groupLabel: HRMS_INDUSTRY_META.ecommerce.groupLabel,
      dimension,
      periods,
      estimatedSales: estimatedSalesInput,
      estimatedVolume: undefined as number | undefined,
      historyWindowDays:
        dimension === 'monthly'
          ? settings.monthlyHistoryDays
          : settings.dailyHistoryDays,
      historyDays: dailyTotals.size,
      maxPerPerson,
      capacityDays,
      priceWeight,
      receptionWeight: 1 - priceWeight,
      bufferRate,
      brands: totalPrediction.brands,
      shops: shopPrediction.shops,
      groups: [] as Array<Record<string, unknown>>,
      estimatedOrders: totalPrediction.totalOrders,
      receptionByPrice: totalPrediction.totalReceptionA,
      receptionByRatio: totalPrediction.totalReceptionB,
      estimatedReception: totalPrediction.totalReception,
      ...manpower,
      confidence95: {
        low: confidenceLow,
        high: confidenceHigh,
        margin: Math.round(margin),
      },
      manpowerRange: {
        low: Math.ceil(confidenceLow / (maxPerPerson * capacityDays)),
        high: Math.ceil(confidenceHigh / (maxPerPerson * capacityDays)),
      },
      byPeriod,
      serviceLevel: null as Record<string, unknown> | null,
      calculationSteps,
      formula,
      formulas: this.toFormulaList(formula, {
        pathA: '客单价法',
        pathB: '接待比法',
        blend: '融合权重',
        manpower: '人力公式',
      }),
      generatedAt: new Date().toISOString(),
    };
    await this.prisma.hrmsPredictionRun.create({
      data: {
        industry: 'ecommerce',
        dimension,
        periods,
        estimatedSales: estimatedSalesInput,
        maxPerPerson,
        bufferRate,
        priceWeight,
        inputJson: toJsonString({ ...dto, industry: 'ecommerce' }),
        result: toJsonString(result),
        createdById: user.id,
      },
    });
    return result;
  }

  /** 呼叫中心 / 在线客服 / 通用业务量模型 */
  private async predictWorkload(
    dto: HrmsPredictDto,
    user: AuthenticatedUser,
    settings: HrmsPredictionSetting,
    industry: HrmsIndustry,
  ) {
    const meta = HRMS_INDUSTRY_META[industry];
    const estimatedVolume = dto.estimatedVolume ?? 0;
    if (!Number.isFinite(estimatedVolume) || estimatedVolume <= 0) {
      throw new BadRequestException(`请输入${meta.volumeLabel}`);
    }
    const dimension = dto.dimension;
    const periods = dimension === 'daily' ? 1 : dto.periods ?? 1;
    const capacityDays =
      dimension === 'weekly' ? 7 : dimension === 'monthly' ? 30 : 1;
    const bufferRate = dto.bufferRate ?? settings.bufferRate;
    const ahtSeconds = dto.avgHandleTimeSeconds ?? settings.avgHandleTimeSeconds;
    const shiftEffectiveHours =
      dto.shiftEffectiveHours ?? settings.shiftEffectiveHours;
    const operatingHours = dto.operatingHours ?? settings.operatingHours;
    const peakFactor = dto.peakFactor ?? settings.peakFactor;
    const concurrency = dto.concurrency ?? settings.concurrency;
    const serviceLevelTarget =
      dto.serviceLevelTarget ?? settings.serviceLevelTarget;
    const serviceLevelSeconds =
      dto.serviceLevelSeconds ?? settings.serviceLevelSeconds;
    const erlang = isErlangCIndustry(industry);

    const records = await this.loadWorkloadRecords(dimension, settings, industry);
    if (records.length === 0) {
      throw new BadRequestException(
        `暂无可用于${meta.label}测算的历史${meta.workloadLabel}数据，请在「数据接入」绑定新版 BI 数据集并映射日期与业务量字段`,
      );
    }
    const groupStats = this.buildWorkloadGroupStats(records);
    if (groupStats.length === 0) {
      throw new BadRequestException(
        `历史数据不足：未找到有效的${meta.workloadLabel}记录，请检查数据集的日期与业务量字段映射`,
      );
    }
    const dailyTotals = new Map<string, number>();
    for (const record of records) {
      dailyTotals.set(
        record.date,
        (dailyTotals.get(record.date) ?? 0) + record.reception,
      );
    }
    const dailyVolumes = Array.from(dailyTotals.values());
    const historyDays = dailyTotals.size;
    const periodShares = this.buildPeriodShares(
      records,
      dimension,
      periods,
      'reception',
    );

    const compute = (totalVolume: number, periodDays: number) => {
      const groups = groupStats.map((group) => ({
        group: group.group,
        volumeShare: group.volumeShare,
        volume: totalVolume * group.volumeShare,
      }));
      return this.calculateWorkloadManpower({
        groups,
        periodDays,
        erlang,
        ahtSeconds,
        shiftEffectiveHours,
        operatingHours,
        peakFactor,
        concurrency,
        bufferRate,
        serviceLevelTarget,
        serviceLevelSeconds,
      });
    };

    const total = compute(estimatedVolume, capacityDays);
    const groupRows = groupStats.map((group) => {
      const groupVolume = estimatedVolume * group.volumeShare;
      const groupResult = compute(groupVolume, capacityDays);
      return {
        group: group.group,
        historyDays: group.days,
        volumeSharePercent: this.round(group.volumeShare * 100, 1),
        handleTimeAvg: group.handleTimeAvg,
        estimatedVolume: Math.round(groupVolume),
        hourlyVolume: groupResult.serviceLevel?.hourlyVolume ?? null,
        offeredLoadErlangs: groupResult.serviceLevel?.offeredLoadErlangs ?? null,
        requiredAgents: groupResult.serviceLevel?.requiredAgents ?? null,
        baseManpower: groupResult.manpower.baseManpower,
        bufferedManpower: groupResult.manpower.bufferedManpower,
        finalManpower: groupResult.manpower.finalManpower,
      };
    });

    const byPeriod = periodShares.map((period, index) => {
      const periodVolume = estimatedVolume * period.share;
      const periodResult = compute(periodVolume, capacityDays);
      return {
        key: period.key,
        label:
          dimension === 'daily'
            ? '本期'
            : `第 ${index + 1}${dimension === 'weekly' ? '周' : '月'}`,
        sharePercent: this.round(period.share * 100, 1),
        estimatedSales: 0,
        estimatedVolume: Math.round(periodVolume),
        estimatedReception: Math.round(periodVolume),
        ...periodResult.manpower,
      };
    });
    const manpower = this.peakManpower(byPeriod);

    const margin = 1.96 * this.stddev(dailyVolumes) * Math.sqrt(capacityDays);
    const confidenceLow = Math.max(0, Math.round(estimatedVolume - margin));
    const confidenceHigh = Math.round(estimatedVolume + margin);
    const lowResult = compute(confidenceLow, capacityDays);
    const highResult = compute(confidenceHigh, capacityDays);

    const manpowerRange = {
      low: lowResult.manpower.baseManpower,
      high: Math.max(highResult.manpower.baseManpower, manpower.baseManpower),
    };
    const formula = erlang
      ? {
          pathA: `话务强度 A = 峰值小时话务量 × AHT(小时)；按 Erlang C 求满足 ${this.round(serviceLevelTarget * 100, 0)}%/${serviceLevelSeconds}s 的最小坐席数`,
          pathB: '按队列/技能组分别计算 Erlang C 后求和（技能分组不共享坐席）',
          blend: `基础人力 = 向上取整(峰值坐席合计 × ${operatingHours}h 服务时长 ÷ ${shiftEffectiveHours}h 班次有效工时)`,
          manpower: `缓冲人力 = 向上取整(基础人力 × (1 + ${this.round(bufferRate * 100, 0)}%))；缓冲=1 时补充 1 人覆盖轮休`,
        }
      : {
          pathA: `单人周期产能 = 班次有效工时 ${shiftEffectiveHours}h × 3600 ÷ AHT ${ahtSeconds}s × 人均并发 ${concurrency} × 周期天数`,
          pathB: '分组基础人力 = 向上取整(分组预估业务量 ÷ 单人周期产能)',
          blend: '基础人力 = 各分组基础人力之和',
          manpower: `缓冲人力 = 向上取整(基础人力 × (1 + ${this.round(bufferRate * 100, 0)}%))；缓冲=1 时补充 1 人覆盖轮休`,
        };

    const result = {
      industry,
      industryLabel: meta.label,
      volumeLabel: meta.volumeLabel,
      workloadLabel: meta.workloadLabel,
      groupLabel: meta.groupLabel,
      dimension,
      periods,
      estimatedSales: 0,
      estimatedVolume: Math.round(estimatedVolume),
      historyWindowDays:
        dimension === 'monthly'
          ? settings.monthlyHistoryDays
          : settings.dailyHistoryDays,
      historyDays,
      maxPerPerson: 0,
      capacityDays,
      priceWeight: 0,
      receptionWeight: 1,
      bufferRate,
      avgHandleTimeSeconds: ahtSeconds,
      serviceLevelTarget: this.round(serviceLevelTarget, 4),
      serviceLevelSeconds,
      shiftEffectiveHours,
      operatingHours,
      peakFactor,
      concurrency,
      brands: [],
      shops: [],
      groups: groupRows,
      estimatedOrders: 0,
      receptionByPrice: 0,
      receptionByRatio: 0,
      estimatedReception: Math.round(estimatedVolume),
      ...manpower,
      confidence95: {
        low: confidenceLow,
        high: confidenceHigh,
        margin: Math.round(margin),
      },
      manpowerRange,
      byPeriod,
      serviceLevel: total.serviceLevel,
      calculationSteps: this.buildWorkloadSteps({
        industry,
        dimension,
        periods,
        capacityDays,
        estimatedVolume,
        groupRows,
        ahtSeconds,
        shiftEffectiveHours,
        operatingHours,
        peakFactor,
        concurrency,
        serviceLevelTarget,
        serviceLevelSeconds,
        bufferRate,
        manpower,
        manpowerRange,
        byPeriod,
        confidenceLow,
        confidenceHigh,
        total,
      }),
      formula,
      formulas: this.toFormulaList(formula, {
        pathA: erlang ? 'Erlang C 模型' : '容量法公式',
        pathB: erlang ? '技能分组' : '分组人力',
        blend: '基础人力换算',
        manpower: '缓冲与覆盖',
      }),
      generatedAt: new Date().toISOString(),
    };
    await this.prisma.hrmsPredictionRun.create({
      data: {
        industry,
        dimension,
        periods,
        estimatedSales: estimatedVolume,
        maxPerPerson: 0,
        bufferRate,
        priceWeight: 0,
        inputJson: toJsonString({ ...dto, industry }),
        result: toJsonString(result),
        createdById: user.id,
      },
    });
    return result;
  }

  private peakManpower(
    periods: Array<{
      baseManpower: number;
      bufferedManpower: number;
      coverageExtra: number;
      finalManpower: number;
    }>,
  ) {
    return periods.reduce(
      (peak, period) => ({
        baseManpower: Math.max(peak.baseManpower, period.baseManpower),
        bufferedManpower: Math.max(
          peak.bufferedManpower,
          period.bufferedManpower,
        ),
        coverageExtra: Math.max(peak.coverageExtra, period.coverageExtra),
        finalManpower: Math.max(peak.finalManpower, period.finalManpower),
      }),
      {
        baseManpower: 0,
        bufferedManpower: 0,
        coverageExtra: 0,
        finalManpower: 0,
      },
    );
  }

  private buildWorkloadGroupStats(records: NormalizedRecord[]) {
    const grouped = new Map<
      string,
      { volume: number; days: Set<string>; handleSum: number; handleWeight: number }
    >();
    for (const record of records) {
      if (record.reception <= 0) continue;
      const current = grouped.get(record.brand) ?? {
        volume: 0,
        days: new Set<string>(),
        handleSum: 0,
        handleWeight: 0,
      };
      current.volume += record.reception;
      current.days.add(record.date);
      if (record.handleTime !== null) {
        current.handleSum += record.handleTime * record.reception;
        current.handleWeight += record.reception;
      }
      grouped.set(record.brand, current);
    }
    const total = Array.from(grouped.values()).reduce(
      (sum, item) => sum + item.volume,
      0,
    );
    return Array.from(grouped.entries())
      .map(([group, item]) => ({
        group,
        volume: item.volume,
        days: item.days.size,
        volumeShare: total > 0 ? item.volume / total : 0,
        handleTimeAvg:
          item.handleWeight > 0
            ? this.round(item.handleSum / item.handleWeight, 2)
            : null,
      }))
      .sort((a, b) => b.volume - a.volume);
  }

  private calculateWorkloadManpower(input: {
    groups: Array<{ group: string; volume: number; volumeShare: number }>;
    periodDays: number;
    erlang: boolean;
    ahtSeconds: number;
    shiftEffectiveHours: number;
    operatingHours: number;
    peakFactor: number;
    concurrency: number;
    bufferRate: number;
    serviceLevelTarget: number;
    serviceLevelSeconds: number;
  }) {
    const {
      groups,
      periodDays,
      erlang,
      ahtSeconds,
      shiftEffectiveHours,
      operatingHours,
      peakFactor,
      concurrency,
      bufferRate,
      serviceLevelTarget,
      serviceLevelSeconds,
    } = input;
    const totalVolume = groups.reduce((sum, group) => sum + group.volume, 0);
    let peakAgentsSum = 0;
    let baseManpower = 0;
    if (erlang) {
      for (const group of groups) {
        if (group.volume <= 0) continue;
        const dailyVolume = group.volume / periodDays;
        const hourlyVolume = (dailyVolume / operatingHours) * peakFactor;
        peakAgentsSum += erlangCStaffing(
          hourlyVolume,
          ahtSeconds,
          serviceLevelTarget,
          serviceLevelSeconds,
        ).agents;
      }
      baseManpower =
        peakAgentsSum > 0
          ? Math.ceil((peakAgentsSum * operatingHours) / shiftEffectiveHours)
          : 0;
    } else {
      baseManpower = groups.reduce(
        (sum, group) =>
          sum +
          capacityBaseManpower({
            volume: group.volume,
            periodDays,
            ahtSeconds,
            shiftEffectiveHours,
            concurrency,
          }),
        0,
      );
    }
    const bufferedManpower =
      baseManpower > 0 ? Math.ceil(baseManpower * (1 + bufferRate)) : 0;
    const coverageExtra = bufferedManpower === 1 ? 1 : 0;
    const finalManpower = bufferedManpower + coverageExtra;
    let serviceLevel: {
      targetPercent: number;
      targetSeconds: number;
      ahtSeconds: number;
      operatingHours: number;
      peakFactor: number;
      hourlyVolume: number;
      offeredLoadErlangs: number;
      requiredAgents: number;
      achievedServiceLevelPercent: number;
    } | null = null;
    if (erlang) {
      const hourlyVolume =
        totalVolume > 0 && periodDays > 0 && operatingHours > 0
          ? (totalVolume / periodDays / operatingHours) * peakFactor
          : 0;
      const pool = erlangCServiceLevel(
        peakAgentsSum,
        hourlyVolume,
        ahtSeconds,
        serviceLevelSeconds,
      );
      serviceLevel = {
        targetPercent: this.round(serviceLevelTarget * 100, 0),
        targetSeconds: serviceLevelSeconds,
        ahtSeconds,
        operatingHours,
        peakFactor,
        hourlyVolume: this.round(hourlyVolume, 2),
        offeredLoadErlangs: pool.offeredLoad,
        requiredAgents: peakAgentsSum,
        achievedServiceLevelPercent: this.round(pool.serviceLevel * 100, 1),
      };
    }
    return {
      manpower: {
        baseManpower,
        bufferedManpower,
        coverageExtra,
        finalManpower,
      },
      serviceLevel,
    };
  }

  private toFormulaList(
    formula: Record<string, string>,
    labels: Record<string, string>,
  ) {
    return Object.keys(labels).map((key) => ({
      key,
      label: labels[key],
      value: formula[key],
    }));
  }

  private buildWorkloadSteps(input: {
    industry: HrmsIndustry;
    dimension: string;
    periods: number;
    capacityDays: number;
    estimatedVolume: number;
    groupRows: Array<{
      group: string;
      volumeSharePercent: number;
      handleTimeAvg: number | null;
      estimatedVolume: number;
      hourlyVolume: number | null;
      offeredLoadErlangs: number | null;
      requiredAgents: number | null;
      baseManpower: number;
      finalManpower: number;
    }>;
    ahtSeconds: number;
    shiftEffectiveHours: number;
    operatingHours: number;
    peakFactor: number;
    concurrency: number;
    serviceLevelTarget: number;
    serviceLevelSeconds: number;
    bufferRate: number;
    manpower: {
      baseManpower: number;
      bufferedManpower: number;
      coverageExtra: number;
      finalManpower: number;
    };
    manpowerRange: { low: number; high: number };
    byPeriod: Array<{
      label: string;
      estimatedVolume: number;
      baseManpower: number;
      finalManpower: number;
    }>;
    confidenceLow: number;
    confidenceHigh: number;
    total: {
      manpower: {
        baseManpower: number;
        bufferedManpower: number;
        coverageExtra: number;
        finalManpower: number;
      };
      serviceLevel: {
        targetPercent: number;
        targetSeconds: number;
        hourlyVolume: number;
        offeredLoadErlangs: number;
        requiredAgents: number;
        achievedServiceLevelPercent: number;
      } | null;
    };
  }) {
    const meta = HRMS_INDUSTRY_META[input.industry];
    const erlang = isErlangCIndustry(input.industry);
    const dimensionLabel =
      input.dimension === 'daily'
        ? '单日'
        : input.dimension === 'weekly'
          ? '单周'
          : '自然月';
    const steps: CalculationStep[] = [
      {
        id: 'step-1',
        title: '第1步：输入参数确认',
        description: `本次${meta.label}测算的输入条件`,
        values: [
          { label: '行业模型', value: meta.label },
          { label: '预测维度', value: dimensionLabel },
          { label: `${meta.volumeLabel}`, value: this.round(input.estimatedVolume, 0).toLocaleString('zh-CN'), highlight: true },
          { label: '平均处理时长 AHT', value: `${input.ahtSeconds} 秒` },
          { label: '班次有效工时', value: `${input.shiftEffectiveHours} 小时/人/天` },
          { label: '每日服务时长', value: `${input.operatingHours} 小时` },
          ...(erlang
            ? [
                {
                  label: '服务水平目标',
                  value: `${this.round(input.serviceLevelTarget * 100, 0)}% / ${input.serviceLevelSeconds} 秒`,
                },
                { label: '忙时话务系数', value: `${input.peakFactor}` },
              ]
            : [{ label: '人均并发', value: `${input.concurrency}` }]),
          {
            label: '弹性缓冲率',
            value: `${this.round(input.bufferRate * 100, 0)}%`,
          },
        ],
      },
      {
        id: 'step-2',
        title: '第2步：历史分组占比拆分',
        description: `按历史${meta.workloadLabel}占比拆分到${meta.groupLabel}`,
        formula: `${meta.groupLabel}预估${meta.workloadLabel} = 预估总量 × 历史分组占比`,
        subSteps: input.groupRows.slice(0, 10).map((group, index) => ({
          id: `step-2-group-${index}`,
          title: `分组「${group.group}」`,
          description: '历史占比与保持量',
          values: [
            { label: '历史占比', value: `${group.volumeSharePercent}%` },
            { label: `预估${meta.workloadLabel}`, value: `${group.estimatedVolume.toLocaleString('zh-CN')}` },
            ...(group.handleTimeAvg !== null
              ? [{ label: '历史平均处理时长（原值）', value: `${group.handleTimeAvg}` }]
              : []),
          ],
        })),
      },
    ];
    if (erlang) {
      const sl = input.total.serviceLevel;
      steps.push({
        id: 'step-3',
        title: '第3步：Erlang C 峰值坐席计算',
        description: '将每组业务量折算为峰值小时话务量，按 Erlang C 求满足服务水平目标的最小坐席数',
        formula: '话务强度 A = 峰值小时话务量 × AHT(小时)；SL = 1 - C(n, A) × e^(-(n-A)×T/AHT)',
        values: [
          { label: '整体峰值小时话务量', value: `${sl?.hourlyVolume ?? 0} 通/小时` },
          { label: '整体话务强度 A', value: `${sl?.offeredLoadErlangs ?? 0} Erlangs` },
          { label: '按队列合计所需峰值坐席', value: `${sl?.requiredAgents ?? 0} 人`, highlight: true },
          { label: '服务水平目标', value: `${this.round(input.serviceLevelTarget * 100, 0)}% / ${input.serviceLevelSeconds} 秒` },
          { label: '该坐席数下整体服务水平（参考）', value: `${sl?.achievedServiceLevelPercent ?? 0}%` },
        ],
      });
    } else {
      steps.push({
        id: 'step-3',
        title: '第3步：容量法人力计算',
        description: '按业务量、平均处理时长、有效工时与人均并发计算各分组基础人力',
        formula: '单人周期产能 = 班次有效工时 × 3600 ÷ AHT × 人均并发 × 周期天数；分组基础人力 = ⌈分组业务量 ÷ 单人周期产能⌉',
        values: [
          { label: '平均处理时长 AHT', value: `${input.ahtSeconds} 秒` },
          { label: '单人周期产能', value: `${Math.floor((input.shiftEffectiveHours * 3600 / input.ahtSeconds) * input.concurrency * input.capacityDays).toLocaleString('zh-CN')} 件/人` },
          { label: '分组基础人力合计', value: `${input.manpower.baseManpower} 人`, highlight: true },
        ],
      });
    }
    steps.push({
      id: 'step-4',
      title: erlang ? '第4步：峰值坐席折算班次人力' : '第4步：人力换算与缓冲',
      description: '从峰值坐席/基础人力出发，叠加班次折算、弹性缓冲与最小覆盖',
      formula: erlang
        ? `基础人力 = ⌈峰值坐席合计 × ${input.operatingHours}h ÷ ${input.shiftEffectiveHours}h⌉；缓冲人力 = ⌈基础人力 × (1 + ${this.round(input.bufferRate * 100, 0)}%)⌉`
        : `缓冲人力 = ⌈基础人力 × (1 + ${this.round(input.bufferRate * 100, 0)}%)⌉；缓冲=1 时补充 1 人`,
      values: [
        { label: '基础人力', value: `${input.manpower.baseManpower} 人` },
        { label: '缓冲人力', value: `${input.manpower.bufferedManpower} 人` },
        { label: '最小覆盖补充', value: input.manpower.coverageExtra ? '1 人' : '0 人' },
        { label: '单周期建议部署', value: `${input.manpower.finalManpower} 人`, highlight: true },
        { label: '95% 业务量置信区间', value: `${input.confidenceLow.toLocaleString('zh-CN')} ~ ${input.confidenceHigh.toLocaleString('zh-CN')}` },
      ],
    });
    if (input.byPeriod.length > 1) {
      const peakPeriod = input.byPeriod.reduce(
        (peak, period) =>
          period.finalManpower > peak.finalManpower ? period : peak,
        input.byPeriod[0],
      );
      steps.push({
        id: 'step-5',
        title: '第5步：多周期峰值取最大值',
        description: '各周期按历史业务量占比拆分后独立测算，最终取最高部署要求',
        subSteps: input.byPeriod.map((period, index) => ({
          id: `step-5-period-${index}`,
          title: period.label,
          description: '周期独立测算结果',
          values: [
            { label: `预估${meta.workloadLabel}`, value: period.estimatedVolume.toLocaleString('zh-CN') },
            { label: '基础人力', value: `${period.baseManpower} 人` },
            { label: '建议部署', value: `${period.finalManpower} 人`, highlight: period.label === peakPeriod.label },
          ],
        })),
        values: [
          { label: `选取峰值（${peakPeriod.label}）`, value: `${peakPeriod.finalManpower} 人`, highlight: true },
        ],
      });
    }
    steps.push({
      id: 'step-final',
      title: '最终结论',
      description: `综合${meta.label}模型计算，得出建议部署人数`,
      values: [
        { label: meta.volumeLabel, value: this.round(input.estimatedVolume, 0).toLocaleString('zh-CN') },
        { label: `${meta.workloadLabel}预估`, value: this.round(input.estimatedVolume, 0).toLocaleString('zh-CN') },
        { label: '基础人力需求', value: `${input.manpower.baseManpower} 人` },
        { label: '建议部署人数', value: `${input.manpower.finalManpower} 人`, highlight: true },
        {
          label: '人力参考区间',
          value: `${input.manpowerRange.low} - ${input.manpowerRange.high} 人`,
        },
      ],
    });
    return steps;
  }

  async listPredictionRuns() {
    const items = await this.prisma.hrmsPredictionRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return items.map((item) => ({
      ...item,
      result: fromJsonString<Record<string, unknown>>(item.result, {}),
    }));
  }

  async getSettings() {
    // Use an atomic upsert so concurrent page requests cannot both observe a
    // missing default row and race to create it (which previously returned 409).
    return this.prisma.hrmsPredictionSetting.upsert({
      where: { id: tenantSingletonId() },
      update: {},
      create: { id: tenantSingletonId() },
    });
  }

  async updateSettings(dto: UpdateHrmsSettingsDto) {
    await this.getSettings();
    return this.prisma.hrmsPredictionSetting.update({
      where: { id: tenantSingletonId() },
      data: dto,
    });
  }

  private async getBinding(id: string) {
    const binding = await this.prisma.hrmsDataBinding.findUnique({
      where: { id },
    });
    if (!binding) throw new NotFoundException('HRMS 数据接入项不存在');
    return binding;
  }

  private async normalizeBindingInput(dto: {
    name: string;
    sourceKind: string;
    industry?: string;
    metricRole?: string;
    shopScope?: string;
    shopId?: string | null;
    dashboardType?: string | null;
    tableId?: string | null;
    apiSourceId?: string | null;
    dateField?: string | null;
    brandField?: string | null;
    salesField?: string | null;
    ordersField?: string | null;
    receptionField?: string | null;
    handleTimeField?: string | null;
    isEnabled?: boolean;
  }) {
    const sourceKind = this.normalizeSourceKind(dto.sourceKind);
    const metricRole = dto.metricRole ?? 'combined';
    if (!['business', 'reception', 'combined'].includes(metricRole)) {
      throw new BadRequestException('未知的指标用途');
    }
    if (sourceKind === 'bi_center') {
      return this.normalizeBiCenterBinding(dto, metricRole);
    }
    const shopScope =
      metricRole === 'reception' ? 'all' : dto.shopScope ?? 'all';
    if (
      ['business', 'combined'].includes(metricRole) &&
      !dto.salesField
    ) {
      throw new BadRequestException('销售/订单数据源必须配置销售额字段');
    }
    if (
      ['reception', 'combined'].includes(metricRole) &&
      !dto.receptionField
    ) {
      throw new BadRequestException('全店接待量数据源必须配置接待量字段');
    }
    const source = await this.validateSourceReference({
      sourceKind,
      shopScope,
      shopId: dto.shopId || undefined,
      dashboardType: dto.dashboardType || undefined,
      apiSourceId: dto.apiSourceId || undefined,
    });
    return {
      name: dto.name.trim(),
      sourceKind,
      industry: this.normalizeBindingIndustry(dto.industry, 'ecommerce'),
      metricRole,
      shopScope,
      shopId:
        sourceKind === 'external_api'
          ? source!.shopId
          : shopScope === 'all'
            ? '__all__'
            : dto.shopId!,
      dashboardType:
        sourceKind === 'external_api'
          ? source!.dashboardType
          : dto.dashboardType!,
      tableId: null,
      apiSourceId:
        sourceKind === 'external_api' ? dto.apiSourceId! : null,
      dateField: dto.dateField || null,
      brandField:
        metricRole === 'reception' ? null : dto.brandField || null,
      salesField:
        metricRole === 'reception' ? '' : dto.salesField || '',
      ordersField:
        metricRole === 'reception' ? null : dto.ordersField || null,
      receptionField:
        metricRole === 'business' ? '' : dto.receptionField || '',
      handleTimeField: null,
      isEnabled: dto.isEnabled ?? true,
    };
  }

  /** 新版 BI 中心数据集接入：校验数据集与字段归属，允许字段用内部名或展示名配置 */
  private async normalizeBiCenterBinding(
    dto: {
      name: string;
      industry?: string;
      metricRole?: string;
      tableId?: string | null;
      dateField?: string | null;
      brandField?: string | null;
      salesField?: string | null;
      ordersField?: string | null;
      receptionField?: string | null;
      handleTimeField?: string | null;
      isEnabled?: boolean;
    },
    metricRole: string,
  ) {
    const tableId = String(dto.tableId ?? '').trim();
    if (!tableId) throw new BadRequestException('请选择新版 BI 数据集');
    const table = await this.prisma.biTable.findUnique({ where: { id: tableId } });
    if (!table) throw new BadRequestException('所选 BI 数据集不存在或已删除');
    const fields = await this.prisma.biTableField.findMany({
      where: { tableId },
      select: { name: true, displayName: true },
    });
    const resolve = (value?: string | null): string | null => {
      const raw = String(value ?? '').trim();
      if (!raw) return null;
      if (fields.some((field) => field.name === raw)) return raw;
      const byDisplay = fields.find((field) => field.displayName === raw);
      if (byDisplay) return byDisplay.name;
      throw new BadRequestException(`字段「${raw}」不在数据集「${table.name}」中`);
    };
    const dateField = resolve(dto.dateField);
    if (!dateField) throw new BadRequestException('请选择日期字段');
    const salesField = metricRole === 'reception' ? '' : resolve(dto.salesField) || '';
    const ordersField = metricRole === 'reception' ? null : resolve(dto.ordersField);
    const receptionField =
      metricRole === 'business' ? '' : resolve(dto.receptionField) || '';
    if (['business', 'combined'].includes(metricRole) && !salesField) {
      throw new BadRequestException('销售/订单数据源必须配置销售额字段');
    }
    if (['reception', 'combined'].includes(metricRole) && !receptionField) {
      throw new BadRequestException(
        '业务量数据源必须配置业务量字段（接待量/话务量/工单量/会话量）',
      );
    }
    return {
      name: dto.name.trim(),
      sourceKind: 'bi_center' as const,
      industry: this.normalizeBindingIndustry(dto.industry, 'ecommerce'),
      metricRole,
      shopScope: 'all' as const,
      shopId: '',
      dashboardType: '',
      tableId,
      apiSourceId: null,
      dateField,
      brandField: resolve(dto.brandField),
      salesField,
      ordersField,
      receptionField,
      handleTimeField: resolve(dto.handleTimeField),
      isEnabled: dto.isEnabled ?? true,
    };
  }

  private async validateSourceReference(
    input: {
      sourceKind: string;
      shopScope: string;
      shopId?: string;
      dashboardType?: string;
      tableId?: string;
      apiSourceId?: string;
    },
  ) {
    if (input.sourceKind === 'bi_center') {
      if (!input.tableId) throw new BadRequestException('请选择新版 BI 数据集');
      const table = await this.prisma.biTable.findUnique({
        where: { id: input.tableId },
      });
      if (!table) throw new BadRequestException('所选 BI 数据集不存在或已删除');
      return null;
    }
    if (input.sourceKind === 'external_api') {
      if (!input.apiSourceId) {
        throw new BadRequestException('请选择第三方 API 数据源');
      }
      const source = await this.prisma.biApiSource.findUnique({
        where: { id: input.apiSourceId },
      });
      if (!source?.isEnabled) {
        throw new BadRequestException('所选第三方 API 不存在或已停用');
      }
      return source;
    }

    if (!input.dashboardType) {
      throw new BadRequestException('请选择数据看板');
    }
    const dashboard = await this.prisma.biDashboardDefinition.findFirst({
      where: { key: input.dashboardType },
    });
    if (!dashboard?.isActive) {
      throw new BadRequestException('所选数据看板不存在或已停用');
    }
    if (input.shopScope === 'selected') {
      if (!input.shopId) throw new BadRequestException('请选择店铺');
      const shop = await this.prisma.biShop.findUnique({
        where: { id: input.shopId },
      });
      if (!shop) throw new BadRequestException('所选店铺不存在');
    }
    return null;
  }

  private normalizeSourceKind(sourceKind: string): HrmsSourceKind {
    if (sourceKind === 'bi_center') return 'bi_center';
    if (sourceKind === 'bi_dashboard') return 'bi_dashboard';
    return 'external_api';
  }

  private normalizeBindingIndustry(
    value: string | undefined | null,
    fallback: HrmsIndustry,
  ): HrmsIndustry {
    const allowed = ['ecommerce', 'call_center', 'online_service', 'general'];
    return allowed.includes(String(value ?? ''))
      ? (value as HrmsIndustry)
      : fallback;
  }

  private async getLatestDatasetIds(input: {
    sourceKind: string;
    shopScope: string;
    shopId?: string;
    dashboardType?: string;
    apiSourceId?: string | null;
  }) {
    const datasets = await this.prisma.biDataset.findMany({
      where: {
        status: 'completed',
        ...(input.sourceKind === 'external_api' && input.apiSourceId
          ? { apiSourceId: input.apiSourceId }
          : {
              dashboardType: input.dashboardType,
              ...(input.shopScope === 'selected'
                ? { shopId: input.shopId }
                : {}),
            }),
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, shopId: true },
    });
    const ids: string[] = [];
    const shops = new Set<string>();
    for (const dataset of datasets) {
      if (shops.has(dataset.shopId)) continue;
      shops.add(dataset.shopId);
      ids.push(dataset.id);
    }
    return { ids, shopCount: shops.size };
  }

  /** 收集所有启用接入项在历史窗口内的原始指标记录（兼容新版 BI 数据集与旧版数据接入） */
  private async collectRawRecords(
    dimension: Dimension,
    settings: {
      dailyHistoryDays: number;
      monthlyHistoryDays: number;
    },
    industry: HrmsIndustry = 'ecommerce',
  ): Promise<RawMetricRecord[]> {
    const bindings = await this.prisma.hrmsDataBinding.findMany({
      where: { isEnabled: true, industry },
    });
    const historyDays =
      dimension === 'monthly'
        ? settings.monthlyHistoryDays
        : settings.dailyHistoryDays;
    const cutoffDate = dayjs()
      .subtract(historyDays, 'day')
      .startOf('day')
      .toDate();
    const rawRecords: RawMetricRecord[] = [];
    for (const binding of bindings) {
      const sourceKind = this.normalizeSourceKind(binding.sourceKind);
      if (sourceKind === 'bi_center') {
        if (!binding.tableId) continue;
        const table = await this.prisma.biTable.findUnique({
          where: { id: binding.tableId },
        });
        if (!table) continue;
        const fields = await this.prisma.biTableField.findMany({
          where: { tableId: table.id },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        });
        const rows = await this.biCenterQueryService.loadRows(table);
        const materialized = this.biCenterQueryService.materializeRows(rows, fields);
        for (const row of materialized) {
          const normalized = this.normalizeBiCenterRecord(binding, row, cutoffDate);
          if (normalized) rawRecords.push(normalized);
        }
        continue;
      }
      const latest = await this.getLatestDatasetIds({
        sourceKind,
        shopScope: binding.shopScope,
        shopId: binding.shopId,
        dashboardType: binding.dashboardType,
        apiSourceId: binding.apiSourceId,
      });
      if (!latest.ids.length) continue;
      const records = await this.prisma.biDataRecord.findMany({
        where: {
          recordDate: { gte: cutoffDate },
          datasetId: { in: latest.ids },
        },
        orderBy: { recordDate: 'asc' },
        take: 50_000,
      });
      for (const record of records) {
        const normalized = this.normalizeRecord(binding, record);
        if (normalized) rawRecords.push(normalized);
      }
    }
    return rawRecords;
  }

  private normalizeBiCenterRecord(
    binding: {
      id: string;
      name: string;
      metricRole: string;
      dateField: string | null;
      brandField: string | null;
      salesField: string;
      ordersField: string | null;
      receptionField: string;
      handleTimeField: string | null;
    },
    row: Record<string, unknown>,
    cutoffDate: Date,
  ): RawMetricRecord | null {
    const rawDate = binding.dateField ? row[binding.dateField] : undefined;
    const parsedDate = dayjs(rawDate as string | number | Date);
    if (!parsedDate.isValid()) return null;
    if (parsedDate.startOf('day').toDate().getTime() < cutoffDate.getTime()) {
      return null;
    }
    const sales = binding.salesField
      ? this.toNumber(row[binding.salesField])
      : null;
    const reception = binding.receptionField
      ? this.toNumber(row[binding.receptionField])
      : null;
    if (
      ['business', 'combined'].includes(binding.metricRole) &&
      (sales === null || sales <= 0)
    ) {
      return null;
    }
    if (
      ['reception', 'combined'].includes(binding.metricRole) &&
      (reception === null || reception < 0)
    ) {
      return null;
    }
    const orders = binding.ordersField
      ? this.toNumber(row[binding.ordersField])
      : 0;
    const handleTime = binding.handleTimeField
      ? this.toNumber(row[binding.handleTimeField])
      : null;
    const groupValue = binding.brandField
      ? row[binding.brandField]
      : undefined;
    return {
      bindingId: binding.id,
      bindingName: binding.name,
      metricRole: binding.metricRole,
      date: parsedDate.format('YYYY-MM-DD'),
      brand: String(groupValue || binding.name || '未分组'),
      sales,
      orders: Math.max(orders ?? 0, 0),
      reception,
      handleTime,
    };
  }

  /** 电商客服记录：销售额为主指标，并按日把全店接待量按销售占比分摊到品牌/分组 */
  private async loadEcommerceRecords(
    dimension: Dimension,
    settings: {
      dailyHistoryDays: number;
      monthlyHistoryDays: number;
    },
  ) {
    const rawRecords = await this.collectRawRecords(dimension, settings, 'ecommerce');
    return this.composeGlobalReceptionRecords(rawRecords);
  }

  /** 呼叫中心 / 在线客服 / 通用业务量记录：直接使用业务量（接待量/话务量/工单量/会话量） */
  private async loadWorkloadRecords(
    dimension: Dimension,
    settings: {
      dailyHistoryDays: number;
      monthlyHistoryDays: number;
    },
    industry: HrmsIndustry,
  ) {
    const rawRecords = await this.collectRawRecords(dimension, settings, industry);
    return rawRecords
      .filter(
        (record) =>
          ['reception', 'combined'].includes(record.metricRole) &&
          record.reception !== null &&
          record.reception > 0,
      )
      .map(
        (record): NormalizedRecord => ({
          bindingId: record.bindingId,
          bindingName: record.bindingName,
          date: record.date,
          brand: record.brand,
          sales: record.sales ?? 0,
          orders: record.orders,
          reception: record.reception ?? 0,
          handleTime: record.handleTime ?? null,
        }),
      );
  }

  private normalizeRecord(
    binding: {
      id: string;
      name: string;
      metricRole: string;
      dateField: string | null;
      brandField: string | null;
      salesField: string;
      ordersField: string | null;
      receptionField: string;
      handleTimeField: string | null;
    },
    record: SourceRecord,
  ): RawMetricRecord | null {
    const data = fromJsonString<Record<string, unknown>>(record.data, {});
    const dateValue = this.getRecordValue(
      record,
      data,
      binding.dateField || '__recordDate',
    );
    const parsedDate = dayjs(dateValue as string | number | Date);
    if (!parsedDate.isValid()) {
      return null;
    }
    const sales = binding.salesField
      ? this.toNumber(this.getRecordValue(record, data, binding.salesField))
      : null;
    const reception = binding.receptionField
      ? this.toNumber(
          this.getRecordValue(record, data, binding.receptionField),
        )
      : null;
    if (
      ['business', 'combined'].includes(binding.metricRole) &&
      (sales === null || sales <= 0)
    ) {
      return null;
    }
    if (
      ['reception', 'combined'].includes(binding.metricRole) &&
      (reception === null || reception < 0)
    ) {
      return null;
    }
    const brandValue = this.getRecordValue(
      record,
      data,
      binding.brandField || '__groupKey',
    );
    const orders = binding.ordersField
      ? this.toNumber(this.getRecordValue(record, data, binding.ordersField))
      : 0;
    const handleTime = binding.handleTimeField
      ? this.toNumber(
          this.getRecordValue(record, data, binding.handleTimeField),
        )
      : null;
    return {
      bindingId: binding.id,
      bindingName: binding.name,
      metricRole: binding.metricRole,
      date: parsedDate.format('YYYY-MM-DD'),
      brand: String(
        brandValue ||
          record.groupKey ||
          record.subjectName ||
          binding.name ||
          '未分类',
      ),
      sales,
      orders: Math.max(orders ?? 0, 0),
      reception,
      handleTime,
    };
  }

  private composeGlobalReceptionRecords(
    rawRecords: RawMetricRecord[],
  ): NormalizedRecord[] {
    const businessRecords = rawRecords.filter(
      (record) =>
        ['business', 'combined'].includes(record.metricRole) &&
        record.sales !== null &&
        record.sales > 0,
    );
    const dedicatedReception = rawRecords.filter(
      (record) =>
        record.metricRole === 'reception' &&
        record.reception !== null,
    );
    const receptionRecords = dedicatedReception.length
      ? dedicatedReception
      : rawRecords.filter(
          (record) =>
            record.metricRole === 'combined' &&
            record.reception !== null,
        );
    const receptionByDay = new Map<string, number>();
    for (const record of receptionRecords) {
      receptionByDay.set(
        record.date,
        (receptionByDay.get(record.date) ?? 0) + (record.reception ?? 0),
      );
    }
    const salesByDay = new Map<string, number>();
    for (const record of businessRecords) {
      salesByDay.set(
        record.date,
        (salesByDay.get(record.date) ?? 0) + (record.sales ?? 0),
      );
    }

    return businessRecords.flatMap((record) => {
      const globalReception = receptionByDay.get(record.date);
      const dailySales = salesByDay.get(record.date) ?? 0;
      if (globalReception === undefined || dailySales <= 0) return [];
      return [
        {
          bindingId: record.bindingId,
          bindingName: record.bindingName,
          date: record.date,
          brand: record.brand,
          sales: record.sales ?? 0,
          orders: record.orders,
          reception:
            globalReception * ((record.sales ?? 0) / dailySales),
          handleTime: record.handleTime ?? null,
        },
      ];
    });
  }

  private getRecordValue(
    record: SourceRecord,
    data: Record<string, unknown>,
    field: string,
  ) {
    switch (field) {
      case '__recordDate':
        return record.recordDate;
      case '__subjectKey':
        return record.subjectKey;
      case '__subjectName':
        return record.subjectName;
      case '__groupKey':
        return record.groupKey;
      default:
        return data[field];
    }
  }

  private buildBrandStats(records: NormalizedRecord[]): BrandStats[] {
    const grouped = new Map<
      string,
      {
        sales: number;
        orders: number;
        reception: number;
        daily: Map<
          string,
          { sales: number; orders: number; reception: number }
        >;
      }
    >();
    for (const record of records) {
      const current = grouped.get(record.brand) ?? {
        sales: 0,
        orders: 0,
        reception: 0,
        daily: new Map(),
      };
      current.sales += record.sales;
      current.orders += record.orders;
      current.reception += record.reception;
      const day = current.daily.get(record.date) ?? {
        sales: 0,
        orders: 0,
        reception: 0,
      };
      day.sales += record.sales;
      day.orders += record.orders;
      day.reception += record.reception;
      current.daily.set(record.date, day);
      grouped.set(record.brand, current);
    }
    const totalSales = Array.from(grouped.values()).reduce(
      (total, item) => total + item.sales,
      0,
    );
    return Array.from(grouped.entries())
      .filter(([, item]) => item.daily.size >= 3 && item.sales > 0)
      .map(([brand, item]) => {
        const ratios = Array.from(item.daily.values())
          .filter((day) => day.sales > 0)
          .map((day) => day.reception / day.sales);
        return {
          brand,
          days: item.daily.size,
          totalSales: item.sales,
          totalOrders: item.orders,
          totalReception: item.reception,
          salesShare: totalSales > 0 ? item.sales / totalSales : 0,
          avgPrice: item.orders > 0 ? item.sales / item.orders : null,
          receptionPerOrder:
            item.orders > 0 ? item.reception / item.orders : null,
          receptionSalesRatio: ratios.length ? this.median(ratios) : null,
        };
      })
      .sort((a, b) => b.totalSales - a.totalSales);
  }

  private calculateBrandPrediction(
    stats: BrandStats[],
    estimatedSales: number,
    priceWeight: number,
  ) {
    let totalOrders = 0;
    let totalReceptionA = 0;
    let totalReceptionB = 0;
    let totalReception = 0;
    const brands = stats.map((item) => {
      const brandSales = estimatedSales * item.salesShare;
      const estimatedOrders =
        item.avgPrice && item.avgPrice > 0 ? brandSales / item.avgPrice : 0;
      const receptionA =
        item.receptionPerOrder && estimatedOrders > 0
          ? estimatedOrders * item.receptionPerOrder
          : null;
      const receptionB =
        item.receptionSalesRatio && item.receptionSalesRatio > 0
          ? brandSales * item.receptionSalesRatio
          : null;
      let reception: number;
      if (receptionA !== null && receptionB !== null) {
        reception =
          receptionA * priceWeight + receptionB * (1 - priceWeight);
      } else {
        reception = receptionA ?? receptionB ?? 0;
      }
      totalOrders += estimatedOrders;
      totalReceptionA += receptionA ?? 0;
      totalReceptionB += receptionB ?? 0;
      totalReception += reception;
      return {
        brand: item.brand,
        historyDays: item.days,
        salesSharePercent: this.round(item.salesShare * 100, 1),
        avgPrice: item.avgPrice ? this.round(item.avgPrice, 2) : null,
        receptionPerOrder: item.receptionPerOrder
          ? this.round(item.receptionPerOrder, 4)
          : null,
        receptionSalesRatio: item.receptionSalesRatio
          ? this.round(item.receptionSalesRatio, 6)
          : null,
        estimatedSales: Math.round(brandSales),
        estimatedOrders: Math.round(estimatedOrders),
        receptionByPrice:
          receptionA === null ? null : Math.round(receptionA),
        receptionByRatio:
          receptionB === null ? null : Math.round(receptionB),
        estimatedReception: Math.round(reception),
      };
    });
    return {
      brands,
      totalOrders: Math.round(totalOrders),
      totalReceptionA: Math.round(totalReceptionA),
      totalReceptionB: Math.round(totalReceptionB),
      totalReception: Math.round(totalReception),
    };
  }

  private calculateManpower(
    reception: number,
    maxPerPerson: number,
    bufferRate: number,
    capacityDays = 1,
  ) {
    const baseManpower = Math.ceil(
      reception / (maxPerPerson * capacityDays),
    );
    const bufferedManpower = Math.ceil(baseManpower * (1 + bufferRate));
    const coverageExtra = bufferedManpower === 1 ? 1 : 0;
    return {
      baseManpower,
      bufferedManpower,
      coverageExtra,
      finalManpower: bufferedManpower + coverageExtra,
    };
  }

  private buildPeriodShares(
    records: NormalizedRecord[],
    dimension: Dimension,
    periods: number,
    metric: 'sales' | 'reception' = 'sales',
  ) {
    if (dimension === 'daily') {
      return [{ key: 'current', share: 1 }];
    }
    const totalsByPeriod = new Map<string, number>();
    for (const record of records) {
      const date = dayjs(record.date);
      const dayOfWeek = date.day();
      const key =
        dimension === 'weekly'
          ? date
              .subtract(dayOfWeek === 0 ? 6 : dayOfWeek - 1, 'day')
              .format('YYYY-MM-DD')
          : date.format('YYYY-MM');
      const value = metric === 'sales' ? record.sales : record.reception;
      totalsByPeriod.set(key, (totalsByPeriod.get(key) ?? 0) + value);
    }
    const latest = Array.from(totalsByPeriod.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, periods)
      .reverse();
    if (latest.length < periods) {
      return Array.from({ length: periods }, (_, index) => ({
        key: String(index + 1),
        share: 1 / periods,
      }));
    }
    const total = latest.reduce((sum, [, value]) => sum + value, 0);
    return latest.map(([key, value]) => ({
      key,
      share: total > 0 ? value / total : 1 / periods,
    }));
  }

  private toNumber(value: unknown): number | null {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value !== 'string') return null;
    const normalized = value
      .trim()
      .replace(/[,，\s￥¥]/g, '')
      .replace(/%$/, '');
    if (!normalized) return null;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
  }

  private median(values: number[]) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  }

  private stddev(values: number[]) {
    if (values.length < 2) return 0;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance =
      values.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
      (values.length - 1);
    return Math.sqrt(variance);
  }

  private buildShopStats(records: NormalizedRecord[]): ShopStats[] {
    const grouped = new Map<
      string,
      {
        bindingId: string;
        sales: number;
        orders: number;
        reception: number;
        daily: Map<
          string,
          { sales: number; orders: number; reception: number }
        >;
      }
    >();
    for (const record of records) {
      const key = record.bindingName;
      const current = grouped.get(key) ?? {
        bindingId: record.bindingId,
        sales: 0,
        orders: 0,
        reception: 0,
        daily: new Map(),
      };
      current.sales += record.sales;
      current.orders += record.orders;
      current.reception += record.reception;
      const day = current.daily.get(record.date) ?? {
        sales: 0,
        orders: 0,
        reception: 0,
      };
      day.sales += record.sales;
      day.orders += record.orders;
      day.reception += record.reception;
      current.daily.set(record.date, day);
      grouped.set(key, current);
    }
    const totalSales = Array.from(grouped.values()).reduce(
      (total, item) => total + item.sales,
      0,
    );
    return Array.from(grouped.entries())
      .filter(([, item]) => item.daily.size >= 1 && item.sales > 0)
      .map(([shop, item]) => {
        const ratios = Array.from(item.daily.values())
          .filter((day) => day.sales > 0)
          .map((day) => day.reception / day.sales);
        return {
          shop,
          bindingId: item.bindingId,
          days: item.daily.size,
          totalSales: item.sales,
          totalOrders: item.orders,
          totalReception: item.reception,
          salesShare: totalSales > 0 ? item.sales / totalSales : 0,
          avgPrice: item.orders > 0 ? item.sales / item.orders : null,
          receptionPerOrder:
            item.orders > 0 ? item.reception / item.orders : null,
          receptionSalesRatio: ratios.length ? this.median(ratios) : null,
        };
      })
      .sort((a, b) => b.totalSales - a.totalSales);
  }

  private calculateShopPrediction(
    stats: ShopStats[],
    estimatedSales: number,
    priceWeight: number,
  ) {
    let totalOrders = 0;
    let totalReceptionA = 0;
    let totalReceptionB = 0;
    let totalReception = 0;
    const shops = stats.map((item) => {
      const shopSales = estimatedSales * item.salesShare;
      const estimatedOrders =
        item.avgPrice && item.avgPrice > 0 ? shopSales / item.avgPrice : 0;
      const receptionA =
        item.receptionPerOrder && estimatedOrders > 0
          ? estimatedOrders * item.receptionPerOrder
          : null;
      const receptionB =
        item.receptionSalesRatio && item.receptionSalesRatio > 0
          ? shopSales * item.receptionSalesRatio
          : null;
      let reception: number;
      if (receptionA !== null && receptionB !== null) {
        reception =
          receptionA * priceWeight + receptionB * (1 - priceWeight);
      } else {
        reception = receptionA ?? receptionB ?? 0;
      }
      totalOrders += estimatedOrders;
      totalReceptionA += receptionA ?? 0;
      totalReceptionB += receptionB ?? 0;
      totalReception += reception;
      return {
        shop: item.shop,
        bindingId: item.bindingId,
        historyDays: item.days,
        salesSharePercent: this.round(item.salesShare * 100, 1),
        avgPrice: item.avgPrice ? this.round(item.avgPrice, 2) : null,
        receptionPerOrder: item.receptionPerOrder
          ? this.round(item.receptionPerOrder, 4)
          : null,
        receptionSalesRatio: item.receptionSalesRatio
          ? this.round(item.receptionSalesRatio, 6)
          : null,
        estimatedSales: Math.round(shopSales),
        estimatedOrders: Math.round(estimatedOrders),
        receptionByPrice:
          receptionA === null ? null : Math.round(receptionA),
        receptionByRatio:
          receptionB === null ? null : Math.round(receptionB),
        estimatedReception: Math.round(reception),
      };
    });
    return {
      shops,
      totalOrders: Math.round(totalOrders),
      totalReceptionA: Math.round(totalReceptionA),
      totalReceptionB: Math.round(totalReceptionB),
      totalReception: Math.round(totalReception),
    };
  }

  private buildCalculationSteps(
    dto: HrmsPredictDto & { estimatedSales: number },
    dimension: string,
    periods: number,
    capacityDays: number,
    maxPerPerson: number,
    priceWeight: number,
    bufferRate: number,
    totalPrediction: {
      brands: Array<{
        brand: string;
        estimatedSales: number;
        estimatedOrders: number;
        receptionByPrice: number | null;
        receptionByRatio: number | null;
        estimatedReception: number;
      }>;
      totalOrders: number;
      totalReceptionA: number;
      totalReceptionB: number;
      totalReception: number;
    },
    shopPrediction: {
      shops: Array<{
        shop: string;
        estimatedSales: number;
        estimatedOrders: number;
        receptionByPrice: number | null;
        receptionByRatio: number | null;
        estimatedReception: number;
      }>;
      totalReception: number;
    },
    manpower: {
      baseManpower: number;
      bufferedManpower: number;
      coverageExtra: number;
      finalManpower: number;
    },
    byPeriod: Array<{
      label: string;
      estimatedReception: number;
      baseManpower: number;
      finalManpower: number;
    }>,
    confidenceLow: number,
    confidenceHigh: number,
    margin: number,
  ): CalculationStep[] {
    const dimensionLabel =
      dimension === 'daily' ? '单日' : dimension === 'weekly' ? '单周' : '自然月';

    const steps: CalculationStep[] = [
      {
        id: 'step-1',
        title: '第1步：输入参数确认',
        description: '汇总本次测算的全部输入条件',
        values: [
          { label: '预测维度', value: dimensionLabel },
          { label: '预测周期数', value: `${periods} 个${dimension === 'daily' ? '天' : dimension === 'weekly' ? '周' : '月'}` },
          { label: '预估总销售额', value: `¥${dto.estimatedSales.toLocaleString('zh-CN')}`, highlight: true },
          { label: '单人每日接待上限', value: `${maxPerPerson} 人次` },
          { label: '客单价法权重', value: `${this.round(priceWeight * 100, 0)}%` },
          { label: '接待比法权重', value: `${this.round((1 - priceWeight) * 100, 0)}%` },
          { label: '弹性缓冲率', value: `${this.round(bufferRate * 100, 0)}%` },
          { label: '单周期容量天数', value: `${capacityDays} 天` },
        ],
      },
      {
        id: 'step-2',
        title: '第2步：销售分配与订单估算',
        description: '根据历史销售占比，将预估销售额拆分到各品牌/店铺，并计算预估订单数',
        formula: '品牌预估销售额 = 总预估销售额 × 品牌历史销售占比；预估订单 = 品牌预估销售额 ÷ 历史客单价',
        subSteps: totalPrediction.brands.slice(0, 8).map((b, idx) => ({
          id: `step-2-brand-${idx}`,
          title: `品牌「${b.brand}」`,
          description: '拆分销售额与订单估算',
          values: [
            { label: '预估销售额', value: `¥${b.estimatedSales.toLocaleString('zh-CN')}` },
            { label: '预估订单数', value: `${b.estimatedOrders.toLocaleString('zh-CN')} 单` },
          ],
        })),
      },
      {
        id: 'step-3',
        title: '第3步：接待量双路径计算',
        description: '分别用客单价法（路径A）和接待比法（路径B）计算接待量',
        subSteps: [
          {
            id: 'step-3-a',
            title: '路径A：客单价法',
            description: '基于订单量 × 每单接待量的历史比值计算',
            formula: '接待A = 预估订单 × 历史每单接待量',
            values: [
              { label: '总预估订单', value: `${totalPrediction.totalOrders.toLocaleString('zh-CN')} 单` },
              { label: '客单价法总接待', value: `${totalPrediction.totalReceptionA.toLocaleString('zh-CN')} 人次` },
            ],
          },
          {
            id: 'step-3-b',
            title: '路径B：接待比法',
            description: '基于销售额 × 接待/销售额中位数计算',
            formula: '接待B = 预估销售额 × 历史接待/销售额中位数',
            values: [
              { label: '总预估销售额', value: `¥${dto.estimatedSales.toLocaleString('zh-CN')}` },
              { label: '接待比法总接待', value: `${totalPrediction.totalReceptionB.toLocaleString('zh-CN')} 人次` },
            ],
          },
        ],
      },
      {
        id: 'step-4',
        title: '第4步：融合接待量（加权平均）',
        description: '使用权重将两种方法的结果融合为最终接待量',
        formula: `融合接待 = 接待A × ${this.round(priceWeight * 100, 0)}% + 接待B × ${this.round((1 - priceWeight) * 100, 0)}%`,
        values: [
          { label: '客单价法接待（A）', value: `${totalPrediction.totalReceptionA.toLocaleString('zh-CN')} 人次` },
          { label: '接待比法接待（B）', value: `${totalPrediction.totalReceptionB.toLocaleString('zh-CN')} 人次` },
          { label: '融合后总接待量', value: `${totalPrediction.totalReception.toLocaleString('zh-CN')} 人次`, highlight: true },
          { label: '接待量95%置信区间', value: `${confidenceLow.toLocaleString('zh-CN')} ~ ${confidenceHigh.toLocaleString('zh-CN')} 人次（±${Math.round(margin)}）` },
        ],
      },
      {
        id: 'step-5',
        title: '第5步：人力需求计算',
        description: '从接待量推导出基础人力、缓冲人力、覆盖补充，最终得到建议部署人数',
        formula: `基础人力 = ⌈接待量 ÷ (${maxPerPerson} × ${capacityDays})⌉；缓冲人力 = ⌈基础人力 × (1 + ${this.round(bufferRate * 100, 0)}%)⌉；若缓冲=1则+1覆盖补充`,
        values: [
          { label: '总接待量', value: `${totalPrediction.totalReception.toLocaleString('zh-CN')} 人次` },
          { label: '单人周期接待容量', value: `${maxPerPerson * capacityDays} 人次/人` },
          { label: '基础人力（向上取整）', value: `${manpower.baseManpower} 人` },
          { label: '缓冲人力（含弹性）', value: `${manpower.bufferedManpower} 人` },
          { label: '最小覆盖补充', value: manpower.coverageExtra ? '1 人（缓冲=1时自动补充）' : '0 人' },
          { label: '单周期建议部署', value: `${manpower.finalManpower} 人`, highlight: true },
        ],
      },
    ];

    // Add by-period comparison if multi-period
    if (byPeriod.length > 1) {
      const peakPeriod = byPeriod.reduce(
        (peak, p) => (p.finalManpower > peak.finalManpower ? p : peak),
        byPeriod[0],
      );
      steps.push({
        id: 'step-6',
        title: '第6步：多周期峰值取最大值',
        description: '多周期测算时，取所有周期中最高的部署要求作为最终建议',
        subSteps: byPeriod.map((p, idx) => ({
          id: `step-6-period-${idx}`,
          title: p.label,
          description: '各周期独立测算结果',
          values: [
            { label: '预估接待', value: `${p.estimatedReception.toLocaleString('zh-CN')} 人次` },
            { label: '基础人力', value: `${p.baseManpower} 人` },
            { label: '建议部署', value: `${p.finalManpower} 人`, highlight: p.label === peakPeriod.label },
          ],
        })),
        values: [
          { label: `选取峰值（${peakPeriod.label}）`, value: `${peakPeriod.finalManpower} 人`, highlight: true },
        ],
      });
    }

    // Add final conclusion step
    steps.push({
      id: 'step-final',
      title: '最终结论',
      description: '综合以上所有步骤，得出本次测算的最终人力部署建议',
      values: [
        { label: '本次预估总销售额', value: `¥${dto.estimatedSales.toLocaleString('zh-CN')}` },
        { label: '融合预估接待量', value: `${totalPrediction.totalReception.toLocaleString('zh-CN')} 人次` },
        { label: '基础人力需求', value: `${manpower.baseManpower} 人` },
        { label: '建议人员部署人数', value: `${manpower.finalManpower} 人`, highlight: true },
        { label: '人力参考区间（95%置信）', value: `${Math.ceil(confidenceLow / (maxPerPerson * capacityDays))} - ${Math.ceil(confidenceHigh / (maxPerPerson * capacityDays))} 人` },
      ],
    });

    return steps;
  }

  private round(value: number, digits: number) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }
}
