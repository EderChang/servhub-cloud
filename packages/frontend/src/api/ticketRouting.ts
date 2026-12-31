import { request } from './client';

export type TicketRoutingOperator =
  | 'equals'
  | 'notEquals'
  | 'contains'
  | 'notContains'
  | 'in'
  | 'notIn'
  | 'isEmpty'
  | 'isNotEmpty';

export type TicketRouteAssignmentMode =
  | 'team_only'
  | 'fixed_user'
  | 'round_robin'
  | 'least_load';

export interface TicketRoutingCondition {
  field: string;
  operator: TicketRoutingOperator;
  value?: unknown;
}

export interface TicketRoutingRule {
  id: string;
  name: string;
  description?: string | null;
  sortOrder: number;
  isActive: boolean;
  isFallback: boolean;
  logic: 'and' | 'or';
  conditions: TicketRoutingCondition[];
  assignmentMode: TicketRouteAssignmentMode;
  teamId?: string | null;
  userId?: string | null;
  teamName?: string | null;
  userName?: string | null;
  lastAssignedUserId?: string | null;
  lastAssignedUserName?: string | null;
  matchCount: number;
  lastMatchedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketRoutingRulePayload {
  name: string;
  description?: string | null;
  logic?: 'and' | 'or';
  conditions?: TicketRoutingCondition[];
  assignmentMode: TicketRouteAssignmentMode;
  teamId?: string | null;
  userId?: string | null;
  isActive?: boolean;
  isFallback?: boolean;
  sortOrder?: number;
}

export interface TicketRoutingLogItem {
  id: string;
  ticketId: string;
  ticketName?: string | null;
  ticketNumber?: string | null;
  ruleId?: string | null;
  ruleName?: string | null;
  triggerType: 'create' | 'batch_create' | 'manual' | string;
  matched: boolean;
  assignedTeamId?: string | null;
  assignedTeamName?: string | null;
  assignedToId?: string | null;
  assignedToName?: string | null;
  message?: string | null;
  operatorId?: string | null;
  operatorName?: string | null;
  createdAt: string;
}

export interface TicketRoutingOptions {
  fields: Array<{
    name: string;
    label: string;
    type: string;
    enumOptions: Array<{ value: string; label: string; color?: string }>;
  }>;
  teams: Array<{
    id: string;
    name: string;
    members: Array<{ id: string; name: string; username: string; role: string }>;
  }>;
  users: Array<{ id: string; name: string; username: string }>;
}

export interface TicketRouteResult {
  ticketId: string;
  ticketName: string;
  matched: boolean;
  skipped?: boolean;
  ruleId?: string | null;
  ruleName?: string | null;
  assignmentMode?: string | null;
  assignedTeamId?: string | null;
  assignedTeamName?: string | null;
  assignedToId?: string | null;
  assignedToName?: string | null;
  message: string;
  logId?: string | null;
}

export const ticketRoutingApi = {
  listRules: () =>
    request<TicketRoutingRule[]>({
      method: 'GET',
      url: '/tickets/routing/rules',
    }),
  createRule: (data: TicketRoutingRulePayload) =>
    request<TicketRoutingRule>({
      method: 'POST',
      url: '/tickets/routing/rules',
      data,
    }),
  updateRule: (id: string, data: Partial<TicketRoutingRulePayload>) =>
    request<TicketRoutingRule>({
      method: 'PATCH',
      url: `/tickets/routing/rules/${id}`,
      data,
    }),
  deleteRule: (id: string) =>
    request<{ success: boolean }>({
      method: 'DELETE',
      url: `/tickets/routing/rules/${id}`,
    }),
  reorderRules: (ids: string[]) =>
    request<TicketRoutingRule[]>({
      method: 'POST',
      url: '/tickets/routing/rules/reorder',
      data: { ids },
    }),
  listLogs: (params: {
    page?: number;
    pageSize?: number;
    search?: string;
    ruleId?: string;
    triggerType?: string;
    matched?: string;
  }) =>
    request<{
      items: TicketRoutingLogItem[];
      total: number;
      page: number;
      pageSize: number;
    }>({
      method: 'GET',
      url: '/tickets/routing/logs',
      params,
    }),
  getOptions: () =>
    request<TicketRoutingOptions>({
      method: 'GET',
      url: '/tickets/routing/options',
    }),
  rerouteTicket: (ticketId: string) =>
    request<TicketRouteResult>({
      method: 'POST',
      url: `/records/Ticket/${ticketId}/route`,
    }),
};
