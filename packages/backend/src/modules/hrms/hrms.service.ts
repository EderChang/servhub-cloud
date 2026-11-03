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
import {
  CreateHrmsBindingDto,
  HrmsPredictDto,
  HrmsSourceFieldsQueryDto,
  UpdateHrmsBindingDto,
  UpdateHrmsSettingsDto,
} from './dto';

type Dimension = 'daily' | 'weekly' | 'monthly';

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
  ) {}

  async listBindings() {
    const bindings = await this.prisma.hrmsDataBinding.findMany({
      orderBy: [{ isEnabled: 'desc' }, { createdAt: 'desc' }],
    });
    const [shops, dashboards, apiSources] = await Promise.all([
      this.prisma.biShop.findMany({
        where: {
          id: {
            in: [
              ...new Set(
                bindings
                  .map((item) => item.shopId)
                  .filter((id) => id !== '__all__'),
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
                bindings
                  .map((item) => item.dashboardType)
                  .filter((key) => key !== '__external__'),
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
    ]);
    const shopMap = new Map(shops.map((item) => [item.id, item]));
    const dashboardMap = new Map(dashboards.map((item) => [item.key, item]));
    const sourceMap = new Map(apiSources.map((item) => [item.id, item]));
    return bindings.map((binding) => ({
      ...binding,
      sourceKind: this.normalizeSourceKind(binding.sourceKind),
      shop:
        binding.shopScope === 'all'
          ? null
          : shopMap.get(binding.shopId) ?? null,
      dashboard: dashboardMap.get(binding.dashboardType) ?? null,
      apiSource: binding.apiSourceId
        ? sourceMap.get(binding.apiSourceId) ?? null
        : null,
    }));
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
      metricRole: dto.metricRole ?? current.metricRole,
      shopScope: dto.shopScope ?? current.shopScope,
      shopId: dto.shopId ?? current.shopId,
      dashboardType: dto.dashboardType ?? current.dashboardType,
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
    if (binding.sourceKind === 'bi_dashboard' || !binding.apiSourceId) {
      throw new BadRequestException('数据看板来源无需单独同步');
    }
    const result = await this.biApiSourceService.syncSource(
      binding.apiSourceId,
      user,
    );
    return { bindingId: id, ...result };
  }

  async getSourceFields(query: HrmsSourceFieldsQueryDto) {
    const sourceKind = this.normalizeSourceKind(query.sourceKind);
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

  async getHistorySummary(dimension: Dimension) {
    const settings = await this.getSettings();
    const records = await this.loadNormalizedRecords(dimension, settings);
    const sourceCount = await this.prisma.hrmsDataBinding.count({
      where: { isEnabled: true },
    });
    const byDay = new Map<
      string,
      { date: string; sales: number; orders: number; reception: number }
    >();
    for (const record of records) {
      const current = byDay.get(record.date) ?? {
        date: record.date,
        sales: 0,
        orders: 0,
        reception: 0,
      };
      current.sales += record.sales;
      current.orders += record.orders;
      current.reception += record.reception;
      byDay.set(record.date, current);
    }
    const trend = Array.from(byDay.values()).sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    return {
      dimension,
      sourceCount,
      recordCount: records.length,
      dayCount: byDay.size,
      dateRange: {
        start: trend[0]?.date ?? null,
        end: trend[trend.length - 1]?.date ?? null,
      },
      totals: trend.reduce(
        (total, item) => ({
          sales: total.sales + item.sales,
          orders: total.orders + item.orders,
          reception: total.reception + item.reception,
        }),
        { sales: 0, orders: 0, reception: 0 },
      ),
      trend: trend.slice(-120),
    };
  }

  async predict(dto: HrmsPredictDto, user: AuthenticatedUser) {
    const settings = await this.getSettings();
    const dimension = dto.dimension;
    // 日维度代表单日，不能按多周期拆分，否则置信区间会被错误除以 periods。
    const periods = dimension === 'daily' ? 1 : dto.periods ?? 1;
    const maxPerPerson = dto.maxPerPerson ?? settings.maxPerPerson;
    const priceWeight = dto.priceWeight ?? settings.priceWeight;
    const bufferRate = dto.bufferRate ?? settings.bufferRate;
    const records = await this.loadNormalizedRecords(dimension, settings);
    if (records.length === 0) {
      throw new BadRequestException(
        '暂无可用于测算的历史数据，请分别配置销售/订单和全店接待量来源',
      );
    }

    const brandStats = this.buildBrandStats(records);
    if (brandStats.length === 0) {
      throw new BadRequestException(
        '历史数据不足：每个品牌至少需要 3 天有效的销售额与接待量数据',
      );
    }
    const calculate = (estimatedSales: number) =>
      this.calculateBrandPrediction(
        brandStats,
        estimatedSales,
        priceWeight,
      );
    const totalPrediction = calculate(dto.estimatedSales);
    const capacityDays =
      dimension === 'weekly' ? 7 : dimension === 'monthly' ? 30 : 1;

    const periodShares = this.buildPeriodShares(records, dimension, periods);
    const byPeriod = periodShares.map((period, index) => {
      const estimatedSales = dto.estimatedSales * period.share;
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
    const manpower = byPeriod.reduce(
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

    const dailyTotals = new Map<string, number>();
    for (const record of records) {
      dailyTotals.set(
        record.date,
        (dailyTotals.get(record.date) ?? 0) + record.reception,
      );
    }
    const dailyReceptions = Array.from(dailyTotals.values());
    const margin =
      1.96 * this.stddev(dailyReceptions) * Math.sqrt(capacityDays);
    const typicalPeriodReception =
      totalPrediction.totalReception / Math.max(periods, 1);
    const confidenceLow = Math.max(
      0,
      Math.round(typicalPeriodReception - margin),
    );
    const confidenceHigh = Math.round(
      typicalPeriodReception + margin,
    );

    // 按店铺维度统计
    const shopStats = this.buildShopStats(records);
    const shopPrediction = this.calculateShopPrediction(
      shopStats,
      dto.estimatedSales,
      priceWeight,
    );

    // 构建详细计算过程
    const calculationSteps = this.buildCalculationSteps(
      dto,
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

    const result = {
      dimension,
      periods,
      estimatedSales: dto.estimatedSales,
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
      calculationSteps,
      formula: {
        pathA: '预估销售额 ÷ 历史客单价 × 历史每单接待量',
        pathB: '预估销售额 × 历史每日接待/销售额中位数',
        blend: `客单价法 ${this.round(priceWeight * 100, 0)}% + 接待比法 ${this.round((1 - priceWeight) * 100, 0)}%`,
        manpower: `周期人力 = 向上取整(周期接待量 ÷ (${maxPerPerson} × ${capacityDays}天))，再增加 ${this.round(bufferRate * 100, 0)}% 弹性；多周期取最高部署`,
      },
      generatedAt: new Date().toISOString(),
    };
    await this.prisma.hrmsPredictionRun.create({
      data: {
        dimension,
        periods,
        estimatedSales: dto.estimatedSales,
        maxPerPerson,
        bufferRate,
        priceWeight,
        result: toJsonString(result),
        createdById: user.id,
      },
    });
    return result;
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
    metricRole?: string;
    shopScope?: string;
    shopId?: string | null;
    dashboardType?: string | null;
    apiSourceId?: string | null;
    dateField?: string | null;
    brandField?: string | null;
    salesField?: string | null;
    ordersField?: string | null;
    receptionField?: string | null;
    isEnabled?: boolean;
  }) {
    const sourceKind = this.normalizeSourceKind(dto.sourceKind);
    const metricRole = dto.metricRole ?? 'combined';
    const shopScope =
      metricRole === 'reception' ? 'all' : dto.shopScope ?? 'all';
    if (
      !['business', 'reception', 'combined'].includes(metricRole)
    ) {
      throw new BadRequestException('未知的指标用途');
    }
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
      isEnabled: dto.isEnabled ?? true,
    };
  }

  private async validateSourceReference(
    input: {
      sourceKind: string;
      shopScope: string;
      shopId?: string;
      dashboardType?: string;
      apiSourceId?: string;
    },
  ) {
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

  private normalizeSourceKind(sourceKind: string) {
    return sourceKind === 'bi_dashboard' ? 'bi_dashboard' : 'external_api';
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

  private async loadNormalizedRecords(
    dimension: Dimension,
    settings: {
      dailyHistoryDays: number;
      monthlyHistoryDays: number;
    },
  ) {
    const bindings = await this.prisma.hrmsDataBinding.findMany({
      where: { isEnabled: true },
    });
    const historyDays =
      dimension === 'monthly'
        ? settings.monthlyHistoryDays
        : settings.dailyHistoryDays;
    const cutoff = dayjs().subtract(historyDays, 'day').startOf('day').toDate();
    const rawRecords: RawMetricRecord[] = [];
    for (const binding of bindings) {
      const latest = await this.getLatestDatasetIds({
        sourceKind: this.normalizeSourceKind(binding.sourceKind),
        shopScope: binding.shopScope,
        shopId: binding.shopId,
        dashboardType: binding.dashboardType,
        apiSourceId: binding.apiSourceId,
      });
      if (!latest.ids.length) continue;
      const records = await this.prisma.biDataRecord.findMany({
        where: {
          recordDate: { gte: cutoff },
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
    return this.composeGlobalReceptionRecords(rawRecords);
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
  ) {
    if (dimension === 'daily') {
      return [{ key: 'current', share: 1 }];
    }
    const salesByPeriod = new Map<string, number>();
    for (const record of records) {
      const date = dayjs(record.date);
      const dayOfWeek = date.day();
      const key =
        dimension === 'weekly'
          ? date
              .subtract(dayOfWeek === 0 ? 6 : dayOfWeek - 1, 'day')
              .format('YYYY-MM-DD')
          : date.format('YYYY-MM');
      salesByPeriod.set(
        key,
        (salesByPeriod.get(key) ?? 0) + record.sales,
      );
    }
    const latest = Array.from(salesByPeriod.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, periods)
      .reverse();
    if (latest.length < periods) {
      return Array.from({ length: periods }, (_, index) => ({
        key: String(index + 1),
        share: 1 / periods,
      }));
    }
    const total = latest.reduce((sum, [, sales]) => sum + sales, 0);
    return latest.map(([key, sales]) => ({
      key,
      share: total > 0 ? sales / total : 1 / periods,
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
    dto: HrmsPredictDto,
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
        { label: '建议客服部署人数', value: `${manpower.finalManpower} 人`, highlight: true },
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
