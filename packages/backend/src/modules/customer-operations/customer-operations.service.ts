import { currentTenantId } from '../../common/tenant';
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
import { formatPersonName } from '../../common/utils';
import { AnalysisService } from '../analysis/analysis.service';
import { BiCenterQueryService } from '../bi-center/bi-center-query.service';
import type { Aggregation } from '../bi-center/bi-center.types';
import { HrmsAttendanceService } from '../hrms/hrms-attendance.service';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  CreateAcceptanceDto,
  CreateMilestoneDto,
  CreatePerformancePlanDto,
  CreatePerformanceRuleDto,
  CreateProjectMemberDto,
  CreateQualityInspectionDto,
  CreateQualityTemplateDto,
  CreateRiskRuleDto,
  CreateServiceContractDto,
  CreateServiceProjectDto,
  CreateTaskDto,
  CreateTimesheetDto,
  GeneratePerformanceSettlementsDto,
  OperationsOverviewQueryDto,
  QualityAnalysisQueryDto,
  QualityExportQueryDto,
  QualityInspectionQueryDto,
  UpdateAcceptanceDto,
  UpdateMilestoneDto,
  UpdatePerformancePlanDto,
  UpdatePerformanceRuleDto,
  UpdatePerformanceSettlementDto,
  UpdateProjectMemberDto,
  UpdateQualityInspectionDto,
  UpdateQualityTemplateDto,
  UpdateRiskEventDto,
  UpdateRiskRuleDto,
  UpdateServiceContractDto,
  UpdateServiceProjectDto,
  UpdateTaskDto,
  UpdateTimesheetDto,
  WorkspaceQueryDto,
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
    private readonly attendance: HrmsAttendanceService,
    private readonly biQuery: BiCenterQueryService,
  ) {}

  async onModuleInit() {
    try {
      await this.ensureDefaults();
    } catch (error) {
      this.logger.warn(
        `项目运营默认配置初始化失败，稍后可在页面手动配置: ${error instanceof Error ? error.message : String(error)}`,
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
    return formatPersonName(user, user.username);
  }

  private async ensureDefaults() {
    await this.prisma.qualityInspectionTemplate.upsert({
      where: { tenantId_name: { tenantId: currentTenantId(), name: '项目服务质量标准' } },
      create: {
        name: '项目服务质量标准',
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
      { name: '质检通过率未达标', metricKey: 'quality_pass_rate', comparator: 'gte', targetValue: 90, unitValue: 1, deductionPoints: 0.5, deductionAmount: 10, sortOrder: 10 },
      { name: '平均响应时效超标', metricKey: 'avg_response_mins', comparator: 'lte', targetValue: 30, unitValue: 5, deductionPoints: 1, deductionAmount: 20, sortOrder: 20 },
      { name: '客户满意度未达标', metricKey: 'satisfaction_rate', comparator: 'gte', targetValue: 90, unitValue: 1, deductionPoints: 0.5, deductionAmount: 10, sortOrder: 30 },
      { name: '出勤率未达标', metricKey: 'attendance_rate', comparator: 'gte', targetValue: 95, unitValue: 1, deductionPoints: 0.5, deductionAmount: 10, sortOrder: 40 },
      { name: '任务按时完成率未达标', metricKey: 'task_on_time_rate', comparator: 'gte', targetValue: 80, unitValue: 1, deductionPoints: 0.5, deductionAmount: 10, sortOrder: 50 },
      { name: '里程碑按时完成率未达标', metricKey: 'milestone_on_time_rate', comparator: 'gte', targetValue: 80, unitValue: 1, deductionPoints: 0.5, deductionAmount: 15, sortOrder: 60 },
      { name: '工时登记不足', metricKey: 'logged_hours', comparator: 'gte', targetValue: 30, unitValue: 10, deductionPoints: 0.2, deductionAmount: 5, sortOrder: 70 },
    ];
    for (const rule of performanceRules) {
      await this.prisma.performanceRule.upsert({
        where: { tenantId_name: { tenantId: currentTenantId(), name: rule.name } },
        create: rule,
        update: {},
      });
    }

    // 绩效方案：默认方案 + 前两个团队的专属方案（团队专属优先，未配置团队回退到默认方案）
    await this.prisma.performancePlan.upsert({
      where: { tenantId_name: { tenantId: currentTenantId(), name: '标准绩效方案' } },
      create: {
        name: '标准绩效方案',
        description: '默认方案：适用于未单独配置绩效方案的团队',
        baseAmount: 5200,
        bonusAmount: 800,
        sortOrder: 10,
        isActive: true,
      },
      update: {},
    });
    const teams = await this.prisma.team.findMany({
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
      take: 2,
    });
    for (const [index, team] of teams.entries()) {
      const name = `${team.name}绩效方案`;
      await this.prisma.performancePlan.upsert({
        where: { tenantId_name: { tenantId: currentTenantId(), name } },
        create: {
          name,
          description: `团队专属方案：${team.name}`,
          teamId: team.id,
          baseAmount: 5600 + index * 400,
          bonusAmount: 1000,
          sortOrder: 20 + index * 10,
          isActive: true,
        },
        update: {},
      });
    }

    const riskRules: Array<{
      name: string;
      sourceType: string;
      sourceConfig: string;
      operator: string;
      threshold: number;
      severity: string;
      messageTemplate: string;
      sortOrder: number;
    }> = [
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
      {
        name: '里程碑逾期风险',
        sourceType: 'project',
        sourceConfig: this.toJson({ metricKey: 'overdueMilestones' }),
        operator: 'gt',
        threshold: 0,
        severity: 'high',
        messageTemplate: '当前有 {value} 个里程碑已逾期，请及时跟进。',
        sortOrder: 40,
      },
      {
        name: '任务逾期风险',
        sourceType: 'project',
        sourceConfig: this.toJson({ metricKey: 'overdueTasks' }),
        operator: 'gt',
        threshold: 2,
        severity: 'medium',
        messageTemplate: '当前有 {value} 个任务已逾期，超过阈值 {threshold}。',
        sortOrder: 50,
      },
      {
        name: '交付验收未通过风险',
        sourceType: 'project',
        sourceConfig: this.toJson({ metricKey: 'failedAcceptances' }),
        operator: 'gt',
        threshold: 0,
        severity: 'high',
        messageTemplate: '本期有 {value} 次交付验收未通过，请跟进整改。',
        sortOrder: 60,
      },
    ];

    // 新 BI 数据集预警：优先选含「工单」的数据集及数值字段（满意度/处理时长）
    const dataset = await this.prisma.biTable.findFirst({
      where: { name: { contains: '工单' } },
      orderBy: { createdAt: 'asc' },
    }) || await this.prisma.biTable.findFirst({ orderBy: { createdAt: 'asc' } });
    if (dataset) {
      const fields = await this.prisma.biTableField.findMany({
        where: { tableId: dataset.id, dataType: 'number', isCalculated: false },
        orderBy: { sortOrder: 'asc' },
      });
      const field = fields.find((item) => /满意度|评分/.test(item.displayName)) || fields[0];
      if (field) {
        const isSatisfaction = /满意度|评分/.test(field.displayName);
        riskRules.push({
          name: `数据集指标预警 · ${field.displayName}`,
          sourceType: 'bi_field',
          sourceConfig: this.toJson({ tableId: dataset.id, fieldKey: field.name, aggregate: 'avg' }),
          operator: 'lt',
          threshold: isSatisfaction ? 4.6 : 0,
          severity: 'medium',
          messageTemplate: `数据集「${dataset.name}」的 ${field.displayName} 平均值为 {value}，低于预警阈值 {threshold}。`,
          sortOrder: 70,
        });
      }
    } else {
      const anyTable = await this.prisma.biTable.findFirst({ orderBy: { createdAt: 'asc' } });
      if (anyTable) {
        const field = await this.prisma.biTableField.findFirst({
          where: { tableId: anyTable.id },
          orderBy: { sortOrder: 'asc' },
        });
        if (field) {
          riskRules.push({
            name: `数据集指标预警 · ${field.displayName}`,
            sourceType: 'bi_field',
            sourceConfig: this.toJson({ tableId: anyTable.id, fieldKey: field.name, aggregate: 'avg' }),
            operator: 'lt',
            threshold: 0,
            severity: 'medium',
            messageTemplate: `数据集「${anyTable.name}」的 ${field.displayName} 平均值为 {value}，低于预警阈值 {threshold}。`,
            sortOrder: 70,
          });
        }
      }
    }

    for (const rule of riskRules) {
      await this.prisma.riskRule.upsert({
        where: { tenantId_name: { tenantId: currentTenantId(), name: rule.name } },
        create: rule,
        update: {},
      });
    }

    // 清空重建后：首次启动没有项目时生成一套完整演示数据（项目/里程碑/任务/成员/工时/验收/质检/绩效/风控）
    try {
      const projectCount = await this.prisma.serviceProject.count();
      if (projectCount === 0) await this.seedProjectDemoData();
    } catch (error) {
      this.logger.warn(`项目演示数据初始化失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** 项目全流程演示数据：仅在尚无项目时生成，便于直接体验各板块联动 */
  private async seedProjectDemoData() {
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null, status: 'active' },
      select: { id: true, username: true, firstName: true, lastName: true },
      orderBy: { createdAt: 'asc' },
      take: 10,
    });
    if (users.length < 1) return;
    const today = dayjs().startOf('day');
    const monthStart = today.startOf('month');
    const pick = (index: number) => users[index % users.length];
    const userNameOf = (user: { username: string; firstName: string | null; lastName: string | null }) => this.userName(user);

    // 1) 项目
    const projectSeeds = [
      {
        code: 'PRJ-001', name: '华辰集团智能服务平台升级项目', customerName: '华辰集团',
        status: 'active', stage: 'execution', budget: 1860000,
        start: today.subtract(78, 'day'), end: today.add(46, 'day'),
        description: '整合现有服务流程与知识库，搭建统一智能服务平台，完成系统集成与上线培训。',
        owner: pick(0),
      },
      {
        code: 'PRJ-002', name: '新零售会员运营外包项目', customerName: '悦享零售',
        status: 'active', stage: 'planning', budget: 960000,
        start: today.subtract(18, 'day'), end: today.add(124, 'day'),
        description: '承接会员运营与活动策划，组建驻场服务团队并按月考核交付质量。',
        owner: pick(1),
      },
      {
        code: 'PRJ-003', name: '政务热线智能化改造项目', customerName: '市政务服务中心',
        status: 'completed', stage: 'closure', budget: 2380000,
        start: today.subtract(196, 'day'), end: today.subtract(12, 'day'),
        description: '完成热线智能分流、工单闭环与数据看板建设，已通过终验并进入运维移交。',
        owner: pick(0),
      },
      {
        code: 'PRJ-004', name: '金融质检体系咨询项目', customerName: '恒信金融',
        status: 'on_hold', stage: 'acceptance', budget: 680000,
        start: today.subtract(112, 'day'), end: today.add(18, 'day'),
        description: '梳理质检标准与抽检机制，因客户侧组织调整暂时暂停现场调研。',
        owner: pick(2),
      },
    ];
    const projects: Array<{ id: string; code: string; owner: typeof users[number] }> = [];
    for (const seed of projectSeeds) {
      const project = await this.prisma.serviceProject.create({
        data: {
          code: seed.code,
          name: seed.name,
          customerName: seed.customerName,
          ownerId: seed.owner.id,
          status: seed.status,
          stage: seed.stage,
          budget: seed.budget,
          startDate: seed.start.toDate(),
          endDate: seed.end.toDate(),
          description: seed.description,
          coverageStartTime: '09:00',
          coverageEndTime: '18:00',
          coverageDays: '1,2,3,4,5',
          coverageMode: 'rest1',
          createdById: seed.owner.id,
        },
      });
      projects.push({ id: project.id, code: project.code, owner: seed.owner });
    }
    const projectIdByCode = new Map(projects.map((item) => [item.code, item.id]));

    // 2) 里程碑
    const milestoneIds: Record<string, string[]> = {};
    const addMs = async (
      code: string, name: string, start: dayjs.Dayjs, due: dayjs.Dayjs,
      progress: number, completed: boolean, completedAt?: dayjs.Dayjs,
    ) => {
      const projectId = projectIdByCode.get(code) as string;
      const list = milestoneIds[projectId] || (milestoneIds[projectId] = []);
      const row = await this.prisma.projectMilestone.create({
        data: {
          projectId,
          name,
          startDate: start.toDate(),
          dueDate: due.toDate(),
          progress: completed ? 100 : progress,
          completedAt: completed ? (completedAt || due.subtract(1, 'day')).toDate() : null,
          sortOrder: list.length * 10 + 10,
        },
      });
      list.push(row.id);
      return row;
    };

    await addMs('PRJ-001', '需求调研与蓝图设计', today.subtract(78, 'day'), today.subtract(22, 'day'), 100, true, today.subtract(24, 'day'));
    await addMs('PRJ-001', '系统开发与集成', today.subtract(20, 'day'), today.add(12, 'day'), 72, false);
    await addMs('PRJ-001', '试运行与培训', today.add(13, 'day'), today.add(28, 'day'), 0, false);
    await addMs('PRJ-001', '终验与交付', today.add(29, 'day'), today.add(44, 'day'), 0, false);

    await addMs('PRJ-002', '项目启动与范围确认', today.subtract(18, 'day'), today.subtract(6, 'day'), 100, true, today.subtract(8, 'day'));
    await addMs('PRJ-002', '运营方案设计', today.subtract(5, 'day'), today.add(10, 'day'), 45, false);
    await addMs('PRJ-002', '团队组建与培训', today.add(11, 'day'), today.add(30, 'day'), 0, false);
    await addMs('PRJ-002', '上线运行与复盘', today.add(31, 'day'), today.add(90, 'day'), 0, false);

    await addMs('PRJ-003', '蓝图设计与评审', today.subtract(196, 'day'), today.subtract(165, 'day'), 100, true);
    await addMs('PRJ-003', '系统改造与联调', today.subtract(164, 'day'), today.subtract(110, 'day'), 100, true, today.subtract(112, 'day'));
    await addMs('PRJ-003', '试运行与整改', today.subtract(109, 'day'), today.subtract(55, 'day'), 100, true);
    await addMs('PRJ-003', '终验与移交', today.subtract(54, 'day'), today.subtract(14, 'day'), 100, true, today.subtract(16, 'day'));

    await addMs('PRJ-004', '调研诊断与方案设计', today.subtract(112, 'day'), today.subtract(10, 'day'), 100, true, today.subtract(12, 'day'));
    await addMs('PRJ-004', '质检标准试运行', today.subtract(9, 'day'), today.subtract(5, 'day'), 60, false);
    await addMs('PRJ-004', '成果评审与验收', today.subtract(2, 'day'), today.add(18, 'day'), 0, false);

    // 3) 任务
    const taskIdsByProject: Record<string, string[]> = {};
    const addTask = async (
      code: string, milestoneIndex: number, title: string,
      status: 'todo' | 'in_progress' | 'review' | 'done',
      priority: 'low' | 'medium' | 'high' | 'urgent',
      assigneeIndex: number, startOffset: number, dueOffset: number,
      extra: { completedOffset?: number; estimatedHours?: number; description?: string } = {},
    ) => {
      const projectId = projectIdByCode.get(code) as string;
      const list = taskIdsByProject[projectId] || (taskIdsByProject[projectId] = []);
      const row = await this.prisma.projectTask.create({
        data: {
          projectId,
          milestoneId: milestoneIds[projectId]?.[milestoneIndex] || null,
          title,
          description: extra.description || null,
          assigneeId: pick(assigneeIndex).id,
          status,
          priority,
          startDate: today.add(startOffset, 'day').toDate(),
          dueDate: today.add(dueOffset, 'day').toDate(),
          completedAt: status === 'done' ? today.add(extra.completedOffset ?? dueOffset, 'day').toDate() : null,
          estimatedHours: extra.estimatedHours ?? 24,
          sortOrder: list.length * 10 + 10,
          createdById: pick(assigneeIndex).id,
        },
      });
      list.push(row.id);
      return row;
    };

    await addTask('PRJ-001', 0, '完成业务调研与访谈纪要', 'done', 'high', 0, -76, -52, { completedOffset: -54, estimatedHours: 24 });
    await addTask('PRJ-001', 0, '输出平台蓝图与技术方案', 'done', 'high', 1, -50, -26, { completedOffset: -27, estimatedHours: 32 });
    await addTask('PRJ-001', 1, '完成统一身份与工单系统集成', 'done', 'high', 1, -18, -8, { completedOffset: -9, estimatedHours: 80 });
    await addTask('PRJ-001', 1, '完成服务流程配置', 'done', 'medium', 2, -16, -1, { completedOffset: -2, estimatedHours: 40 });
    await addTask('PRJ-001', 1, '搭建知识库与智能问答原型', 'in_progress', 'high', 2, -12, 6, { estimatedHours: 48 });
    await addTask('PRJ-001', 1, '完成监控告警与日志接入', 'review', 'medium', 3, -8, 3, { estimatedHours: 16 });
    await addTask('PRJ-001', 2, '制定试运行与培训计划', 'todo', 'medium', 3, -2, 14, { estimatedHours: 12 });

    await addTask('PRJ-002', 0, '完成项目启动会与干系人确认', 'done', 'medium', 1, -18, -8, { completedOffset: -9, estimatedHours: 8 });
    await addTask('PRJ-002', 0, '明确会员运营范围与考核指标', 'done', 'medium', 2, -15, -7, { completedOffset: -7, estimatedHours: 12 });
    await addTask('PRJ-002', 1, '整理会员历史数据清洗规则', 'todo', 'low', 2, -8, -1, { estimatedHours: 16 });
    await addTask('PRJ-002', 1, '完成会员分层与权益方案设计', 'in_progress', 'high', 2, -6, 8, { estimatedHours: 40 });
    await addTask('PRJ-002', 2, '驻场团队招聘与排班', 'in_progress', 'high', 3, -10, 12, { estimatedHours: 24 });
    await addTask('PRJ-002', 2, '运营 SOP 与话术手册编写', 'todo', 'medium', 3, 0, 26, { estimatedHours: 32 });
    await addTask('PRJ-002', 3, '会员活动首期上线', 'todo', 'high', 1, 20, 55, { estimatedHours: 60 });

    await addTask('PRJ-003', 0, '完成蓝图设计与专家评审', 'done', 'high', 0, -196, -166, { completedOffset: -168, estimatedHours: 32 });
    await addTask('PRJ-003', 1, '完成热线智能分流改造', 'done', 'high', 1, -164, -112, { completedOffset: -114, estimatedHours: 120 });
    await addTask('PRJ-003', 1, '完成工单闭环与看板建设', 'done', 'medium', 2, -120, -64, { completedOffset: -66, estimatedHours: 96 });
    await addTask('PRJ-003', 2, '完成试运行问题整改', 'done', 'medium', 3, -108, -58, { completedOffset: -60, estimatedHours: 48 });
    await addTask('PRJ-003', 3, '完成终验材料与运维移交', 'done', 'medium', 0, -52, -16, { completedOffset: -18, estimatedHours: 24 });

    await addTask('PRJ-004', 0, '完成质检标准现状诊断', 'done', 'high', 2, -110, -72, { completedOffset: -74, estimatedHours: 36 });
    await addTask('PRJ-004', 1, '完成试点部门质检抽检', 'in_progress', 'high', 3, -60, -4, { estimatedHours: 40 });
    await addTask('PRJ-004', 1, '输出质检标准修订版', 'in_progress', 'medium', 2, -30, -2, { estimatedHours: 24 });
    await addTask('PRJ-004', 1, '补充质检标准试运行记录', 'done', 'low', 3, -12, -5, { completedOffset: -2, estimatedHours: 8 });
    await addTask('PRJ-004', 2, '组织成果评审会', 'todo', 'medium', 0, 0, 8, { estimatedHours: 8 });
    await addTask('PRJ-004', 2, '提交最终验收报告', 'todo', 'medium', 1, 6, 16, { estimatedHours: 12 });

    // 4) 项目成员
    const memberRoleSeeds: Array<[number, 'manager' | 'lead' | 'member' | 'qa' | 'stakeholder', number]> = [
      [0, 'manager', 100],
      [1, 'lead', 80],
      [2, 'member', 100],
      [3, 'qa', 60],
    ];
    for (const project of projects) {
      const ownerId = project.owner.id;
      const usedMemberIds = new Set<string>([ownerId]);
      await this.prisma.projectMember.create({
        data: { projectId: project.id, userId: ownerId, role: 'manager', allocation: 100 },
      });
      for (const [index, role, allocation] of memberRoleSeeds) {
        const user = pick(index);
        if (usedMemberIds.has(user.id)) continue;
        usedMemberIds.add(user.id);
        await this.prisma.projectMember.create({
          data: { projectId: project.id, userId: user.id, role, allocation },
        });
      }
    }

    // 5) 工时（当月，每人 4-6 条）
    const workDescriptions = ['需求梳理与方案评审', '系统开发与联调', '客户沟通与进度同步', '文档编写与培训准备', '测试验证与问题整改'];
    const workDates = [today.subtract(1, 'day'), today.subtract(3, 'day'), today.subtract(6, 'day'), today.subtract(9, 'day'), today.subtract(12, 'day')]
      .filter((item) => !item.isBefore(monthStart));
    for (let userIndex = 0; userIndex < Math.min(4, users.length); userIndex += 1) {
      const user = pick(userIndex);
      for (let dayIndex = 0; dayIndex < workDates.length; dayIndex += 1) {
        const project = projects[(userIndex + dayIndex) % projects.length];
        const projectTasks = taskIdsByProject[project.id] || [];
        await this.prisma.projectTimesheet.create({
          data: {
            projectId: project.id,
            taskId: projectTasks[(userIndex + dayIndex) % Math.max(1, projectTasks.length)] || null,
            userId: user.id,
            workDate: workDates[dayIndex].toDate(),
            minutes: dayIndex % 2 === 0 ? 450 : 390,
            description: workDescriptions[(userIndex + dayIndex) % workDescriptions.length],
            billable: true,
          },
        });
      }
    }

    // 6) 交付验收
    const acceptanceSeeds: Array<{
      code: string; milestoneIndex: number; title: string; result: 'passed' | 'conditional' | 'failed';
      score: number; acceptedOffset: number; acceptedByName: string; notes?: string;
    }> = [
      { code: 'PRJ-001', milestoneIndex: 0, title: '需求调研与蓝图评审', result: 'passed', score: 92, acceptedOffset: -22, acceptedByName: '华辰集团 信息部负责人' },
      { code: 'PRJ-002', milestoneIndex: 0, title: '项目启动与范围确认', result: 'passed', score: 90, acceptedOffset: -8, acceptedByName: '悦享零售 运营总监' },
      { code: 'PRJ-003', milestoneIndex: 2, title: '试运行阶段评审', result: 'passed', score: 88, acceptedOffset: -56, acceptedByName: '市政务服务中心 热线科' },
      { code: 'PRJ-003', milestoneIndex: 3, title: '热线智能化改造终验', result: 'passed', score: 96, acceptedOffset: -14, acceptedByName: '市政务服务中心 验收组' },
      { code: 'PRJ-004', milestoneIndex: 1, title: '质检标准试运行阶段验收', result: 'failed', score: 62, acceptedOffset: -5, acceptedByName: '恒信金融 质检部', notes: '质检标准未覆盖夜间时段，需补充后再验收。' },
    ];
    for (const seed of acceptanceSeeds) {
      const projectId = projectIdByCode.get(seed.code) as string;
      await this.prisma.projectAcceptance.create({
        data: {
          projectId,
          milestoneId: milestoneIds[projectId]?.[seed.milestoneIndex] || null,
          title: seed.title,
          acceptedByName: seed.acceptedByName,
          acceptedAt: today.add(seed.acceptedOffset, 'day').toDate(),
          result: seed.result,
          score: seed.score,
          notes: seed.notes || null,
          createdById: pick(0).id,
        },
      });
    }

    // 7) 质检记录（当月，关联项目）
    const template = await this.prisma.qualityInspectionTemplate.findFirst({ where: { name: '项目服务质量标准' } });
    if (template) {
      const criteria = this.parseJson<QualityCriterion[]>(template.criteria, []);
      const inspectionSeeds: Array<{ agentIndex: number; code: string; scores: Record<string, number>; ticketId: string; findings?: string; improvementAction?: string }> = [
        { agentIndex: 0, code: 'PRJ-001', scores: { service_attitude: 23, response_accuracy: 22, process_compliance: 18, resolution_quality: 18, record_quality: 9 }, ticketId: 'GD-2026-0101' },
        { agentIndex: 1, code: 'PRJ-001', scores: { service_attitude: 21, response_accuracy: 23, process_compliance: 17, resolution_quality: 17, record_quality: 8 }, ticketId: 'GD-2026-0102' },
        { agentIndex: 2, code: 'PRJ-002', scores: { service_attitude: 22, response_accuracy: 21, process_compliance: 18, resolution_quality: 16, record_quality: 9 }, ticketId: 'GD-2026-0103', findings: '工单记录缺少客户确认时间', improvementAction: '补充工单闭环确认字段并复核' },
        { agentIndex: 3, code: 'PRJ-002', scores: { service_attitude: 20, response_accuracy: 20, process_compliance: 17, resolution_quality: 17, record_quality: 8 }, ticketId: 'GD-2026-0104' },
        { agentIndex: 2, code: 'PRJ-004', scores: { service_attitude: 19, response_accuracy: 18, process_compliance: 15, resolution_quality: 14, record_quality: 6 }, ticketId: 'GD-2026-0105', findings: '答复口径与最新标准不一致', improvementAction: '组织专题培训并安排二次抽检' },
        { agentIndex: 0, code: 'PRJ-001', scores: { service_attitude: 24, response_accuracy: 23, process_compliance: 19, resolution_quality: 18, record_quality: 10 }, ticketId: 'GD-2026-0106' },
      ];
      for (let index = 0; index < inspectionSeeds.length; index += 1) {
        const seed = inspectionSeeds[index];
        const agent = pick(seed.agentIndex);
        const inspectedAt = today.subtract(index * 2 + 1, 'day');
        if (inspectedAt.isBefore(monthStart)) continue;
        const calculated = this.calculateQualityScore(criteria, seed.scores);
        await this.prisma.qualityInspection.create({
          data: {
            templateId: template.id,
            agentId: agent.id,
            inspectorId: pick(1).id,
            ticketId: seed.ticketId,
            projectId: projectIdByCode.get(seed.code) || null,
            period: inspectedAt.format('YYYY-MM'),
            inspectedAt: inspectedAt.hour(10).toDate(),
            scores: this.toJson(calculated.scores),
            totalScore: calculated.totalScore,
            passed: calculated.totalScore >= template.passingScore,
            status: 'completed',
            findings: seed.findings || null,
            improvementAction: seed.improvementAction || null,
          },
        });
      }
    }

    // 8) 合同（同时为项目与合同板块提供演示数据）
    const contractSeeds = [
      { code: 'PRJ-001', no: 'HT-2026-001', title: '华辰集团智能服务平台升级合同', amount: 1860000, status: 'active', signedOffset: -82, startOffset: -80, endOffset: 48, noticeDays: 30 },
      { code: 'PRJ-002', no: 'HT-2026-002', title: '新零售会员运营外包服务合同', amount: 960000, status: 'active', signedOffset: -22, startOffset: -20, endOffset: 126, noticeDays: 30 },
      { code: 'PRJ-003', no: 'HT-2025-018', title: '政务热线智能化改造合同', amount: 2380000, status: 'active', signedOffset: -200, startOffset: -198, endOffset: 12, noticeDays: 45 },
      { code: 'PRJ-004', no: 'HT-2026-004', title: '金融质检体系咨询服务合同', amount: 680000, status: 'active', signedOffset: -116, startOffset: -114, endOffset: 20, noticeDays: 15 },
    ];
    for (const seed of contractSeeds) {
      const projectId = projectIdByCode.get(seed.code) as string;
      const project = projectSeeds.find((item) => item.code === seed.code);
      await this.prisma.serviceContract.create({
        data: {
          projectId,
          contractNo: seed.no,
          title: seed.title,
          customerName: project?.customerName || '',
          amount: seed.amount,
          status: seed.status,
          signedAt: today.add(seed.signedOffset, 'day').toDate(),
          startDate: today.add(seed.startOffset, 'day').toDate(),
          endDate: today.add(seed.endOffset, 'day').toDate(),
          renewalNoticeDays: seed.noticeDays,
          notes: '演示数据：合同到期日期与提前提醒天数会自动进入风险待办。',
          createdById: pick(0).id,
        },
      });
    }

    // 9) 绩效计算（含项目指标）与风控检查
    try {
      await this.generateSettlements(
        { period: today.format('YYYY-MM'), useTeamPlans: true },
        { id: pick(0).id } as AuthenticatedUser,
      );
    } catch (error) {
      this.logger.warn(`演示绩效结算生成失败（可在绩效结算页面手动计算）: ${error instanceof Error ? error.message : String(error)}`);
    }

    // 10) 内嵌新 BI 看板默认绑定（仅首次）
    try {
      const existingBoardSetting = await this.prisma.setting.findFirst({ where: { key: 'customerOperations.boards' } });
      if (!existingBoardSetting) {
        const boards = await this.prisma.biBoard.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
        const findBoard = (keyword: string) => boards.find((item) => item.name.includes(keyword))?.id ?? null;
        const bindings = {
          workbench: findBoard('年度经营分析') || boards[0]?.id || null,
          projects: null,
          quality: findBoard('服务质量') || null,
          performance: null,
          risk: null,
        };
        await this.prisma.setting.create({
          data: { key: 'customerOperations.boards', value: this.toJson(bindings), type: 'json' },
        });
      }
    } catch (error) {
      this.logger.warn(`内嵌看板默认绑定写入失败: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      await this.evaluateRiskRules({ period: today.format('YYYY-MM') });
    } catch (error) {
      this.logger.warn(`演示风控检查失败（可在数据风控页面手动执行）: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.logger.log(`项目演示数据已生成：${projects.length} 个项目、${userNameOf(users[0])} 等 ${users.length} 位成员参与`);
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
        ...(query.projectId ? { projectId: query.projectId } : {}),
      },
      include: { template: true, project: { select: { id: true, code: true, name: true } } },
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
      projectName: row.project?.name || '',
      projectCode: row.project?.code || '',
    }));
  }

  async createQualityInspection(dto: CreateQualityInspectionDto, user: AuthenticatedUser) {
    const template = await this.requireQualityTemplate(dto.templateId);
    const agent = await this.prisma.user.findUnique({ where: { id: dto.agentId } });
    if (!agent) throw new BadRequestException('被考核成员不存在');
    const projectId = dto.projectId?.trim() || null;
    const taskId = dto.taskId?.trim() || null;
    if (projectId) await this.requireProject(projectId);
    if (taskId) {
      const task = await this.prisma.projectTask.findUnique({ where: { id: taskId }, select: { projectId: true } });
      if (!task) throw new BadRequestException('关联任务不存在');
      if (projectId && task.projectId !== projectId) throw new BadRequestException('任务不属于所选项目');
    }
    const criteria = this.parseJson<QualityCriterion[]>(template.criteria, []);
    const calculated = this.calculateQualityScore(criteria, dto.scores);
    const inspectedAt = dto.inspectedAt ? new Date(dto.inspectedAt) : new Date();
    const row = await this.prisma.qualityInspection.create({
      data: {
        templateId: dto.templateId,
        agentId: dto.agentId,
        inspectorId: user.id,
        ticketId: dto.ticketId?.trim() || null,
        projectId,
        taskId,
        period: dto.period || dayjs(inspectedAt).format('YYYY-MM'),
        inspectedAt,
        scores: this.toJson(calculated.scores),
        totalScore: calculated.totalScore,
        passed: calculated.totalScore >= template.passingScore,
        status: dto.status ?? 'completed',
        findings: dto.findings?.trim() || null,
        improvementAction: dto.improvementAction?.trim() || null,
      },
      include: { template: true, project: { select: { id: true, code: true, name: true } } },
    });
    return {
      ...row,
      scores: calculated.scores,
      template: this.formatQualityTemplate(row.template),
      agentName: this.userName(agent),
      inspectorName: user.username,
      projectName: row.project?.name || '',
      projectCode: row.project?.code || '',
    };
  }

  async updateQualityInspection(id: string, dto: UpdateQualityInspectionDto) {
    const current = await this.prisma.qualityInspection.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('质检记录不存在');
    const template = await this.requireQualityTemplate(dto.templateId ?? current.templateId);
    const criteria = this.parseJson<QualityCriterion[]>(template.criteria, []);
    const currentScores = this.parseJson<Record<string, number>>(current.scores, {});
    const calculated = this.calculateQualityScore(criteria, dto.scores ?? currentScores);
    const nextProjectId = dto.projectId !== undefined ? dto.projectId?.trim() || null : current.projectId;
    if (dto.projectId) await this.requireProject(dto.projectId);
    const nextTaskId = dto.taskId !== undefined ? dto.taskId?.trim() || null : current.taskId;
    if (dto.taskId) {
      const task = await this.prisma.projectTask.findUnique({ where: { id: dto.taskId }, select: { projectId: true } });
      if (!task) throw new BadRequestException('关联任务不存在');
      if (nextProjectId && task.projectId !== nextProjectId) throw new BadRequestException('任务不属于所选项目');
    }
    return this.prisma.qualityInspection.update({
      where: { id },
      data: {
        ...(dto.templateId !== undefined ? { templateId: dto.templateId } : {}),
        ...(dto.agentId !== undefined ? { agentId: dto.agentId } : {}),
        ...(dto.ticketId !== undefined ? { ticketId: dto.ticketId?.trim() || null } : {}),
        ...(dto.projectId !== undefined ? { projectId: nextProjectId } : {}),
        ...(dto.taskId !== undefined ? { taskId: nextTaskId } : {}),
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
        include: { template: true, project: { select: { code: true, name: true } } },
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
      { header: '成员', key: 'agentName', width: 14 },
      { header: '关联项目', key: 'projectName', width: 24 },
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
        projectName: row.project ? `${row.project.code} ${row.project.name}` : '',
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

    // Sheet 3: 成员排名
    const agentSheet = workbook.addWorksheet('成员排名');
    agentSheet.columns = [
      { header: '排名', key: 'rank', width: 8 },
      { header: '成员', key: 'agentName', width: 16 },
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
      filename: `项目质检考核-${period}.xlsx`,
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
    const ticketEntity = await this.prisma.entityDef.findFirst({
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

  private async loadUserInfo(ids: Array<string | null | undefined>) {
    const unique = Array.from(new Set(ids.filter(Boolean) as string[]));
    if (!unique.length) return new Map<string, { id: string; name: string; username: string }>();
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, username: true, firstName: true, lastName: true },
    });
    return new Map(users.map((user) => [user.id, { id: user.id, name: this.userName(user), username: user.username }]));
  }

  private milestoneStatus(
    milestone: { completedAt?: Date | string | null; dueDate?: Date | string | null; startDate?: Date | string | null; progress?: number | null },
    today = dayjs().startOf('day'),
  ): 'completed' | 'overdue' | 'in_progress' | 'pending' {
    if (milestone.completedAt) return 'completed';
    if (milestone.dueDate && dayjs(milestone.dueDate).isBefore(today)) return 'overdue';
    if ((Number(milestone.progress) || 0) > 0 || (milestone.startDate && !dayjs(milestone.startDate).isAfter(today))) return 'in_progress';
    return 'pending';
  }

  private computeProjectStats(
    project: any,
    sources: { milestones: any[]; tasks: any[]; members: any[]; timesheets: any[]; acceptances: any[] },
    today = dayjs().startOf('day'),
  ) {
    const milestones = sources.milestones || [];
    const tasks = sources.tasks || [];
    const members = sources.members || [];
    const timesheets = sources.timesheets || [];
    const acceptances = sources.acceptances || [];
    const msCompleted = milestones.filter((item) => Boolean(item.completedAt)).length;
    const msOverdue = milestones.filter((item) => !item.completedAt && item.dueDate && dayjs(item.dueDate).isBefore(today)).length;
    const taskDone = tasks.filter((item) => item.status === 'done').length;
    const taskOverdue = tasks.filter((item) => item.status !== 'done' && item.dueDate && dayjs(item.dueDate).isBefore(today)).length;
    const taskDueSoon = tasks.filter(
      (item) => item.status !== 'done' && item.dueDate && !dayjs(item.dueDate).isBefore(today) && dayjs(item.dueDate).diff(today, 'day') <= 3,
    ).length;
    const stageProgress: Record<string, number> = { initiation: 10, planning: 25, execution: 55, acceptance: 85, closure: 100 };
    let progress = 0;
    if (milestones.length) {
      progress = Math.round(
        milestones.reduce((sum, item) => sum + (item.completedAt ? 100 : Math.max(0, Math.min(100, Number(item.progress) || 0))), 0) / milestones.length,
      );
    } else if (tasks.length) {
      progress = Math.round((taskDone / tasks.length) * 100);
    } else {
      progress = stageProgress[project.stage] ?? 0;
    }
    if (project.status === 'completed') progress = 100;
    const sortedAcceptances = [...acceptances].sort(
      (a, b) => new Date(b.acceptedAt || b.createdAt || 0).getTime() - new Date(a.acceptedAt || a.createdAt || 0).getTime(),
    );
    const latestAcceptance = sortedAcceptances[0] || null;
    const nextMilestone = milestones
      .filter((item) => !item.completedAt)
      .sort((a, b) => new Date(a.dueDate || '2999-12-31').getTime() - new Date(b.dueDate || '2999-12-31').getTime())[0] || null;
    const monthKey = today.format('YYYY-MM');
    const loggedMinutes = timesheets.reduce((sum, item) => sum + (Number(item.minutes) || 0), 0);
    const monthLoggedMinutes = timesheets
      .filter((item) => dayjs(item.workDate).format('YYYY-MM') === monthKey)
      .reduce((sum, item) => sum + (Number(item.minutes) || 0), 0);
    let health: 'healthy' | 'watch' | 'at_risk' | 'done' = 'healthy';
    const endDays = project.endDate ? dayjs(project.endDate).startOf('day').diff(today, 'day') : null;
    if (project.status === 'completed' || project.stage === 'closure') health = 'done';
    else if (msOverdue > 0 || taskOverdue >= 3 || latestAcceptance?.result === 'failed') health = 'at_risk';
    else if (taskOverdue > 0 || project.status === 'on_hold' || (endDays !== null && endDays >= 0 && endDays <= 7)) health = 'watch';
    return {
      progress: Math.max(0, Math.min(100, progress)),
      health,
      milestoneTotal: milestones.length,
      milestoneCompleted: msCompleted,
      milestoneOverdue: msOverdue,
      taskTotal: tasks.length,
      taskDone,
      taskDueSoon,
      taskOverdue,
      memberCount: members.length,
      timesheetCount: timesheets.length,
      loggedMinutes,
      monthLoggedMinutes,
      acceptanceCount: acceptances.length,
      acceptanceFailed: acceptances.filter((item) => item.result === 'failed').length,
      latestAcceptance: latestAcceptance
        ? { id: latestAcceptance.id, title: latestAcceptance.title, result: latestAcceptance.result, score: latestAcceptance.score, acceptedAt: latestAcceptance.acceptedAt }
        : null,
      nextMilestone: nextMilestone
        ? { id: nextMilestone.id, name: nextMilestone.name, dueDate: nextMilestone.dueDate, progress: nextMilestone.progress, completedAt: nextMilestone.completedAt, status: this.milestoneStatus(nextMilestone, today) }
        : null,
    };
  }

  private async loadProjectRelationSources(projectIds?: string[]) {
    const where = projectIds ? { projectId: { in: projectIds } } : {};
    const [milestones, tasks, members, timesheets, acceptances] = await Promise.all([
      this.prisma.projectMilestone.findMany({
        where,
        select: { id: true, projectId: true, name: true, dueDate: true, startDate: true, progress: true, completedAt: true },
        orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }],
      }),
      this.prisma.projectTask.findMany({ where, select: { id: true, projectId: true, status: true, dueDate: true, completedAt: true, assigneeId: true, title: true, priority: true, milestoneId: true } }),
      this.prisma.projectMember.findMany({ where, select: { id: true, projectId: true, userId: true, role: true, allocation: true } }),
      this.prisma.projectTimesheet.findMany({ where, select: { projectId: true, minutes: true, workDate: true, userId: true, billable: true } }),
      this.prisma.projectAcceptance.findMany({ where, select: { id: true, projectId: true, title: true, result: true, score: true, acceptedAt: true, createdAt: true } }),
    ]);
    return { milestones, tasks, members, timesheets, acceptances };
  }

  private groupByProject<T extends { projectId: string }>(rows: T[]) {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const list = map.get(row.projectId) || [];
      list.push(row);
      map.set(row.projectId, list);
    }
    return map;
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
    const sources = rows.length
      ? await this.loadProjectRelationSources(rows.map((row) => row.id))
      : { milestones: [] as any[], tasks: [] as any[], members: [] as any[], timesheets: [] as any[], acceptances: [] as any[] };
    const byMilestones = this.groupByProject(sources.milestones);
    const byTasks = this.groupByProject(sources.tasks);
    const byMembers = this.groupByProject(sources.members);
    const byTimesheets = this.groupByProject(sources.timesheets);
    const byAcceptances = this.groupByProject(sources.acceptances);
    const today = dayjs().startOf('day');
    return rows.map((row) => ({
      ...row,
      ownerName: row.ownerId ? names.get(row.ownerId) || row.ownerId : '',
      contractAmount: this.round(row.contracts.reduce((sum, contract) => sum + contract.amount, 0)),
      ...this.computeProjectStats(
        row,
        {
          milestones: byMilestones.get(row.id) || [],
          tasks: byTasks.get(row.id) || [],
          members: byMembers.get(row.id) || [],
          timesheets: byTimesheets.get(row.id) || [],
          acceptances: byAcceptances.get(row.id) || [],
        },
        today,
      ),
    }));
  }

  // 每日覆盖服务时间：开始与结束必须同时填写；休息日无需指定（六休一/五休二由排班轮休）
  private validateCoverage(coverage: {
    coverageStartTime?: string; coverageEndTime?: string; coverageDays?: string;
    coverageMode?: string;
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
          stage: dto.stage ?? 'initiation',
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
      if (dto.ownerId) {
        await tx.projectMember.create({
          data: { projectId: project.id, userId: dto.ownerId, role: 'manager', allocation: 100 },
        });
      }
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
          ...(dto.stage !== undefined ? { stage: dto.stage } : {}),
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

  // ---------- 项目工作台 ----------
  async getWorkspaceOverview(query: WorkspaceQueryDto, user: AuthenticatedUser) {
    const period = query?.period || dayjs().format('YYYY-MM');
    const start = dayjs(`${period}-01`).startOf('month');
    const end = start.endOf('month');
    const today = dayjs().startOf('day');
    const [projects, sources, monthTimesheets, riskEvents, quality] = await Promise.all([
      this.prisma.serviceProject.findMany({
        select: { id: true, code: true, name: true, status: true, stage: true, ownerId: true, startDate: true, endDate: true, budget: true, customerName: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }],
      }),
      this.loadProjectRelationSources(),
      this.prisma.projectTimesheet.findMany({
        where: { workDate: { gte: start.toDate(), lte: end.toDate() } },
        select: { projectId: true, userId: true, minutes: true, billable: true },
      }),
      this.prisma.riskEvent.findMany({ where: { status: { not: 'resolved' } }, select: { id: true, severity: true, status: true } }),
      this.qualitySummary(period),
    ]);
    const byMilestones = this.groupByProject(sources.milestones);
    const byTasks = this.groupByProject(sources.tasks);
    const byMembers = this.groupByProject(sources.members);
    const byTimesheets = this.groupByProject(sources.timesheets);
    const byAcceptances = this.groupByProject(sources.acceptances);
    const ownerInfo = await this.loadUserInfo(projects.map((project) => project.ownerId));
    const projectStats = projects.map((project) => ({
      ...project,
      ownerName: project.ownerId ? ownerInfo.get(project.ownerId)?.name || '' : '',
      ...this.computeProjectStats(
        project,
        {
          milestones: byMilestones.get(project.id) || [],
          tasks: byTasks.get(project.id) || [],
          members: byMembers.get(project.id) || [],
          timesheets: byTimesheets.get(project.id) || [],
          acceptances: byAcceptances.get(project.id) || [],
        },
        today,
      ),
    }));
    const healthCounts = { healthy: 0, watch: 0, at_risk: 0, done: 0 };
    for (const project of projectStats) healthCounts[project.health] += 1;

    let msTotal = 0;
    let msCompleted = 0;
    let msOverdue = 0;
    let msDueSoon = 0;
    for (const item of sources.milestones) {
      msTotal += 1;
      if (item.completedAt) msCompleted += 1;
      else if (item.dueDate && dayjs(item.dueDate).isBefore(today)) msOverdue += 1;
      else if (item.dueDate && dayjs(item.dueDate).diff(today, 'day') <= 7) msDueSoon += 1;
    }
    let taskTotal = 0;
    let taskDone = 0;
    let taskTodo = 0;
    let taskInProgress = 0;
    let taskReview = 0;
    let taskOverdue = 0;
    let taskDueSoon = 0;
    for (const item of sources.tasks) {
      taskTotal += 1;
      if (item.status === 'done') taskDone += 1;
      else {
        if (item.dueDate && dayjs(item.dueDate).isBefore(today)) taskOverdue += 1;
        else if (item.dueDate && dayjs(item.dueDate).diff(today, 'day') <= 7) taskDueSoon += 1;
      }
      if (item.status === 'todo') taskTodo += 1;
      else if (item.status === 'in_progress') taskInProgress += 1;
      else if (item.status === 'review') taskReview += 1;
    }
    const acceptanceStats = {
      total: sources.acceptances.length,
      passed: sources.acceptances.filter((item) => item.result === 'passed').length,
      conditional: sources.acceptances.filter((item) => item.result === 'conditional').length,
      failed: sources.acceptances.filter((item) => item.result === 'failed').length,
    };
    const monthMinutes = monthTimesheets.reduce((sum, item) => sum + item.minutes, 0);
    const billableMinutes = monthTimesheets.filter((item) => item.billable).reduce((sum, item) => sum + item.minutes, 0);
    const projectNameMap = new Map(projectStats.map((project) => [project.id, { name: project.name, code: project.code }]));

    const myTasksRaw = await this.prisma.projectTask.findMany({
      where: { assigneeId: user.id, status: { not: 'done' } },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      take: 8,
    });
    const myTasks = myTasksRaw.map((task) => ({
      ...task,
      projectName: projectNameMap.get(task.projectId)?.name || '',
      projectCode: projectNameMap.get(task.projectId)?.code || '',
      overdue: Boolean(task.dueDate) && dayjs(task.dueDate).isBefore(today),
    }));

    const upcomingMilestones = sources.milestones
      .filter((item) => !item.completedAt && item.dueDate)
      .sort((a, b) => new Date(a.dueDate as Date).getTime() - new Date(b.dueDate as Date).getTime())
      .slice(0, 8)
      .map((item) => ({
        id: item.id,
        projectId: item.projectId,
        projectName: projectNameMap.get(item.projectId)?.name || '',
        projectCode: projectNameMap.get(item.projectId)?.code || '',
        name: item.name,
        dueDate: item.dueDate,
        progress: item.progress,
        status: this.milestoneStatus(item, today),
      }));

    const activeProjects = projectStats
      .filter((project) => project.status !== 'completed')
      .sort((a, b) => {
        const weight = (health: string) => (health === 'at_risk' ? 3 : health === 'watch' ? 2 : 1);
        return weight(b.health) - weight(a.health) || b.progress - a.progress;
      })
      .slice(0, 6);

    return {
      period,
      generatedAt: new Date().toISOString(),
      projects: {
        total: projectStats.length,
        active: projects.filter((project) => project.status === 'active').length,
        planning: projects.filter((project) => project.status === 'planning').length,
        onHold: projects.filter((project) => project.status === 'on_hold').length,
        completed: projects.filter((project) => project.status === 'completed').length,
        budget: this.round(projects.reduce((sum, project) => sum + project.budget, 0)),
        health: healthCounts,
      },
      milestones: {
        total: msTotal,
        completed: msCompleted,
        overdue: msOverdue,
        dueSoon: msDueSoon,
        completionRate: msTotal ? this.round((msCompleted / msTotal) * 100, 1) : 0,
      },
      tasks: {
        total: taskTotal,
        todo: taskTodo,
        inProgress: taskInProgress,
        review: taskReview,
        done: taskDone,
        overdue: taskOverdue,
        dueSoon: taskDueSoon,
        completionRate: taskTotal ? this.round((taskDone / taskTotal) * 100, 1) : 0,
      },
      timesheet: {
        minutes: monthMinutes,
        billableMinutes,
        hours: this.round(monthMinutes / 60, 1),
        members: new Set(monthTimesheets.map((item) => item.userId)).size,
        entries: monthTimesheets.length,
      },
      acceptances: {
        ...acceptanceStats,
        passRate: acceptanceStats.total ? this.round((acceptanceStats.passed / acceptanceStats.total) * 100, 1) : 0,
      },
      quality: { total: quality.total, passRate: quality.passRate, avgScore: quality.avgScore },
      risks: {
        pending: riskEvents.length,
        critical: riskEvents.filter((item) => item.severity === 'critical').length,
        high: riskEvents.filter((item) => item.severity === 'high').length,
        processing: riskEvents.filter((item) => item.status === 'acknowledged').length,
      },
      myTasks,
      upcomingMilestones,
      projectHealth: activeProjects,
    };
  }

  // ---------- 内嵌新 BI 看板绑定 ----------
  private static readonly BOARD_SECTIONS = ['workbench', 'projects', 'quality', 'performance', 'risk'] as const;

  private async readBoardBindings(): Promise<Record<string, string | null>> {
    const row = await this.prisma.setting.findFirst({ where: { key: 'customerOperations.boards' } });
    const saved = row ? this.parseJson<Record<string, unknown>>(row.value, {}) : {};
    const result: Record<string, string | null> = {};
    for (const section of CustomerOperationsService.BOARD_SECTIONS) {
      result[section] = typeof saved[section] === 'string' && saved[section] ? String(saved[section]) : null;
    }
    return result;
  }

  async getWorkspaceBoards() {
    return this.readBoardBindings();
  }

  async updateWorkspaceBoards(input: Record<string, unknown>) {
    const next = await this.readBoardBindings();
    for (const section of CustomerOperationsService.BOARD_SECTIONS) {
      if (!(section in input)) continue;
      const value = input[section];
      if (value === null || value === '') {
        next[section] = null;
      } else if (typeof value === 'string') {
        const board = await this.prisma.biBoard.findUnique({ where: { id: value }, select: { id: true } });
        if (!board) throw new BadRequestException('所选 BI 看板不存在');
        next[section] = value;
      }
    }
    const existing = await this.prisma.setting.findFirst({ where: { key: 'customerOperations.boards' } });
    if (existing) {
      await this.prisma.setting.update({ where: { id: existing.id }, data: { value: this.toJson(next), type: 'json' } });
    } else {
      await this.prisma.setting.create({ data: { key: 'customerOperations.boards', value: this.toJson(next), type: 'json' } });
    }
    return next;
  }

  // ---------- 项目详情 ----------
  async getProjectDetail(id: string) {
    const project = await this.prisma.serviceProject.findUnique({
      where: { id },
      include: {
        contracts: { orderBy: { endDate: 'asc' } },
        milestones: { orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }] },
        tasks: { orderBy: [{ status: 'asc' }, { sortOrder: 'asc' }, { dueDate: 'asc' }] },
        members: { orderBy: [{ createdAt: 'asc' }] },
        timesheets: { orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }], take: 400 },
        acceptances: { orderBy: [{ acceptedAt: 'desc' }, { createdAt: 'desc' }] },
        qualityInspections: {
          orderBy: { inspectedAt: 'desc' },
          take: 30,
          include: { template: { select: { id: true, name: true } } },
        },
      },
    });
    if (!project) throw new NotFoundException('项目不存在');
    const today = dayjs().startOf('day');
    const taskTitle = new Map(project.tasks.map((task) => [task.id, task.title]));
    const milestoneTitle = new Map(project.milestones.map((item) => [item.id, item.name]));
    const userInfo = await this.loadUserInfo([
      project.ownerId,
      ...project.members.map((item) => item.userId),
      ...project.tasks.map((item) => item.assigneeId),
      ...project.timesheets.map((item) => item.userId),
      ...project.qualityInspections.map((item) => item.agentId),
    ]);
    const stats = this.computeProjectStats(project, project, today);
    const milestones = project.milestones.map((item) => ({
      ...item,
      status: this.milestoneStatus(item, today),
    }));
    const tasks = project.tasks.map((item) => ({
      ...item,
      assigneeName: item.assigneeId ? userInfo.get(item.assigneeId)?.name || item.assigneeId : '',
      milestoneName: item.milestoneId ? milestoneTitle.get(item.milestoneId) || '' : '',
      overdue: item.status !== 'done' && Boolean(item.dueDate) && dayjs(item.dueDate).isBefore(today),
    }));
    const members = project.members.map((item) => ({
      ...item,
      userName: userInfo.get(item.userId)?.name || item.userId,
      username: userInfo.get(item.userId)?.username || '',
    }));
    const timesheets = project.timesheets.map((item) => ({
      ...item,
      userName: userInfo.get(item.userId)?.name || item.userId,
      taskTitle: item.taskId ? taskTitle.get(item.taskId) || '' : '',
    }));
    const acceptances = project.acceptances.map((item) => ({
      ...item,
      milestoneName: item.milestoneId ? milestoneTitle.get(item.milestoneId) || '' : '',
    }));
    const qualityInspections = project.qualityInspections.map((item) => ({
      ...item,
      agentName: userInfo.get(item.agentId)?.name || item.agentId,
      templateName: item.template?.name || '',
    }));
    return {
      ...project,
      ownerName: project.ownerId ? userInfo.get(project.ownerId)?.name || '' : '',
      contractAmount: this.round(project.contracts.reduce((sum, contract) => sum + contract.amount, 0)),
      ...stats,
      milestones,
      tasks,
      members,
      timesheets,
      acceptances,
      qualityInspections,
    };
  }

  // ---------- 里程碑 ----------
  async createMilestone(projectId: string, dto: CreateMilestoneDto) {
    await this.requireProject(projectId);
    const startDate = dto.startDate ? new Date(dto.startDate) : null;
    const dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
      throw new BadRequestException('里程碑截止日期不能早于开始日期');
    }
    const progress = Math.max(0, Math.min(100, Math.round(dto.progress ?? 0)));
    const count = await this.prisma.projectMilestone.count({ where: { projectId } });
    const row = await this.prisma.projectMilestone.create({
      data: {
        projectId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        startDate,
        dueDate,
        progress,
        completedAt: progress >= 100 ? new Date() : null,
        sortOrder: dto.sortOrder ?? count * 10 + 10,
      },
    });
    return { ...row, status: this.milestoneStatus(row) };
  }

  async updateMilestone(id: string, dto: UpdateMilestoneDto) {
    const current = await this.prisma.projectMilestone.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('里程碑不存在');
    const startDate = dto.startDate !== undefined ? (dto.startDate ? new Date(dto.startDate) : null) : current.startDate;
    const dueDate = dto.dueDate !== undefined ? (dto.dueDate ? new Date(dto.dueDate) : null) : current.dueDate;
    if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
      throw new BadRequestException('里程碑截止日期不能早于开始日期');
    }
    const progress = dto.progress !== undefined ? Math.max(0, Math.min(100, Math.round(dto.progress))) : current.progress;
    let completedAt: Date | null | undefined = undefined;
    if (dto.progress !== undefined) {
      if (progress >= 100 && !current.completedAt) completedAt = new Date();
      else if (progress < 100) completedAt = null;
    }
    const row = await this.prisma.projectMilestone.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.startDate !== undefined ? { startDate } : {}),
        ...(dto.dueDate !== undefined ? { dueDate } : {}),
        ...(dto.progress !== undefined ? { progress } : {}),
        ...(completedAt !== undefined ? { completedAt } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    return { ...row, status: this.milestoneStatus(row) };
  }

  async deleteMilestone(id: string) {
    const current = await this.prisma.projectMilestone.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('里程碑不存在');
    return this.prisma.projectMilestone.delete({ where: { id } });
  }

  // ---------- 任务 ----------
  private async validateTaskRefs(projectId: string, milestoneId?: string | null, assigneeId?: string | null) {
    if (milestoneId) {
      const milestone = await this.prisma.projectMilestone.findUnique({ where: { id: milestoneId }, select: { projectId: true } });
      if (!milestone || milestone.projectId !== projectId) throw new BadRequestException('里程碑不属于当前项目');
    }
    if (assigneeId) {
      const assignee = await this.prisma.user.findUnique({ where: { id: assigneeId }, select: { id: true } });
      if (!assignee) throw new BadRequestException('任务负责人不存在');
    }
  }

  async createTask(projectId: string, dto: CreateTaskDto) {
    await this.requireProject(projectId);
    const milestoneId = dto.milestoneId?.trim() || null;
    const assigneeId = dto.assigneeId?.trim() || null;
    await this.validateTaskRefs(projectId, milestoneId, assigneeId);
    const startDate = dto.startDate ? new Date(dto.startDate) : null;
    const dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
      throw new BadRequestException('任务截止日期不能早于开始日期');
    }
    const status = dto.status ?? 'todo';
    const count = await this.prisma.projectTask.count({ where: { projectId } });
    return this.prisma.projectTask.create({
      data: {
        projectId,
        milestoneId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        assigneeId,
        status,
        priority: dto.priority ?? 'medium',
        startDate,
        dueDate,
        completedAt: status === 'done' ? new Date() : null,
        estimatedHours: dto.estimatedHours ?? null,
        sortOrder: dto.sortOrder ?? count * 10 + 10,
      },
    });
  }

  async updateTask(id: string, dto: UpdateTaskDto) {
    const current = await this.prisma.projectTask.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('任务不存在');
    const milestoneId = dto.milestoneId !== undefined ? dto.milestoneId?.trim() || null : current.milestoneId;
    const assigneeId = dto.assigneeId !== undefined ? dto.assigneeId?.trim() || null : current.assigneeId;
    if (dto.milestoneId !== undefined || dto.assigneeId !== undefined) {
      await this.validateTaskRefs(current.projectId, milestoneId, assigneeId);
    }
    const startDate = dto.startDate !== undefined ? (dto.startDate ? new Date(dto.startDate) : null) : current.startDate;
    const dueDate = dto.dueDate !== undefined ? (dto.dueDate ? new Date(dto.dueDate) : null) : current.dueDate;
    if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
      throw new BadRequestException('任务截止日期不能早于开始日期');
    }
    let completedAt: Date | null | undefined = undefined;
    if (dto.status !== undefined) {
      if (dto.status === 'done' && current.status !== 'done') completedAt = new Date();
      else if (dto.status !== 'done') completedAt = null;
    }
    return this.prisma.projectTask.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.milestoneId !== undefined ? { milestoneId } : {}),
        ...(dto.assigneeId !== undefined ? { assigneeId } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.startDate !== undefined ? { startDate } : {}),
        ...(dto.dueDate !== undefined ? { dueDate } : {}),
        ...(dto.estimatedHours !== undefined ? { estimatedHours: dto.estimatedHours ?? null } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(completedAt !== undefined ? { completedAt } : {}),
      },
    });
  }

  deleteTask(id: string) {
    return this.prisma.projectTask.delete({ where: { id } });
  }

  // ---------- 项目成员 ----------
  async createProjectMember(projectId: string, dto: CreateProjectMemberDto) {
    await this.requireProject(projectId);
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true, username: true, firstName: true, lastName: true } });
    if (!user) throw new BadRequestException('成员不存在');
    const existing = await this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: dto.userId } } });
    if (existing) throw new ConflictException('该成员已在项目中');
    const row = await this.prisma.projectMember.create({
      data: {
        projectId,
        userId: dto.userId,
        role: dto.role ?? 'member',
        allocation: Math.max(0, Math.min(100, dto.allocation ?? 100)),
      },
    });
    return { ...row, userName: this.userName(user), username: user.username };
  }

  async updateProjectMember(id: string, dto: UpdateProjectMemberDto) {
    const current = await this.prisma.projectMember.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('项目成员不存在');
    return this.prisma.projectMember.update({
      where: { id },
      data: {
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.allocation !== undefined ? { allocation: Math.max(0, Math.min(100, dto.allocation)) } : {}),
      },
    });
  }

  deleteProjectMember(id: string) {
    return this.prisma.projectMember.delete({ where: { id } });
  }

  // ---------- 工时 ----------
  async createTimesheet(projectId: string, dto: CreateTimesheetDto) {
    await this.requireProject(projectId);
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true, username: true, firstName: true, lastName: true } });
    if (!user) throw new BadRequestException('登记成员不存在');
    const taskId = dto.taskId?.trim() || null;
    if (taskId) {
      const task = await this.prisma.projectTask.findUnique({ where: { id: taskId }, select: { projectId: true } });
      if (!task || task.projectId !== projectId) throw new BadRequestException('任务不属于当前项目');
    }
    const workDate = dayjs(dto.workDate);
    if (!workDate.isValid()) throw new BadRequestException('工时日期不合法');
    const row = await this.prisma.projectTimesheet.create({
      data: {
        projectId,
        taskId,
        userId: dto.userId,
        workDate: workDate.startOf('day').toDate(),
        minutes: dto.minutes,
        description: dto.description?.trim() || null,
        billable: dto.billable ?? true,
      },
    });
    return { ...row, userName: this.userName(user), taskTitle: taskId ? (await this.prisma.projectTask.findUnique({ where: { id: taskId }, select: { title: true } }))?.title || '' : '' };
  }

  async updateTimesheet(id: string, dto: UpdateTimesheetDto) {
    const current = await this.prisma.projectTimesheet.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('工时记录不存在');
    if (dto.userId !== undefined) {
      const user = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } });
      if (!user) throw new BadRequestException('登记成员不存在');
    }
    if (dto.taskId !== undefined && dto.taskId) {
      const task = await this.prisma.projectTask.findUnique({ where: { id: dto.taskId }, select: { projectId: true } });
      if (!task || task.projectId !== current.projectId) throw new BadRequestException('任务不属于当前项目');
    }
    return this.prisma.projectTimesheet.update({
      where: { id },
      data: {
        ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
        ...(dto.taskId !== undefined ? { taskId: dto.taskId?.trim() || null } : {}),
        ...(dto.workDate !== undefined ? { workDate: dayjs(dto.workDate).startOf('day').toDate() } : {}),
        ...(dto.minutes !== undefined ? { minutes: dto.minutes } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.billable !== undefined ? { billable: dto.billable } : {}),
      },
    });
  }

  deleteTimesheet(id: string) {
    return this.prisma.projectTimesheet.delete({ where: { id } });
  }

  // ---------- 交付验收 ----------
  private async validateAcceptanceMilestone(projectId: string, milestoneId?: string | null) {
    if (!milestoneId) return;
    const milestone = await this.prisma.projectMilestone.findUnique({ where: { id: milestoneId }, select: { projectId: true } });
    if (!milestone || milestone.projectId !== projectId) throw new BadRequestException('里程碑不属于当前项目');
  }

  async createAcceptance(projectId: string, dto: CreateAcceptanceDto) {
    await this.requireProject(projectId);
    const milestoneId = dto.milestoneId?.trim() || null;
    await this.validateAcceptanceMilestone(projectId, milestoneId);
    const acceptedAt = dto.acceptedAt ? new Date(dto.acceptedAt) : new Date();
    return this.prisma.projectAcceptance.create({
      data: {
        projectId,
        milestoneId,
        title: dto.title.trim(),
        acceptedByName: dto.acceptedByName?.trim() || null,
        acceptedAt,
        result: dto.result ?? 'passed',
        score: dto.score ?? null,
        notes: dto.notes?.trim() || null,
      },
    });
  }

  async updateAcceptance(id: string, dto: UpdateAcceptanceDto) {
    const current = await this.prisma.projectAcceptance.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('验收记录不存在');
    if (dto.milestoneId !== undefined) {
      await this.validateAcceptanceMilestone(current.projectId, dto.milestoneId?.trim() || null);
    }
    return this.prisma.projectAcceptance.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.milestoneId !== undefined ? { milestoneId: dto.milestoneId?.trim() || null } : {}),
        ...(dto.acceptedByName !== undefined ? { acceptedByName: dto.acceptedByName?.trim() || null } : {}),
        ...(dto.acceptedAt !== undefined ? { acceptedAt: dto.acceptedAt ? new Date(dto.acceptedAt) : current.acceptedAt } : {}),
        ...(dto.result !== undefined ? { result: dto.result } : {}),
        ...(dto.score !== undefined ? { score: dto.score ?? null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
      },
    });
  }

  deleteAcceptance(id: string) {
    return this.prisma.projectAcceptance.delete({ where: { id } });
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
    // 项目全流程指标：任务按时完成率、里程碑按时完成率、登记工时（当月）
    const [periodTasks, periodMilestones, projectMemberships, periodTimesheets] = await Promise.all([
      this.prisma.projectTask.findMany({
        where: { status: 'done', completedAt: { gte: start.toDate(), lte: end.toDate() } },
        select: { assigneeId: true, completedAt: true, dueDate: true },
      }),
      this.prisma.projectMilestone.findMany({
        where: { completedAt: { gte: start.toDate(), lte: end.toDate() } },
        select: { projectId: true, completedAt: true, dueDate: true },
      }),
      this.prisma.projectMember.findMany({
        where: { userId: { in: users.map((item) => item.id) } },
        select: { projectId: true, userId: true },
      }),
      this.prisma.projectTimesheet.findMany({
        where: { workDate: { gte: start.toDate(), lte: end.toDate() } },
        select: { userId: true, minutes: true },
      }),
    ]);
    const tasksByAgent = new Map<string, { done: number; onTime: number }>();
    for (const task of periodTasks) {
      if (!task.assigneeId || !task.completedAt) continue;
      const stat = tasksByAgent.get(task.assigneeId) || { done: 0, onTime: 0 };
      stat.done += 1;
      if (!task.dueDate || !dayjs(task.completedAt).isAfter(dayjs(task.dueDate).endOf('day'))) stat.onTime += 1;
      tasksByAgent.set(task.assigneeId, stat);
    }
    const milestonesByProject = new Map<string, Array<{ completedAt: Date; dueDate: Date | null }>>();
    for (const milestone of periodMilestones) {
      if (!milestone.completedAt) continue;
      const list = milestonesByProject.get(milestone.projectId) || [];
      list.push({ completedAt: milestone.completedAt, dueDate: milestone.dueDate });
      milestonesByProject.set(milestone.projectId, list);
    }
    const projectsByUser = new Map<string, Set<string>>();
    for (const membership of projectMemberships) {
      const set = projectsByUser.get(membership.userId) || new Set<string>();
      set.add(membership.projectId);
      projectsByUser.set(membership.userId, set);
    }
    const minutesByUser = new Map<string, number>();
    for (const sheet of periodTimesheets) {
      minutesByUser.set(sheet.userId, (minutesByUser.get(sheet.userId) || 0) + sheet.minutes);
    }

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
      const taskStat = tasksByAgent.get(agent.id);
      const taskOnTimeRate = taskStat?.done ? this.round((taskStat.onTime / taskStat.done) * 100, 1) : 0;
      let completedMilestones = 0;
      let onTimeMilestones = 0;
      const agentProjectIds = projectsByUser.get(agent.id);
      if (agentProjectIds) {
        for (const projectId of agentProjectIds) {
          for (const milestone of milestonesByProject.get(projectId) || []) {
            completedMilestones += 1;
            if (!milestone.dueDate || !dayjs(milestone.completedAt).isAfter(dayjs(milestone.dueDate).endOf('day'))) onTimeMilestones += 1;
          }
        }
      }
      const milestoneOnTimeRate = completedMilestones ? this.round((onTimeMilestones / completedMilestones) * 100, 1) : 0;
      const loggedHours = this.round((minutesByUser.get(agent.id) || 0) / 60, 1);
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
        task_on_time_rate: taskOnTimeRate,
        milestone_on_time_rate: milestoneOnTimeRate,
        logged_hours: loggedHours,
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

  private async biMetric(config: JsonRecord) {
    const tableId = String(config.tableId || '').trim();
    const fieldKey = String(config.fieldKey || '').trim();
    const aggRaw = String(config.aggregate || 'sum');
    const agg = (['sum', 'avg', 'count', 'countDistinct', 'max', 'min'].includes(aggRaw) ? aggRaw : 'sum') as Aggregation;
    if (!tableId || !fieldKey) return 0;
    try {
      const result = await this.biQuery.runQuery({ tableId, measures: [{ field: fieldKey, agg }], limit: 1 });
      const row = result.rows?.[0];
      if (!row) return 0;
      const raw = row[result.columns[0]?.key] ?? Object.values(row).find((value) => typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))));
      const numeric = Number(raw);
      return Number.isFinite(numeric) ? numeric : 0;
    } catch (error) {
      this.logger.warn(`风控 BI 数据集指标计算失败(${tableId}.${fieldKey}): ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  }

  private async projectRiskMetrics(range: { start: dayjs.Dayjs; end: dayjs.Dayjs }) {
    const today = dayjs().startOf('day');
    const [overdueTasks, overdueMilestones, failedAcceptances, dueSoonTasks, projects] = await Promise.all([
      this.prisma.projectTask.findMany({
        where: { status: { not: 'done' }, dueDate: { lt: today.toDate() } },
        select: { projectId: true },
      }),
      this.prisma.projectMilestone.findMany({
        where: { completedAt: null, dueDate: { lt: today.toDate() } },
        select: { projectId: true },
      }),
      this.prisma.projectAcceptance.findMany({
        where: { result: 'failed', createdAt: { gte: range.start.toDate(), lte: range.end.toDate() } },
        select: { projectId: true },
      }),
      this.prisma.projectTask.count({
        where: { status: { not: 'done' }, dueDate: { gte: today.toDate(), lte: today.add(7, 'day').endOf('day').toDate() } },
      }),
      this.prisma.serviceProject.findMany({ where: { status: { not: 'completed' } }, select: { id: true } }),
    ]);
    const activeProjectIds = new Set(projects.map((project) => project.id));
    const atRiskIds = new Set<string>();
    for (const item of [...overdueTasks, ...overdueMilestones, ...failedAcceptances]) {
      if (activeProjectIds.has(item.projectId)) atRiskIds.add(item.projectId);
    }
    return {
      overdueTasks: overdueTasks.length,
      overdueMilestones: overdueMilestones.length,
      failedAcceptances: failedAcceptances.length,
      dueSoonTasks,
      atRiskProjects: atRiskIds.size,
      activeProjects: projects.length,
    };
  }

  private async evaluateRiskRules(query: OperationsOverviewQueryDto) {
    const range = this.dateRange(query);
    const [sla, quality, projects, performance, projectRisks] = await Promise.all([
      this.analysis.getSlaAnalysis({
        startDate: range.start.toISOString(),
        endDate: range.end.toISOString(),
        teamId: query.teamId,
      }),
      this.qualitySummary(range.period),
      this.projectSummary(),
      this.performanceSummary(range.period),
      this.projectRiskMetrics(range),
    ]);
    const rules = await this.prisma.riskRule.findMany({
      where: { isEnabled: true },
      orderBy: { sortOrder: 'asc' },
    });
    const dateKey = dayjs().format('YYYY-MM-DD');
    const base: Record<string, Record<string, unknown>> = {
      ticket_sla: sla as unknown as Record<string, unknown>,
      quality: quality as unknown as Record<string, unknown>,
      contract: projects as unknown as Record<string, unknown>,
      performance: performance as unknown as Record<string, unknown>,
      project: projectRisks as unknown as Record<string, unknown>,
    };
    for (const rule of rules) {
      const config = this.parseJson<JsonRecord>(rule.sourceConfig, {});
      const metricKey = String(config.metricKey || config.fieldKey || 'value');
      let value = 0;
      if (rule.sourceType === 'bi_field') {
        value = await this.biMetric(config);
      } else {
        value = Number(base[rule.sourceType]?.[metricKey] ?? 0);
      }
      const fingerprint = `${rule.id}:${dateKey}`;
      const qualityHasNoSamples =
        rule.sourceType === 'quality' &&
        Number(quality.total || 0) === 0 &&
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
          where: { tenantId_fingerprint: { tenantId: currentTenantId(), fingerprint } },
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
            sourceRef: rule.sourceType === 'bi_field' ? String(config.tableId || '') : null,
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
