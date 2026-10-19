import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import dayjs from 'dayjs';
import { Workbook } from 'exceljs';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalysisService } from '../analysis/analysis.service';
import { BiDataService, type CustomerServiceOverviewMetrics } from '../bi/bi-data.service';
import { HrmsAttendanceService } from '../hrms/hrms-attendance.service';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  CreatePerformancePlanDto,
  CreatePerformanceRuleDto,
  CreateQualityInspectionDto,
  CreateQualityTemplateDto,
  CreateRiskRuleDto,
  CreateServiceContractDto,
  CreateServiceProjectDto,
  GeneratePerformanceSettlementsDto,
  OperationsOverviewQueryDto,
  QualityAnalysisQueryDto,
  QualityExportQueryDto,
  QualityInspectionQueryDto,
  UpdatePerformancePlanDto,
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

  // ---------- 质检考核：分析 ----------
  async getQualityAnalysis(query: QualityAnalysisQueryDto) {
    const period = query.period || dayjs().format('YYYY-MM');
    const comparePeriod = query.comparePeriod || dayjs(`${period}-01`).subtract(1, 'month').format('YYYY-MM');
    const buildStats = async (target: string) => {
      const rows = await this.prisma.qualityInspection.findMany({
        where: { period: target, status: { not: 'draft' } },
        include: { template: true },
        orderBy: [{ inspectedAt: 'asc' }, { createdAt: 'asc' }],
      });
      const userIds = Array.from(new Set(rows.map((row) => row.agentId)));
      const users = userIds.length
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, username: true, firstName: true, lastName: true },
          })
        : [];
      const names = new Map(users.map((user) => [user.id, this.userName(user)]));
      const passedCount = rows.filter((row) => row.passed).length;
      const summary = {
        total: rows.length,
        passed: passedCount,
        failed: rows.length - passedCount,
        passRate: rows.length ? this.round((passedCount / rows.length) * 100, 1) : 0,
        avgScore: rows.length ? this.round(rows.reduce((sum, row) => sum + row.totalScore, 0) / rows.length, 1) : 0,
      };
      const trendMap = new Map<string, { count: number; passed: number; scoreSum: number }>();
      const agentMap = new Map<string, { count: number; passed: number; scoreSum: number }>();
      const templateMap = new Map<string, { templateName: string; count: number; passed: number; scoreSum: number }>();
      const criterionMap = new Map<string, { name: string; maxScore: number; scoreSum: number; count: number }>();
      for (const row of rows) {
        const date = dayjs(row.inspectedAt).format('YYYY-MM-DD');
        const trend = trendMap.get(date) ?? { count: 0, passed: 0, scoreSum: 0 };
        trend.count += 1;
        trend.passed += row.passed ? 1 : 0;
        trend.scoreSum += row.totalScore;
        trendMap.set(date, trend);
        const agent = agentMap.get(row.agentId) ?? { count: 0, passed: 0, scoreSum: 0 };
        agent.count += 1;
        agent.passed += row.passed ? 1 : 0;
        agent.scoreSum += row.totalScore;
        agentMap.set(row.agentId, agent);
        const template = templateMap.get(row.templateId) ?? { templateName: row.template.name, count: 0, passed: 0, scoreSum: 0 };
        template.count += 1;
        template.passed += row.passed ? 1 : 0;
        template.scoreSum += row.totalScore;
        templateMap.set(row.templateId, template);
        const criteria = this.parseJson<QualityCriterion[]>(row.template.criteria, []);
        const scores = this.parseJson<Record<string, number>>(row.scores, {});
        for (const criterion of criteria) {
          const key = `${row.templateId}:${criterion.key}`;
          const score = Number(scores[criterion.key] ?? 0);
          const item = criterionMap.get(key) ?? { name: criterion.name, maxScore: criterion.maxScore, scoreSum: 0, count: 0 };
          item.scoreSum += score;
          item.count += 1;
          criterionMap.set(key, item);
        }
      }
      return {
        summary,
        trend: Array.from(trendMap.entries()).map(([date, item]) => ({
          date,
          count: item.count,
          passed: item.passed,
          passRate: this.round((item.passed / item.count) * 100, 1),
          avgScore: this.round(item.scoreSum / item.count, 1),
        })),
        byAgent: Array.from(agentMap.entries())
          .map(([agentId, item]) => ({
            agentId,
            agentName: names.get(agentId) || agentId,
            count: item.count,
            passRate: this.round((item.passed / item.count) * 100, 1),
            avgScore: this.round(item.scoreSum / item.count, 1),
          }))
          .sort((a, b) => b.avgScore - a.avgScore),
        byTemplate: Array.from(templateMap.entries()).map(([templateId, item]) => ({
          templateId,
          templateName: item.templateName,
          count: item.count,
          passRate: this.round((item.passed / item.count) * 100, 1),
          avgScore: this.round(item.scoreSum / item.count, 1),
        })),
        byCriterion: Array.from(criterionMap.entries())
          .map(([key, item]) => ({
            key,
            name: item.name,
            maxScore: item.maxScore,
            avgScore: this.round(item.scoreSum / item.count, 1),
            avgRate: this.round((item.scoreSum / item.count / item.maxScore) * 100, 1),
          }))
          .sort((a, b) => a.avgRate - b.avgRate),
      };
    };
    const [current, compare] = await Promise.all([buildStats(period), buildStats(comparePeriod)]);
    return {
      period,
      comparePeriod,
      summary: current.summary,
      trend: current.trend,
      byAgent: current.byAgent,
      byTemplate: current.byTemplate,
      byCriterion: current.byCriterion,
      compare: compare.summary,
      delta: {
        passRate: this.round(current.summary.passRate - compare.summary.passRate, 1),
        avgScore: this.round(current.summary.avgScore - compare.summary.avgScore, 1),
        total: current.summary.total - compare.summary.total,
      },
    };
  }

  // ---------- 质检考核：导出 ----------
  async exportQualityInspections(query: QualityExportQueryDto) {
    const period = query.period || dayjs().format('YYYY-MM');
    const [analysis, rows] = await Promise.all([
      this.getQualityAnalysis({ period }),
      this.prisma.qualityInspection.findMany({
        where: { period, status: { not: 'draft' } },
        include: { template: true },
        orderBy: [{ inspectedAt: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);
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
    const statusLabels: Record<string, string> = { completed: '已完成', appealed: '已申诉', draft: '草稿' };

    const workbook = new Workbook();
    const styleHeader = (sheet: import('exceljs').Worksheet) => {
      const header = sheet.getRow(1);
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1677FF' } };
      header.alignment = { vertical: 'middle', horizontal: 'center' };
      header.height = 22;
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
    };

    // Sheet 1: 质检明细
    const detail = workbook.addWorksheet('质检明细');
    detail.columns = [
      { header: '客服', key: 'agentName', width: 14 },
      { header: '考核月份', key: 'period', width: 12 },
      { header: '质检模板', key: 'templateName', width: 20 },
      { header: '质检时间', key: 'inspectedAt', width: 20 },
      { header: '质检人', key: 'inspectorName', width: 14 },
      { header: '关联工单', key: 'ticketId', width: 16 },
      { header: '评分明细', key: 'scoreDetail', width: 44 },
      { header: '总分', key: 'totalScore', width: 10 },
      { header: '是否通过', key: 'passed', width: 10 },
      { header: '状态', key: 'status', width: 10 },
      { header: '问题发现', key: 'findings', width: 40 },
      { header: '改进要求', key: 'improvementAction', width: 40 },
    ];
    for (const row of rows) {
      const criteria = this.parseJson<QualityCriterion[]>(row.template.criteria, []);
      const scores = this.parseJson<Record<string, number>>(row.scores, {});
      detail.addRow({
        agentName: names.get(row.agentId) || row.agentId,
        period: row.period,
        templateName: row.template.name,
        inspectedAt: dayjs(row.inspectedAt).format('YYYY-MM-DD HH:mm'),
        inspectorName: row.inspectorId ? names.get(row.inspectorId) || row.inspectorId : '',
        ticketId: row.ticketId || '',
        scoreDetail: criteria.map((item) => `${item.name} ${scores[item.key] ?? 0}/${item.maxScore}`).join('；'),
        totalScore: row.totalScore,
        passed: row.passed ? '通过' : '未通过',
        status: statusLabels[row.status] || row.status,
        findings: row.findings || '',
        improvementAction: row.improvementAction || '',
      });
    }
    styleHeader(detail);

    // Sheet 2: 汇总统计
    const summarySheet = workbook.addWorksheet('汇总统计');
    summarySheet.columns = [
      { header: '指标', key: 'label', width: 24 },
      { header: '本月', key: 'current', width: 16 },
      { header: '上月（环比）', key: 'compare', width: 16 },
      { header: '变化', key: 'delta', width: 14 },
    ];
    summarySheet.addRow({ label: '质检总数', current: analysis.summary.total, compare: analysis.compare.total, delta: analysis.delta.total });
    summarySheet.addRow({ label: '通过数', current: analysis.summary.passed, compare: analysis.compare.passed, delta: analysis.summary.passed - analysis.compare.passed });
    summarySheet.addRow({ label: '未通过数', current: analysis.summary.failed, compare: analysis.compare.failed, delta: analysis.summary.failed - analysis.compare.failed });
    summarySheet.addRow({ label: '通过率（%）', current: analysis.summary.passRate, compare: analysis.compare.passRate, delta: analysis.delta.passRate });
    summarySheet.addRow({ label: '平均分', current: analysis.summary.avgScore, compare: analysis.compare.avgScore, delta: analysis.delta.avgScore });
    styleHeader(summarySheet);
    summarySheet.addRow([]);
    const trendTitle = summarySheet.addRow(['每日趋势']);
    trendTitle.font = { bold: true };
    summarySheet.addRow(['日期', '质检数', '通过数', '通过率（%）', '平均分']);
    const trendHeader = summarySheet.lastRow;
    if (trendHeader) { trendHeader.font = { bold: true }; }
    for (const item of analysis.trend) {
      summarySheet.addRow([item.date, item.count, item.passed, item.passRate, item.avgScore]);
    }

    // Sheet 3: 客服排名
    const agentSheet = workbook.addWorksheet('客服排名');
    agentSheet.columns = [
      { header: '排名', key: 'rank', width: 8 },
      { header: '客服', key: 'agentName', width: 16 },
      { header: '质检次数', key: 'count', width: 12 },
      { header: '通过率（%）', key: 'passRate', width: 14 },
      { header: '平均分', key: 'avgScore', width: 12 },
    ];
    analysis.byAgent.forEach((item, index) => {
      agentSheet.addRow({ rank: index + 1, ...item });
    });
    styleHeader(agentSheet);

    // Sheet 4: 评分维度分析
    const criterionSheet = workbook.addWorksheet('评分维度分析');
    criterionSheet.columns = [
      { header: '评分项', key: 'name', width: 22 },
      { header: '满分', key: 'maxScore', width: 10 },
      { header: '平均得分', key: 'avgScore', width: 12 },
      { header: '得分率（%）', key: 'avgRate', width: 14 },
    ];
    for (const item of analysis.byCriterion) criterionSheet.addRow(item);
    styleHeader(criterionSheet);

    // Sheet 5: 模板分布
    const templateSheet = workbook.addWorksheet('模板分布');
    templateSheet.columns = [
      { header: '质检模板', key: 'templateName', width: 26 },
      { header: '使用次数', key: 'count', width: 12 },
      { header: '通过率（%）', key: 'passRate', width: 14 },
      { header: '平均分', key: 'avgScore', width: 12 },
    ];
    for (const item of analysis.byTemplate) templateSheet.addRow(item);
    styleHeader(templateSheet);

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      filename: `客服质检考核-${period}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: Buffer.from(buffer),
    };
  }

  // ---------- 绩效方案（按团队） ----------
  async listPerformancePlans() {
    const [plans, teams] = await Promise.all([
      this.prisma.performancePlan.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { _count: { select: { rules: true, settlements: true } } },
      }),
      this.prisma.team.findMany({ select: { id: true, name: true } }),
    ]);
    const teamNames = new Map(teams.map((team) => [team.id, team.name]));
    return plans.map((plan) => ({
      ...plan,
      teamName: plan.teamId ? teamNames.get(plan.teamId) || plan.teamId : null,
      ruleCount: plan._count.rules,
      settlementCount: plan._count.settlements,
      _count: undefined,
    }));
  }

  async createPerformancePlan(dto: CreatePerformancePlanDto) {
    if (dto.teamId) {
      const team = await this.prisma.team.findUnique({ where: { id: dto.teamId } });
      if (!team) throw new BadRequestException('团队不存在');
      const existing = await this.prisma.performancePlan.findFirst({ where: { teamId: dto.teamId } });
      if (existing) throw new ConflictException(`团队「${team.name}」已存在绩效方案，请直接编辑该方案`);
    } else {
      const existing = await this.prisma.performancePlan.findFirst({ where: { teamId: null } });
      if (existing) throw new ConflictException('已存在默认绩效方案（适用于所有团队），一个系统仅允许一个默认方案');
    }
    return this.prisma.performancePlan.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        teamId: dto.teamId || null,
        baseAmount: dto.baseAmount ?? 0,
        bonusAmount: dto.bonusAmount ?? 0,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  async updatePerformancePlan(id: string, dto: UpdatePerformancePlanDto) {
    const current = await this.prisma.performancePlan.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('绩效方案不存在');
    if (dto.teamId) {
      const team = await this.prisma.team.findUnique({ where: { id: dto.teamId } });
      if (!team) throw new BadRequestException('团队不存在');
      const existing = await this.prisma.performancePlan.findFirst({ where: { teamId: dto.teamId, id: { not: id } } });
      if (existing) throw new ConflictException(`团队「${team.name}」已存在其他绩效方案`);
    }
    if (dto.teamId === null && current.teamId) {
      const existing = await this.prisma.performancePlan.findFirst({ where: { teamId: null, id: { not: id } } });
      if (existing) throw new ConflictException('已存在默认绩效方案，不能将本方案也设为默认方案');
    }
    return this.prisma.performancePlan.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.teamId !== undefined ? { teamId: dto.teamId || null } : {}),
        ...(dto.baseAmount !== undefined ? { baseAmount: dto.baseAmount } : {}),
        ...(dto.bonusAmount !== undefined ? { bonusAmount: dto.bonusAmount } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
  }

  async deletePerformancePlan(id: string) {
    const current = await this.prisma.performancePlan.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('绩效方案不存在');
    // 方案下的规则随方案删除（外键 Cascade）；历史结算记录保留快照，planId 置空
    return this.prisma.performancePlan.delete({ where: { id } });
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

  // 每日覆盖服务时间：开始与结束必须同时填写；休息模式的休息天数需匹配
  private validateCoverage(coverage: {
    coverageStartTime?: string; coverageEndTime?: string; coverageDays?: string;
    coverageMode?: string; coverageRestDays?: string;
  }) {
    if (Boolean(coverage.coverageStartTime) !== Boolean(coverage.coverageEndTime)) {
      throw new BadRequestException('每日覆盖服务时间的开始与结束必须同时填写');
    }
    if (coverage.coverageDays !== undefined && !/^[0-6](,[0-6])*$/.test(coverage.coverageDays)) {
      throw new BadRequestException('覆盖星期必须为 0-6（0=周日）的逗号分隔组合');
    }
    if (coverage.coverageMode !== undefined && !['custom', 'all', 'rest1', 'rest2'].includes(coverage.coverageMode)) {
      throw new BadRequestException('覆盖模式不合法');
    }
    if (coverage.coverageRestDays !== undefined && coverage.coverageRestDays !== null && !/^[0-6](,[0-6])*$/.test(coverage.coverageRestDays)) {
      throw new BadRequestException('休息日必须为 0-6（0=周日）的逗号分隔组合');
    }
    const restCount = (coverage.coverageRestDays ?? '').split(',').filter(Boolean).length;
    if (coverage.coverageMode === 'rest1' && coverage.coverageRestDays !== undefined && restCount !== 1) {
      throw new BadRequestException('六休一需指定 1 个休息日');
    }
    if (coverage.coverageMode === 'rest2' && coverage.coverageRestDays !== undefined && restCount !== 2) {
      throw new BadRequestException('五休二需指定 2 个休息日');
    }
  }

  // 运营管理项目 -> HRMS 组织与人员项目 的字段映射（双向同步，保持两个板块信息一致）
  private hrmsProjectDataFromService(dto: {
    name?: string; customerName?: string; status?: string; startDate?: string | null;
    description?: string | null; code?: string;
    coverageStartTime?: string | null; coverageEndTime?: string | null; coverageDays?: string | null;
    coverageMode?: string | null; coverageRestDays?: string | null;
  }) {
    const statusMap: Record<string, string> = { planning: 'active', active: 'active', on_hold: 'paused', completed: 'completed' };
    return {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.customerName !== undefined ? { customer: dto.customerName.trim() } : {}),
      ...(dto.code !== undefined ? { shortName: dto.code.trim() } : {}),
      ...(dto.status !== undefined ? { status: statusMap[dto.status] ?? 'active' } : {}),
      ...(dto.startDate !== undefined ? { startDate: dto.startDate ? new Date(dto.startDate) : null } : {}),
      ...(dto.description !== undefined ? { description: dto.description?.trim() || '' } : {}),
      ...(dto.coverageStartTime !== undefined ? { coverageStartTime: dto.coverageStartTime || null } : {}),
      ...(dto.coverageEndTime !== undefined ? { coverageEndTime: dto.coverageEndTime || null } : {}),
      ...(dto.coverageDays !== undefined ? { coverageDays: dto.coverageDays || '1,2,3,4,5' } : {}),
      ...(dto.coverageMode !== undefined ? { coverageMode: dto.coverageMode || 'custom' } : {}),
      ...(dto.coverageRestDays !== undefined ? { coverageRestDays: dto.coverageRestDays || null } : {}),
    };
  }

  async createProject(dto: CreateServiceProjectDto, user: AuthenticatedUser) {
    this.validateCoverage(dto);
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.serviceProject.create({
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
          coverageStartTime: dto.coverageStartTime || null,
          coverageEndTime: dto.coverageEndTime || null,
          coverageDays: dto.coverageDays || '1,2,3,4,5',
          coverageMode: dto.coverageMode || 'custom',
          coverageRestDays: dto.coverageRestDays ?? null,
          createdById: user.id,
        },
      });
      const hrmsProject = await tx.hrmsProject.create({
        data: {
          name: dto.name.trim(),
          shortName: dto.code.trim(),
          customer: dto.customerName.trim(),
          type: 'service',
          status: 'active',
          description: dto.description?.trim() || '',
          startDate: dto.startDate ? new Date(dto.startDate) : null,
          coverageStartTime: dto.coverageStartTime || null,
          coverageEndTime: dto.coverageEndTime || null,
          coverageDays: dto.coverageDays || '1,2,3,4,5',
          coverageMode: dto.coverageMode || 'custom',
          coverageRestDays: dto.coverageRestDays ?? null,
          serviceProjectId: project.id,
        },
      });
      return tx.serviceProject.update({ where: { id: project.id }, data: { hrmsProjectId: hrmsProject.id } });
    });
  }

  async updateProject(id: string, dto: UpdateServiceProjectDto) {
    await this.requireProject(id);
    this.validateCoverage(dto);
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.serviceProject.update({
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
          ...(dto.coverageStartTime !== undefined ? { coverageStartTime: dto.coverageStartTime || null } : {}),
          ...(dto.coverageEndTime !== undefined ? { coverageEndTime: dto.coverageEndTime || null } : {}),
          ...(dto.coverageDays !== undefined ? { coverageDays: dto.coverageDays || '1,2,3,4,5' } : {}),
          ...(dto.coverageMode !== undefined ? { coverageMode: dto.coverageMode || 'custom' } : {}),
          ...(dto.coverageRestDays !== undefined ? { coverageRestDays: dto.coverageRestDays || null } : {}),
        },
      });
      const hrmsData = this.hrmsProjectDataFromService({ ...dto, code: dto.code ?? project.code });
      if (project.hrmsProjectId) {
        await tx.hrmsProject.update({ where: { id: project.hrmsProjectId }, data: hrmsData });
      } else {
        const hrmsProject = await tx.hrmsProject.create({
          data: {
            name: project.name,
            shortName: project.code,
            customer: project.customerName,
            type: 'service',
            status: 'active',
            description: project.description || '',
            startDate: project.startDate,
            coverageStartTime: project.coverageStartTime,
            coverageEndTime: project.coverageEndTime,
            coverageDays: project.coverageDays || '1,2,3,4,5',
            coverageMode: project.coverageMode || 'custom',
            coverageRestDays: project.coverageRestDays ?? null,
            serviceProjectId: project.id,
          },
        });
        await tx.serviceProject.update({ where: { id: project.id }, data: { hrmsProjectId: hrmsProject.id } });
      }
      return project;
    });
  }

  async deleteProject(id: string) {
    await this.requireProject(id);
    return this.prisma.$transaction(async (tx) => {
      const linked = await tx.hrmsProject.findFirst({ where: { serviceProjectId: id }, select: { id: true } });
      if (linked) {
        const [employeeCount, ruleCount] = await Promise.all([
          tx.hrmsEmployee.count({ where: { projectId: linked.id } }),
          tx.hrmsPerformanceRule.count({ where: { projectId: linked.id } }),
        ]);
        if (employeeCount || ruleCount) throw new ConflictException('人力资源侧该项目下已有员工或绩效规则，不可删除');
        await tx.hrmsShiftTemplate.deleteMany({ where: { projectId: linked.id } });
        await tx.hrmsProject.delete({ where: { id: linked.id } });
      }
      return tx.serviceProject.delete({ where: { id } });
    });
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

  async createPerformanceRule(dto: CreatePerformanceRuleDto) {
    if (dto.planId) {
      const plan = await this.prisma.performancePlan.findUnique({ where: { id: dto.planId } });
      if (!plan) throw new BadRequestException('绩效方案不存在');
    }
    return this.prisma.performanceRule.create({ data: dto });
  }

  async updatePerformanceRule(id: string, dto: UpdatePerformanceRuleDto) {
    if (dto.planId) {
      const plan = await this.prisma.performancePlan.findUnique({ where: { id: dto.planId } });
      if (!plan) throw new BadRequestException('绩效方案不存在');
    }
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
    const useTeamPlans = dto.useTeamPlans !== false;
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        status: 'active',
        ...(dto.agentIds?.length ? { id: { in: dto.agentIds } } : {}),
      },
      select: { id: true, username: true, firstName: true, lastName: true },
    });
    const [quality, flow, attendance, tickets, allRules, existing, plans, memberships] = await Promise.all([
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
      useTeamPlans
        ? this.prisma.performancePlan.findMany({
            where: { isActive: true },
            orderBy: { sortOrder: 'asc' },
          })
        : Promise.resolve([]),
      useTeamPlans && users.length
        ? this.prisma.teamMember.findMany({
            where: { userId: { in: users.map((item) => item.id) } },
            include: { team: { select: { id: true, name: true } } },
            orderBy: { joinedAt: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    const satisfaction = this.satisfactionFromTickets(tickets);
    const flowMap = new Map(flow.agentEfficiency.map((item) => [item.userId, item]));
    const attendanceMap = new Map(
      attendance.rows.filter((item) => item.userId).map((item) => [item.userId as string, item]),
    );
    const existingMap = new Map(existing.map((item) => [item.agentId, item]));
    // 团队归属：leader 身份优先，其次按加入时间
    const membersByUser = new Map<string, Array<{ teamId: string; teamName: string; role: string }>>();
    for (const membership of memberships) {
      const list = membersByUser.get(membership.userId) ?? [];
      list.push({ teamId: membership.teamId, teamName: membership.team.name, role: membership.role });
      membersByUser.set(membership.userId, list);
    }
    for (const list of membersByUser.values()) {
      list.sort((a, b) => (b.role === 'leader' ? 1 : 0) - (a.role === 'leader' ? 1 : 0));
    }
    const planByTeam = new Map(plans.filter((plan) => plan.teamId).map((plan) => [plan.teamId as string, plan]));
    const defaultPlan = plans.find((plan) => !plan.teamId) ?? null;
    const resolvePlan = (agentId: string) => {
      if (!useTeamPlans) return null;
      for (const membership of membersByUser.get(agentId) ?? []) {
        const plan = planByTeam.get(membership.teamId);
        if (plan) return plan;
      }
      return defaultPlan;
    };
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
      // 按团队解析绩效方案：团队专属方案 -> 默认方案 -> 统一金额（向后兼容）
      const plan = resolvePlan(agent.id);
      const teamInfo = membersByUser.get(agent.id)?.[0] ?? null;
      const rules = allRules.filter((rule) => !rule.planId || (plan ? rule.planId === plan.id : false));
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
      const baseAmount = dto.baseAmount ?? plan?.baseAmount ?? existingRow?.baseAmount ?? 0;
      const bonusAmount = dto.bonusAmount ?? plan?.bonusAmount ?? existingRow?.bonusAmount ?? 0;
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
        teamId: teamInfo?.teamId ?? null,
        teamName: teamInfo?.teamName ?? null,
        planId: plan?.id ?? null,
        planName: plan?.name ?? null,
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
