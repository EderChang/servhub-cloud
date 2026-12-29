import { LONG_REQUEST_TIMEOUT, request } from './client';

export interface QualityCriterion {
  key: string;
  name: string;
  maxScore: number;
  description?: string;
}

export interface QualityInspectionTemplate {
  id: string;
  name: string;
  description?: string | null;
  passingScore: number;
  criteria: QualityCriterion[];
  isActive: boolean;
  inspectionCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface QualityInspection {
  id: string;
  templateId: string;
  agentId: string;
  agentName: string;
  inspectorId?: string | null;
  inspectorName?: string;
  ticketId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  projectName?: string;
  projectCode?: string;
  period: string;
  inspectedAt: string;
  scores: Record<string, number>;
  totalScore: number;
  passed: boolean;
  status: 'draft' | 'completed' | 'appealed';
  findings?: string | null;
  improvementAction?: string | null;
  template: QualityInspectionTemplate;
}

export interface ServiceContract {
  id: string;
  projectId?: string | null;
  contractNo: string;
  title: string;
  customerName: string;
  amount: number;
  status: 'draft' | 'active' | 'expiring' | 'expired' | 'terminated';
  signedAt?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  renewalNoticeDays: number;
  notes?: string | null;
  project?: { id: string; code: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

// ── 项目全流程 ───────────────────────────────────────────────
export type ProjectStage = 'initiation' | 'planning' | 'execution' | 'acceptance' | 'closure';
export type ProjectHealth = 'healthy' | 'watch' | 'at_risk' | 'done';
export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type MemberRole = 'manager' | 'lead' | 'member' | 'qa' | 'stakeholder';
export type AcceptanceResult = 'passed' | 'conditional' | 'failed';
export type MilestoneStatus = 'completed' | 'overdue' | 'in_progress' | 'pending';

export interface ProjectStats {
  progress: number;
  health: ProjectHealth;
  milestoneTotal: number;
  milestoneCompleted: number;
  milestoneOverdue: number;
  taskTotal: number;
  taskDone: number;
  taskDueSoon: number;
  taskOverdue: number;
  memberCount: number;
  timesheetCount: number;
  loggedMinutes: number;
  monthLoggedMinutes: number;
  acceptanceCount: number;
  acceptanceFailed: number;
  latestAcceptance: {
    id: string;
    title: string;
    result: AcceptanceResult;
    score?: number | null;
    acceptedAt?: string | null;
  } | null;
  nextMilestone: {
    id: string;
    name: string;
    dueDate?: string | null;
    progress: number;
    completedAt?: string | null;
    status: MilestoneStatus;
  } | null;
}

export interface ServiceProject extends Partial<ProjectStats> {
  id: string;
  code: string;
  name: string;
  customerName: string;
  ownerId?: string | null;
  ownerName?: string;
  status: 'planning' | 'active' | 'on_hold' | 'completed';
  stage: ProjectStage;
  budget: number;
  startDate?: string | null;
  endDate?: string | null;
  description?: string | null;
  // 每日覆盖服务时间要求（与 HRMS 项目保持一致）
  coverageStartTime?: string | null;
  coverageEndTime?: string | null;
  coverageDays?: string;
  // 覆盖模式：custom=自定义星期 / all=全覆盖（无休）/ rest1=六休一 / rest2=五休二
  coverageMode?: string;
  coverageRestDays?: string | null;
  hrmsProjectId?: string | null;
  contracts: ServiceContract[];
  contractAmount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMilestone {
  id: string;
  projectId: string;
  name: string;
  description?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  progress: number;
  completedAt?: string | null;
  sortOrder: number;
  status?: MilestoneStatus;
}

export interface ProjectTask {
  id: string;
  projectId: string;
  milestoneId?: string | null;
  title: string;
  description?: string | null;
  assigneeId?: string | null;
  assigneeName?: string;
  milestoneName?: string;
  status: TaskStatus;
  priority: TaskPriority;
  startDate?: string | null;
  dueDate?: string | null;
  completedAt?: string | null;
  estimatedHours?: number | null;
  sortOrder: number;
  overdue?: boolean;
  projectName?: string;
  projectCode?: string;
}

export interface ProjectMember {
  id: string;
  projectId: string;
  userId: string;
  role: MemberRole;
  allocation: number;
  userName?: string;
  username?: string;
  createdAt?: string;
}

export interface ProjectTimesheet {
  id: string;
  projectId: string;
  taskId?: string | null;
  taskTitle?: string;
  userId: string;
  userName?: string;
  workDate: string;
  minutes: number;
  description?: string | null;
  billable: boolean;
}

export interface ProjectAcceptance {
  id: string;
  projectId: string;
  milestoneId?: string | null;
  milestoneName?: string;
  title: string;
  acceptedByName?: string | null;
  acceptedAt?: string | null;
  result: AcceptanceResult;
  score?: number | null;
  notes?: string | null;
}

export interface ProjectDetail extends Omit<ServiceProject, keyof ProjectStats>, ProjectStats {
  milestones: ProjectMilestone[];
  tasks: ProjectTask[];
  members: ProjectMember[];
  timesheets: ProjectTimesheet[];
  acceptances: ProjectAcceptance[];
  qualityInspections: Array<QualityInspection & { agentName: string; templateName: string }>;
}

export type TaskOnTimeMetrics = Record<string, number>;

export interface WorkspaceBoards {
  workbench: string | null;
  projects: string | null;
  quality: string | null;
  performance: string | null;
  risk: string | null;
}

export type WorkspaceBoardSection = keyof WorkspaceBoards;

export interface WorkspaceOverview {
  period: string;
  generatedAt: string;
  projects: {
    total: number;
    active: number;
    planning: number;
    onHold: number;
    completed: number;
    budget: number;
    health: { healthy: number; watch: number; at_risk: number; done: number };
  };
  milestones: { total: number; completed: number; overdue: number; dueSoon: number; completionRate: number };
  tasks: {
    total: number;
    todo: number;
    inProgress: number;
    review: number;
    done: number;
    overdue: number;
    dueSoon: number;
    completionRate: number;
  };
  timesheet: { minutes: number; billableMinutes: number; hours: number; members: number; entries: number };
  acceptances: { total: number; passed: number; conditional: number; failed: number; passRate: number };
  quality: { total: number; passRate: number; avgScore: number };
  risks: { pending: number; critical: number; high: number; processing: number };
  myTasks: ProjectTask[];
  upcomingMilestones: Array<{
    id: string;
    projectId: string;
    projectName: string;
    projectCode?: string;
    name: string;
    dueDate?: string | null;
    progress: number;
    status: MilestoneStatus;
  }>;
  projectHealth: Array<ServiceProject & ProjectStats>;
}

export type PerformanceMetricKey =
  | 'quality_pass_rate'
  | 'quality_avg_score'
  | 'resolved_tickets'
  | 'avg_response_mins'
  | 'satisfaction_rate'
  | 'attendance_rate'
  | 'work_hours'
  | 'task_on_time_rate'
  | 'milestone_on_time_rate'
  | 'logged_hours';

export interface PerformanceRule {
  id: string;
  name: string;
  metricKey: PerformanceMetricKey;
  comparator: 'gte' | 'lte';
  targetValue: number;
  unitValue: number;
  deductionPoints: number;
  deductionAmount: number;
  maxDeductionPoints?: number | null;
  maxDeductionAmount?: number | null;
  isEnabled: boolean;
  sortOrder: number;
  // 为空表示全局规则（适用所有成员）
  planId?: string | null;
}

// 绩效方案：按团队配置基础/奖励金额，并可挂载专属规则组
export interface PerformancePlan {
  id: string;
  name: string;
  description?: string | null;
  teamId?: string | null;
  teamName?: string | null;
  baseAmount: number;
  bonusAmount: number;
  isActive: boolean;
  sortOrder: number;
  ruleCount?: number;
  settlementCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PerformanceSettlement {
  id: string;
  period: string;
  agentId: string;
  agentName: string;
  metrics: Record<string, number>;
  details: Array<{
    ruleId: string;
    ruleName: string;
    metricKey: string;
    value: number;
    targetValue: number;
    comparator: string;
    deviation: number;
    units: number;
    points: number;
    amount: number;
  }>;
  baseAmount: number;
  bonusAmount: number;
  deductionPoints: number;
  deductionAmount: number;
  payableAmount: number;
  status: 'draft' | 'confirmed' | 'paid';
  teamId?: string | null;
  teamName?: string | null;
  planId?: string | null;
  planName?: string | null;
  createdAt: string;
  updatedAt: string;
}

// 质检考核分析
export interface QualityAnalysis {
  period: string;
  comparePeriod: string;
  summary: { total: number; passed: number; failed: number; passRate: number; avgScore: number };
  trend: Array<{ date: string; count: number; passed: number; passRate: number; avgScore: number }>;
  byAgent: Array<{ agentId: string; agentName: string; count: number; passRate: number; avgScore: number }>;
  byTemplate: Array<{ templateId: string; templateName: string; count: number; passRate: number; avgScore: number }>;
  byCriterion: Array<{ key: string; name: string; maxScore: number; avgScore: number; avgRate: number }>;
  compare: { total: number; passed: number; failed: number; passRate: number; avgScore: number };
  delta: { passRate: number; avgScore: number; total: number };
}

export type RiskSourceType = 'ticket_sla' | 'bi_field' | 'quality' | 'contract' | 'performance' | 'project';

export interface RiskRule {
  id: string;
  name: string;
  sourceType: RiskSourceType;
  sourceConfig: {
    metricKey?: string;
    // bi_field：新 BI 中心数据集（BiTable）+ 字段 + 聚合方式
    tableId?: string;
    fieldKey?: string;
    aggregate?: 'sum' | 'avg' | 'max' | 'min' | 'count';
  };
  operator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
  threshold: number;
  severity: 'low' | 'medium' | 'high' | 'critical';
  messageTemplate?: string | null;
  isEnabled: boolean;
  sortOrder: number;
}

export interface RiskEvent {
  id: string;
  ruleId?: string | null;
  title: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  sourceType: RiskSourceType;
  metricKey?: string | null;
  currentValue?: number | null;
  threshold?: number | null;
  message: string;
  sourceRef?: string | null;
  status: 'open' | 'acknowledged' | 'resolved';
  occurredAt: string;
  acknowledgedAt?: string | null;
  resolvedAt?: string | null;
}

export const customerOperationsApi = {
  // ── 项目工作台 / 内嵌 BI 看板绑定 ─────────────────────────
  workspaceOverview: (params?: { period?: string }) =>
    request<WorkspaceOverview>({ method: 'GET', url: '/customer-operations/workspace/overview', params }),
  getWorkspaceBoards: () =>
    request<WorkspaceBoards>({ method: 'GET', url: '/customer-operations/workspace/boards' }),
  updateWorkspaceBoards: (data: Partial<WorkspaceBoards>) =>
    request<WorkspaceBoards>({ method: 'PUT', url: '/customer-operations/workspace/boards', data }),

  // ── 质检考核 ──────────────────────────────────────────────
  getQualityTemplates: () =>
    request<QualityInspectionTemplate[]>({ method: 'GET', url: '/customer-operations/quality/templates' }),
  createQualityTemplate: (data: Omit<QualityInspectionTemplate, 'id' | 'inspectionCount' | 'createdAt' | 'updatedAt'>) =>
    request<QualityInspectionTemplate>({ method: 'POST', url: '/customer-operations/quality/templates', data }),
  updateQualityTemplate: (id: string, data: Partial<QualityInspectionTemplate>) =>
    request<QualityInspectionTemplate>({ method: 'PATCH', url: `/customer-operations/quality/templates/${id}`, data }),
  deleteQualityTemplate: (id: string) =>
    request({ method: 'DELETE', url: `/customer-operations/quality/templates/${id}` }),
  getQualityInspections: (params?: { period?: string; agentId?: string; templateId?: string; projectId?: string }) =>
    request<QualityInspection[]>({ method: 'GET', url: '/customer-operations/quality/inspections', params }),
  createQualityInspection: (data: {
    templateId: string;
    agentId: string;
    ticketId?: string;
    projectId?: string;
    taskId?: string;
    period?: string;
    inspectedAt?: string;
    scores: Record<string, number>;
    status?: string;
    findings?: string;
    improvementAction?: string;
  }) => request<QualityInspection>({ method: 'POST', url: '/customer-operations/quality/inspections', data }),
  updateQualityInspection: (id: string, data: Partial<QualityInspection>) =>
    request<QualityInspection>({ method: 'PATCH', url: `/customer-operations/quality/inspections/${id}`, data }),
  deleteQualityInspection: (id: string) =>
    request({ method: 'DELETE', url: `/customer-operations/quality/inspections/${id}` }),

  // ── 项目台账 / 全流程 ─────────────────────────────────────
  getProjects: () => request<ServiceProject[]>({ method: 'GET', url: '/customer-operations/projects' }),
  createProject: (data: Partial<ServiceProject>) =>
    request<ServiceProject>({ method: 'POST', url: '/customer-operations/projects', data }),
  getProjectDetail: (id: string) =>
    request<ProjectDetail>({ method: 'GET', url: `/customer-operations/projects/${id}` }),
  updateProject: (id: string, data: Partial<ServiceProject>) =>
    request<ServiceProject>({ method: 'PATCH', url: `/customer-operations/projects/${id}`, data }),
  deleteProject: (id: string) => request({ method: 'DELETE', url: `/customer-operations/projects/${id}` }),

  createMilestone: (projectId: string, data: Partial<ProjectMilestone>) =>
    request<ProjectMilestone>({ method: 'POST', url: `/customer-operations/projects/${projectId}/milestones`, data }),
  updateMilestone: (id: string, data: Partial<ProjectMilestone>) =>
    request<ProjectMilestone>({ method: 'PATCH', url: `/customer-operations/milestones/${id}`, data }),
  deleteMilestone: (id: string) => request({ method: 'DELETE', url: `/customer-operations/milestones/${id}` }),

  createTask: (projectId: string, data: Partial<ProjectTask>) =>
    request<ProjectTask>({ method: 'POST', url: `/customer-operations/projects/${projectId}/tasks`, data }),
  updateTask: (id: string, data: Partial<ProjectTask>) =>
    request<ProjectTask>({ method: 'PATCH', url: `/customer-operations/tasks/${id}`, data }),
  deleteTask: (id: string) => request({ method: 'DELETE', url: `/customer-operations/tasks/${id}` }),

  createProjectMember: (projectId: string, data: { userId: string; role?: MemberRole; allocation?: number }) =>
    request<ProjectMember>({ method: 'POST', url: `/customer-operations/projects/${projectId}/members`, data }),
  updateProjectMember: (id: string, data: { role?: MemberRole; allocation?: number }) =>
    request<ProjectMember>({ method: 'PATCH', url: `/customer-operations/members/${id}`, data }),
  deleteProjectMember: (id: string) => request({ method: 'DELETE', url: `/customer-operations/members/${id}` }),

  createTimesheet: (
    projectId: string,
    data: { userId: string; taskId?: string; workDate: string; minutes: number; description?: string; billable?: boolean },
  ) => request<ProjectTimesheet>({ method: 'POST', url: `/customer-operations/projects/${projectId}/timesheets`, data }),
  updateTimesheet: (
    id: string,
    data: { userId?: string; taskId?: string; workDate?: string; minutes?: number; description?: string; billable?: boolean },
  ) => request<ProjectTimesheet>({ method: 'PATCH', url: `/customer-operations/timesheets/${id}`, data }),
  deleteTimesheet: (id: string) => request({ method: 'DELETE', url: `/customer-operations/timesheets/${id}` }),

  createAcceptance: (projectId: string, data: Partial<ProjectAcceptance>) =>
    request<ProjectAcceptance>({ method: 'POST', url: `/customer-operations/projects/${projectId}/acceptances`, data }),
  updateAcceptance: (id: string, data: Partial<ProjectAcceptance>) =>
    request<ProjectAcceptance>({ method: 'PATCH', url: `/customer-operations/acceptances/${id}`, data }),
  deleteAcceptance: (id: string) => request({ method: 'DELETE', url: `/customer-operations/acceptances/${id}` }),

  getContracts: () => request<ServiceContract[]>({ method: 'GET', url: '/customer-operations/contracts' }),
  createContract: (data: Partial<ServiceContract>) =>
    request<ServiceContract>({ method: 'POST', url: '/customer-operations/contracts', data }),
  updateContract: (id: string, data: Partial<ServiceContract>) =>
    request<ServiceContract>({ method: 'PATCH', url: `/customer-operations/contracts/${id}`, data }),
  deleteContract: (id: string) => request({ method: 'DELETE', url: `/customer-operations/contracts/${id}` }),

  getQualityAnalysis: (params?: { period?: string; comparePeriod?: string }) =>
    request<QualityAnalysis>({ method: 'GET', url: '/customer-operations/quality/analysis', params }),
  exportQualityInspections: (period?: string) =>
    request<Blob>({
      method: 'GET',
      url: '/customer-operations/quality/export',
      params: { period },
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    }),

  // ── 绩效与结算 ────────────────────────────────────────────
  getPerformancePlans: () =>
    request<PerformancePlan[]>({ method: 'GET', url: '/customer-operations/performance/plans' }),
  createPerformancePlan: (data: Partial<PerformancePlan>) =>
    request<PerformancePlan>({ method: 'POST', url: '/customer-operations/performance/plans', data }),
  updatePerformancePlan: (id: string, data: Partial<PerformancePlan>) =>
    request<PerformancePlan>({ method: 'PATCH', url: `/customer-operations/performance/plans/${id}`, data }),
  deletePerformancePlan: (id: string) =>
    request({ method: 'DELETE', url: `/customer-operations/performance/plans/${id}` }),

  getPerformanceRules: () =>
    request<PerformanceRule[]>({ method: 'GET', url: '/customer-operations/performance/rules' }),
  createPerformanceRule: (data: Partial<PerformanceRule>) =>
    request<PerformanceRule>({ method: 'POST', url: '/customer-operations/performance/rules', data }),
  updatePerformanceRule: (id: string, data: Partial<PerformanceRule>) =>
    request<PerformanceRule>({ method: 'PATCH', url: `/customer-operations/performance/rules/${id}`, data }),
  deletePerformanceRule: (id: string) =>
    request({ method: 'DELETE', url: `/customer-operations/performance/rules/${id}` }),
  getSettlements: (period?: string) =>
    request<PerformanceSettlement[]>({
      method: 'GET',
      url: '/customer-operations/performance/settlements',
      params: { period },
    }),
  generateSettlements: (data: { period: string; agentIds?: string[]; baseAmount?: number; bonusAmount?: number; useTeamPlans?: boolean }) =>
    request<PerformanceSettlement[]>({
      method: 'POST',
      url: '/customer-operations/performance/settlements/generate',
      data,
    }),
  updateSettlement: (id: string, data: { status?: string; baseAmount?: number; bonusAmount?: number }) =>
    request<PerformanceSettlement>({
      method: 'PATCH',
      url: `/customer-operations/performance/settlements/${id}`,
      data,
    }),

  // ── 数据风控 ──────────────────────────────────────────────
  getRiskRules: () => request<RiskRule[]>({ method: 'GET', url: '/customer-operations/risk/rules' }),
  createRiskRule: (data: Partial<RiskRule>) =>
    request<RiskRule>({ method: 'POST', url: '/customer-operations/risk/rules', data }),
  updateRiskRule: (id: string, data: Partial<RiskRule>) =>
    request<RiskRule>({ method: 'PATCH', url: `/customer-operations/risk/rules/${id}`, data }),
  deleteRiskRule: (id: string) => request({ method: 'DELETE', url: `/customer-operations/risk/rules/${id}` }),
  getRiskEvents: (status?: string) =>
    request<RiskEvent[]>({ method: 'GET', url: '/customer-operations/risk/events', params: { status } }),
  evaluateRisks: (params?: { period?: string }) =>
    request<RiskEvent[]>({ method: 'POST', url: '/customer-operations/risk/evaluate', params }),
  updateRiskEvent: (id: string, status: RiskEvent['status']) =>
    request<RiskEvent>({ method: 'PATCH', url: `/customer-operations/risk/events/${id}`, data: { status } }),
};
