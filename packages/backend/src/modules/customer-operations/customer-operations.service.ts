import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import dayjs from 'dayjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalysisService } from '../analysis/analysis.service';
import { BiDataService, type CustomerServiceOverviewMetrics } from '../bi/bi-data.service';
import { HrmsAttendanceService } from '../hrms/hrms-attendance.service';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  CreatePerformanceRuleDto,
  CreateQualityInspectionDto,
  CreateQualityTemplateDto,
  CreateRiskRuleDto,
  CreateServiceContractDto,
  CreateServiceProjectDto,
  GeneratePerformanceSettlementsDto,
  OperationsOverviewQueryDto,
  QualityInspectionQueryDto,
  UpdatePerformanceRuleDto,
  UpdatePerformanceSettlementDto,
  UpdateQualityInspectionDto,
  UpdateQualityTemplateDto,
  UpdateRiskEventDto,
  UpdateRiskRuleDto,
  UpdateServiceContractDto,
  UpdateServiceProjectDto,
} from './dto';

type JsonRecord = Record<string, unknown>;
type QualityCriterion = {
  key: string;
  name: string;
  maxScore: number;
  description?: string;
};

@Injectable()
export class CustomerOperationsService implements OnModuleInit {
  private readonly logger = new Logger(CustomerOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
    private readonly biData: BiDataService,
    private readonly attendance: HrmsAttendanceService,
  ) {}

  async onModuleInit() {
    try {
      await this.ensureDefaults();
    } catch (error) {
      this.logger.warn(
        `客服运营默认配置初始化失败，稍后可在页面手动配置: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private parseJson<T>(value: string | null | undefined, fallback: T): T {
    if (!value) return fallback;
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }

  private toJson(value: unknown) {
    return JSON.stringify(value ?? null);
  }

  private round(value: number, digits = 2) {
    const scale = 10 ** digits;
    return Math.round((Number.isFinite(value) ? value : 0) * scale) / scale;
  }

  private userName(user?: {
    username: string;
    firstName?: string | null;
    lastName?: string | null;
  } | null) {
    if (!user) return '';
    return [user.firstName, user.lastName].filter(Boolean).join('') || user.username;
  }

  private async ensureDefaults() {
    await this.prisma.qualityInspectionTemplate.upsert({
      where: { name: '客服服务质量标准' },
      create: {
        name: '客服服务质量标准',
        description: '默认质检模板，可在质检考核页面调整或停用。',
        passingScore: 80,
        criteria: this.toJson([
          { key: 'service_attitude', name: '服务态度', maxScore: 25 },
          { key: 'response_accuracy', name: '答复准确性', maxScore: 25 },
          { key: 'process_compliance', name: '流程合规', maxScore: 20 },
          { key: 'resolution_quality', name: '问题解决质量', maxScore: 20 },
          { key: 'record_quality', name: '记录完整性', maxScore: 10 },
        ]),
      },
      update: {},
    });

    const performanceRules = [
      {
        name: '质检通过率未达标',
        metricKey: 'quality_pass_rate',
        comparator: 'gte',
        targetValue: 90,
        unitValue: 1,
        deductionPoints: 0.5,
        deductionAmount: 10,
        sortOrder: 10,
      },
      {
        name: '平均响应时效超标',
        metricKey: 'avg_response_mins',
        comparator: 'lte',
        targetValue: 30,
        unitValue: 5,
        deductionPoints: 1,
        deductionAmount: 20,
        sortOrder: 20,
      },
      {
        name: '客服满意度未达标',
        metricKey: 'satisfaction_rate',
        comparator: 'gte',
        targetValue: 90,
        unitValue: 1,
        deductionPoints: 0.5,
        deductionAmount: 10,
        sortOrder: 30,
      },
      {
        name: '出勤率未达标',
        metricKey: 'attendance_rate',
        comparator: 'gte',
        targetValue: 95,
        unitValue: 1,
        deductionPoints: 0.5,
        deductionAmount: 10,
        sortOrder: 40,
      },
    ];
    for (const rule of performanceRules) {
      await this.prisma.performanceRule.upsert({
        where: { name: rule.name },
        create: rule,
        update: {},
      });
    }

    const riskRules = [
      {
        name: '工单 SLA 异常待办',
        sourceType: 'ticket_sla',
        sourceConfig: this.toJson({ metricKey: 'overdue' }),
        operator: 'gt',
        threshold: 0,
        severity: 'high',
        messageTemplate: '当前存在 {value} 个 SLA 异常工单，请及时处理。',
        sortOrder: 10,
      },
      {
        name: '质检通过率风险',
        sourceType: 'quality',
        sourceConfig: this.toJson({ metricKey: 'passRate' }),
        operator: 'lt',
        threshold: 90,
        severity: 'medium',
        messageTemplate: '本期质检通过率为 {value}%，低于 {threshold}%。',
        sortOrder: 20,
      },
      {
        name: '合同到期提醒',
        sourceType: 'contract',
        sourceConfig: this.toJson({ metricKey: 'expiringCount' }),
        operator: 'gt',
        threshold: 0,
        severity: 'medium',
        messageTemplate: '有 {value} 份合同进入续约提醒期。',
        sortOrder: 30,
      },
    ];
    for (const rule of riskRules) {
      await this.prisma.riskRule.upsert({
        where: { name: rule.name },
        create: rule,
        update: {},
      });
    }
  }

  private normalizeCriteria(criteria: QualityCriterion[]) {
    if (!Array.isArray(criteria) || criteria.length === 0) {
      throw new BadRequestException('质检模板至少需要一个评分项');
    }
    const keys = new Set<string>();
    return criteria.map((item, index) => {
      const key = String(item.key || `criterion_${index + 1}`).trim();
      const name = String(item.name || '').trim();
      const maxScore = Number(item.maxScore);
      if (!key || !name || !Number.isFinite(maxScore) || maxScore <= 0) {
        throw new BadRequestException('评分项名称、标识和最高分必须有效');
      }
      if (keys.has(key)) throw new BadRequestException(`评分项标识重复: ${key}`);
      keys.add(key);
      return {
        key,
        name,
        maxScore: this.round(maxScore),
        ...(item.description ? { description: String(item.description) } : {}),
      };
    });
  }

  private calculateQualityScore(
    criteria: QualityCriterion[],
    scores: Record<string, number>,
  ) {
    const maxTotal = criteria.reduce((sum, item) => sum + item.maxScore, 0);
    if (maxTotal <= 0) throw new BadRequestException('质检模板总分必须大于 0');
    const normalizedScores: Record<string, number> = {};
    let actual = 0;
    for (const item of criteria) {
      const score = Math.max(0, Math.min(item.maxScore, Number(scores[item.key] ?? 0)));
      normalizedScores[item.key] = this.round(score);
      actual += score;
    }
    return {
      scores: normalizedScores,
      totalScore: this.round((actual / maxTotal) * 100),
    };
  }

  async listQualityTemplates() {
    const rows = await this.prisma.qualityInspectionTemplate.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      include: { _count: { select: { inspections: true } } },
    });
    return rows.map((row) => ({
      ...row,
      criteria: this.parseJson<QualityCriterion[]>(row.criteria, []),
      inspectionCount: row._count.inspections,
      _count: undefined,
    }));
  }

  async createQualityTemplate(dto: CreateQualityTemplateDto, user: AuthenticatedUser) {
    const criteria = this.normalizeCriteria(dto.criteria);
    return this.formatQualityTemplate(
      await this.prisma.qualityInspectionTemplate.create({
        data: {
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          passingScore: dto.passingScore,
          criteria: this.toJson(criteria),
          isActive: dto.isActive ?? true,
          createdById: user.id,
        },
      }),
    );
  }

  async updateQualityTemplate(id: string, dto: UpdateQualityTemplateDto) {
    await this.requireQualityTemplate(id);
    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.passingScore !== undefined) data.passingScore = dto.passingScore;
    if (dto.criteria !== undefined) data.criteria = this.toJson(this.normalizeCriteria(dto.criteria));
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    return this.formatQualityTemplate(
      await this.prisma.qualityInspectionTemplate.update({ where: { id }, data }),
    );
  }

  async deleteQualityTemplate(id: string) {
    const count = await this.prisma.qualityInspection.count({ where: { templateId: id } });
    if (count > 0) {
      return this.prisma.qualityInspectionTemplate.update({
        where: { id },
        data: { isActive: false },
      });
    }
    return this.prisma.qualityInspectionTemplate.delete({ where: { id } });
  }

  private formatQualityTemplate<T extends { criteria: string }>(row: T) {
    return { ...row, criteria: this.parseJson<QualityCriterion[]>(row.criteria, []) };
  }

  private async requireQualityTemplate(id: string) {
    const template = await this.prisma.qualityInspectionTemplate.findUnique({ where: { id } });
    if (!template) throw new NotFoundException('质检模板不存在');
    return template;
  }

  async listQualityInspections(query: QualityInspectionQueryDto) {
    const rows = await this.prisma.qualityInspection.findMany({
      where: {
        ...(query.period ? { period: query.period } : {}),
        ...(query.agentId ? { agentId: query.agentId } : {}),
        ...(query.templateId ? { templateId: query.templateId } : {}),
      },
      include: { template: true },
      orderBy: [{ inspectedAt: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
    const userIds = Array.from(
      new Set(rows.flatMap((row) => [row.agentId, row.inspectorId].filter(Boolean) as string[])),
    );
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, username: true, firstName: true, lastName: true },
        })
      : [];
    const names = new Map(users.map((user) => [user.id, this.userName(user)]));
    return rows.map((row) => ({
      ...row,
      scores: this.parseJson<Record<string, number>>(row.scores, {}),
      template: this.formatQualityTemplate(row.template),
      agentName: names.get(row.agentId) || row.agentId,
      inspectorName: row.inspectorId ? names.get(row.inspectorId) || row.inspectorId : '',
    }));
  }

  async createQualityInspection(dto: CreateQualityInspectionDto, user: AuthenticatedUser) {
    const template = await this.requireQualityTemplate(dto.templateId);
    const agent = await this.prisma.user.findUnique({ where: { id: dto.agentId } });
    if (!agent) throw new BadRequestException('被考核客服不存在');
    const criteria = this.parseJson<QualityCriterion[]>(template.criteria, []);
    const calculated = this.calculateQualityScore(criteria, dto.scores);
    const inspectedAt = dto.inspectedAt ? new Date(dto.inspectedAt) : new Date();
    const row = await this.prisma.qualityInspection.create({
      data: {
        templateId: dto.templateId,
        agentId: dto.agentId,
        inspectorId: user.id,
        ticketId: dto.ticketId?.trim() || null,
        period: dto.period || dayjs(inspectedAt).format('YYYY-MM'),
        inspectedAt,
        scores: this.toJson(calculated.scores),
        totalScore: calculated.totalScore,
        passed: calculated.totalScore >= template.passingScore,
        status: dto.status ?? 'completed',
        findings: dto.findings?.trim() || null,
        improvementAction: dto.improvementAction?.trim() || null,
      },
      include: { template: true },
    });
    return {
      ...row,
      scores: calculated.scores,
      template: this.formatQualityTemplate(row.template),
      agentName: this.userName(agent),
      inspectorName: user.username,
    };
  }

  async updateQualityInspection(id: string, dto: UpdateQualityInspectionDto) {
    const current = await this.prisma.qualityInspection.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('质检记录不存在');
    const template = await this.requireQualityTemplate(dto.templateId ?? current.templateId);
    const criteria = this.parseJson<QualityCriterion[]>(template.criteria, []);
    const currentScores = this.parseJson<Record<string, number>>(current.scores, {});
    const calculated = this.calculateQualityScore(criteria, dto.scores ?? currentScores);
    return this.prisma.qualityInspection.update({
      where: { id },
      data: {
        ...(dto.templateId !== undefined ? { templateId: dto.templateId } : {}),
        ...(dto.agentId !== undefined ? { agentId: dto.agentId } : {}),
        ...(dto.ticketId !== undefined ? { ticketId: dto.ticketId?.trim() || null } : {}),
        ...(dto.period !== undefined ? { period: dto.period } : {}),
        ...(dto.inspectedAt !== undefined ? { inspectedAt: new Date(dto.inspectedAt) } : {}),
        scores: this.toJson(calculated.scores),
        totalScore: calculated.totalScore,
        passed: calculated.totalScore >= template.passingScore,
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.findings !== undefined ? { findings: dto.findings?.trim() || null } : {}),
        ...(dto.improvementAction !== undefined
          ? { improvementAction: dto.improvementAction?.trim() || null }
          : {}),
      },
    });
  }

  deleteQualityInspection(id: string) {
    return this.prisma.qualityInspection.delete({ where: { id } });
  }

  private async qualitySummary(period: string) {
    const rows = await this.prisma.qualityInspection.findMany({
      where: { period, status: { not: 'draft' } },
      select: { agentId: true, totalScore: true, passed: true },
    });
    const agentMap = new Map<string, { total: number; passed: number; scores: number[] }>();
    for (const row of rows) {
      const item = agentMap.get(row.agentId) ?? { total: 0, passed: 0, scores: [] };
      item.total += 1;
      if (row.passed) item.passed += 1;
      item.scores.push(row.totalScore);
      agentMap.set(row.agentId, item);
    }
    return {
      total: rows.length,
      passed: rows.filter((row) => row.passed).length,
      failed: rows.filter((row) => !row.passed).length,
      passRate: rows.length
        ? this.round((rows.filter((row) => row.passed).length / rows.length) * 100, 1)
        : 0,
      avgScore: rows.length
        ? this.round(rows.reduce((sum, row) => sum + row.totalScore, 0) / rows.length, 1)
        : 0,
      byAgent: agentMap,
    };
  }

  private dateRange(query: OperationsOverviewQueryDto) {
    const period = query.period || dayjs().format('YYYY-MM');
    const start = query.startDate
      ? dayjs(query.startDate).startOf('day')
      : dayjs(`${period}-01`).startOf('month');
    const end = query.endDate ? dayjs(query.endDate).endOf('day') : start.endOf('month');
    return { period, start, end };
  }

  private extractField(data: JsonRecord, aliases: string[]) {
    for (const alias of aliases) {
      if (data[alias] !== undefined && data[alias] !== null && data[alias] !== '') {
        return data[alias];
      }
    }
    return undefined;
  }

  private normalizeSatisfaction(value: unknown) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return null;
    if (numeric >= 0 && numeric <= 5) return numeric * 20;
    if (numeric >= 0 && numeric <= 100) return numeric;
    return null;
  }

  private async ticketRecords(start: Date, end: Date, teamId?: string) {
    const ticketEntity = await this.prisma.entityDef.findUnique({
      where: { name: 'Ticket' },
      select: { id: true },
    });
    if (!ticketEntity) return [];
    return this.prisma.record.findMany({
      where: {
        entityId: ticketEntity.id,
        deletedAt: null,
        createdAt: { gte: start, lte: end },
        ...(teamId ? { assignedTeamId: teamId } : {}),
      },
      select: {
        id: true,
        name: true,
        data: true,
        assignedToId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  private satisfactionFromTickets(
    rows: Array<{ data: string; assignedToId: string | null }>,
  ) {
    const values: number[] = [];
    const byAgent = new Map<string, number[]>();
    for (const row of rows) {
      const data = this.parseJson<JsonRecord>(row.data, {});
      const raw = this.extractField(data, [
        'satisfaction',
        'satisfactionScore',
        'customerSatisfaction',
        'csat',
        'rating',
      ]);
      const normalized = this.normalizeSatisfaction(raw);
      if (normalized === null) continue;
      values.push(normalized);
      if (row.assignedToId) {
        const list = byAgent.get(row.assignedToId) ?? [];
        list.push(normalized);
        byAgent.set(row.assignedToId, list);
      }
    }
    return {
      responseCount: values.length,
      rate: values.length ? this.round(values.reduce((a, b) => a + b, 0) / values.length, 1) : 0,
      byAgent,
    };
  }

  private async projectSummary() {
    const today = dayjs().startOf('day');
    const [projects, contracts] = await Promise.all([
      this.prisma.serviceProject.findMany({ select: { status: true, budget: true } }),
      this.prisma.serviceContract.findMany({
        where: { status: { notIn: ['terminated', 'expired'] } },
        select: { status: true, amount: true, endDate: true, renewalNoticeDays: true },
      }),
    ]);
    const expiringCount = contracts.filter((contract) => {
      if (!contract.endDate) return false;
      const days = dayjs(contract.endDate).diff(today, 'day');
      return days >= 0 && days <= contract.renewalNoticeDays;
    }).length;
    const expiredCount = contracts.filter(
      (contract) => contract.endDate && dayjs(contract.endDate).isBefore(today),
    ).length;
    return {
      projectCount: projects.length,
      activeProjects: projects.filter((project) => project.status === 'active').length,
      projectBudget: this.round(projects.reduce((sum, project) => sum + project.budget, 0)),
      contractCount: contracts.length,
      activeContractAmount: this.round(
        contracts.filter((contract) => contract.status === 'active').reduce((sum, item) => sum + item.amount, 0),
      ),
      expiringCount,
      expiredCount,
    };
  }

  private async performanceSummary(period: string) {
    const rows = await this.prisma.performanceSettlement.findMany({ where: { period } });
    return {
      count: rows.length,
      deductionPoints: this.round(rows.reduce((sum, row) => sum + row.deductionPoints, 0)),
      deductionAmount: this.round(rows.reduce((sum, row) => sum + row.deductionAmount, 0)),
      payableAmount: this.round(rows.reduce((sum, row) => sum + row.payableAmount, 0)),
      pendingCount: rows.filter((row) => row.status === 'draft').length,
    };
  }

  async listOverviewShops() {
    return this.prisma.biShop.findMany({
      where: { status: 'active' },
      select: { id: true, name: true, shopKey: true, platform: true, status: true },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async getOverviewMetricMappings(shopId: string) {
    const shop = await this.prisma.biShop.findUnique({ where: { id: shopId }, select: { id: true, config: true } });
    if (!shop) throw new NotFoundException('BI 店铺不存在');
    const config = this.parseJson<JsonRecord>(shop.config, {});
    const serviceMappings = await this.prisma.biFieldMapping.findMany({
      where: { shopId, dashboardType: 'service' },
      select: { sourceField: true, targetField: true, fieldType: true },
      orderBy: { sortOrder: 'asc' },
    });
    const records = await this.prisma.biDataRecord.findMany({ where: { shopId }, take: 200, select: { data: true } });
    const availableFields = new Set<string>();
    for (const row of records) {
      const parsed = this.parseJson<JsonRecord>(row.data, {});
      Object.keys(parsed).forEach((key) => availableFields.add(key));
    }
    serviceMappings.forEach((item) => { availableFields.add(item.sourceField); availableFields.add(item.targetField); });
    const mapping = (config.customerOperationsMetrics ?? {}) as JsonRecord;
    return {
      shopId,
      responseField: typeof mapping.responseField === 'string' ? mapping.responseField : null,
      satisfactionField: typeof mapping.satisfactionField === 'string' ? mapping.satisfactionField : null,
      responseAggregate: typeof mapping.responseAggregate === 'string' ? mapping.responseAggregate : 'avg',
      satisfactionAggregate: typeof mapping.satisfactionAggregate === 'string' ? mapping.satisfactionAggregate : 'avg',
      availableFields: Array.from(availableFields).sort(),
    };
  }

  async updateOverviewMetricMappings(shopId: string, input: JsonRecord) {
    const shop = await this.prisma.biShop.findUnique({ where: { id: shopId }, select: { config: true } });
    if (!shop) throw new NotFoundException('BI 店铺不存在');
    const config = this.parseJson<JsonRecord>(shop.config, {});
    config.customerOperationsMetrics = {
      responseField: typeof input.responseField === 'string' ? input.responseField : null,
      satisfactionField: typeof input.satisfactionField === 'string' ? input.satisfactionField : null,
      responseAggregate: typeof input.responseAggregate === 'string' ? input.responseAggregate : 'avg',
      satisfactionAggregate: typeof input.satisfactionAggregate === 'string' ? input.satisfactionAggregate : 'avg',
    };
    await this.prisma.biShop.update({ where: { id: shopId }, data: { config: this.toJson(config) } });
    return this.getOverviewMetricMappings(shopId);
  }

  async getOverview(query: OperationsOverviewQueryDto) {
    const { period, start, end } = this.dateRange(query);
    const selectedShop = query.shopId
      ? await this.prisma.biShop.findUnique({
          where: { id: query.shopId },
          select: { id: true, name: true, shopKey: true, platform: true, status: true },
        })
      : null;
    if (query.shopId && !selectedShop) throw new BadRequestException('所选 BI 店铺不存在');
    if (!selectedShop) {
      const allShops = await this.prisma.biShop.findMany({ where: { status: 'active' }, select: { id: true, name: true, shopKey: true, platform: true, status: true }, orderBy: [{ name: 'asc' }, { createdAt: 'asc' }] });
      const byShop = await Promise.all(allShops.map((shop) => this.getOverviewForShop(query, shop, period, start, end)));
      const aggregate = (key: 'quality' | 'response' | 'tickets' | 'satisfaction' | 'risks' | 'manpower' | 'workHours' | 'projects' | 'performance') => byShop.map((item) => ({ shop: item.shop, [key]: item[key] }));
      return {
        shop: null,
        shops: allShops,
        period,
        range: { start: start.toISOString(), end: end.toISOString() },
        byShop,
        modules: {
          quality: aggregate('quality'), response: aggregate('response'), tickets: aggregate('tickets'), satisfaction: aggregate('satisfaction'), risks: aggregate('risks'), manpower: aggregate('manpower'), workHours: aggregate('workHours'), projects: aggregate('projects'), performance: aggregate('performance'),
        },
      };
    }
    return this.getOverviewForShop(query, selectedShop, period, start, end);
  }

  private async getOverviewForShop(query: OperationsOverviewQueryDto, shop: { id: string; name: string; shopKey: string; platform: string; status: string }, period: string, start: dayjs.Dayjs, end: dayjs.Dayjs) {
    const analysisQuery = {
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      teamId: query.teamId,
    };
    const emptyBiMetrics: CustomerServiceOverviewMetrics = {
      recordCount: 0,
      response: {
        avgResponseMins: 0,
        medianResponseMins: 0,
        slaComplianceRate: 0,
        sampleCount: 0,
        dataAvailable: false,
        sourceFields: [],
      },
      satisfaction: {
        rate: 0,
        responseCount: 0,
        dataAvailable: false,
        sourceFields: [],
      },
    };
    const [sla, ticketStatus, online, workHours, quality, projects, performance, biMetrics] =
      await Promise.all([
        this.analysis.getSlaAnalysis(analysisQuery),
        this.analysis.getSliceAnalysis({ ...analysisQuery, groupBy: 'status', metricCalcType: 'count' }),
        this.attendance.getOnlineBoard(query.teamId),
        this.attendance.getMonthlyStats({ month: period, teamId: query.teamId }),
        this.qualitySummary(period),
        this.projectSummary(),
        this.performanceSummary(period),
        this.biData.getCustomerServiceOverviewMetrics(
          shop.id,
          start.toDate(),
          end.toDate(),
          await this.getOverviewMetricMappings(shop.id),
        ),
      ]);
    const riskEvents = await this.evaluateRiskRules(query, {
      sla,
      quality,
      projects,
      performance,
      period,
      start: start.toDate(),
      end: end.toDate(),
    });
    const pendingRiskEvents = riskEvents.filter((item) => item.status !== 'resolved');
    return {
      shop,
      period,
      range: { start: start.toISOString(), end: end.toISOString() },
      quality: {
        total: quality.total,
        passed: quality.passed,
        failed: quality.failed,
        passRate: quality.passRate,
        avgScore: quality.avgScore,
      },
      response: {
        ...biMetrics.response,
        source: 'bi',
      },
      tickets: {
        total: sla.total,
        compliant: sla.compliant,
        overdue: sla.overdue,
        statusGroups: ticketStatus.groups,
      },
      satisfaction: {
        ...biMetrics.satisfaction,
        source: 'bi',
      },
      risks: {
        todoCount: pendingRiskEvents.length,
        criticalCount: pendingRiskEvents.filter((item) => item.severity === 'critical').length,
        items: pendingRiskEvents.slice(0, 20),
      },
      manpower: online,
      workHours,
      projects,
      performance,
    };
  }

  async listProjects() {
    const rows = await this.prisma.serviceProject.findMany({
      include: { contracts: { orderBy: { endDate: 'asc' } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    const ownerIds = Array.from(new Set(rows.map((row) => row.ownerId).filter(Boolean) as string[]));
    const owners = ownerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ownerIds } },
          select: { id: true, username: true, firstName: true, lastName: true },
        })
      : [];
    const names = new Map(owners.map((owner) => [owner.id, this.userName(owner)]));
    return rows.map((row) => ({
      ...row,
      ownerName: row.ownerId ? names.get(row.ownerId) || row.ownerId : '',
      contractAmount: this.round(row.contracts.reduce((sum, contract) => sum + contract.amount, 0)),
    }));
  }

  createProject(dto: CreateServiceProjectDto, user: AuthenticatedUser) {
    return this.prisma.serviceProject.create({
      data: {
        code: dto.code.trim(),
        name: dto.name.trim(),
        customerName: dto.customerName.trim(),
        ownerId: dto.ownerId || null,
        status: dto.status ?? 'planning',
        budget: dto.budget ?? 0,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        description: dto.description?.trim() || null,
        createdById: user.id,
      },
    });
  }

  async updateProject(id: string, dto: UpdateServiceProjectDto) {
    await this.requireProject(id);
    return this.prisma.serviceProject.update({
      where: { id },
      data: {
        ...(dto.code !== undefined ? { code: dto.code.trim() } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.customerName !== undefined ? { customerName: dto.customerName.trim() } : {}),
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId || null } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.budget !== undefined ? { budget: dto.budget } : {}),
        ...(dto.startDate !== undefined ? { startDate: dto.startDate ? new Date(dto.startDate) : null } : {}),
        ...(dto.endDate !== undefined ? { endDate: dto.endDate ? new Date(dto.endDate) : null } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
      },
    });
  }

  async deleteProject(id: string) {
    await this.requireProject(id);
    return this.prisma.serviceProject.delete({ where: { id } });
  }

  private async requireProject(id: string) {
    const project = await this.prisma.serviceProject.findUnique({ where: { id } });
    if (!project) throw new NotFoundException('项目不存在');
    return project;
  }

  listContracts() {
    return this.prisma.serviceContract.findMany({
      include: { project: { select: { id: true, code: true, name: true } } },
      orderBy: [{ endDate: 'asc' }, { createdAt: 'desc' }],
    });
  }

  createContract(dto: CreateServiceContractDto, user: AuthenticatedUser) {
    return this.prisma.serviceContract.create({
      data: {
        projectId: dto.projectId || null,
        contractNo: dto.contractNo.trim(),
        title: dto.title.trim(),
        customerName: dto.customerName.trim(),
        amount: dto.amount ?? 0,
        status: dto.status ?? 'draft',
        signedAt: dto.signedAt ? new Date(dto.signedAt) : null,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        renewalNoticeDays: dto.renewalNoticeDays ?? 30,
        notes: dto.notes?.trim() || null,
        createdById: user.id,
      },
    });
  }

  async updateContract(id: string, dto: UpdateServiceContractDto) {
    const current = await this.prisma.serviceContract.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('合同不存在');
    return this.prisma.serviceContract.update({
      where: { id },
      data: {
        ...(dto.projectId !== undefined ? { projectId: dto.projectId || null } : {}),
        ...(dto.contractNo !== undefined ? { contractNo: dto.contractNo.trim() } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.customerName !== undefined ? { customerName: dto.customerName.trim() } : {}),
        ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.signedAt !== undefined ? { signedAt: dto.signedAt ? new Date(dto.signedAt) : null } : {}),
        ...(dto.startDate !== undefined ? { startDate: dto.startDate ? new Date(dto.startDate) : null } : {}),
        ...(dto.endDate !== undefined ? { endDate: dto.endDate ? new Date(dto.endDate) : null } : {}),
        ...(dto.renewalNoticeDays !== undefined ? { renewalNoticeDays: dto.renewalNoticeDays } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
      },
    });
  }

  deleteContract(id: string) {
    return this.prisma.serviceContract.delete({ where: { id } });
  }

  listPerformanceRules() {
    return this.prisma.performanceRule.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  createPerformanceRule(dto: CreatePerformanceRuleDto) {
    return this.prisma.performanceRule.create({ data: dto });
  }

  updatePerformanceRule(id: string, dto: UpdatePerformanceRuleDto) {
    return this.prisma.performanceRule.update({ where: { id }, data: dto });
  }

  deletePerformanceRule(id: string) {
    return this.prisma.performanceRule.delete({ where: { id } });
  }

  async listSettlements(period?: string) {
    const rows = await this.prisma.performanceSettlement.findMany({
      where: period ? { period } : {},
      orderBy: [{ period: 'desc' }, { agentName: 'asc' }],
    });
    return rows.map((row) => ({
      ...row,
      metrics: this.parseJson<JsonRecord>(row.metrics, {}),
      details: this.parseJson<JsonRecord[]>(row.details, []),
    }));
  }

  async generateSettlements(dto: GeneratePerformanceSettlementsDto, user: AuthenticatedUser) {
    const start = dayjs(`${dto.period}-01`).startOf('month');
    const end = start.endOf('month');
    const [users, quality, flow, attendance, tickets, rules, existing] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          deletedAt: null,
          status: 'active',
          ...(dto.agentIds?.length ? { id: { in: dto.agentIds } } : {}),
        },
        select: { id: true, username: true, firstName: true, lastName: true },
      }),
      this.qualitySummary(dto.period),
      this.analysis.getFlowAnalysis({
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      }),
      this.attendance.getMonthlyStats({ month: dto.period }),
      this.ticketRecords(start.toDate(), end.toDate()),
      this.prisma.performanceRule.findMany({
        where: { isEnabled: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.performanceSettlement.findMany({ where: { period: dto.period } }),
    ]);
    const satisfaction = this.satisfactionFromTickets(tickets);
    const flowMap = new Map(flow.agentEfficiency.map((item) => [item.userId, item]));
    const attendanceMap = new Map(
      attendance.rows.filter((item) => item.userId).map((item) => [item.userId as string, item]),
    );
    const existingMap = new Map(existing.map((item) => [item.agentId, item]));
    const results = [];

    for (const agent of users) {
      const existingRow = existingMap.get(agent.id);
      if (existingRow?.status === 'paid') {
        results.push(existingRow);
        continue;
      }
      const qualityItem = quality.byAgent.get(agent.id);
      const flowItem = flowMap.get(agent.id);
      const attendanceItem = attendanceMap.get(agent.id);
      const satisfactionValues = satisfaction.byAgent.get(agent.id) ?? [];
      const metrics: Record<string, number> = {
        quality_pass_rate: qualityItem?.total
          ? this.round((qualityItem.passed / qualityItem.total) * 100, 1)
          : 0,
        quality_avg_score: qualityItem?.scores.length
          ? this.round(qualityItem.scores.reduce((a, b) => a + b, 0) / qualityItem.scores.length, 1)
          : 0,
        resolved_tickets: flowItem?.resolved ?? 0,
        avg_response_mins: flowItem?.avgResponseMins ?? 0,
        satisfaction_rate: satisfactionValues.length
          ? this.round(satisfactionValues.reduce((a, b) => a + b, 0) / satisfactionValues.length, 1)
          : 0,
        attendance_rate: attendanceItem?.attendanceRate ?? 0,
        work_hours: attendanceItem ? this.round(attendanceItem.actualMinutes / 60, 1) : 0,
      };
      const details = rules.map((rule) => {
        const value = metrics[rule.metricKey] ?? 0;
        const deviation =
          rule.comparator === 'lte'
            ? Math.max(0, value - rule.targetValue)
            : Math.max(0, rule.targetValue - value);
        const units = deviation > 0 ? Math.ceil(deviation / Math.max(rule.unitValue, 0.0001)) : 0;
        const pointRaw = units * rule.deductionPoints;
        const amountRaw = units * rule.deductionAmount;
        const points = this.round(
          rule.maxDeductionPoints == null ? pointRaw : Math.min(pointRaw, rule.maxDeductionPoints),
        );
        const amount = this.round(
          rule.maxDeductionAmount == null ? amountRaw : Math.min(amountRaw, rule.maxDeductionAmount),
        );
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          metricKey: rule.metricKey,
          value,
          targetValue: rule.targetValue,
          comparator: rule.comparator,
          deviation: this.round(deviation),
          units,
          points,
          amount,
        };
      });
      const deductionPoints = this.round(details.reduce((sum, item) => sum + item.points, 0));
      const deductionAmount = this.round(details.reduce((sum, item) => sum + item.amount, 0));
      const baseAmount = dto.baseAmount ?? existingRow?.baseAmount ?? 0;
      const bonusAmount = dto.bonusAmount ?? existingRow?.bonusAmount ?? 0;
      const payableAmount = this.round(Math.max(0, baseAmount + bonusAmount - deductionAmount));
      const data = {
        agentName: this.userName(agent),
        metrics: this.toJson(metrics),
        details: this.toJson(details),
        baseAmount,
        bonusAmount,
        deductionPoints,
        deductionAmount,
        payableAmount,
        generatedById: user.id,
      };
      const settlement = await this.prisma.performanceSettlement.upsert({
        where: { period_agentId: { period: dto.period, agentId: agent.id } },
        create: { period: dto.period, agentId: agent.id, ...data },
        update: data,
      });
      results.push(settlement);
    }
    return results.map((row) => ({
      ...row,
      metrics: this.parseJson<JsonRecord>(row.metrics, {}),
      details: this.parseJson<JsonRecord[]>(row.details, []),
    }));
  }

  async updateSettlement(id: string, dto: UpdatePerformanceSettlementDto) {
    const current = await this.prisma.performanceSettlement.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('绩效结算记录不存在');
    const baseAmount = dto.baseAmount ?? current.baseAmount;
    const bonusAmount = dto.bonusAmount ?? current.bonusAmount;
    return this.prisma.performanceSettlement.update({
      where: { id },
      data: {
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.baseAmount !== undefined ? { baseAmount } : {}),
        ...(dto.bonusAmount !== undefined ? { bonusAmount } : {}),
        payableAmount: this.round(Math.max(0, baseAmount + bonusAmount - current.deductionAmount)),
      },
    });
  }

  async listRiskRules() {
    const rows = await this.prisma.riskRule.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((row) => ({
      ...row,
      sourceConfig: this.parseJson<JsonRecord>(row.sourceConfig, {}),
    }));
  }

  createRiskRule(dto: CreateRiskRuleDto, user: AuthenticatedUser) {
    return this.prisma.riskRule.create({
      data: {
        ...dto,
        sourceConfig: this.toJson(dto.sourceConfig),
        createdById: user.id,
      },
    });
  }

  updateRiskRule(id: string, dto: UpdateRiskRuleDto) {
    return this.prisma.riskRule.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.sourceConfig !== undefined ? { sourceConfig: this.toJson(dto.sourceConfig) } : {}),
      },
    });
  }

  deleteRiskRule(id: string) {
    return this.prisma.riskRule.delete({ where: { id } });
  }

  async listRiskEvents(status?: string) {
    return this.prisma.riskEvent.findMany({
      where: status ? { status } : {},
      include: { rule: { select: { id: true, name: true } } },
      orderBy: [{ status: 'asc' }, { occurredAt: 'desc' }],
      take: 500,
    });
  }

  async updateRiskEvent(id: string, dto: UpdateRiskEventDto) {
    const now = new Date();
    return this.prisma.riskEvent.update({
      where: { id },
      data: {
        status: dto.status,
        acknowledgedAt: dto.status === 'acknowledged' ? now : dto.status === 'open' ? null : undefined,
        resolvedAt: dto.status === 'resolved' ? now : dto.status === 'open' ? null : undefined,
      },
    });
  }

  private compare(operator: string, value: number, threshold: number) {
    if (operator === 'gte') return value >= threshold;
    if (operator === 'lt') return value < threshold;
    if (operator === 'lte') return value <= threshold;
    if (operator === 'eq') return value === threshold;
    return value > threshold;
  }

  private renderRiskMessage(template: string | null, value: number, threshold: number) {
    return (template || '指标当前值 {value}，预警阈值 {threshold}。')
      .replaceAll('{value}', String(this.round(value)))
      .replaceAll('{threshold}', String(this.round(threshold)));
  }

  private async biMetric(config: JsonRecord, start: Date, end: Date) {
    const fieldKey = String(config.fieldKey || '').trim();
    const aggregate = String(config.aggregate || 'sum');
    if (!fieldKey) return 0;
    const records = await this.prisma.biDataRecord.findMany({
      where: {
        recordDate: { gte: start, lte: end },
        ...(config.shopId ? { shopId: String(config.shopId) } : {}),
        ...(config.dashboardType
          ? { dataset: { dashboardType: String(config.dashboardType) } }
          : {}),
      },
      select: { data: true },
      take: 20000,
    });
    if (aggregate === 'count') return records.length;
    const values = records
      .map((record) => Number(this.extractField(this.parseJson<JsonRecord>(record.data, {}), [fieldKey])))
      .filter(Number.isFinite);
    if (!values.length) return 0;
    if (aggregate === 'avg') return values.reduce((a, b) => a + b, 0) / values.length;
    if (aggregate === 'max') return Math.max(...values);
    if (aggregate === 'min') return Math.min(...values);
    return values.reduce((a, b) => a + b, 0);
  }

  private async evaluateRiskRules(
    query: OperationsOverviewQueryDto,
    context?: {
      sla: Awaited<ReturnType<AnalysisService['getSlaAnalysis']>>;
      quality: Awaited<ReturnType<CustomerOperationsService['qualitySummary']>>;
      projects: Awaited<ReturnType<CustomerOperationsService['projectSummary']>>;
      performance: Awaited<ReturnType<CustomerOperationsService['performanceSummary']>>;
      period: string;
      start: Date;
      end: Date;
    },
  ) {
    const range = this.dateRange(query);
    const base =
      context ||
      ({
        sla: await this.analysis.getSlaAnalysis({
          startDate: range.start.toISOString(),
          endDate: range.end.toISOString(),
          teamId: query.teamId,
        }),
        quality: await this.qualitySummary(range.period),
        projects: await this.projectSummary(),
        performance: await this.performanceSummary(range.period),
        period: range.period,
        start: range.start.toDate(),
        end: range.end.toDate(),
      } as const);
    const rules = await this.prisma.riskRule.findMany({
      where: { isEnabled: true },
      orderBy: { sortOrder: 'asc' },
    });
    const dateKey = dayjs().format('YYYY-MM-DD');
    for (const rule of rules) {
      const config = this.parseJson<JsonRecord>(rule.sourceConfig, {});
      const metricKey = String(config.metricKey || config.fieldKey || 'value');
      let value = 0;
      if (rule.sourceType === 'ticket_sla') {
        value = Number((base.sla as unknown as JsonRecord)[metricKey] ?? 0);
      } else if (rule.sourceType === 'quality') {
        value = Number((base.quality as unknown as JsonRecord)[metricKey] ?? 0);
      } else if (rule.sourceType === 'contract') {
        value = Number((base.projects as unknown as JsonRecord)[metricKey] ?? 0);
      } else if (rule.sourceType === 'performance') {
        value = Number((base.performance as unknown as JsonRecord)[metricKey] ?? 0);
      } else if (rule.sourceType === 'bi_field') {
        value = await this.biMetric(config, base.start, base.end);
      }
      const fingerprint = `${rule.id}:${dateKey}`;
      const qualityHasNoSamples =
        rule.sourceType === 'quality' &&
        Number(base.quality.total || 0) === 0 &&
        metricKey !== 'total' &&
        config.requireData !== false;
      if (qualityHasNoSamples) {
        await this.prisma.riskEvent.updateMany({
          where: { ruleId: rule.id, status: { not: 'resolved' } },
          data: { status: 'resolved', resolvedAt: new Date() },
        });
        continue;
      }
      if (this.compare(rule.operator, value, rule.threshold)) {
        await this.prisma.riskEvent.upsert({
          where: { fingerprint },
          create: {
            ruleId: rule.id,
            fingerprint,
            title: rule.name,
            severity: rule.severity,
            sourceType: rule.sourceType,
            metricKey,
            currentValue: this.round(value),
            threshold: rule.threshold,
            message: this.renderRiskMessage(rule.messageTemplate, value, rule.threshold),
            sourceRef: rule.sourceType === 'bi_field' ? String(config.shopId || '') : null,
          },
          update: {
            currentValue: this.round(value),
            threshold: rule.threshold,
            severity: rule.severity,
            message: this.renderRiskMessage(rule.messageTemplate, value, rule.threshold),
          },
        });
      } else {
        await this.prisma.riskEvent.updateMany({
          where: { ruleId: rule.id, status: { not: 'resolved' } },
          data: { status: 'resolved', resolvedAt: new Date() },
        });
      }
    }
    return this.listRiskEvents();
  }

  evaluateRisks(query: OperationsOverviewQueryDto) {
    return this.evaluateRiskRules(query);
  }
}
