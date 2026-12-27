import { PartialType } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const QUALITY_STATUSES = ['draft', 'completed', 'appealed'] as const;
const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed'] as const;
const PROJECT_STAGES = ['initiation', 'planning', 'execution', 'acceptance', 'closure'] as const;
const TASK_STATUSES = ['todo', 'in_progress', 'review', 'done'] as const;
const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const MEMBER_ROLES = ['manager', 'lead', 'member', 'qa', 'stakeholder'] as const;
const ACCEPTANCE_RESULTS = ['passed', 'conditional', 'failed'] as const;
const CONTRACT_STATUSES = ['draft', 'active', 'expiring', 'expired', 'terminated'] as const;
const PERFORMANCE_METRICS = [
  'quality_pass_rate',
  'quality_avg_score',
  'resolved_tickets',
  'avg_response_mins',
  'satisfaction_rate',
  'attendance_rate',
  'work_hours',
  'task_on_time_rate',
  'milestone_on_time_rate',
  'logged_hours',
] as const;
const RISK_SOURCE_TYPES = ['ticket_sla', 'bi_field', 'quality', 'contract', 'performance', 'project'] as const;

export class OperationsOverviewQueryDto {
  @IsOptional()
  @IsString()
  shopId?: string;

  @IsOptional()
  @Matches(MONTH_PATTERN)
  period?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsString()
  teamId?: string;
}

export class QualityCriteriaDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsString()
  @MaxLength(120)
  name!: string;

  @IsNumber()
  @Min(0)
  @Max(1000)
  maxScore!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class CreateQualityTemplateDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsNumber()
  @Min(0)
  @Max(100)
  passingScore!: number;

  @IsArray()
  criteria!: QualityCriteriaDto[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateQualityTemplateDto extends PartialType(CreateQualityTemplateDto) {}

export class CreateQualityInspectionDto {
  @IsString()
  templateId!: string;

  @IsString()
  agentId!: string;

  @IsOptional()
  @IsString()
  ticketId?: string;

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  taskId?: string;

  @IsOptional()
  @Matches(MONTH_PATTERN)
  period?: string;

  @IsOptional()
  @IsDateString()
  inspectedAt?: string;

  @IsObject()
  scores!: Record<string, number>;

  @IsOptional()
  @IsIn(QUALITY_STATUSES)
  status?: (typeof QUALITY_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  findings?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  improvementAction?: string;
}

export class UpdateQualityInspectionDto extends PartialType(CreateQualityInspectionDto) {}

export class QualityInspectionQueryDto {
  @IsOptional()
  @Matches(MONTH_PATTERN)
  period?: string;

  @IsOptional()
  @IsString()
  agentId?: string;

  @IsOptional()
  @IsString()
  templateId?: string;

  @IsOptional()
  @IsString()
  projectId?: string;
}

export class QualityAnalysisQueryDto {
  @IsOptional()
  @Matches(MONTH_PATTERN)
  period?: string;

  @IsOptional()
  @Matches(MONTH_PATTERN)
  comparePeriod?: string;
}

export class QualityExportQueryDto {
  @IsOptional()
  @Matches(MONTH_PATTERN)
  period?: string;
}

export class CreateServiceProjectDto {
  @IsString()
  @MaxLength(80)
  code!: string;

  @IsString()
  @MaxLength(160)
  name!: string;

  @IsString()
  @MaxLength(160)
  customerName!: string;

  @IsOptional()
  @IsString()
  ownerId?: string;

  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: (typeof PROJECT_STATUSES)[number];

  @IsOptional()
  @IsIn(PROJECT_STAGES)
  stage?: (typeof PROJECT_STAGES)[number];

  @IsOptional()
  @IsNumber()
  @Min(0)
  budget?: number;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  // 每日覆盖服务时间要求（与 HRMS 项目保持一致，排班时按此校验）
  @IsOptional()
  @Matches(TIME_PATTERN, { message: '覆盖开始时间格式必须为 HH:mm' })
  coverageStartTime?: string;

  @IsOptional()
  @Matches(TIME_PATTERN, { message: '覆盖结束时间格式必须为 HH:mm' })
  coverageEndTime?: string;

  @IsOptional()
  @Matches(/^[0-6](,[0-6])*$/, { message: '覆盖星期必须为 0-6（0=周日）的逗号分隔组合' })
  coverageDays?: string;

  // 覆盖模式：custom=自定义星期 / all=全覆盖（无休）/ rest1=六休一 / rest2=五休二
  @IsOptional()
  @IsIn(['custom', 'all', 'rest1', 'rest2'], { message: '覆盖模式不合法' })
  coverageMode?: string;

  // 兼容旧数据保留；休息日不再由项目指定（六休一/五休二由排班轮休，自定义星期未选中的即休息日）
  @IsOptional()
  @Matches(/^[0-6](,[0-6])*$/, { message: '休息日必须为 0-6（0=周日）的逗号分隔组合' })
  coverageRestDays?: string;
}

export class UpdateServiceProjectDto extends PartialType(CreateServiceProjectDto) {}

export class CreateServiceContractDto {
  @IsOptional()
  @IsString()
  projectId?: string;

  @IsString()
  @MaxLength(100)
  contractNo!: string;

  @IsString()
  @MaxLength(200)
  title!: string;

  @IsString()
  @MaxLength(160)
  customerName!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  amount?: number;

  @IsOptional()
  @IsIn(CONTRACT_STATUSES)
  status?: (typeof CONTRACT_STATUSES)[number];

  @IsOptional()
  @IsDateString()
  signedAt?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(3650)
  renewalNoticeDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  notes?: string;
}

export class UpdateServiceContractDto extends PartialType(CreateServiceContractDto) {}

export class CreatePerformanceRuleDto {
  @IsString()
  @MaxLength(160)
  name!: string;

  @IsIn(PERFORMANCE_METRICS)
  metricKey!: (typeof PERFORMANCE_METRICS)[number];

  @IsIn(['gte', 'lte'])
  comparator!: 'gte' | 'lte';

  @IsNumber()
  targetValue!: number;

  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  unitValue?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  deductionPoints?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  deductionAmount?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  maxDeductionPoints?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  maxDeductionAmount?: number;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  // 为空表示全局规则（适用所有成员）；否则归属指定绩效方案
  @IsOptional()
  @IsString()
  planId?: string;
}

export class UpdatePerformanceRuleDto extends PartialType(CreatePerformanceRuleDto) {}

export class GeneratePerformanceSettlementsDto {
  @Matches(MONTH_PATTERN)
  period!: string;

  @IsOptional()
  @IsArray()
  agentIds?: string[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  baseAmount?: number;

  @IsOptional()
  @IsNumber()
  bonusAmount?: number;

  // 是否按团队绩效方案计算（默认 true）：true 时按成员所属团队解析方案金额与规则
  @IsOptional()
  @IsBoolean()
  useTeamPlans?: boolean;
}

// 绩效方案：按团队配置基础绩效金额、奖励金额，并可挂载专属规则组
export class CreatePerformancePlanDto {
  @IsString()
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  // 为空表示默认方案（未配置专属方案的团队回退到此方案）
  @IsOptional()
  @IsString()
  teamId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  baseAmount?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  bonusAmount?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;
}

export class UpdatePerformancePlanDto extends PartialType(CreatePerformancePlanDto) {}

export class UpdatePerformanceSettlementDto {
  @IsOptional()
  @IsIn(['draft', 'confirmed', 'paid'])
  status?: 'draft' | 'confirmed' | 'paid';

  @IsOptional()
  @IsNumber()
  @Min(0)
  baseAmount?: number;

  @IsOptional()
  @IsNumber()
  bonusAmount?: number;
}

export class CreateRiskRuleDto {
  @IsString()
  @MaxLength(160)
  name!: string;

  @IsIn(RISK_SOURCE_TYPES)
  sourceType!: (typeof RISK_SOURCE_TYPES)[number];

  @IsObject()
  sourceConfig!: Record<string, unknown>;

  @IsIn(['gt', 'gte', 'lt', 'lte', 'eq'])
  operator!: 'gt' | 'gte' | 'lt' | 'lte' | 'eq';

  @IsNumber()
  threshold!: number;

  @IsOptional()
  @IsIn(['low', 'medium', 'high', 'critical'])
  severity?: 'low' | 'medium' | 'high' | 'critical';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  messageTemplate?: string;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;
}

export class UpdateRiskRuleDto extends PartialType(CreateRiskRuleDto) {}

export class UpdateRiskEventDto {
  @IsIn(['open', 'acknowledged', 'resolved'])
  status!: 'open' | 'acknowledged' | 'resolved';
}


// ─────────────────────────────────────────────────────────────
// 项目全流程：工作台 / 里程碑 / 任务 / 成员 / 工时 / 验收
// ─────────────────────────────────────────────────────────────
export class WorkspaceQueryDto {
  @IsOptional()
  @Matches(MONTH_PATTERN)
  period?: string;
}

export class CreateMilestoneDto {
  @IsString()
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;
}

export class UpdateMilestoneDto extends PartialType(CreateMilestoneDto) {}

export class CreateTaskDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsString()
  milestoneId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: (typeof TASK_STATUSES)[number];

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: (typeof TASK_PRIORITIES)[number];

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100000)
  estimatedHours?: number;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;
}

export class UpdateTaskDto extends PartialType(CreateTaskDto) {}

export class CreateProjectMemberDto {
  @IsString()
  userId!: string;

  @IsOptional()
  @IsIn(MEMBER_ROLES)
  role?: (typeof MEMBER_ROLES)[number];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  allocation?: number;
}

export class UpdateProjectMemberDto {
  @IsOptional()
  @IsIn(MEMBER_ROLES)
  role?: (typeof MEMBER_ROLES)[number];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  allocation?: number;
}

export class CreateTimesheetDto {
  @IsString()
  userId!: string;

  @IsOptional()
  @IsString()
  taskId?: string;

  @IsDateString()
  workDate!: string;

  @IsInt()
  @Min(1)
  @Max(1440)
  minutes!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsBoolean()
  billable?: boolean;
}

export class UpdateTimesheetDto extends PartialType(CreateTimesheetDto) {}

export class CreateAcceptanceDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  milestoneId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  acceptedByName?: string;

  @IsOptional()
  @IsDateString()
  acceptedAt?: string;

  @IsOptional()
  @IsIn(ACCEPTANCE_RESULTS)
  result?: (typeof ACCEPTANCE_RESULTS)[number];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  score?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  notes?: string;
}

export class UpdateAcceptanceDto extends PartialType(CreateAcceptanceDto) {}
