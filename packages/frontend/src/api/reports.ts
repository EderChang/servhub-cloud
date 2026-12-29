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
  avgResponseSec: number;
  avgDurationSec: number;
  avgRating: number;
  ratingCount: number;
  closeRate: number;
  ticketRate: number;
}

export interface ChatReportDaily {
  date: string;
  sessions: number;
  closed: number;
  tickets: number;
  avgResponseSec: number;
  avgRating: number;
  ratingCount: number;
}

export interface ChatReportAgent {
  agentId: string;
  name: string;
  online: boolean;
  sessions: number;
  closed: number;
  serving: number;
  tickets: number;
  avgResponseSec: number;
  avgDurationSec: number;
  avgRating: number;
  ratingCount: number;
  closeRate: number;
}

export interface ChatReportResult {
  range: { from: string; to: string };
  summary: ChatReportSummary;
  daily: ChatReportDaily[];
  hourly: number[];
  agents: ChatReportAgent[];
}

export const chatReportApi = {
  get: (params: ChatReportQuery) =>
    request<ChatReportResult>({
      url: '/chat/reports',
      method: 'GET',
      params,
    }),
};
