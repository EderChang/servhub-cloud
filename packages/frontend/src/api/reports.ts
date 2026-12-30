import { request } from './client';

export interface ChatReportQuery {
  from?: string;
  to?: string;
  agentId?: string;
}

export interface ChatReportSummary {
  sessions: number;
  closed: number;
  waitingNow: number;
  servingNow: number;
  onlineAgents: number;
  tickets: number;
  messages: number;
  avgMessages: number;
  avgResponseSec: number;
  avgWaitSec: number;
  avgDurationSec: number;
  avgRating: number;
  ratingCount: number;
  closeRate: number;
  ticketRate: number;
  slaRate: number;
  slaTargetSec: number;
  unanswered: number;
  abandoned: number;
  peakHour: number | null;
  peakHourCount: number;
}

export interface ChatReportDaily {
  date: string;
  sessions: number;
  closed: number;
  tickets: number;
  avgResponseSec: number;
  avgWaitSec: number;
  avgRating: number;
  ratingCount: number;
  closeRate: number;
}

export interface ChatReportAgent {
  agentId: string;
  name: string;
  online: boolean;
  sessions: number;
  closed: number;
  serving: number;
  tickets: number;
  messages: number;
  avgMessages: number;
  avgResponseSec: number;
  avgWaitSec: number;
  avgDurationSec: number;
  avgRating: number;
  ratingCount: number;
  closeRate: number;
  slaRate: number;
}

export interface ChatReportBucket {
  name: string;
  sessions: number;
  closed: number;
}

export interface ChatReportResult {
  range: { from: string; to: string };
  summary: ChatReportSummary;
  daily: ChatReportDaily[];
  hourly: number[];
  agents: ChatReportAgent[];
  ratingDist: Array<{ star: number; count: number }>;
  subjects: ChatReportBucket[];
  sources: ChatReportBucket[];
}

export interface ChatReportSessionQuery extends ChatReportQuery {
  status?: string;
  rating?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface ChatReportSessionItem {
  id: string;
  status: string;
  subject: string;
  sourceHost: string;
  customerName: string;
  customerPhone: string;
  customerCompany: string;
  agentName: string;
  queuedAt: string;
  acceptedAt: string | null;
  firstResponseAt: string | null;
  closedAt: string | null;
  waitSec: number;
  responseSec: number;
  durationSec: number;
  messageCount: number;
  rating: number | null;
  ratingComment: string;
  ticketNumber: string;
  closedByType: string;
  closedReason: string;
}

export interface ChatReportSessionResult {
  total: number;
  page: number;
  pageSize: number;
  items: ChatReportSessionItem[];
}

export const chatReportApi = {
  get: (params: ChatReportQuery) =>
    request<ChatReportResult>({
      url: '/chat/reports',
      method: 'GET',
      params,
    }),
  sessions: (params: ChatReportSessionQuery) =>
    request<ChatReportSessionResult>({
      url: '/chat/reports/sessions',
      method: 'GET',
      params,
    }),
};
