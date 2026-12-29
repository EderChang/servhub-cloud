// 在线咨询（客户咨询窗口 / 客服接待窗口）接口封装
import { request, LONG_REQUEST_TIMEOUT } from './client';

export interface ChatWorkingHours {
  days: number[];
  start: string;
  end: string;
}

/** 访客表单字段（与后端 ChatFormField 对齐） */
export interface ChatFormField {
  key: string;
  label: string;
  type: 'text' | 'phone' | 'email' | 'textarea' | 'select';
  required: boolean;
  placeholder: string;
  options: string[];
  /** 映射到的客户实体字段名，空表示只记录在会话里 */
  customerField: string;
}

export interface ChatSettings {
  title: string;
  subtitle: string;
  welcome: string;
  quickQuestions: string[];
  autoAssign: boolean;
  maxSessionsPerAgent: number;
  workingHours: ChatWorkingHours;
  offlineMessage: string;
  ratingEnabled: boolean;
  ratingTags: string[];
  brandName: string;
  brandLogo: string;
  formFields: ChatFormField[];
}

export interface ChatConfig extends ChatSettings {
  online: boolean;
  inWorkingHours: boolean;
  onlineAgents: number;
  waitingCount: number;
  serverTime: string;
}

export interface ChatMessage {
  id: string;
  senderType: 'visitor' | 'agent' | 'system' | string;
  senderName: string;
  content: string;
  contentType: 'text' | 'image' | 'file' | 'system' | string;
  fileId: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string;
}

export interface PublicSessionState {
  id: string;
  status: 'waiting' | 'serving' | 'closed' | string;
  subject: string;
  queuedAt: string;
  acceptedAt: string | null;
  closedAt: string | null;
  closedByType: string | null;
  rating: number | null;
  ratingComment: string | null;
  queuePosition: number;
  online: boolean;
}

export interface PublicChatAgent {
  displayName: string;
  avatar: string | null;
}

export interface PublicSessionSnapshot {
  visitorToken: string;
  session: PublicSessionState;
  agent: PublicChatAgent | null;
  visitor: { name: string; phone: string };
  messages: ChatMessage[];
  settings: Pick<
    ChatSettings,
    'title' | 'subtitle' | 'welcome' | 'offlineMessage' | 'ratingEnabled' | 'ratingTags' | 'brandName' | 'brandLogo'
  >;
}

export interface ChatVisitorInfo {
  id: string;
  name: string;
  phone: string;
  email?: string;
  company: string;
  sourceUrl: string;
  ip: string;
  visitorKey: string;
}

export interface ChatSessionSummary {
  id: string;
  status: string;
  subject: string;
  sourceUrl: string;
  queuedAt: string;
  acceptedAt: string | null;
  closedAt: string | null;
  lastMessageAt: string;
  lastMessagePreview: string;
  visitorUnread: number;
  agentUnread: number;
  customerId?: string | null;
  ticketId?: string | null;
  ticketNumber?: string;
  rating: number | null;
  ratingComment: string | null;
  summary: string | null;
  tags: string[];
  transferCount: number;
  waitingSeconds: number;
  messageCount: number;
  visitor: ChatVisitorInfo | null;
  agent: { id: string; displayName: string; avatar: string | null } | null;
  mine: boolean;
}

export interface ChatVisitorHistoryItem {
  id: string;
  subject: string | null;
  status: string;
  rating: number | null;
  summary: string | null;
  closedAt: string | null;
  agentName: string;
}

/** 会话关联的客户实体记录 */
export interface ChatCustomerInfo {
  id: string;
  name: string;
  number: string;
  phone: string;
  email: string;
  company: string;
  type: string;
  fields: Array<{ key: string; label: string; value: string }>;
}

/** 会话关联的工单实体记录 */
export interface ChatTicketInfo {
  id: string;
  number: string;
  subject: string;
  status: string;
  statusLabel: string;
  priority: string;
  priorityLabel: string;
  type: string;
  customerId: string | null;
  customerName: string;
  createdAt: string;
}

export interface ChatSessionDetail extends ChatSessionSummary {
  ratingTags: string[];
  visitorHistory: ChatVisitorHistoryItem[];
  messages: ChatMessage[];
  customer?: ChatCustomerInfo | null;
  ticket?: ChatTicketInfo | null;
  formData?: Record<string, string>;
}

export interface ChatOverview {
  waiting: number;
  servingMine: number;
  myMaxSessions: number;
  unreadMine: number;
  closedToday: number;
  newToday: number;
  onlineAgents: number;
  avgResponseSec: number;
  avgDurationSec: number;
  satisfaction: number;
  ratingCount: number;
  inWorkingHours: boolean;
  queueIds: string[];
  myServingIds: string[];
  serverTime: string;
}

export interface ChatAgentInfo {
  id: string;
  displayName: string;
  avatar: string | null;
  online: boolean;
  load: number;
  maxSessions: number;
  isSelf: boolean;
}

export interface ChatQuickReply {
  id: string;
  category: string;
  title: string;
  content: string;
  sortOrder: number;
  enabled: boolean;
  useCount: number;
}

export interface UploadedChatFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'file';
}

/** 咨询附件地址：跟随前端 base（子路径部署同样可用） */
export function chatFileUrl(fileId: string): string {
  return `${import.meta.env.BASE_URL}api/chat/files/${fileId}`;
}

function visitorHeaders(token: string): Record<string, string> {
  return token ? { 'x-chat-token': token } : {};
}

// ───────────────────────── 访客端 ─────────────────────────

export const chatPublicApi = {
  config: () => request<ChatConfig>({ url: '/chat/public/config', method: 'GET' }),

  start: (body: {
    visitorKey?: string;
    name?: string;
    phone?: string;
    company?: string;
    subject?: string;
    sourceUrl?: string;
    referrer?: string;
    firstMessage?: string;
    email?: string;
    formData?: Record<string, string>;
  }) =>
    request<PublicSessionSnapshot>({
      url: '/chat/public/sessions',
      method: 'POST',
      data: body,
    }),

  snapshot: (sessionId: string, token: string) =>
    request<PublicSessionSnapshot>({
      url: `/chat/public/sessions/${sessionId}`,
      method: 'GET',
      headers: visitorHeaders(token),
    }),

  messages: (sessionId: string, token: string, after?: string) =>
    request<{
      status: string;
      queuePosition: number;
      agent: PublicChatAgent | null;
      rating: number | null;
      messages: ChatMessage[];
    }>({
      url: `/chat/public/sessions/${sessionId}/messages`,
      method: 'GET',
      headers: visitorHeaders(token),
      params: after ? { after } : undefined,
    }),

  send: (sessionId: string, token: string, body: { content: string; contentType?: string; fileId?: string }) =>
    request<{ message: ChatMessage }>({
      url: `/chat/public/sessions/${sessionId}/messages`,
      method: 'POST',
      headers: visitorHeaders(token),
      data: body,
    }),

  close: (sessionId: string, token: string) =>
    request<{ status: string }>({
      url: `/chat/public/sessions/${sessionId}/close`,
      method: 'POST',
      headers: visitorHeaders(token),
      data: {},
    }),

  rate: (sessionId: string, token: string, body: { score: number; comment?: string; tags?: string[] }) =>
    request<{ rating: number }>({
      url: `/chat/public/sessions/${sessionId}/rating`,
      method: 'POST',
      headers: visitorHeaders(token),
      data: body,
    }),

  upload: (sessionId: string, token: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    form.append('sessionId', sessionId);
    return request<UploadedChatFile>({
      url: '/chat/public/files',
      method: 'POST',
      headers: visitorHeaders(token),
      data: form,
      timeout: LONG_REQUEST_TIMEOUT,
    });
  },
};

// ───────────────────────── 坐席端 ─────────────────────────

export const livechatApi = {
  overview: () => request<ChatOverview>({ url: '/chat/overview', method: 'GET' }),

  listSessions: (params: { status?: string; search?: string; page?: number; pageSize?: number }) =>
    request<{ items: ChatSessionSummary[]; total: number; page: number; pageSize: number }>({
      url: '/chat/sessions',
      method: 'GET',
      params,
    }),

  sessionDetail: (id: string) =>
    request<ChatSessionDetail>({ url: `/chat/sessions/${id}`, method: 'GET' }),

  accept: (id: string) =>
    request<ChatSessionDetail>({ url: `/chat/sessions/${id}/accept`, method: 'POST', data: {} }),

  send: (id: string, body: { content: string; contentType?: string; fileId?: string }) =>
    request<{ message: ChatMessage }>({
      url: `/chat/sessions/${id}/messages`,
      method: 'POST',
      data: body,
    }),

  transfer: (id: string, body: { agentId: string; note?: string }) =>
    request<{ ok: boolean }>({ url: `/chat/sessions/${id}/transfer`, method: 'POST', data: body }),

  close: (id: string, body: { reason?: string; summary?: string; tags?: string[] }) =>
    request<{ ok: boolean }>({ url: `/chat/sessions/${id}/close`, method: 'POST', data: body }),

  updateSession: (id: string, body: { summary?: string; tags?: string[] }) =>
    request<{ ok: boolean }>({ url: `/chat/sessions/${id}`, method: 'PATCH', data: body }),

  agents: () => request<{ items: ChatAgentInfo[] }>({ url: '/chat/agents', method: 'GET' }),

  heartbeat: (body: { online?: boolean; maxSessions?: number }) =>
    request<unknown>({ url: '/chat/presence', method: 'POST', data: body }),

  quickReplies: () => request<{ items: ChatQuickReply[] }>({ url: '/chat/quick-replies', method: 'GET' }),

  createQuickReply: (body: {
    title: string;
    content: string;
    category?: string;
    sortOrder?: number;
    enabled?: boolean;
  }) => request<ChatQuickReply>({ url: '/chat/quick-replies', method: 'POST', data: body }),

  updateQuickReply: (
    id: string,
    body: { title: string; content: string; category?: string; sortOrder?: number; enabled?: boolean },
  ) => request<ChatQuickReply>({ url: `/chat/quick-replies/${id}`, method: 'PATCH', data: body }),

  deleteQuickReply: (id: string) =>
    request<{ ok: boolean }>({ url: `/chat/quick-replies/${id}`, method: 'DELETE' }),

  markQuickReplyUsed: (id: string) =>
    request<{ ok: boolean }>({ url: `/chat/quick-replies/${id}/used`, method: 'POST', data: {} }),

  getSettings: () => request<ChatSettings>({ url: '/chat/settings', method: 'GET' }),

  updateSettings: (body: Partial<ChatSettings>) =>
    request<ChatSettings>({ url: '/chat/settings', method: 'PATCH', data: body }),

  customerFields: () =>
    request<{
      entity: { id: string; name: string; label: string } | null;
      fields: Array<{ name: string; label: string; type: string }>;
    }>({ url: '/chat/customer-fields', method: 'GET' }),

  lookup: (keyword: string) =>
    request<{ customers: ChatCustomerInfo[]; tickets: ChatTicketInfo[] }>({
      url: '/chat/lookup',
      method: 'GET',
      params: { keyword },
    }),

  createTicket: (
    sessionId: string,
    body: { subject?: string; priority?: string; type?: string; description?: string; dueDate?: string },
  ) =>
    request<ChatSessionDetail>({
      url: `/chat/sessions/${sessionId}/tickets`,
      method: 'POST',
      data: body,
    }),

  linkTicket: (sessionId: string, body: { keyword?: string; ticketId?: string }) =>
    request<ChatSessionDetail>({
      url: `/chat/sessions/${sessionId}/ticket-link`,
      method: 'POST',
      data: body,
    }),

  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<UploadedChatFile>({
      url: '/chat/files',
      method: 'POST',
      data: form,
      timeout: LONG_REQUEST_TIMEOUT,
    });
  },

  workbenchLink: () =>
    request<{ origin: string; consultPath: string }>({ url: '/chat/workbench-link', method: 'GET' }),
};
