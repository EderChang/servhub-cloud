import { tenantSingletonId } from '../../common/tenant';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';
import {
  CostComparisonCalcDto,
  CreateCostComparisonRunDto,
  ListCostComparisonRunsQueryDto,
  UpdateCostComparisonSettingDto,
} from './dto';

const DEFAULT_CUSTOM_CATEGORIES = [
  {
    key: 'labor',
    label: '一、人力成本',
    side: 'self' as const,
    items: [
      { key: 'fixedSalary', label: '固定薪资', perCapita: 4500 },
      { key: 'socialInsuranceHousingFund', label: '社保公积金', perCapita: 1350 },
      { key: 'employeeBenefits', label: '员工福利', perCapita: 500 },
      { key: 'annualBonusAllocation', label: '年终奖分摊', perCapita: 375 },
    ],
  },
  {
    key: 'management',
    label: '二、管理成本',
    side: 'self' as const,
    items: [
      { key: 'recruitmentAllocation', label: '招聘分摊', perCapita: 125 },
      { key: 'trainingAllocation', label: '培训分摊', perCapita: 80 },
      { key: 'managementAllocation', label: '管理人员分摊', perCapita: 200 },
    ],
  },
  {
    key: 'hardware',
    label: '三、硬件与系统',
    side: 'self' as const,
    items: [
      { key: 'computerEquipment', label: '电脑/外设', perCapita: 150 },
      { key: 'systemCrmFee', label: '系统/CRM年费', perCapita: 100 },
      { key: 'phoneSupplies', label: '话机/耗材', perCapita: 50 },
    ],
  },
  {
    key: 'operations',
    label: '四、场地与运营',
    side: 'self' as const,
    items: [
      { key: 'workstationRent', label: '工位租金', perCapita: 300 },
      { key: 'utilitiesProperty', label: '水电网/物业', perCapita: 80 },
    ],
  },
  {
    key: 'baseService',
    label: '一、基础服务成本',
    side: 'outsourced' as const,
    items: [
      { key: 'outsourcedMonthlyFee', label: '外包服务费', perCapita: 6500 },
      { key: 'foodAccommodationSubsidy', label: '食宿补贴', perCapita: 0 },
    ],
  },
  {
    key: 'managementSupport',
    label: '二、管理与配套成本',
    side: 'outsourced' as const,
    items: [
      { key: 'outsourceCoordinationManagement', label: '外包对接管理', perCapita: 150 },
      { key: 'outsourceFacilitySystemSupport', label: '场地/系统配套', perCapita: 100 },
    ],
  },
];

const DEFAULT_SETTINGS = {
  headcount: 10,
  monthlyPayDays: 21.75,
  dailyWorkHours: 8,
  scheduleFactor: 1.2,
  annualAttritionRate: 20,
  outsourcedMonthlyFee: 6500,
  fixedSalary: 4500,
  socialInsuranceHousingFund: 1350,
  employeeBenefits: 500,
  annualBonusAllocation: 375,
  recruitmentAllocation: 125,
  trainingAllocation: 80,
  managementAllocation: 200,
  computerEquipment: 150,
  systemCrmFee: 100,
  phoneSupplies: 50,
  workstationRent: 300,
  utilitiesProperty: 80,
  outsourcedServiceFee: 6500,
  foodAccommodationSubsidy: 0,
  outsourceCoordinationManagement: 150,
  outsourceFacilitySystemSupport: 100,
  customCategories: toJsonString(DEFAULT_CUSTOM_CATEGORIES),
  // 保留旧字段，避免已有数据库升级时发生数据丢失；成本测算中心不再使用该字段。
  qualitativeComparison: '[]',
};

export interface CostComparisonCustomItem {
  key: string;
  label: string;
  perCapita: number;
}

export interface CostComparisonCustomCategory {
  key: string;
  label: string;
  side: 'self' | 'outsourced';
  items: CostComparisonCustomItem[];
}

export interface CostComparisonResult {
  params: {
    calculationMode: 'comparison' | 'mixed';
    headcount: number;
    selfOperatedHeadcount: number;
    outsourcedHeadcount: number;
    monthlyPayDays: number;
    dailyWorkHours: number;
    scheduleFactor: number;
    annualAttritionRate: number;
    outsourcedMonthlyFee: number;
  };
  selfOperated: CostSideResult;
  outsourced: CostSideResult;
  comparison: Array<{
    metric: string;
    selfOperated: number;
    outsourced: number;
    difference: number;
    diffRate: number;
  }>;
  customCategories: CostComparisonCustomCategory[];
  mixedSummary?: {
    totalHeadcount: number;
    selfOperatedHeadcount: number;
    outsourcedHeadcount: number;
    selfOperatedRate: number;
    outsourcedRate: number;
    selfMonthlyTotal: number;
    outsourcedMonthlyTotal: number;
    combinedMonthlyTotal: number;
    combinedAnnualTotal: number;
    blendedPerCapita: number;
  };
  conclusion: string;
  generatedAt: string;
}

interface CostItem {
  key: string;
  label: string;
  perCapita: number;
}

interface CostCategory {
  key: string;
  label: string;
  items: CostItem[];
  subtotal: number;
}

interface CostSideResult {
  categories: CostCategory[];
  perCapita: number;
  monthlyTotal: number;
  annualTotal: number;
}

@Injectable()
export class CostComparisonService {
  constructor(private readonly prisma: PrismaService) {}

  async getSettings() {
    const setting = await this.prisma.costComparisonSetting.upsert({
      where: { id: tenantSingletonId() },
      create: { id: tenantSingletonId(), ...DEFAULT_SETTINGS },
      update: {},
    });
    const parsedCategories = fromJsonString<CostComparisonCustomCategory[]>(
      setting.customCategories,
      DEFAULT_CUSTOM_CATEGORIES,
    );
    return {
      ...setting,
      customCategories: this.resolveCategories(
        parsedCategories.length ? parsedCategories : DEFAULT_CUSTOM_CATEGORIES,
        {},
        setting as unknown as Record<string, unknown>,
      ),
    };
  }

  async updateSettings(dto: UpdateCostComparisonSettingDto) {
    const { customCategories, calculationMode: _calculationMode, selfOperatedHeadcount: _selfOperatedHeadcount, ...numeric } = dto;
    const current = await this.getSettings();
    const categories = this.resolveCategories(
      customCategories ?? current.customCategories,
      numeric,
      { ...current, ...numeric },
    );
    const data = {
      ...numeric,
      customCategories: toJsonString(categories),
      ...(numeric.outsourcedMonthlyFee !== undefined
        ? { outsourcedServiceFee: numeric.outsourcedMonthlyFee }
        : {}),
    };
    await this.prisma.costComparisonSetting.upsert({
      where: { id: tenantSingletonId() },
      create: {
        id: tenantSingletonId(),
        ...DEFAULT_SETTINGS,
        ...data,
      },
      update: data,
    });
    return this.getSettings();
  }

  async calc(input: CostComparisonCalcDto = {}): Promise<CostComparisonResult> {
    const setting = await this.getSettings();
    return this.calculate(setting, input);
  }

  private calculate(
    setting: Awaited<ReturnType<CostComparisonService['getSettings']>>,
    input: CostComparisonCalcDto,
  ): CostComparisonResult {
    const values = { ...setting, ...input };
    const headcount = Math.max(1, Math.round(values.headcount));
    const calculationMode = input.calculationMode === 'mixed' ? 'mixed' : 'comparison';
    const requestedSelfHeadcount = input.selfOperatedHeadcount ?? Math.round(headcount / 2);
    const selfOperatedHeadcount = calculationMode === 'mixed'
      ? Math.min(headcount, Math.max(0, Math.round(requestedSelfHeadcount)))
      : headcount;
    const outsourcedHeadcount = calculationMode === 'mixed'
      ? headcount - selfOperatedHeadcount
      : headcount;
    const category = (key: string, label: string, items: CostItem[]): CostCategory => ({
      key,
      label,
      items,
      subtotal: this.money(items.reduce((sum, item) => sum + item.perCapita, 0)),
    });

    const customCategories = this.resolveCategories(
      input.customCategories ?? setting.customCategories,
      input,
      values,
    );
    const selfCategories = customCategories
      .filter((item) => item.side === 'self')
      .map((item) => category(item.key, item.label, item.items));
    const outsourceCategories = customCategories
      .filter((item) => item.side === 'outsourced')
      .map((item) => category(item.key, item.label, item.items));

    const selfOperated = this.sideResult(selfCategories, selfOperatedHeadcount);
    const outsourced = this.sideResult(outsourceCategories, outsourcedHeadcount);
    const diffPerCapita = this.money(selfOperated.perCapita - outsourced.perCapita);
    const diffMonthlyTotal = this.money(selfOperated.monthlyTotal - outsourced.monthlyTotal);
    const diffAnnualTotal = this.money(selfOperated.annualTotal - outsourced.annualTotal);
    const rawDiffRate = outsourced.perCapita === 0 ? 0 : diffPerCapita / outsourced.perCapita;
    // 按验收模板口径保留万分位，默认值展示为 15.71%。
    const diffRate = this.rate(rawDiffRate);
    // 混合用工模式下两侧人数不同，团队月总/年总的差异率与人均差异率并不相等，需分别计算。
    const rateOf = (difference: number, base: number) =>
      this.rate(base === 0 ? 0 : difference / base);
    const comparison = [
      { metric: '人均月综合', selfOperated: selfOperated.perCapita, outsourced: outsourced.perCapita, difference: diffPerCapita, diffRate },
      { metric: '团队月总', selfOperated: selfOperated.monthlyTotal, outsourced: outsourced.monthlyTotal, difference: diffMonthlyTotal, diffRate: rateOf(diffMonthlyTotal, outsourced.monthlyTotal) },
      { metric: '团队年总', selfOperated: selfOperated.annualTotal, outsourced: outsourced.annualTotal, difference: diffAnnualTotal, diffRate: rateOf(diffAnnualTotal, outsourced.annualTotal) },
    ];
    const combinedMonthlyTotal = this.money(selfOperated.monthlyTotal + outsourced.monthlyTotal);
    const mixedSummary = calculationMode === 'mixed' ? {
      totalHeadcount: headcount,
      selfOperatedHeadcount,
      outsourcedHeadcount,
      selfOperatedRate: selfOperatedHeadcount / headcount,
      outsourcedRate: outsourcedHeadcount / headcount,
      selfMonthlyTotal: selfOperated.monthlyTotal,
      outsourcedMonthlyTotal: outsourced.monthlyTotal,
      combinedMonthlyTotal,
      combinedAnnualTotal: this.money(combinedMonthlyTotal * 12),
      blendedPerCapita: this.money(combinedMonthlyTotal / headcount),
    } : undefined;

    return {
      params: {
        calculationMode,
        headcount,
        selfOperatedHeadcount,
        outsourcedHeadcount,
        monthlyPayDays: values.monthlyPayDays,
        dailyWorkHours: values.dailyWorkHours,
        scheduleFactor: values.scheduleFactor,
        annualAttritionRate: values.annualAttritionRate,
        outsourcedMonthlyFee: values.outsourcedMonthlyFee,
      },
      selfOperated,
      outsourced,
      comparison,
      customCategories,
      mixedSummary,
      conclusion: mixedSummary
        ? this.mixedConclusion(mixedSummary, selfOperated.perCapita, outsourced.perCapita)
        : this.conclusion(headcount, selfOperated, outsourced, diffRate, diffAnnualTotal),
      generatedAt: new Date().toISOString(),
    };
  }

  private resolveCategories(
    categories: CostComparisonCustomCategory[] | undefined,
    input: object,
    values: Record<string, unknown>,
  ): CostComparisonCustomCategory[] {
    const inputValues = input as Record<string, unknown>;
    const source = categories?.length ? categories : DEFAULT_CUSTOM_CATEGORIES;
    return source.map((category) => ({
      key: category.key,
      label: category.label,
      side: category.side,
      items: (category.items ?? []).map((item) => {
        const linkedValue = item.key === 'outsourcedMonthlyFee'
          ? values.outsourcedMonthlyFee
          : inputValues[item.key] ?? values[item.key];
        const perCapita = typeof linkedValue === 'number' && Number.isFinite(linkedValue)
          ? linkedValue
          : item.perCapita;
        return { key: item.key, label: item.label, perCapita: Math.max(0, Number(perCapita) || 0) };
      }),
    }));
  }

  private sideResult(categories: CostCategory[], headcount: number): CostSideResult {
    const perCapita = this.money(categories.reduce((sum, item) => sum + item.subtotal, 0));
    const monthlyTotal = this.money(perCapita * headcount);
    return {
      categories,
      perCapita,
      monthlyTotal,
      annualTotal: this.money(monthlyTotal * 12),
    };
  }

  private conclusion(
    headcount: number,
    selfOperated: CostSideResult,
    outsourced: CostSideResult,
    diffRate: number,
    diffAnnualTotal: number,
  ): string {
    const percent = (Math.abs(diffRate) * 100).toFixed(2);
    const annual = Math.abs(diffAnnualTotal).toLocaleString('zh-CN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    const monthly = Math.abs(selfOperated.monthlyTotal - outsourced.monthlyTotal).toLocaleString('zh-CN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    const overview = `本次采用全量方案对比模式，按 ${headcount} 名客服测算。自营方案人均月成本 ${selfOperated.perCapita.toLocaleString('zh-CN')} 元、团队月成本 ${selfOperated.monthlyTotal.toLocaleString('zh-CN')} 元、团队年成本 ${selfOperated.annualTotal.toLocaleString('zh-CN')} 元；外包方案人均月成本 ${outsourced.perCapita.toLocaleString('zh-CN')} 元、团队月成本 ${outsourced.monthlyTotal.toLocaleString('zh-CN')} 元、团队年成本 ${outsourced.annualTotal.toLocaleString('zh-CN')} 元。`;
    if (Math.abs(diffRate) <= 0.01) {
      return `${overview} 两种方案成本差异在 1% 以内，整体成本接近，建议结合业务稳定性、管理可控性、服务质量和人员弹性综合决策。`;
    }
    if (diffRate > 0) {
      return `${overview} 自营客服人均月成本比外包高 ${percent}%，团队每月预计多支出 ${monthly} 元、全年预计多支出 ${annual} 元。单看成本外包更低；最终仍建议结合业务稳定性、服务质量、数据安全和管理可控性评估。`;
    }
    return `${overview} 自营客服人均月成本比外包低 ${percent}%，团队每月预计节省 ${monthly} 元、全年预计节省 ${annual} 元。单看成本自营更低；最终仍建议结合招聘难度、管理能力和业务波动评估。`;
  }

  private mixedConclusion(
    summary: NonNullable<CostComparisonResult['mixedSummary']>,
    selfPerCapita: number,
    outsourcedPerCapita: number,
  ): string {
    const fullSelfMonthly = this.money(selfPerCapita * summary.totalHeadcount);
    const fullOutsourcedMonthly = this.money(outsourcedPerCapita * summary.totalHeadcount);
    const versusSelf = this.money(summary.combinedMonthlyTotal - fullSelfMonthly);
    const versusOutsourced = this.money(summary.combinedMonthlyTotal - fullOutsourcedMonthly);
    const describeDifference = (value: number, target: string) => value === 0
      ? `与${target}月成本相同`
      : `比${target}每月${value > 0 ? '多' : '少'}支出 ${Math.abs(value).toLocaleString('zh-CN')} 元`;
    return `本次采用混合用工配比模式，共 ${summary.totalHeadcount} 名客服：自营 ${summary.selfOperatedHeadcount} 人，占 ${(summary.selfOperatedRate * 100).toFixed(1)}%，人均月成本 ${selfPerCapita.toLocaleString('zh-CN')} 元，自营部分月成本 ${summary.selfMonthlyTotal.toLocaleString('zh-CN')} 元；外包 ${summary.outsourcedHeadcount} 人，占 ${(summary.outsourcedRate * 100).toFixed(1)}%，人均月成本 ${outsourcedPerCapita.toLocaleString('zh-CN')} 元，外包部分月成本 ${summary.outsourcedMonthlyTotal.toLocaleString('zh-CN')} 元。当前组合的混合人均月成本为 ${summary.blendedPerCapita.toLocaleString('zh-CN')} 元，团队月总成本 ${summary.combinedMonthlyTotal.toLocaleString('zh-CN')} 元，团队年总成本 ${summary.combinedAnnualTotal.toLocaleString('zh-CN')} 元。若全部自营，预计月成本 ${fullSelfMonthly.toLocaleString('zh-CN')} 元；若全部外包，预计月成本 ${fullOutsourcedMonthly.toLocaleString('zh-CN')} 元。当前组合${describeDifference(versusSelf, '全自营方案')}，${describeDifference(versusOutsourced, '全外包方案')}。建议结合业务核心岗位保留、峰谷弹性、服务质量和管理可控性确定最终配比。`;
  }

  async runCalc(dto: CreateCostComparisonRunDto, user: AuthenticatedUser) {
    const { periodMonth, label, notes, ...input } = dto;
    const setting = await this.getSettings();
    const effectiveInput: CostComparisonCalcDto = {
      calculationMode: input.calculationMode ?? 'comparison',
      headcount: input.headcount ?? setting.headcount,
      selfOperatedHeadcount: input.selfOperatedHeadcount,
      monthlyPayDays: input.monthlyPayDays ?? setting.monthlyPayDays,
      dailyWorkHours: input.dailyWorkHours ?? setting.dailyWorkHours,
      scheduleFactor: input.scheduleFactor ?? setting.scheduleFactor,
      annualAttritionRate: input.annualAttritionRate ?? setting.annualAttritionRate,
      outsourcedMonthlyFee: input.outsourcedMonthlyFee ?? setting.outsourcedMonthlyFee,
      fixedSalary: input.fixedSalary ?? setting.fixedSalary,
      socialInsuranceHousingFund: input.socialInsuranceHousingFund ?? setting.socialInsuranceHousingFund,
      employeeBenefits: input.employeeBenefits ?? setting.employeeBenefits,
      annualBonusAllocation: input.annualBonusAllocation ?? setting.annualBonusAllocation,
      recruitmentAllocation: input.recruitmentAllocation ?? setting.recruitmentAllocation,
      trainingAllocation: input.trainingAllocation ?? setting.trainingAllocation,
      managementAllocation: input.managementAllocation ?? setting.managementAllocation,
      computerEquipment: input.computerEquipment ?? setting.computerEquipment,
      systemCrmFee: input.systemCrmFee ?? setting.systemCrmFee,
      phoneSupplies: input.phoneSupplies ?? setting.phoneSupplies,
      workstationRent: input.workstationRent ?? setting.workstationRent,
      utilitiesProperty: input.utilitiesProperty ?? setting.utilitiesProperty,
      foodAccommodationSubsidy: input.foodAccommodationSubsidy ?? setting.foodAccommodationSubsidy,
      outsourceCoordinationManagement: input.outsourceCoordinationManagement ?? setting.outsourceCoordinationManagement,
      outsourceFacilitySystemSupport: input.outsourceFacilitySystemSupport ?? setting.outsourceFacilitySystemSupport,
      customCategories: input.customCategories ?? setting.customCategories,
    };
    const result = this.calculate(setting, effectiveInput);
    const comparison = result.comparison;
    const perCapita = comparison[0];
    const monthly = comparison[1];
    const annual = comparison[2];
    const run = await this.prisma.costComparisonRun.create({
      data: {
        headcount: result.params.headcount,
        paramsSnapshot: toJsonString(effectiveInput),
        periodYear: Number(periodMonth.slice(0, 4)),
        periodMonth,
        label: label?.trim() || `${periodMonth} 成本测算中心`,
        notes: notes?.trim() || null,
        selfPerCapita: result.selfOperated.perCapita,
        selfMonthlyTotal: result.selfOperated.monthlyTotal,
        selfAnnualTotal: result.selfOperated.annualTotal,
        outsourcePerCapita: result.outsourced.perCapita,
        outsourceMonthlyTotal: result.outsourced.monthlyTotal,
        outsourceAnnualTotal: result.outsourced.annualTotal,
        diffPerCapita: perCapita.difference,
        diffMonthlyTotal: monthly.difference,
        diffAnnualTotal: annual.difference,
        diffRate: perCapita.diffRate,
        conclusion: result.conclusion,
        result: toJsonString(result),
        createdById: user.id,
      },
    });
    return this.mapRun(run);
  }

  async listRuns(query: ListCostComparisonRunsQueryDto = {}) {
    const rows = await this.prisma.costComparisonRun.findMany({
      where: {
        ...(query.periodMonth ? { periodMonth: query.periodMonth } : {}),
        ...(query.periodYear ? { periodYear: query.periodYear } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => this.mapRun(row, false));
  }

  async getRun(id: string) {
    const run = await this.prisma.costComparisonRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('测算记录不存在');
    return this.mapRun(run);
  }

  async deleteRun(id: string) {
    const run = await this.prisma.costComparisonRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('测算记录不存在');
    await this.prisma.costComparisonRun.delete({ where: { id } });
    return { id, deleted: true };
  }

  async listAvailableMonths(): Promise<string[]> {
    const rows = await this.prisma.costComparisonRun.findMany({
      distinct: ['periodMonth'],
      select: { periodMonth: true },
      orderBy: { periodMonth: 'desc' },
    });
    return rows.map((row) => row.periodMonth);
  }

  async compare(months: string[]) {
    const normalizedMonths = [...new Set(months)];
    const runs = await Promise.all(
      normalizedMonths.map((periodMonth) =>
        this.prisma.costComparisonRun.findFirst({
          where: { periodMonth },
          orderBy: { createdAt: 'desc' },
        }),
      ),
    );
    const value = <T>(run: (typeof runs)[number], selector: (item: NonNullable<typeof run>) => T) =>
      run ? selector(run) : null;
    const rows = [
      { metric: '客服总人数', values: runs.map((run) => value(run, (item) => item.headcount)) },
      { metric: '自营人均月成本', values: runs.map((run) => value(run, (item) => item.selfPerCapita)) },
      { metric: '外包人均月成本', values: runs.map((run) => value(run, (item) => item.outsourcePerCapita)) },
      { metric: '人均差异率', values: runs.map((run) => value(run, (item) => this.percent(item.diffRate))) },
      { metric: '自营团队月总', values: runs.map((run) => value(run, (item) => item.selfMonthlyTotal)) },
      { metric: '外包团队月总', values: runs.map((run) => value(run, (item) => item.outsourceMonthlyTotal)) },
      { metric: '自营团队年总', values: runs.map((run) => value(run, (item) => item.selfAnnualTotal)) },
      { metric: '外包团队年总', values: runs.map((run) => value(run, (item) => item.outsourceAnnualTotal)) },
      { metric: '年成本差异', values: runs.map((run) => value(run, (item) => item.diffAnnualTotal)) },
      { metric: '结论', values: runs.map((run) => value(run, (item) => item.conclusion)) },
    ];
    return {
      months: normalizedMonths,
      missingMonths: normalizedMonths.filter((_, index) => !runs[index]),
      rows,
      trends: {
        selfAnnualTotal: runs.map((run) => value(run, (item) => item.selfAnnualTotal)),
        outsourceAnnualTotal: runs.map((run) => value(run, (item) => item.outsourceAnnualTotal)),
        diffRate: runs.map((run) => value(run, (item) => item.diffRate)),
      },
    };
  }

  async exportCompare(months: string[]) {
    const compared = await this.compare(months);
    const workbook = new Workbook();
    workbook.creator = 'ServHub';
    const sheet = workbook.addWorksheet('月份成本对比', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    sheet.columns = [
      { header: '对比指标', key: 'metric', width: 24 },
      ...compared.months.map((month) => ({ header: month, key: month, width: 24 })),
    ];
    for (const row of compared.rows) {
      const data: Record<string, unknown> = { metric: row.metric };
      compared.months.forEach((month, index) => {
        data[month] = row.values[index] ?? '—';
      });
      sheet.addRow(data);
    }
    this.styleSheet(sheet);
    return {
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      fileName: `客服成本月份对比_${compared.months.join('_')}.xlsx`,
    };
  }

  async exportCalculation(input: CostComparisonCalcDto) {
    const result = await this.calc(input);
    const workbook = new Workbook();
    workbook.creator = 'ServHub';
    const summary = workbook.addWorksheet('成本对比', { views: [{ state: 'frozen', ySplit: 1 }] });
    summary.columns = result.mixedSummary ? [
      { header: '测算指标', key: 'metric', width: 24 },
      { header: '结果', key: 'selfOperated', width: 24 },
      { header: '', key: 'outsourced', width: 18 },
      { header: '', key: 'difference', width: 18 },
      { header: '', key: 'diffRate', width: 18 },
    ] : [
      { header: '对比项', key: 'metric', width: 22 },
      { header: '自营', key: 'selfOperated', width: 18 },
      { header: '外包', key: 'outsourced', width: 18 },
      { header: '差异额（自营-外包）', key: 'difference', width: 24 },
      { header: '差异率', key: 'diffRate', width: 16 },
    ];
    if (result.mixedSummary) {
      summary.addRow({ metric: '测算模式', selfOperated: '混合用工配比' });
      summary.addRow({ metric: '自营人数', selfOperated: result.mixedSummary.selfOperatedHeadcount });
      summary.addRow({ metric: '外包人数', selfOperated: result.mixedSummary.outsourcedHeadcount });
      summary.addRow({ metric: '自营部分月成本', selfOperated: result.mixedSummary.selfMonthlyTotal });
      summary.addRow({ metric: '外包部分月成本', selfOperated: result.mixedSummary.outsourcedMonthlyTotal });
      summary.addRow({ metric: '混合月总成本', selfOperated: result.mixedSummary.combinedMonthlyTotal });
      summary.addRow({ metric: '混合年总成本', selfOperated: result.mixedSummary.combinedAnnualTotal });
      summary.addRow({ metric: '混合人均月成本', selfOperated: result.mixedSummary.blendedPerCapita });
    } else {
      result.comparison.forEach((row) => summary.addRow({ ...row, diffRate: this.percent(row.diffRate) }));
    }
    summary.addRow({ metric: '自动结论', selfOperated: result.conclusion });
    summary.mergeCells(summary.rowCount, 2, summary.rowCount, 5);
    this.styleSheet(summary);

    const details = workbook.addWorksheet('成本明细', { views: [{ state: 'frozen', ySplit: 1 }] });
    details.columns = [
      { header: '方案', key: 'side', width: 12 },
      { header: '人数', key: 'headcount', width: 12 },
      { header: '成本类别', key: 'category', width: 22 },
      { header: '明细', key: 'label', width: 24 },
      { header: '人均月成本', key: 'perCapita', width: 18 },
      { header: '团队月成本', key: 'monthlyTotal', width: 18 },
    ];
    for (const [side, sideResult, sideHeadcount] of [
      ['自营', result.selfOperated, result.params.selfOperatedHeadcount],
      ['外包', result.outsourced, result.params.outsourcedHeadcount],
    ] as const) {
      sideResult.categories.forEach((item) => {
        item.items.forEach((detail) => details.addRow({ side, headcount: sideHeadcount, category: item.label, label: detail.label, perCapita: detail.perCapita, monthlyTotal: this.money(detail.perCapita * sideHeadcount) }));
        details.addRow({ side, headcount: sideHeadcount, category: item.label, label: '小计', perCapita: item.subtotal, monthlyTotal: this.money(item.subtotal * sideHeadcount) });
      });
    }
    this.styleSheet(details);
    return {
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      fileName: `成本测算中心_${new Date().toISOString().slice(0, 10)}.xlsx`,
    };
  }

  private mapRun(run: any, withResult = true) {
    return {
      ...run,
      paramsSnapshot: fromJsonString<Record<string, unknown>>(run.paramsSnapshot, {}),
      ...(withResult
        ? { result: fromJsonString<CostComparisonResult | null>(run.result, null) }
        : { result: undefined }),
    };
  }

  private money(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private rate(value: number): number {
    if (!Number.isFinite(value) || value === 0) return 0;
    const roundedAwayFromZero = Math.ceil(Math.abs(value) * 10000 - 1e-10) / 10000;
    return value < 0 ? -roundedAwayFromZero : roundedAwayFromZero;
  }

  private percent(value: number): string {
    return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
  }

  private styleSheet(sheet: import('exceljs').Worksheet) {
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF24506B' } };
    header.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.eachRow((row, rowNumber) => {
      row.alignment = { vertical: 'middle', wrapText: true };
      if (rowNumber > 1 && rowNumber % 2 === 0) {
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F7FA' } };
      }
    });
  }
}
