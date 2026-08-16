import { request } from './client';

export interface SlaAnalysisResult {
  total: number;
  compliant: number;
  overdue: number;
  complianceRate: number;
  avgResponseMins: number;
  avgResolveMins: number;
  overdueTickets: Array<{
    ticketId: string;
    ticketName: string;
    priority: string;
    priorityLabel: string;
    type: string;
    typeLabel: string;
    createdAt: string;
    dueDate?: string;
    responseMins?: number;
    resolveMins?: number;
    responseTarget: number;
    resolveTarget: number;
    status: string;
    statusLabel: string;
  }>;
  byPriority: Array<{ priority: string; priorityLabel: string; total: number; compliant: number; rate: number }>;
  byType: Array<{ type: string; typeLabel: string; total: number; compliant: number; rate: number }>;
}

export interface DurationAnalysisResult {
  avgResponseMins: number;
  avgProcessingMins: number;
  avgClosureMins: number;
  medianResponseMins: number;
  medianProcessingMins: number;
  medianClosureMins: number;
  byPriority: Array<{
    priority: string;
    priorityLabel: string;
    avgResponseMins: number;
    avgProcessingMins: number;
    avgClosureMins: number;
  }>;
  distribution: Array<{ range: string; responseCount: number; resolveCount: number }>;
}

export interface SliceAnalysisResult {
  groups: Array<{ key: string; label: string; value: number; count: number }>;
  total: number;
}

export interface FlowAnalysisResult {
  agentEfficiency: Array<{
    userId: string;
    userName: string;
    assigned: number;
    resolved: number;
    avgResponseMins: number;
    avgResolveMins: number;
    utilization: number;
  }>;
  crossTeamTransfers: Array<{
    fromTeam: string;
    toTeam: string;
    count: number;
    avgStayMins: number;
  }>;
  stageDwell: Array<{ stage: string; stageLabel: string; avgMins: number; maxMins: number; count: number }>;
}

export interface TimeSeriesResult {
  series: Array<{
    timestamp: string;
    created: number;
    resolved: number;
    backlog: number;
    avgResponseMins: number;
  }>;
  peakHours: Array<{ hour: number; count: number }>;
  congestionTrend: Array<{
    date: string;
    incoming: number;
    throughput: number;
    ratio: number;
  }>;
}

export interface CustomField {
  id: string;
  name: string;
  label: string;
  expression: string;
  returnType: string;
  isActive: boolean;
}

export interface WorkHoursSetting {
  workdays: number[]; // 0=周日..6=周六
  dailyStartTime: string; // HH:mm
  dailyEndTime: string; // HH:mm
  breakMinutes: number;
  holidays: string[]; // YYYY-MM-DD
  extraWorkdays: string[]; // YYYY-MM-DD
  timezone: string;
}

export interface KpiThreshold {
  good?: number;
  warn?: number;
  goodColor?: string;
  warnColor?: string;
  badColor?: string;
}

export interface KpiSettingsResult {
  viewKey: string;
  selectedKpis: string[];
  kpiOrder: string[];
  thresholds: Record<string, KpiThreshold>;
}

export interface SlaPolicy {
  id: string;
  name: string;
  ticketType: string | null;
  priority: string | null;
  teamId: string | null;
  responseTargetMins: number;
  resolveTargetMins: number;
  useWorkHours: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SlaPolicyInput {
  name: string;
  ticketType?: string;
  priority?: string;
  teamId?: string;
  responseTargetMins: number;
  resolveTargetMins: number;
  useWorkHours?: boolean;
  isActive?: boolean;
}

export interface AnalysisQueryParams {
  startDate?: string;
  endDate?: string;
  teamId?: string;
}

export const analysisApi = {
  getSla: (params?: AnalysisQueryParams) =>
    request<SlaAnalysisResult>({ method: 'GET', url: '/analysis/sla', params }),
  getDuration: (params?: AnalysisQueryParams) =>
    request<DurationAnalysisResult>({ method: 'GET', url: '/analysis/duration', params }),
  getSlice: (params?: Record<string, string>) =>
    request<SliceAnalysisResult>({ method: 'GET', url: '/analysis/slice', params }),
  getFlow: (params?: AnalysisQueryParams) =>
    request<FlowAnalysisResult>({ method: 'GET', url: '/analysis/flow', params }),
  getTimeSeries: (params?: AnalysisQueryParams & { granularity: string }) =>
    request<TimeSeriesResult>({ method: 'GET', url: '/analysis/timeseries', params }),
  listCustomFields: () =>
    request<CustomField[]>({ method: 'GET', url: '/analysis/custom-fields' }),
  createCustomField: (data: {
    name: string;
    label: string;
    expression: string;
    returnType?: string;
  }) => request<CustomField>({ method: 'POST', url: '/analysis/custom-fields', data }),
  updateCustomField: (id: string, data: Partial<CustomField>) =>
    request<CustomField>({ method: 'PUT', url: `/analysis/custom-fields/${id}`, data }),
  deleteCustomField: (id: string) =>
    request<void>({ method: 'DELETE', url: `/analysis/custom-fields/${id}` }),
  getDashboardLayout: (viewKey: string) =>
    request<string | null>({ method: 'GET', url: `/analysis/dashboard/${viewKey}` }),
  saveDashboardLayout: (viewKey: string, widgets: string) =>
    request<void>({
      method: 'PUT',
      url: `/analysis/dashboard/${viewKey}`,
      data: { widgets },
    }),
  getWorkHours: () =>
    request<WorkHoursSetting>({ method: 'GET', url: '/analysis/work-hours' }),
  saveWorkHours: (data: Partial<WorkHoursSetting>) =>
    request<WorkHoursSetting>({ method: 'PUT', url: '/analysis/work-hours', data }),
  getKpiSettings: (viewKey: string) =>
    request<KpiSettingsResult>({ method: 'GET', url: `/analysis/kpi-settings/${viewKey}` }),
  saveKpiSettings: (data: {
    viewKey: string;
    selectedKpis?: string[];
    kpiOrder?: string[];
    thresholds?: Record<string, KpiThreshold>;
  }) =>
    request<KpiSettingsResult>({ method: 'PUT', url: '/analysis/kpi-settings', data }),
  listSlaPolicies: () =>
    request<SlaPolicy[]>({ method: 'GET', url: '/analysis/sla-policies' }),
  getSlaEnumOptions: () =>
    request<{
      typeOptions: Array<{ value: string; label: string }>;
      priorityOptions: Array<{ value: string; label: string }>;
    }>({ method: 'GET', url: '/analysis/sla-enum-options' }),
  createSlaPolicy: (data: SlaPolicyInput) =>
    request<SlaPolicy>({ method: 'POST', url: '/analysis/sla-policies', data }),
  updateSlaPolicy: (id: string, data: Partial<SlaPolicyInput>) =>
    request<SlaPolicy>({ method: 'PUT', url: `/analysis/sla-policies/${id}`, data }),
  deleteSlaPolicy: (id: string) =>
    request<void>({ method: 'DELETE', url: `/analysis/sla-policies/${id}` }),
};
