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

export interface ServiceProject {
  id: string;
  code: string;
  name: string;
  customerName: string;
  ownerId?: string | null;
  ownerName?: string;
  status: 'planning' | 'active' | 'on_hold' | 'completed';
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

export type PerformanceMetricKey =
  | 'quality_pass_rate'
  | 'quality_avg_score'
  | 'resolved_tickets'
  | 'avg_response_mins'
  | 'satisfaction_rate'
  | 'attendance_rate'
  | 'work_hours';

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
  // 为空表示全局规则（适用所有客服）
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

export type RiskSourceType = 'ticket_sla' | 'bi_field' | 'quality' | 'contract' | 'performance';

export interface RiskRule {
  id: string;
  name: string;
  sourceType: RiskSourceType;
  sourceConfig: {
    metricKey?: string;
    fieldKey?: string;
    shopId?: string;
    dashboardType?: string;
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

export interface CustomerOperationsShop {
  id: string;
  name: string;
  shopKey: string;
  platform: string;
  status: string;
}

export interface CustomerOperationsOverview {
  shop: CustomerOperationsShop | null;
  shops?: CustomerOperationsShop[];
  byShop?: Array<CustomerOperationsOverview & { shop: CustomerOperationsShop }>;
  modules?: Record<string, Array<{ shop: CustomerOperationsShop; [key: string]: unknown }>>;
  period: string;
  range: { start: string; end: string };
  quality: { total: number; passed: number; failed: number; passRate: number; avgScore: number };
  response: {
    avgResponseMins: number;
    medianResponseMins: number;
    slaComplianceRate: number;
    sampleCount: number;
    dataAvailable: boolean;
    sourceFields: string[];
    source: 'bi';
  };
  tickets: {
    total: number;
    compliant: number;
    overdue: number;
    statusGroups: Array<{ key: string; label: string; value: number; count: number }>;
  };
  satisfaction: {
    rate: number;
    responseCount: number;
    dataAvailable: boolean;
    sourceFields: string[];
    source: 'bi';
  };
  risks: { todoCount: number; criticalCount: number; items: RiskEvent[] };
  manpower: {
    serverTime: string;
    summary: { total: number; online: number; away: number; offline: number; break?: number; lunch?: number; meeting?: number; coaching?: number; training?: number };
    employees: Array<{
      id: string;
      name: string;
      status: 'online' | 'away' | 'break' | 'lunch' | 'meeting' | 'coaching' | 'training' | 'offline';
      todaySeconds: number;
      liveSeconds: number;
      teams: Array<{ id: string; name: string }>;
    }>;
  };
  workHours: {
    month: string;
    totals: {
      actualMinutes: number;
      scheduledMinutes: number;
      expectedMinutes: number;
      attendanceRate: number | null;
    };
    rows: Array<{
      employeeId: string;
      userId?: string | null;
      name: string;
      actualMinutes: number;
      expectedMinutes: number;
      attendanceRate: number | null;
      varianceMinutes: number;
    }>;
  };
  projects: {
    projectCount: number;
    activeProjects: number;
    projectBudget: number;
    contractCount: number;
    activeContractAmount: number;
    expiringCount: number;
    expiredCount: number;
  };
  performance: {
    count: number;
    deductionPoints: number;
    deductionAmount: number;
    payableAmount: number;
    pendingCount: number;
  };
}

export const customerOperationsApi = {
  getOverviewShops: () =>
    request<CustomerOperationsShop[]>({ method: 'GET', url: '/customer-operations/overview/shops' }),
  getOverview: (params?: { shopId?: string; period?: string; startDate?: string; endDate?: string; teamId?: string }) =>
    request<CustomerOperationsOverview>({ method: 'GET', url: '/customer-operations/overview', params }),
  getMetricMappings: (shopId: string) =>
    request<{ shopId: string; responseField: string | null; satisfactionField: string | null; responseAggregate: string; satisfactionAggregate: string; availableFields: string[] }>({ method: 'GET', url: '/customer-operations/overview/mappings', params: { shopId } }),
  updateMetricMappings: (shopId: string, data: { responseField?: string | null; satisfactionField?: string | null; responseAggregate?: string; satisfactionAggregate?: string }) =>
    request({ method: 'PATCH', url: `/customer-operations/overview/mappings/${shopId}`, data }),

  getQualityTemplates: () =>
    request<QualityInspectionTemplate[]>({ method: 'GET', url: '/customer-operations/quality/templates' }),
  createQualityTemplate: (data: Omit<QualityInspectionTemplate, 'id' | 'inspectionCount' | 'createdAt' | 'updatedAt'>) =>
    request<QualityInspectionTemplate>({ method: 'POST', url: '/customer-operations/quality/templates', data }),
  updateQualityTemplate: (id: string, data: Partial<QualityInspectionTemplate>) =>
    request<QualityInspectionTemplate>({ method: 'PATCH', url: `/customer-operations/quality/templates/${id}`, data }),
  deleteQualityTemplate: (id: string) =>
    request({ method: 'DELETE', url: `/customer-operations/quality/templates/${id}` }),
  getQualityInspections: (params?: { period?: string; agentId?: string; templateId?: string }) =>
    request<QualityInspection[]>({ method: 'GET', url: '/customer-operations/quality/inspections', params }),
  createQualityInspection: (data: {
    templateId: string;
    agentId: string;
    ticketId?: string;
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

  getProjects: () => request<ServiceProject[]>({ method: 'GET', url: '/customer-operations/projects' }),
  createProject: (data: Partial<ServiceProject>) =>
    request<ServiceProject>({ method: 'POST', url: '/customer-operations/projects', data }),
  updateProject: (id: string, data: Partial<ServiceProject>) =>
    request<ServiceProject>({ method: 'PATCH', url: `/customer-operations/projects/${id}`, data }),
  deleteProject: (id: string) => request({ method: 'DELETE', url: `/customer-operations/projects/${id}` }),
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

  getRiskRules: () => request<RiskRule[]>({ method: 'GET', url: '/customer-operations/risk/rules' }),
  createRiskRule: (data: Partial<RiskRule>) =>
    request<RiskRule>({ method: 'POST', url: '/customer-operations/risk/rules', data }),
  updateRiskRule: (id: string, data: Partial<RiskRule>) =>
    request<RiskRule>({ method: 'PATCH', url: `/customer-operations/risk/rules/${id}`, data }),
  deleteRiskRule: (id: string) => request({ method: 'DELETE', url: `/customer-operations/risk/rules/${id}` }),
  getRiskEvents: (status?: string) =>
    request<RiskEvent[]>({ method: 'GET', url: '/customer-operations/risk/events', params: { status } }),
  evaluateRisks: (params?: { period?: string; teamId?: string }) =>
    request<RiskEvent[]>({ method: 'POST', url: '/customer-operations/risk/evaluate', params }),
  updateRiskEvent: (id: string, status: RiskEvent['status']) =>
    request<RiskEvent>({ method: 'PATCH', url: `/customer-operations/risk/events/${id}`, data: { status } }),
};
