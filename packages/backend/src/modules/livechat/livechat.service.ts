import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LivechatNotifyGateway } from './livechat-notify.gateway';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { formatPersonName, fromJsonString, toJsonString } from '../../common/utils';
import { getUploadDir, resolveAbsolutePath } from '../attachments/attachments.service';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  AGENT_ONLINE_TTL_MS,
  CHAT_SETTINGS_KEY,
  DEFAULT_CHAT_SETTINGS,
  MAX_MESSAGE_LENGTH,
  isWithinWorkingHours,
  normalizeChatSettings,
  type ChatFormField,
  type ChatSettings,
} from './livechat.settings';

/** 首响达标线（秒）：报表口径为 1 分钟内首次回复 */
const FIRST_RESPONSE_SLA_SEC = 60;
/** 访客令牌类型，与登录令牌（type=user）区分，避免被业务接口误当登录态 */
const VISITOR_TOKEN_TYPE = 'chat_visitor';
/** 访客令牌有效期：浏览器记住 7 天，过期后自动开新会话 */
const VISITOR_TOKEN_EXPIRES_IN = '7d';

export interface ChatMessageView {
  id: string;
  senderType: string;
  senderName: string;
  content: string;
  contentType: string;
  fileId: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string;
}

interface ChatVisitorView {
  id: string;
  name: string;
  phone: string;
  email: string;
  company: string;
  sourceUrl: string;
  ip: string;
  visitorKey: string;
}

interface ChatAgentView {
  id: string;
  displayName: string;
  avatar: string | null;
}

/** 会话关联的客户实体（Customer）记录 */
export interface ChatCustomerView {
  id: string;
  name: string;
  number: string;
  phone: string;
  email: string;
  company: string;
  type: string;
  fields: Array<{ key: string; label: string; value: string }>;
}

/** 会话关联的工单实体（Ticket）记录 */
export interface ChatTicketView {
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

export interface ChatSessionView {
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
  rating: number | null;
  ratingComment: string | null;
  summary: string | null;
  tags: string[];
  transferCount: number;
  waitingSeconds: number;
  messageCount: number;
  visitor: ChatVisitorView | null;
  agent: ChatAgentView | null;
  mine: boolean;
  customerId: string | null;
  ticketId: string | null;
  ticketNumber: string;
}

export interface StartSessionInput {
  visitorKey?: string;
  name?: string;
  phone?: string;
  company?: string;
  email?: string;
  subject?: string;
  sourceUrl?: string;
  referrer?: string;
  firstMessage?: string;
  /** 按窗口配置的表单字段提交的值：key = ChatFormField.key */
  formData?: Record<string, string>;
}

export interface PublicMessageInput {
  content?: string;
  contentType?: string;
  fileId?: string;
}

export interface AgentMessageInput extends PublicMessageInput {}

export interface SessionListQuery {
  status?: string;
  search?: string;
  page?: number | string;
  pageSize?: number | string;
}

export interface QuickReplyInput {
  category?: string;
  title?: string;
  content?: string;
  sortOrder?: number | string;
  enabled?: boolean;
}

/** 简易内存限流：按 key 统计单位时间内的次数，避免访客端接口被刷 */
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function assertRateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    throw new BadRequestException('操作过于频繁，请稍后再试');
  }
  if (rateBuckets.size > 5000) {
    // 防止长期运行后 Map 无限膨胀：清理已过期桶
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
}

function startOfToday(): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function normalizeText(value: unknown, maxLength = MAX_MESSAGE_LENGTH): string {
  const text = String(value ?? '')
    // 去掉控制字符，保留换行
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '') // NOSONAR 有意剔除控制字符（保留 \t\n\r）
    .trim();
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength);
}

function previewOf(contentType: string, content: string): string {
  if (contentType === 'image') return '[图片]';
  if (contentType === 'file') return '[文件]';
  return content.slice(0, 60);
}

@Injectable()
export class LivechatService {
  /** 访客追发消息提醒的会话级节流：sessionId → 最近一次提醒时间戳 */
  private readonly messageNotifyAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly settingsService: SettingsService,
    private readonly notifyGateway: LivechatNotifyGateway,
    private readonly notifications: NotificationsService,
  ) {}

  // ─────────────────────────── 配置 ───────────────────────────

  async getSettings(): Promise<ChatSettings> {
    const raw = await this.settingsService.get<unknown>(CHAT_SETTINGS_KEY, DEFAULT_CHAT_SETTINGS);
    return normalizeChatSettings(raw);
  }

  async updateSettings(patch: unknown): Promise<ChatSettings> {
    const current = await this.getSettings();
    const merged = normalizeChatSettings({
      ...current,
      ...(patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}),
    });
    await this.settingsService.set(CHAT_SETTINGS_KEY, merged, 'json');
    return merged;
  }

  private async agentMaxSessions(userId: string, settings: ChatSettings): Promise<number> {
    const presence = await this.prisma.chatAgentPresence.findFirst({ where: { userId } });
    return presence?.maxSessions ?? settings.maxSessionsPerAgent;
  }

  // ─────────────────────────── 访客端 ───────────────────────────

  /** 客户咨询窗口初始化信息：品牌、欢迎语、在线状态、排队人数 */
  async publicConfig() {
    const settings = await this.getSettings();
    const [onlineAgents, waitingCount] = await Promise.all([
      this.countOnlineAgents(),
      this.prisma.chatSession.count({ where: { status: 'waiting' } }),
    ]);
    const inWorkingHours = isWithinWorkingHours(settings);
    return {
      title: settings.title,
      subtitle: settings.subtitle,
      welcome: settings.welcome,
      quickQuestions: settings.quickQuestions,
      offlineMessage: settings.offlineMessage,
      ratingEnabled: settings.ratingEnabled,
      ratingTags: settings.ratingTags,
      brandName: settings.brandName,
      brandLogo: settings.brandLogo,
      formFields: settings.formFields,
      workingHours: settings.workingHours,
      online: inWorkingHours && onlineAgents > 0,
      inWorkingHours,
      onlineAgents,
      waitingCount,
      serverTime: new Date().toISOString(),
    };
  }

  /** 新咨询写入通知中心（铃铛未读 + 通知列表 + 浏览器推送），点击直达接待台 */
  private async notifyIncoming(
    session: { id: string; agentId?: string | null; subject?: string | null },
    visitor: { name?: string | null; phone?: string | null },
  ): Promise<void> {
    try {
      const assignedTo = session.agentId ?? null;
      const userIds = await this.incomingRecipients(assignedTo);
      if (!userIds.length) return;
      const who = visitor.name || visitor.phone || '新访客';
      const topic = session.subject ? `（${session.subject}）` : '';
      await this.notifications.createMany({
        userIds,
        type: 'livechat',
        title: assignedTo ? '有新咨询已分配给你' : '有新的客户咨询待接入',
        message: `${who} 发起了在线咨询${topic}`,
        data: {
          route: '/livechat',
          sessionId: session.id,
          status: assignedTo ? 'serving' : 'waiting',
          description: `${who} 发起了在线咨询${topic}，请及时接待`,
        },
      });
    } catch {
      // 通知失败不影响接待主流程
    }
  }

  /**
   * 接入后（及排队中）访客追发消息提醒：通知中心（铃铛未读 + 站内弹窗 + 浏览器推送）
   * + WebSocket 即时刷新信号。同一会话 20 秒内只提醒一次，防止连发消息刷屏。
   */
  private async notifyVisitorMessage(
    session: {
      id: string;
      tenantId?: string | null;
      status: string;
      agentId?: string | null;
      subject?: string | null;
      visitorId?: string | null;
    },
    message: { content: string; contentType: string },
  ): Promise<void> {
    try {
      const now = Date.now();
      const last = this.messageNotifyAt.get(session.id) ?? 0;
      if (now - last < 20_000) return;
      this.messageNotifyAt.set(session.id, now);
      if (this.messageNotifyAt.size > 500) {
        for (const [key, ts] of this.messageNotifyAt) {
          if (now - ts > 10 * 60_000) this.messageNotifyAt.delete(key);
        }
      }
      const assignedTo = session.agentId ?? null;
      const userIds = await this.incomingRecipients(assignedTo);
      if (!userIds.length) return;
      const visitor = session.visitorId
        ? await this.prisma.chatVisitor.findUnique({
            where: { id: session.visitorId },
            select: { name: true, phone: true },
          })
        : null;
      const who = visitor?.name || visitor?.phone || '访客';
      const topic = session.subject ? `（${session.subject}）` : '';
      const preview = previewOf(message.contentType, message.content);
      await this.notifications.createMany({
        userIds,
        type: 'livechat',
        title: assignedTo ? '访客发来新消息' : '咨询内有新留言',
        message: `${who}${topic}：${preview}`,
        data: {
          route: '/livechat',
          sessionId: session.id,
          status: session.status,
          kind: 'message',
          description: `${who}${topic} 追加了新消息：${preview}`,
        },
      });
      this.notifyGateway.notify(session.tenantId, {
        type: 'livechat:incoming',
        payload: {
          sessionId: session.id,
          status: session.status,
          agentId: assignedTo,
          kind: 'message',
        },
      });
    } catch {
      // 通知失败不影响接待主流程
    }
  }

  /** 接收人：已分配只发目标坐席；未分配则发所有具备接待权限的活跃用户 */
  private async incomingRecipients(assignedTo: string | null): Promise<string[]> {
    if (assignedTo) {
      const target = await this.prisma.user.findFirst({
        where: { id: assignedTo, status: 'active', deletedAt: null },
        select: { id: true },
      });
      return target ? [target.id] : [];
    }
    const users = await this.prisma.user.findMany({
      where: {
        status: 'active',
        deletedAt: null,
        OR: [
          { roles: { some: { role: { name: 'admin' } } } },
          {
            roles: {
              some: { role: { permissions: { some: { entity: 'LiveChat', action: 'read' } } } },
            },
          },
        ],
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  /** 访客发起咨询：复用 12 小时内的进行中会话，否则新建排队会话 */
  async startSession(input: StartSessionInput, meta: { ip: string; userAgent: string }) {
    assertRateLimit(`start:${meta.ip}`, 10, 60 * 1000);

    const visitorKey = this.normalizeVisitorKey(input.visitorKey);
    const sourceUrl = normalizeText(input.sourceUrl, 500);
    const referrer = normalizeText(input.referrer, 500);

    const settings = await this.getSettings();
    const formValues = this.collectFormValues(settings.formFields, input);
    // 访客档案展示字段优先取表单里映射到称呼 / 手机号 / 公司 / 邮箱的填写值
    const name = normalizeText(input.name, 40) || formValues.name || '';
    const phone = normalizeText(input.phone, 30) || formValues.phone || '';
    const company = normalizeText(input.company, 80) || formValues.company || '';
    const email = normalizeText(input.email, 80) || formValues.email || '';
    // 访客填写的资料同步到「客户」实体：命中已有客户则补齐字段，否则新建客户
    const syncedCustomerId = await this.syncCustomerFromForm(formValues, settings.formFields);

    let visitor = await this.prisma.chatVisitor.findFirst({ where: { visitorKey } });
    if (visitor) {
      visitor = await this.prisma.chatVisitor.update({
        where: { id: visitor.id },
        data: {
          name: name || visitor.name,
          phone: phone || visitor.phone,
          company: company || visitor.company,
          email: email || visitor.email,
          sourceUrl: sourceUrl || visitor.sourceUrl,
          referrer: referrer || visitor.referrer,
          formData: toJsonString(formValues),
          lastSeenAt: new Date(),
          ip: meta.ip || visitor.ip,
          userAgent: meta.userAgent || visitor.userAgent,
        },
      });
    } else {
      visitor = await this.prisma.chatVisitor.create({
        data: {
          visitorKey,
          name: name || null,
          phone: phone || null,
          company: company || null,
          email: email || null,
          sourceUrl: sourceUrl || null,
          referrer: referrer || null,
          formData: toJsonString(formValues),
          ip: meta.ip || null,
          userAgent: meta.userAgent || null,
        },
      });
    }

    // 12 小时内在排队/接待中的会话直接续用，避免访客刷新页面产生重复会话
    const openSession = await this.prisma.chatSession.findFirst({
      where: {
        visitorId: visitor.id,
        status: { in: ['waiting', 'serving'] },
        lastMessageAt: { gte: new Date(Date.now() - 12 * 60 * 60 * 1000) },
      },
      orderBy: { lastMessageAt: 'desc' },
    });

    if (openSession) {
      if (syncedCustomerId && !openSession.customerId) {
        await this.prisma.chatSession.update({
          where: { id: openSession.id },
          data: { customerId: syncedCustomerId },
        });
      }
      const firstMessage = normalizeText(input.firstMessage);
      if (firstMessage) {
        await this.appendVisitorMessage(openSession.id, firstMessage, 'text', null, visitor.id);
        this.notifyGateway.notify(openSession.tenantId, {
          type: 'livechat:message',
          payload: {
            sessionId: openSession.id,
            status: openSession.status,
            agentId: openSession.agentId,
            visitorName: visitor.name ?? '',
            visitorPhone: visitor.phone ?? '',
          },
        });
      }
      return this.publicSnapshot(openSession.id);
    }

    const autoAgent = settings.autoAssign ? await this.pickLeastLoadedAgent(settings) : null;
    const now = new Date();
    const session = await this.prisma.chatSession.create({
      data: {
        visitorId: visitor.id,
        status: autoAgent ? 'serving' : 'waiting',
        subject: normalizeText(input.subject, 40) || null,
        sourceUrl: sourceUrl || null,
        agentId: autoAgent,
        acceptedAt: autoAgent ? now : null,
        queuedAt: now,
        lastMessageAt: now,
        lastMessagePreview: '',
        customerId: syncedCustomerId,
      },
    });

    await this.prisma.chatMessage.create({
      data: {
        sessionId: session.id,
        senderType: 'system',
        senderName: '系统',
        content: settings.welcome,
        contentType: 'system',
      },
    });

    if (autoAgent) {
      const agentName = await this.agentName(autoAgent);
      await this.appendSystemMessage(session.id, `客服 ${agentName} 已接入，正在为您服务`);
    } else {
      const inWorkingHours = isWithinWorkingHours(settings);
      await this.appendSystemMessage(
        session.id,
        inWorkingHours
          ? '已收到您的咨询，正在为您接入人工客服，请稍候…'
          : settings.offlineMessage,
      );
    }

    const firstMessage = normalizeText(input.firstMessage);
    if (firstMessage) {
      await this.appendVisitorMessage(session.id, firstMessage, 'text', null, visitor.id);
    }

    // 服务端实时推送：坐席无论停在哪一页、哪一标签页都能秒级收到提醒
    this.notifyGateway.notify(session.tenantId, {
      type: 'livechat:incoming',
      payload: {
        sessionId: session.id,
        status: session.status,
        agentId: autoAgent,
        subject: session.subject,
        visitorName: visitor.name ?? '',
        visitorPhone: visitor.phone ?? '',
        queuedAt: session.queuedAt.toISOString(),
      },
    });
    await this.notifyIncoming(session, visitor);

    return this.publicSnapshot(session.id);
  }

  /** 访客凭令牌读取自己的会话快照 */
  async publicSession(sessionId: string, token: string) {
    await this.requireVisitorSession(sessionId, token);
    return this.publicSnapshot(sessionId);
  }

  /** 访客端会话快照（含消息与排队位次） */
  async publicSnapshot(sessionId: string) {    const session = await this.prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: { visitor: true, agent: true },
    });
    if (!session) throw new NotFoundException('会话不存在或已失效');

    const messages = await this.prisma.chatMessage.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
      take: 300,
    });
    const settings = await this.getSettings();
    const queuePosition =
      session.status === 'waiting'
        ? await this.prisma.chatSession.count({
            where: { status: 'waiting', queuedAt: { lt: session.queuedAt } },
          })
        : 0;

    if (session.visitorUnread > 0) {
      await this.prisma.chatSession.update({
        where: { id: session.id },
        data: { visitorUnread: 0 },
      });
    }

    return {
      visitorToken: await this.signVisitorToken(session.id),
      session: {
        id: session.id,
        status: session.status,
        subject: session.subject,
        queuedAt: session.queuedAt.toISOString(),
        acceptedAt: session.acceptedAt?.toISOString() ?? null,
        closedAt: session.closedAt?.toISOString() ?? null,
        closedByType: session.closedByType,
        rating: session.rating,
        ratingComment: session.ratingComment,
        queuePosition,
        online: isWithinWorkingHours(settings) && (await this.countOnlineAgents()) > 0,
      },
      agent: session.agent
        ? {
            displayName: formatPersonName(session.agent, session.agent.username),
            avatar: session.agent.avatar ?? null,
          }
        : null,
      visitor: { name: session.visitor.name ?? '', phone: session.visitor.phone ?? '' },
      messages: messages.map((message) => this.toMessageView(message)),
      settings: {
        title: settings.title,
        subtitle: settings.subtitle,
        welcome: settings.welcome,
        offlineMessage: settings.offlineMessage,
        ratingEnabled: settings.ratingEnabled,
        ratingTags: settings.ratingTags,
        brandName: settings.brandName,
        brandLogo: settings.brandLogo,
        formFields: settings.formFields,
      },
    };
  }

  /** 访客轮询：只取 after（ISO 时间）之后的新消息，降低轮询开销 */
  async publicMessages(sessionId: string, token: string, after?: string) {
    const session = await this.requireVisitorSession(sessionId, token);
    const afterDate = after ? new Date(after) : null;
    const where =
      afterDate && !Number.isNaN(afterDate.getTime())
        ? { sessionId, createdAt: { gte: afterDate } }
        : { sessionId };
    const messages = await this.prisma.chatMessage.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: 300,
    });
    if (session.visitorUnread > 0) {
      await this.prisma.chatSession.update({
        where: { id: session.id },
        data: { visitorUnread: 0 },
      });
    }
    const latest = await this.prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: { agent: true },
    });
    const queuePosition =
      latest && latest.status === 'waiting'
        ? await this.prisma.chatSession.count({
            where: { status: 'waiting', queuedAt: { lt: latest.queuedAt } },
          })
        : 0;

    return {
      status: latest?.status ?? session.status,
      queuePosition,
      agent: latest?.agent
        ? { displayName: formatPersonName(latest.agent, latest.agent.username) }
        : null,
      rating: latest?.rating ?? null,
      messages: messages.map((message) => this.toMessageView(message)),
    };
  }

  /** 访客发消息：排队中也可以留言，接入后坐席能看到完整上下文 */
  async publicSend(sessionId: string, token: string, input: PublicMessageInput, ip: string) {
    assertRateLimit(`send:${sessionId}`, 40, 60 * 1000);
    const session = await this.requireVisitorSession(sessionId, token);
    if (session.status === 'closed') {
      throw new BadRequestException('会话已结束，请重新发起咨询');
    }
    const contentType = this.normalizeContentType(input.contentType, ['text', 'image', 'file']);
    const message = await this.appendVisitorMessage(
      sessionId,
      input.content,
      contentType,
      input.fileId,
      session.visitorId,
      ip,
    );
    // 接入后访客追发消息同样要有提醒，不能只在会话建立时通知一次
    await this.notifyVisitorMessage(session, message);
    return { message: this.toMessageView(message) };
  }

  /** 访客主动结束会话 */
  async publicClose(sessionId: string, token: string) {
    const session = await this.requireVisitorSession(sessionId, token);
    if (session.status === 'closed') return { status: 'closed' };
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        status: 'closed',
        closedAt: new Date(),
        closedByType: 'visitor',
        closedReason: '访客主动结束',
        agentUnread: { increment: 1 },
      },
    });
    await this.appendSystemMessage(sessionId, '访客已结束本次会话');
    return { status: 'closed' };
  }

  /** 访客满意度评价：仅已结束会话可评一次 */
  async publicRate(
    sessionId: string,
    token: string,
    input: { score?: number; comment?: string; tags?: string[] },
  ) {
    const session = await this.requireVisitorSession(sessionId, token);
    if (session.status !== 'closed') {
      throw new BadRequestException('会话结束后才能评价');
    }
    const settings = await this.getSettings();
    if (!settings.ratingEnabled) throw new BadRequestException('当前未开启满意度评价');
    if (session.rating) throw new BadRequestException('该会话已评价过');
    const score = Number(input.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      throw new BadRequestException('请给出 1-5 星的评价');
    }
    const tags = Array.isArray(input.tags)
      ? input.tags.map((tag) => normalizeText(tag, 20)).filter(Boolean).slice(0, 6)
      : [];
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        rating: score,
        ratingComment: normalizeText(input.comment, 500) || null,
        ratingTags: toJsonString(tags),
      },
    });
    return { rating: score };
  }

  // ─────────────────────────── 坐席端 ───────────────────────────

  /** 会话列表：待接入（公共池）/ 接待中 / 已结束 */
  async listSessions(user: AuthenticatedUser, query: SessionListQuery) {
    await this.touchPresence(user.id);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
    const status = ['waiting', 'serving', 'closed', 'all'].includes(String(query.status))
      ? String(query.status)
      : 'waiting';
    const seeAll = this.canSeeAll(user);

    const where: Record<string, unknown> = {};
    if (status === 'waiting') {
      where.status = 'waiting';
    } else if (status === 'serving') {
      where.status = 'serving';
      if (!seeAll) where.agentId = user.id;
    } else if (status === 'closed') {
      where.status = 'closed';
      if (!seeAll) where.agentId = user.id;
    } else if (!seeAll) {
      where.OR = [{ status: 'waiting' }, { agentId: user.id }];
    }

    const search = normalizeText(query.search, 60);
    if (search) {
      const visitorFilter = {
        OR: [
          { name: { contains: search } },
          { phone: { contains: search } },
          { company: { contains: search } },
        ],
      };
      where.AND = [
        {
          OR: [
            { visitor: visitorFilter },
            { lastMessagePreview: { contains: search } },
            { subject: { contains: search } },
          ],
        },
      ];
    }

    const orderBy =
      status === 'waiting'
        ? [{ queuedAt: 'asc' as const }]
        : [{ lastMessageAt: 'desc' as const }];

    const [total, rows] = await Promise.all([
      this.prisma.chatSession.count({ where }),
      this.prisma.chatSession.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          visitor: true,
          agent: true,
          _count: { select: { messages: true } },
        },
      }),
    ]);

    // 老会话可能没有 customerId：按访客手机号 / 历史会话补上，接待台直接带出客户资料
    await this.resolveSessionCustomers(rows);

    return {
      items: rows.map((row) => this.toSessionView(row, user.id)),
      total,
      page,
      pageSize,
    };
  }

  /** 会话详情：消息记录 + 该访客的历史咨询 */
  async sessionDetail(user: AuthenticatedUser, sessionId: string) {
    await this.touchPresence(user.id);
    const session = await this.prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: { visitor: true, agent: true, _count: { select: { messages: true } } },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (!this.canAccessSession(user, session)) {
      throw new ForbiddenException('该会话由其他客服接待，无法查看');
    }

    const [messages, history] = await Promise.all([
      this.prisma.chatMessage.findMany({
        where: { sessionId },
        orderBy: { createdAt: 'asc' },
        take: 400,
      }),
      this.prisma.chatSession.findMany({
        where: { visitorId: session.visitorId, id: { not: sessionId } },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: { agent: true },
      }),
    ]);

    if (session.agentUnread > 0) {
      await this.prisma.chatSession.update({
        where: { id: sessionId },
        data: { agentUnread: 0 },
      });
    }

    await this.resolveSessionCustomers([session]);

    const [customer, ticket] = await Promise.all([
      session.customerId ? this.customerViewById(session.customerId) : Promise.resolve(null),
      session.ticketId ? this.ticketViewById(session.ticketId) : Promise.resolve(null),
    ]);

    return {
      ...this.toSessionView(session, user.id),
      customer,
      ticket,
      formData: fromJsonString<Record<string, string>>(session.visitor.formData, {}),
      summary: session.summary,
      ratingComment: session.ratingComment,
      ratingTags: fromJsonString<string[]>(session.ratingTags, []),
      visitorHistory: history.map((item) => ({
        id: item.id,
        subject: item.subject,
        status: item.status,
        rating: item.rating,
        summary: item.summary,
        closedAt: item.closedAt?.toISOString() ?? null,
        agentName: item.agent ? formatPersonName(item.agent, item.agent.username) : '',
      })),
      messages: messages.map((message) => this.toMessageView(message)),
    };
  }

  /** 客户实体可选字段：供窗口设置里「从客户字段添加」 */
  async customerFieldCatalog() {
    const entity = await this.customerEntity();
    if (!entity) return { entity: null, fields: [] };
    return {
      entity: { id: entity.id, name: entity.name, label: entity.label },
      fields: entity.fields
        .filter((field: any) => ['varchar', 'text', 'email', 'phone', 'url'].includes(field.type))
        .map((field: any) => ({ name: field.name, label: field.label, type: field.type })),
    };
  }

  /** 工单 / 客户联想：按工单号、客户名称、手机号搜索，供接待台右侧引用 */
  async lookup(keyword?: string) {
    const kw = normalizeText(keyword, 80);
    if (!kw) return { customers: [] as ChatCustomerView[], tickets: [] as ChatTicketView[] };
    const [customerEntity, ticketEntity] = await Promise.all([
      this.customerEntity(),
      this.ticketEntity(),
    ]);
    const [customerRows, ticketRows] = await Promise.all([
      customerEntity
        ? this.prisma.record.findMany({
            where: {
              entityId: customerEntity.id,
              deletedAt: null,
              OR: [{ name: { contains: kw } }, { data: { contains: kw } }],
            },
            orderBy: { updatedAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
      ticketEntity
        ? this.prisma.record.findMany({
            where: {
              entityId: ticketEntity.id,
              deletedAt: null,
              OR: [{ name: { contains: kw } }, { data: { contains: kw } }],
            },
            orderBy: { updatedAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
    ]);

    const customerIds = Array.from(
      new Set(
        ticketRows
          .map((row: any) => String(fromJsonString<Record<string, unknown>>(row.data, {}).customerId ?? ''))
          .filter(Boolean),
      ),
    );
    const customerNameMap = new Map<string, string>();
    if (customerIds.length > 0) {
      const rows = await this.prisma.record.findMany({ where: { id: { in: customerIds } } });
      rows.forEach((row: any) => customerNameMap.set(row.id, row.name));
    }

    return {
      customers: customerRows.map((row: any) => this.toCustomerView(row, customerEntity?.fields ?? [])),
      tickets: ticketRows.map((row: any) =>
        this.toTicketView(row, ticketEntity?.fields ?? [], customerNameMap.get(String(fromJsonString<Record<string, unknown>>(row.data, {}).customerId ?? '')) ?? ''),
      ),
    };
  }

  /** 由当前会话发起工单：自动带上客户实体，并回写到会话 */
  async createTicketForSession(
    user: AuthenticatedUser,
    sessionId: string,
    input: { subject?: string; priority?: string; type?: string; description?: string; dueDate?: string },
  ) {
    const session = await this.prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: { visitor: true },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (!this.canAccessSession(user, session)) throw new ForbiddenException('该会话由其他客服接待');
    const entity = await this.ticketEntity();
    if (!entity) throw new BadRequestException('系统缺少「工单」实体，请先在实体管理中初始化');

    const fieldMap = new Map<string, any>(entity.fields.map((field: any) => [field.name, field]));
    const customerId =
      session.customerId ??
      (await this.syncCustomerFromForm(
        this.collectVisitorValues(session.visitor),
        (await this.getSettings()).formFields,
      ));

    const subject =
      normalizeText(input.subject, 200) ||
      `在线咨询：${session.visitor.name || session.visitor.phone || '访客'}`;
    const description =
      normalizeText(input.description, 2000) ||
      session.summary ||
      `来源：在线咨询
主题：${session.subject || '未选主题'}
访客留言：${session.lastMessagePreview || '无'}`;
    const priority = ['low', 'medium', 'high', 'urgent'].includes(String(input.priority))
      ? String(input.priority)
      : 'medium';
    const type = ['question', 'incident', 'problem', 'change', 'complaint'].includes(String(input.type))
      ? String(input.type)
      : 'question';

    const data: Record<string, unknown> = {};
    const put = (name: string, value: unknown) => {
      if (fieldMap.has(name) && value !== undefined && value !== null && value !== '') data[name] = value;
    };
    put('subject', subject);
    put('status', 'open');
    put('priority', priority);
    put('type', type);
    put('source', 'web');
    put('description', description);
    put('customerId', customerId);
    put('tags', []);
    const numberField = fieldMap.get('ticketNumber');
    if (numberField) {
      data.ticketNumber = await this.nextAutoNumber(entity.id, numberField);
    }
    if (input.dueDate) {
      const due = new Date(input.dueDate);
      if (!Number.isNaN(due.getTime())) put('dueDate', due.toISOString());
    }

    const record = await this.prisma.record.create({
      data: {
        entityId: entity.id,
        name: subject,
        data: toJsonString(data),
        createdById: user.id,
        updatedById: user.id,
      },
    });

    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        ticketId: record.id,
        ticketNumber: String(data.ticketNumber ?? ''),
        ...(customerId ? { customerId } : {}),
      },
    });
    await this.appendSystemMessage(
      sessionId,
      `已为本次咨询创建工单 ${String(data.ticketNumber ?? '')}，可在「工单」模块继续跟进`,
    );
    return this.sessionDetail(user, sessionId);
  }

  /** 引用已有工单：按工单号或客户名称匹配，并回写到会话 */
  async linkTicketForSession(
    user: AuthenticatedUser,
    sessionId: string,
    input: { keyword?: string; ticketId?: string },
  ) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('会话不存在');
    if (!this.canAccessSession(user, session)) throw new ForbiddenException('该会话由其他客服接待');
    const entity = await this.ticketEntity();
    if (!entity) throw new BadRequestException('系统缺少「工单」实体，请先在实体管理中初始化');

    let record: any = null;
    if (input.ticketId) {
      record = await this.prisma.record.findFirst({
        where: { id: String(input.ticketId), entityId: entity.id, deletedAt: null },
      });
      if (!record) throw new NotFoundException('工单不存在或已删除');
    } else {
      const keyword = normalizeText(input.keyword, 80);
      if (!keyword) throw new BadRequestException('请填写工单号或客户名称');
      const rows = await this.prisma.record.findMany({
        where: {
          entityId: entity.id,
          deletedAt: null,
          OR: [{ name: { contains: keyword } }, { data: { contains: keyword } }],
        },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      });
      // 工单号精确命中优先，其次按客户名称/主题模糊命中
      record =
        rows.find(
          (row: any) =>
            String(fromJsonString<Record<string, unknown>>(row.data, {}).ticketNumber ?? '').toLowerCase() ===
            keyword.toLowerCase(),
        ) ?? rows[0];
      if (!record) throw new NotFoundException('没有找到匹配的工单，请确认工单号或客户名称');
    }

    const data = fromJsonString<Record<string, unknown>>(record.data, {});
    const ticketCustomerId = data.customerId ? String(data.customerId) : null;
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        ticketId: record.id,
        ticketNumber: String(data.ticketNumber ?? record.name),
        ...(ticketCustomerId && !session.customerId ? { customerId: ticketCustomerId } : {}),
      },
    });
    await this.appendSystemMessage(
      sessionId,
      `已关联工单 ${String(data.ticketNumber ?? record.name)}`,
    );
    return this.sessionDetail(user, sessionId);
  }

  /** 接入会话（原子抢占，避免两个坐席同时接入同一访客） */
  async acceptSession(user: AuthenticatedUser, sessionId: string) {
    const settings = await this.getSettings();
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('会话不存在');
    if (session.status === 'closed') throw new BadRequestException('会话已结束');
    if (session.agentId && session.agentId !== user.id) {
      throw new BadRequestException('该会话已由其他客服接入');
    }
    if (session.status === 'serving' && session.agentId === user.id) {
      return this.sessionDetail(user, sessionId);
    }

    const activeCount = await this.prisma.chatSession.count({
      where: { agentId: user.id, status: 'serving' },
    });
    const maxSessions = await this.agentMaxSessions(user.id, settings);
    if (activeCount >= maxSessions) {
      throw new BadRequestException(`同时接待已达上限（${maxSessions} 个），请先结束部分会话`);
    }

    const now = new Date();
    const updated = await this.prisma.chatSession.updateMany({
      where: { id: sessionId, status: 'waiting' },
      data: {
        status: 'serving',
        agentId: user.id,
        acceptedAt: now,
        agentUnread: 0,
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException('该会话刚被其他客服接入，请刷新列表');
    }

    const agentName = formatPersonName(user, user.username);
    await this.appendSystemMessage(sessionId, `客服 ${agentName} 已接入，正在为您服务`);
    await this.touchPresence(user.id);
    return this.sessionDetail(user, sessionId);
  }

  /** 坐席回复：首次回复会记录首响时间，用于服务指标 */
  async agentSend(user: AuthenticatedUser, sessionId: string, input: AgentMessageInput) {
    const session = await this.requireServingSession(user, sessionId);
    const contentType = this.normalizeContentType(input.contentType, ['text', 'image', 'file']);
    const content = normalizeText(input.content, contentType === 'text' ? MAX_MESSAGE_LENGTH : 300);
    if (contentType === 'text' && !content) {
      throw new BadRequestException('消息内容不能为空');
    }
    if (contentType !== 'text' && !input.fileId) {
      throw new BadRequestException('缺少附件标识');
    }
    let fileName: string | null = null;
    let fileSize: number | null = null;
    if (input.fileId) {
      const file = await this.prisma.chatFile.findUnique({ where: { id: input.fileId } });
      if (!file) throw new BadRequestException('附件不存在或已过期');
      fileName = file.name;
      fileSize = file.size;
    }

    const now = new Date();
    const message = await this.prisma.chatMessage.create({
      data: {
        sessionId,
        senderType: 'agent',
        senderId: user.id,
        senderName: formatPersonName(user, user.username),
        content,
        contentType,
        fileId: input.fileId ?? null,
        meta: toJsonString({ fileName, fileSize }),
      },
    });
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        lastMessageAt: now,
        lastMessagePreview: previewOf(contentType, content),
        visitorUnread: { increment: 1 },
        agentUnread: 0,
        firstResponseAt: session.firstResponseAt ?? now,
      },
    });
    await this.touchPresence(user.id);
    return { message: this.toMessageView(message) };
  }

  /** 转接给其他坐席 */
  async transferSession(
    user: AuthenticatedUser,
    sessionId: string,
    input: { agentId?: string; note?: string },
  ) {
    const session = await this.requireServingSession(user, sessionId);
    const targetId = String(input.agentId ?? '').trim();
    if (!targetId) throw new BadRequestException('请选择要转接的客服');
    if (targetId === user.id) throw new BadRequestException('不能转接给自己');
    const target = await this.prisma.user.findFirst({
      where: { id: targetId, status: 'active', deletedAt: null },
    });
    if (!target) throw new BadRequestException('目标客服不存在或已停用');

    const fromName = formatPersonName(user, user.username);
    const targetName = formatPersonName(target, target.username);
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        agentId: targetId,
        status: 'serving',
        acceptedAt: new Date(),
        transferCount: { increment: 1 },
        agentUnread: { increment: 1 },
      },
    });
    const note = normalizeText(input.note, 300);
    await this.appendSystemMessage(
      sessionId,
      `会话由 ${fromName} 转接给 ${targetName}${note ? `：${note}` : ''}`,
    );
    this.notifyGateway.notify(session.tenantId, {
      type: 'livechat:incoming',
      payload: {
        sessionId,
        status: 'serving',
        agentId: targetId,
        subject: session.subject,
        visitorName: '',
        visitorPhone: '',
        queuedAt: session.queuedAt.toISOString(),
      },
    });
    await this.notifyIncoming(
      { id: sessionId, agentId: targetId, subject: session.subject },
      { name: null, phone: null },
    );
    return { ok: true };
  }

  /** 结束会话：可同时写入小结与标签 */
  async closeSession(
    user: AuthenticatedUser,
    sessionId: string,
    input: { reason?: string; summary?: string; tags?: string[] },
  ) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('会话不存在');
    if (!this.canAccessSession(user, session)) {
      throw new ForbiddenException('该会话由其他客服接待，无法结束');
    }
    if (session.status === 'closed') return { ok: true };

    const tags = Array.isArray(input.tags)
      ? input.tags.map((tag) => normalizeText(tag, 20)).filter(Boolean).slice(0, 10)
      : fromJsonString<string[]>(session.tags, []);
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        status: 'closed',
        closedAt: new Date(),
        closedByType: 'agent',
        closedReason: normalizeText(input.reason, 60) || '客服结束会话',
        summary: normalizeText(input.summary, 1000) || session.summary,
        tags: toJsonString(tags),
        visitorUnread: { increment: 1 },
      },
    });
    await this.appendSystemMessage(sessionId, '客服已结束本次会话，感谢您的咨询');
    await this.touchPresence(user.id);
    return { ok: true };
  }

  /** 会话小结 / 标签补充 */
  async updateSession(
    user: AuthenticatedUser,
    sessionId: string,
    input: { summary?: string; tags?: string[] },
  ) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('会话不存在');
    if (!this.canAccessSession(user, session)) {
      throw new ForbiddenException('无权修改该会话');
    }
    const tags = Array.isArray(input.tags)
      ? input.tags.map((tag) => normalizeText(tag, 20)).filter(Boolean).slice(0, 10)
      : fromJsonString<string[]>(session.tags, []);
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        summary:
          input.summary === undefined ? session.summary : normalizeText(input.summary, 1000),
        tags: toJsonString(tags),
      },
    });
    return { ok: true };
  }

  /** 接待台顶部指标 */
  async overview(user: AuthenticatedUser) {
    await this.touchPresence(user.id);
    const settings = await this.getSettings();
    const today = startOfToday();
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      waiting,
      servingMine,
      closedToday,
      newToday,
      onlineAgents,
      responseSamples,
      durationSamples,
      ratingSamples,
      unreadAgg,
      myMax,
      queueRows,
      mineRows,
    ] = await Promise.all([
      this.prisma.chatSession.count({ where: { status: 'waiting' } }),
      this.prisma.chatSession.count({ where: { status: 'serving', agentId: user.id } }),
      this.prisma.chatSession.count({ where: { status: 'closed', closedAt: { gte: today } } }),
      this.prisma.chatSession.count({ where: { createdAt: { gte: today } } }),
      this.countOnlineAgents(),
      this.prisma.chatSession.findMany({
        where: { firstResponseAt: { not: null }, acceptedAt: { gte: weekAgo } },
        select: { acceptedAt: true, firstResponseAt: true },
        take: 300,
        orderBy: { acceptedAt: 'desc' },
      }),
      this.prisma.chatSession.findMany({
        where: { status: 'closed', closedAt: { gte: weekAgo }, acceptedAt: { not: null } },
        select: { acceptedAt: true, closedAt: true },
        take: 300,
        orderBy: { closedAt: 'desc' },
      }),
      this.prisma.chatSession.aggregate({
        where: { rating: { not: null }, closedAt: { gte: weekAgo } },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.chatSession.aggregate({
        where: { agentId: user.id, agentUnread: { gt: 0 } },
        _sum: { agentUnread: true },
      }),
      this.agentMaxSessions(user.id, settings),
      this.prisma.chatSession.findMany({
        where: { status: 'waiting' },
        select: { id: true },
        take: 50,
        orderBy: { queuedAt: 'desc' },
      }),
      this.prisma.chatSession.findMany({
        where: { status: 'serving', agentId: user.id },
        select: { id: true },
        take: 50,
        orderBy: { acceptedAt: 'desc' },
      }),
    ]);

    const avgResponseSec =
      responseSamples.length === 0
        ? 0
        : Math.round(
            responseSamples.reduce(
              (sum, item) =>
                sum + ((item.firstResponseAt as Date).getTime() - (item.acceptedAt as Date).getTime()) / 1000,
              0,
            ) / responseSamples.length,
          );
    const avgDurationSec =
      durationSamples.length === 0
        ? 0
        : Math.round(
            durationSamples.reduce(
              (sum, item) =>
                sum + ((item.closedAt as Date).getTime() - (item.acceptedAt as Date).getTime()) / 1000,
              0,
            ) / durationSamples.length,
          );

    return {
      waiting,
      servingMine,
      myMaxSessions: myMax,
      unreadMine: unreadAgg._sum.agentUnread ?? 0,
      closedToday,
      newToday,
      onlineAgents,
      avgResponseSec,
      avgDurationSec,
      satisfaction: ratingSamples._avg.rating ? Number(ratingSamples._avg.rating.toFixed(2)) : 0,
      ratingCount: ratingSamples._count._all,
      inWorkingHours: isWithinWorkingHours(settings),
      queueIds: queueRows.map((row) => row.id),
      myServingIds: mineRows.map((row) => row.id),
      serverTime: new Date().toISOString(),
    };
  }

  /** 客服中心报表：会话量、服务水平、坐席绩效与各类分布 */
  async reports(
    user: AuthenticatedUser,
    query: { from?: string; to?: string; agentId?: string },
  ) {
    const toRaw = query.to ? new Date(query.to) : new Date();
    const fromRaw = query.from ? new Date(query.from) : new Date(startOfToday());
    const from = Number.isNaN(fromRaw.getTime()) ? new Date(startOfToday()) : fromRaw;
    const to = Number.isNaN(toRaw.getTime()) ? new Date() : toRaw;
    const scopeAgentId = this.resolveReportAgent(user, query.agentId);

    const [rows, waitingNow, servingNow, onlineAgents, presences] = await Promise.all([
      this.prisma.chatSession.findMany({
        where: {
          createdAt: { gte: from, lte: to },
          ...(scopeAgentId ? { agentId: scopeAgentId } : {}),
        },
        select: {
          id: true,
          status: true,
          agentId: true,
          queuedAt: true,
          acceptedAt: true,
          firstResponseAt: true,
          closedAt: true,
          rating: true,
          ticketNumber: true,
          subject: true,
          sourceUrl: true,
          createdAt: true,
          closedByType: true,
          closedReason: true,
          visitor: { select: { name: true } },
          agent: { select: { id: true, username: true, firstName: true, lastName: true } },
          _count: { select: { messages: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 20000,
      }),
      this.prisma.chatSession.count({ where: { status: 'waiting' } }),
      this.prisma.chatSession.count({ where: { status: 'serving' } }),
      this.countOnlineAgents(),
      this.prisma.chatAgentPresence.findMany({
        where: { online: true, lastActiveAt: { gte: new Date(Date.now() - AGENT_ONLINE_TTL_MS) } },
        select: { userId: true },
      }),
    ]);

    const pad = (value: number) => String(value).padStart(2, '0');
    const dayKey = (date: Date) =>
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const seconds = (end: Date | null, start: Date | null) =>
      end && start ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000)) : null;
    const hostOf = (value: string | null) => {
      if (!value) return '未记录';
      try {
        return new URL(value).host || '未记录';
      } catch {
        return '未记录';
      }
    };

    const dailyMap = new Map<
      string,
      {
        date: string;
        sessions: number;
        closed: number;
        tickets: number;
        responseSum: number;
        responseCount: number;
        waitSum: number;
        waitCount: number;
        ratingSum: number;
        ratingCount: number;
      }
    >();
    const hourly = Array.from({ length: 24 }, () => 0);
    const ratingDist = [0, 0, 0, 0, 0];
    const subjectMap = new Map<string, { name: string; sessions: number; closed: number }>();
    const sourceMap = new Map<string, { name: string; sessions: number; closed: number }>();
    const agentMap = new Map<
      string,
      {
        agentId: string;
        name: string;
        sessions: number;
        closed: number;
        serving: number;
        responseSum: number;
        responseCount: number;
        waitSum: number;
        waitCount: number;
        durationSum: number;
        durationCount: number;
        ratingSum: number;
        ratingCount: number;
        tickets: number;
        messages: number;
        slaCount: number;
      }
    >();

    let closed = 0;
    let responseSum = 0;
    let responseCount = 0;
    let waitSum = 0;
    let waitCount = 0;
    let durationSum = 0;
    let durationCount = 0;
    let ratingSum = 0;
    let ratingCount = 0;
    let tickets = 0;
    let messageTotal = 0;
    let slaCount = 0;
    let unanswered = 0;
    let abandoned = 0;

    rows.forEach((row) => {
      const waitSec = seconds(row.acceptedAt, row.queuedAt);
      const responseSec = seconds(row.firstResponseAt, row.acceptedAt);
      const durationSec = seconds(row.closedAt, row.acceptedAt);
      const messageCount = row._count?.messages ?? 0;
      messageTotal += messageCount;

      const date = dayKey(row.createdAt);
      const bucket =
        dailyMap.get(date) ??
        {
          date,
          sessions: 0,
          closed: 0,
          tickets: 0,
          responseSum: 0,
          responseCount: 0,
          waitSum: 0,
          waitCount: 0,
          ratingSum: 0,
          ratingCount: 0,
        };
      bucket.sessions += 1;
      hourly[row.createdAt.getHours()] += 1;

      if (row.status === 'closed') {
        closed += 1;
        bucket.closed += 1;
        if (!row.firstResponseAt) unanswered += 1;
        if (!row.acceptedAt) abandoned += 1;
      }
      if (responseSec !== null) {
        responseSum += responseSec;
        responseCount += 1;
        bucket.responseSum += responseSec;
        bucket.responseCount += 1;
        if (responseSec <= FIRST_RESPONSE_SLA_SEC) slaCount += 1;
      }
      if (waitSec !== null) {
        waitSum += waitSec;
        waitCount += 1;
        bucket.waitSum += waitSec;
        bucket.waitCount += 1;
      }
      if (durationSec !== null) {
        durationSum += durationSec;
        durationCount += 1;
      }
      if (row.rating) {
        ratingSum += row.rating;
        ratingCount += 1;
        ratingDist[Math.min(5, Math.max(1, row.rating)) - 1] += 1;
        bucket.ratingSum += row.rating;
        bucket.ratingCount += 1;
      }
      if (row.ticketNumber) {
        tickets += 1;
        bucket.tickets += 1;
      }
      dailyMap.set(date, bucket);

      const subjectName = row.subject?.trim() || '未选择';
      const subjectBucket = subjectMap.get(subjectName) ?? { name: subjectName, sessions: 0, closed: 0 };
      subjectBucket.sessions += 1;
      if (row.status === 'closed') subjectBucket.closed += 1;
      subjectMap.set(subjectName, subjectBucket);

      const sourceName = hostOf(row.sourceUrl);
      const sourceBucket = sourceMap.get(sourceName) ?? { name: sourceName, sessions: 0, closed: 0 };
      sourceBucket.sessions += 1;
      if (row.status === 'closed') sourceBucket.closed += 1;
      sourceMap.set(sourceName, sourceBucket);

      if (!row.agentId) return;
      const displayName =
        [row.agent?.firstName, row.agent?.lastName].filter(Boolean).join('') ||
        row.agent?.username ||
        '未命名坐席';
      const agentBucket =
        agentMap.get(row.agentId) ??
        {
          agentId: row.agentId,
          name: displayName,
          sessions: 0,
          closed: 0,
          serving: 0,
          responseSum: 0,
          responseCount: 0,
          waitSum: 0,
          waitCount: 0,
          durationSum: 0,
          durationCount: 0,
          ratingSum: 0,
          ratingCount: 0,
          tickets: 0,
          messages: 0,
          slaCount: 0,
        };
      agentBucket.sessions += 1;
      agentBucket.messages += messageCount;
      if (row.status === 'closed') agentBucket.closed += 1;
      if (row.status === 'serving') agentBucket.serving += 1;
      if (responseSec !== null) {
        agentBucket.responseSum += responseSec;
        agentBucket.responseCount += 1;
        if (responseSec <= FIRST_RESPONSE_SLA_SEC) agentBucket.slaCount += 1;
      }
      if (waitSec !== null) {
        agentBucket.waitSum += waitSec;
        agentBucket.waitCount += 1;
      }
      if (durationSec !== null) {
        agentBucket.durationSum += durationSec;
        agentBucket.durationCount += 1;
      }
      if (row.rating) {
        agentBucket.ratingSum += row.rating;
        agentBucket.ratingCount += 1;
      }
      if (row.ticketNumber) agentBucket.tickets += 1;
      agentMap.set(row.agentId, agentBucket);
    });

    const peak = hourly.reduce(
      (best, count, index) => (count > best.count ? { hour: index, count } : best),
      { hour: -1, count: 0 },
    );

    const daily = Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((item) => ({
        date: item.date,
        sessions: item.sessions,
        closed: item.closed,
        tickets: item.tickets,
        avgResponseSec: item.responseCount ? Math.round(item.responseSum / item.responseCount) : 0,
        avgWaitSec: item.waitCount ? Math.round(item.waitSum / item.waitCount) : 0,
        avgRating: item.ratingCount ? Number((item.ratingSum / item.ratingCount).toFixed(2)) : 0,
        ratingCount: item.ratingCount,
        closeRate: item.sessions ? Number(((item.closed / item.sessions) * 100).toFixed(1)) : 0,
      }));

    const onlineIds = new Set(presences.map((item) => item.userId));
    const agents = Array.from(agentMap.values())
      .map((item) => ({
        agentId: item.agentId,
        name: item.name,
        online: onlineIds.has(item.agentId),
        sessions: item.sessions,
        closed: item.closed,
        serving: item.serving,
        tickets: item.tickets,
        messages: item.messages,
        avgMessages: item.sessions ? Number((item.messages / item.sessions).toFixed(1)) : 0,
        avgResponseSec: item.responseCount ? Math.round(item.responseSum / item.responseCount) : 0,
        avgWaitSec: item.waitCount ? Math.round(item.waitSum / item.waitCount) : 0,
        avgDurationSec: item.durationCount ? Math.round(item.durationSum / item.durationCount) : 0,
        avgRating: item.ratingCount ? Number((item.ratingSum / item.ratingCount).toFixed(2)) : 0,
        ratingCount: item.ratingCount,
        closeRate: item.sessions ? Number(((item.closed / item.sessions) * 100).toFixed(1)) : 0,
        slaRate: item.responseCount ? Number(((item.slaCount / item.responseCount) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.sessions - a.sessions);

    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      summary: {
        sessions: rows.length,
        closed,
        waitingNow,
        servingNow,
        onlineAgents,
        tickets,
        messages: messageTotal,
        avgMessages: rows.length ? Number((messageTotal / rows.length).toFixed(1)) : 0,
        avgResponseSec: responseCount ? Math.round(responseSum / responseCount) : 0,
        avgWaitSec: waitCount ? Math.round(waitSum / waitCount) : 0,
        avgDurationSec: durationCount ? Math.round(durationSum / durationCount) : 0,
        avgRating: ratingCount ? Number((ratingSum / ratingCount).toFixed(2)) : 0,
        ratingCount,
        closeRate: rows.length ? Number(((closed / rows.length) * 100).toFixed(1)) : 0,
        ticketRate: rows.length ? Number(((tickets / rows.length) * 100).toFixed(1)) : 0,
        slaRate: responseCount ? Number(((slaCount / responseCount) * 100).toFixed(1)) : 0,
        slaTargetSec: FIRST_RESPONSE_SLA_SEC,
        unanswered,
        abandoned,
        peakHour: peak.count > 0 ? peak.hour : null,
        peakHourCount: peak.count,
      },
      daily,
      hourly,
      agents,
      ratingDist: ratingDist.map((count, index) => ({ star: index + 1, count })),
      subjects: Array.from(subjectMap.values()).sort((a, b) => b.sessions - a.sessions).slice(0, 12),
      sources: Array.from(sourceMap.values()).sort((a, b) => b.sessions - a.sessions).slice(0, 12),
    };
  }

  /** 报表数据明细：逐条会话记录，支持区间、坐席、状态、满意度与关键词筛选 */
  async reportSessions(
    user: AuthenticatedUser,
    query: {
      from?: string;
      to?: string;
      agentId?: string;
      status?: string;
      rating?: string;
      keyword?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const toRaw = query.to ? new Date(query.to) : new Date();
    const fromRaw = query.from ? new Date(query.from) : new Date(startOfToday());
    const from = Number.isNaN(fromRaw.getTime()) ? new Date(startOfToday()) : fromRaw;
    const to = Number.isNaN(toRaw.getTime()) ? new Date() : toRaw;
    const scopeAgentId = this.resolveReportAgent(user, query.agentId);
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(10, Number(query.pageSize ?? 20) || 20));
    const status = ['waiting', 'serving', 'closed'].includes(String(query.status)) ? query.status : undefined;
    const ratingValue = Number(query.rating);
    const keyword = query.keyword?.trim();

    const where: Prisma.ChatSessionWhereInput = {
      createdAt: { gte: from, lte: to },
      ...(scopeAgentId ? { agentId: scopeAgentId } : {}),
      ...(status ? { status } : {}),
      ...(Number.isFinite(ratingValue) && ratingValue >= 1 && ratingValue <= 5 ? { rating: ratingValue } : {}),
      ...(keyword
        ? {
            OR: [
              { subject: { contains: keyword } },
              { ticketNumber: { contains: keyword } },
              { visitor: { is: { name: { contains: keyword } } } },
              { visitor: { is: { phone: { contains: keyword } } } },
              { visitor: { is: { company: { contains: keyword } } } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.chatSession.count({ where }),
      this.prisma.chatSession.findMany({
        where,
        select: {
          id: true,
          status: true,
          subject: true,
          sourceUrl: true,
          queuedAt: true,
          acceptedAt: true,
          firstResponseAt: true,
          closedAt: true,
          closedByType: true,
          closedReason: true,
          rating: true,
          ratingComment: true,
          ticketNumber: true,
          agentId: true,
          visitor: { select: { name: true, phone: true, company: true } },
          agent: { select: { id: true, username: true, firstName: true, lastName: true } },
          _count: { select: { messages: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const seconds = (end: Date | null, start: Date | null) =>
      end && start ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000)) : null;

    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        status: row.status,
        subject: row.subject ?? '',
        sourceHost: (() => {
          if (!row.sourceUrl) return '';
          try {
            return new URL(row.sourceUrl).host;
          } catch {
            return '';
          }
        })(),
        customerName: row.visitor?.name ?? '',
        customerPhone: row.visitor?.phone ?? '',
        customerCompany: row.visitor?.company ?? '',
        agentName:
          [row.agent?.firstName, row.agent?.lastName].filter(Boolean).join('') ||
          row.agent?.username ||
          '未分配',
        queuedAt: row.queuedAt.toISOString(),
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        firstResponseAt: row.firstResponseAt?.toISOString() ?? null,
        closedAt: row.closedAt?.toISOString() ?? null,
        waitSec: seconds(row.acceptedAt, row.queuedAt) ?? 0,
        responseSec: seconds(row.firstResponseAt, row.acceptedAt) ?? 0,
        durationSec: seconds(row.closedAt, row.acceptedAt) ?? 0,
        messageCount: row._count?.messages ?? 0,
        rating: row.rating ?? null,
        ratingComment: row.ratingComment ?? '',
        ticketNumber: row.ticketNumber ?? '',
        closedByType: row.closedByType ?? '',
        closedReason: row.closedReason ?? '',
      })),
    };
  }

  /** 报表可见范围：无全量权限时只能看自己 */
  private resolveReportAgent(user: AuthenticatedUser, agentId?: string): string | undefined {
    if (!agentId || agentId === 'all') return undefined;
    if (agentId === user.id) return user.id;
    return this.canSeeAll(user) ? agentId : user.id;
  }

  /** 在线坐席及其负载（转接选择、接待台展示） */
  async agents(user: AuthenticatedUser) {
    await this.touchPresence(user.id);
    const settings = await this.getSettings();
    const since = new Date(Date.now() - AGENT_ONLINE_TTL_MS);
    const presences = await this.prisma.chatAgentPresence.findMany({
      where: { OR: [{ online: true, lastActiveAt: { gte: since } }, { userId: user.id }] },
    });
    const ids = Array.from(new Set(presences.map((item) => item.userId)));
    if (ids.length === 0) return { items: [] };

    const [users, loads] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: ids }, status: 'active', deletedAt: null },
        select: { id: true, firstName: true, lastName: true, username: true, avatar: true },
      }),
      this.prisma.chatSession.groupBy({
        by: ['agentId'],
        where: { status: 'serving', agentId: { in: ids } },
        _count: { _all: true },
      }),
    ]);
    const loadMap = new Map(loads.map((item) => [item.agentId ?? '', item._count._all]));
    const presenceMap = new Map(presences.map((item) => [item.userId, item]));

    return {
      items: users
        .map((item) => {
          const presence = presenceMap.get(item.id);
          return {
            id: item.id,
            displayName: formatPersonName(item, item.username),
            avatar: item.avatar ?? null,
            online: Boolean(presence?.online && presence.lastActiveAt >= since),
            load: loadMap.get(item.id) ?? 0,
            maxSessions: presence?.maxSessions ?? settings.maxSessionsPerAgent,
            isSelf: item.id === user.id,
          };
        })
        .sort((a, b) => Number(b.online) - Number(a.online) || a.load - b.load),
    };
  }

  /** 坐席上下线 / 接待上限心跳 */
  async heartbeat(
    user: AuthenticatedUser,
    input: { online?: boolean; maxSessions?: number | string },
  ) {
    const existing = await this.prisma.chatAgentPresence.findFirst({
      where: { userId: user.id },
    });
    const maxSessions =
      input.maxSessions === undefined
        ? existing?.maxSessions
        : Math.min(50, Math.max(1, Number(input.maxSessions) || 5));
    if (existing) {
      return this.prisma.chatAgentPresence.update({
        where: { id: existing.id },
        data: {
          online: input.online === undefined ? true : Boolean(input.online),
          maxSessions: maxSessions ?? 5,
          lastActiveAt: new Date(),
        },
      });
    }
    return this.prisma.chatAgentPresence.create({
      data: {
        userId: user.id,
        online: input.online === undefined ? true : Boolean(input.online),
        maxSessions: maxSessions ?? 5,
        lastActiveAt: new Date(),
      },
    });
  }

  // ─────────────────────────── 快捷回复 ───────────────────────────

  async quickReplies(_user: AuthenticatedUser) {
    await this.ensureDefaultQuickReplies();
    const rows = await this.prisma.chatQuickReply.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        category: row.category,
        title: row.title,
        content: row.content,
        sortOrder: row.sortOrder,
        enabled: row.enabled,
        useCount: row.useCount,
      })),
    };
  }

  async saveQuickReply(_user: AuthenticatedUser, input: QuickReplyInput, id?: string) {
    const title = normalizeText(input.title, 40);
    const content = normalizeText(input.content, MAX_MESSAGE_LENGTH);
    if (!title) throw new BadRequestException('请填写快捷回复名称');
    if (!content) throw new BadRequestException('请填写快捷回复内容');
    const category = normalizeText(input.category, 20) || '通用';
    const sortOrder = Number(input.sortOrder) || 0;
    const enabled = input.enabled === undefined ? true : Boolean(input.enabled);

    if (id) {
      const existing = await this.prisma.chatQuickReply.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('快捷回复不存在');
      return this.prisma.chatQuickReply.update({
        where: { id },
        data: { title, content, category, sortOrder, enabled },
      });
    }
    return this.prisma.chatQuickReply.create({
      data: { title, content, category, sortOrder, enabled },
    });
  }

  async deleteQuickReply(_user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.chatQuickReply.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('快捷回复不存在');
    await this.prisma.chatQuickReply.delete({ where: { id } });
    return { ok: true };
  }

  /** 快捷回复被点用一次：用于「常用排序」参考 */
  async markQuickReplyUsed(id: string) {
    const existing = await this.prisma.chatQuickReply.findUnique({ where: { id } });
    if (!existing) return { ok: false };
    await this.prisma.chatQuickReply.update({
      where: { id },
      data: { useCount: { increment: 1 } },
    });
    return { ok: true };
  }

  private async ensureDefaultQuickReplies(): Promise<void> {
    const count = await this.prisma.chatQuickReply.count();
    if (count > 0) return;
    const defaults = [
      {
        title: '开场问候',
        content: '您好，这里是客策 ServHub 客服中心，很高兴为您服务，请问遇到什么问题了？',
        sortOrder: 0,
      },
      {
        title: '服务时间',
        content: '我们的人工在线时间为工作日 09:00-21:00，其他时间留言也会在下一个服务时段回复您。',
        sortOrder: 10,
      },
      {
        title: '产品模块介绍',
        content:
          'ServHub 覆盖工单中心、知识库、项目运营、质检考核、绩效结算、BI 看板与 HRMS 人事管理，可按需开通。',
        sortOrder: 20,
      },
      {
        title: '私有化部署',
        content:
          '支持私有化部署到贵司自有服务器，也可使用云端版本；部署后数据完全保存在贵司环境内。',
        sortOrder: 30,
      },
      {
        title: '报价与试用',
        content: '我可以先帮您登记需求，由方案同事提供模块清单与报价，也可以先开通免费试用环境体验。',
        sortOrder: 40,
      },
      {
        title: '结束语',
        content: '如果没有其他问题，本次咨询就先到这里，后续有任何疑问随时再来找我，祝您工作顺利！',
        sortOrder: 50,
      },
    ];
    for (const item of defaults) {
      await this.prisma.chatQuickReply.create({
        data: { category: '通用', title: item.title, content: item.content, sortOrder: item.sortOrder },
      });
    }
  }

  // ─────────────────────────── 附件 ───────────────────────────

  /** 保存上传文件（访客图片 / 坐席图片与文档） */
  async saveFile(
    file: Express.Multer.File,
    uploadedBy: 'visitor' | 'agent',
    options: { name?: string } = {},
  ) {    if (!file) throw new BadRequestException('未上传文件');
    const mime = String(file.mimetype ?? '');
    const imageMimes = ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp'];
    const docMimes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip',
      'text/plain',
    ];
    const allowed = uploadedBy === 'visitor' ? imageMimes : [...imageMimes, ...docMimes];
    if (!allowed.includes(mime)) {
      throw new BadRequestException('不支持的文件类型，请上传图片或常用文档');
    }
    const limitMb = uploadedBy === 'visitor' ? 10 : 20;
    if (file.size > limitMb * 1024 * 1024) {
      throw new BadRequestException(`文件不能超过 ${limitMb}MB`);
    }
    const relativePath = path.relative(getUploadDir(), file.path);
    const name = options.name?.trim() || file.originalname || '附件';
    const record = await this.prisma.chatFile.create({
      data: {
        name: name.slice(0, 200),
        mimeType: mime,
        size: file.size,
        path: relativePath,
      },
    });
    return {
      id: record.id,
      name: record.name,
      mimeType: record.mimeType,
      size: record.size,
      kind: imageMimes.includes(mime) ? 'image' : 'file',
    };
  }

  /** 访客上传图片：先校验会话令牌，再看文件类型与大小 */
  async uploadVisitorFile(file: Express.Multer.File, sessionId: string, token: string) {
    if (!sessionId) throw new BadRequestException('缺少会话标识');
    const session = await this.requireVisitorSession(sessionId, token);
    if (session.status === 'closed') {
      throw new BadRequestException('会话已结束，请重新发起咨询');
    }
    return this.saveFile(file, 'visitor');
  }

  async getFile(id: string) {
    const file = await this.prisma.chatFile.findUnique({ where: { id } });
    if (!file) throw new NotFoundException('文件不存在');
    const absolute = resolveAbsolutePath(file.path);
    await fs.access(absolute).catch(() => {
      throw new NotFoundException('文件已失效');
    });
    return { file, absolute };
  }

  // ─────────────────────────── 内部工具 ───────────────────────────

  private async appendVisitorMessage(
    sessionId: string,
    rawContent: unknown,
    contentType: string,
    fileId: string | null | undefined,
    visitorId: string,
    _ip?: string,
  ) {
    if (contentType === 'text') {
      const content = normalizeText(rawContent);
      if (!content) throw new BadRequestException('请输入咨询内容');
      return this.createMessage(sessionId, {
        senderType: 'visitor',
        senderId: visitorId,
        senderName: '访客',
        content,
        contentType,
      });
    }
    if (!fileId) throw new BadRequestException('缺少附件标识');
    const file = await this.prisma.chatFile.findUnique({ where: { id: fileId } });
    if (!file) throw new BadRequestException('附件不存在或已过期');
    return this.createMessage(sessionId, {
      senderType: 'visitor',
      senderId: visitorId,
      senderName: '访客',
      content: normalizeText(rawContent, 300) || file.name,
      contentType,
      fileId,
      meta: toJsonString({ fileName: file.name, fileSize: file.size }),
    });
  }

  private async createMessage(
    sessionId: string,
    data: {
      senderType: string;
      senderId?: string | null;
      senderName: string;
      content: string;
      contentType: string;
      fileId?: string | null;
      meta?: string;
    },
  ) {
    const now = new Date();
    const message = await this.prisma.chatMessage.create({
      data: {
        sessionId,
        senderType: data.senderType,
        senderId: data.senderId ?? null,
        senderName: data.senderName,
        content: data.content,
        contentType: data.contentType,
        fileId: data.fileId ?? null,
        meta: data.meta ?? toJsonString({}),
      },
    });
    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        lastMessageAt: now,
        lastMessagePreview: previewOf(data.contentType, data.content),
        ...(data.senderType === 'visitor'
          ? { agentUnread: { increment: 1 }, visitorUnread: 0 }
          : data.senderType === 'agent'
            ? { visitorUnread: { increment: 1 }, agentUnread: 0 }
            : {}),
      },
    });
    return message;
  }

  private async appendSystemMessage(sessionId: string, content: string) {
    return this.prisma.chatMessage.create({
      data: {
        sessionId,
        senderType: 'system',
        senderName: '系统',
        content,
        contentType: 'system',
      },
    });
  }

  private normalizeContentType(value: unknown, allowed: string[]): string {
    const type = String(value ?? 'text');
    return allowed.includes(type) ? type : 'text';
  }

  private normalizeVisitorKey(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (/^[A-Za-z0-9_-]{8,64}$/.test(raw)) return raw;
    // 访客没带（或伪造）标识时由服务端生成，随后连同令牌一起回传
    return `v_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }

  // ─────────────────── 客户实体 / 工单实体 ───────────────────

  private async customerEntity() {
    return this.prisma.entityDef.findFirst({
      where: { name: 'Customer' },
      include: { fields: { orderBy: { order: 'asc' } } },
    });
  }

  private async ticketEntity() {
    return this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      include: { fields: { orderBy: { order: 'asc' } } },
    });
  }

  private enumLabel(fields: any[], fieldName: string, value: unknown): string {
    const field = fields.find((item) => item.name === fieldName);
    if (!field) return String(value ?? '');
    const options = fromJsonString<{ enumOptions?: Array<{ value: string; label: string }> }>(
      field.options,
      {},
    );
    const hit = options.enumOptions?.find((option) => option.value === value);
    return hit?.label ?? String(value ?? '');
  }

  private toCustomerView(record: any, fields: any[]): ChatCustomerView {
    const data = fromJsonString<Record<string, unknown>>(record.data, {});
    const pick = (name: string) => String(data[name] ?? '');
    const base = new Set(['customerName', 'customerNumber', 'phone', 'email', 'company', 'customerType']);
    return {
      id: record.id,
      name: pick('customerName') || record.name,
      number: pick('customerNumber'),
      phone: pick('phone'),
      email: pick('email'),
      company: pick('company'),
      type: this.enumLabel(fields, 'customerType', data.customerType),
      fields: fields
        .filter((field) => !base.has(field.name) && ['varchar', 'text', 'email', 'phone', 'url'].includes(field.type))
        .map((field) => ({ key: field.name, label: field.label, value: pick(field.name) }))
        .filter((item) => item.value),
    };
  }

  private toTicketView(record: any, fields: any[], customerName: string): ChatTicketView {
    const data = fromJsonString<Record<string, unknown>>(record.data, {});
    return {
      id: record.id,
      number: String(data.ticketNumber ?? record.name ?? ''),
      subject: String(data.subject ?? record.name ?? ''),
      status: String(data.status ?? ''),
      statusLabel: this.enumLabel(fields, 'status', data.status),
      priority: String(data.priority ?? ''),
      priorityLabel: this.enumLabel(fields, 'priority', data.priority),
      type: String(data.type ?? ''),
      customerId: data.customerId ? String(data.customerId) : null,
      customerName,
      createdAt: record.createdAt instanceof Date ? record.createdAt.toISOString() : String(record.createdAt ?? ''),
    };
  }

  private async customerViewById(id: string): Promise<ChatCustomerView | null> {
    const [record, entity] = await Promise.all([
      this.prisma.record.findFirst({ where: { id, deletedAt: null } }),
      this.customerEntity(),
    ]);
    if (!record || !entity || record.entityId !== entity.id) return null;
    return this.toCustomerView(record, entity.fields);
  }

  private async ticketViewById(id: string): Promise<ChatTicketView | null> {
    const [record, entity] = await Promise.all([
      this.prisma.record.findFirst({ where: { id, deletedAt: null } }),
      this.ticketEntity(),
    ]);
    if (!record || !entity || record.entityId !== entity.id) return null;
    const data = fromJsonString<Record<string, unknown>>(record.data, {});
    let customerName = '';
    if (data.customerId) {
      const customer = await this.prisma.record.findUnique({ where: { id: String(data.customerId) } });
      customerName = customer?.name ?? '';
    }
    return this.toTicketView(record, entity.fields, customerName);
  }

  /** 访客表单值：按配置字段收集，兼容旧窗口直接传 name/phone/company */
  private collectFormValues(fields: ChatFormField[], input: StartSessionInput): Record<string, string> {
    const raw =
      input.formData && typeof input.formData === 'object'
        ? (input.formData as Record<string, unknown>)
        : {};
    const values: Record<string, string> = {};
    fields.forEach((field) => {
      const value = normalizeText(raw[field.key], field.type === 'textarea' ? 500 : 120);
      if (value) values[field.key] = value;
    });
    if (!values.name && input.name) values.name = normalizeText(input.name, 40);
    if (!values.phone && input.phone) values.phone = normalizeText(input.phone, 30);
    if (!values.company && input.company) values.company = normalizeText(input.company, 80);
    if (!values.email && input.email) values.email = normalizeText(input.email, 80);
    if (!values.message && input.firstMessage) values.message = normalizeText(input.firstMessage);
    return values;
  }

  /** 老会话补建客户时，用访客档案还原表单值 */
  private collectVisitorValues(visitor: {
    name: string | null;
    phone: string | null;
    email: string | null;
    company: string | null;
    formData: string;
  }): Record<string, string> {
    const saved = fromJsonString<Record<string, string>>(visitor.formData, {});
    const values: Record<string, string> = {};
    if (visitor.name) values.name = visitor.name;
    if (visitor.phone) values.phone = visitor.phone;
    if (visitor.email) values.email = visitor.email;
    if (visitor.company) values.company = visitor.company;
    return { ...values, ...saved };
  }

  /**
   * 把访客填写的资料同步到「客户」实体：
   * 手机号或客户名称命中已有客户则补齐字段，否则新建客户记录，返回客户记录 id。
   */
  private async syncCustomerFromForm(
    values: Record<string, string>,
    fields: ChatFormField[],
  ): Promise<string | null> {
    const entity = await this.customerEntity();
    if (!entity) return null;
    const fieldMap = new Map<string, any>(entity.fields.map((field: any) => [field.name, field]));
    const data: Record<string, string> = {};
    fields.forEach((field) => {
      if (!field.customerField) return;
      const value = values[field.key];
      if (!value) return;
      const target = fieldMap.get(field.customerField);
      if (!target) return;
      if (!['varchar', 'text', 'email', 'phone', 'url'].includes(target.type)) return;
      data[field.customerField] = value.slice(0, target.type === 'text' ? 500 : 200);
    });
    if (Object.keys(data).length === 0) return null;

    const existing = await this.findCustomerByContact({
      phone: data.phone,
      name: data.customerName,
    });

    if (existing) {
      const current = fromJsonString<Record<string, unknown>>(existing.data, {});
      // 老客户以已有资料为准，只补空字段，避免同手机号的新访客把客户名称/公司改掉
      const merged: Record<string, unknown> = { ...current };
      Object.entries(data).forEach(([key, value]) => {
        const currentValue = merged[key];
        if (currentValue === null || currentValue === undefined || String(currentValue).trim() === '') {
          merged[key] = value;
        }
      });
      const changed = Object.keys(merged).some(
        (key) => String(merged[key] ?? '') !== String(current[key] ?? ''),
      );
      if (changed) {
        await this.prisma.record.update({
          where: { id: existing.id },
          data: {
            name: String(merged.customerName ?? existing.name),
            data: toJsonString(merged),
          },
        });
      }
      return existing.id;
    }

    const numberField = fieldMap.get('customerNumber');
    if (numberField && !data.customerNumber) {
      data.customerNumber = await this.nextAutoNumber(entity.id, numberField);
    }
    if (!data.customerName) {
      data.customerName = data.phone
        ? `访客 ${data.phone.slice(-4)}`
        : `访客 ${Date.now().toString().slice(-6)}`;
    }
    const record = await this.prisma.record.create({
      data: {
        entityId: entity.id,
        name: data.customerName,
        data: toJsonString(data),
      },
    });
    return record.id;
  }

  /**
   * 按手机号 / 客户名称找已有客户记录（手机号优先）。
   * 手机号做去非数字归一，避免 138-0000-5678 与 13800005678 被当成两个客户。
   */
  private async findCustomerByContact(contact: {
    phone?: string | null;
    name?: string | null;
  }): Promise<any | null> {
    const entity = await this.customerEntity();
    if (!entity) return null;
    const phone = String(contact.phone ?? '').replace(/\D/g, '');
    const name = String(contact.name ?? '').trim();
    if (!phone && !name) return null;
    const rows = await this.prisma.record.findMany({
      where: { entityId: entity.id, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    const dataOf = (row: any) => fromJsonString<Record<string, unknown>>(row.data, {});
    if (phone) {
      const hit = rows.find(
        (row: any) => String(dataOf(row).phone ?? '').replace(/\D/g, '') === phone,
      );
      if (hit) return hit;
    }
    if (name) {
      const hit = rows.find(
        (row: any) =>
          String(dataOf(row).customerName ?? row.name ?? '').trim() === name,
      );
      if (hit) return hit;
    }
    return null;
  }

  /**
   * 会话还没关联客户时，按访客手机号/名称、以及该访客历史会话用过的客户回填，
   * 让接待台一打开就能带出老客户资料，而不是当成新客户再建一份。
   */
  private async resolveSessionCustomers(rows: any[]): Promise<void> {
    const pending = rows.filter((row) => row && !row.customerId);
    if (pending.length === 0) return;
    const entity = await this.customerEntity();
    if (!entity) return;
    const candidates = await this.prisma.record.findMany({
      where: { entityId: entity.id, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    const byPhone = new Map<string, string>();
    const byName = new Map<string, string>();
    candidates.forEach((row: any) => {
      const data = fromJsonString<Record<string, string>>(row.data, {});
      const phone = String(data.phone ?? '').replace(/\D/g, '');
      if (phone && !byPhone.has(phone)) byPhone.set(phone, row.id);
      const name = String(data.customerName ?? row.name ?? '').trim();
      if (name && !byName.has(name)) byName.set(name, row.id);
    });
    const visitorIds = pending
      .map((row) => row.visitorId ?? row.visitor?.id)
      .filter((id): id is string => Boolean(id));
    const history = visitorIds.length
      ? await this.prisma.chatSession.findMany({
          where: { visitorId: { in: visitorIds }, customerId: { not: null } },
          select: { visitorId: true, customerId: true },
        })
      : [];
    const byVisitor = new Map<string, string>();
    history.forEach((item) => {
      if (item.customerId && !byVisitor.has(item.visitorId)) {
        byVisitor.set(item.visitorId, item.customerId);
      }
    });

    const updates: Array<Promise<unknown>> = [];
    pending.forEach((row) => {
      const visitor = row.visitor ?? {};
      const phone = String(visitor.phone ?? '').replace(/\D/g, '');
      const name = String(visitor.name ?? '').trim();
      const visitorId = row.visitorId ?? visitor.id;
      const customerId =
        (phone ? byPhone.get(phone) : undefined) ??
        (name ? byName.get(name) : undefined) ??
        (visitorId ? byVisitor.get(visitorId) : undefined);
      if (!customerId) return;
      row.customerId = customerId;
      updates.push(
        this.prisma.chatSession.update({ where: { id: row.id }, data: { customerId } }),
      );
    });
    if (updates.length > 0) await Promise.all(updates);
  }

  private async nextAutoNumber(entityId: string, field: any): Promise<string> {
    const options = fromJsonString<{ autoNumberPrefix?: string; autoNumberPadding?: number }>(
      field.options,
      {},
    );
    const prefix = options.autoNumberPrefix ?? String(field.name).toUpperCase().slice(0, 3);
    const padding = options.autoNumberPadding ?? 6;
    const count = await this.prisma.record.count({ where: { entityId, deletedAt: null } });
    return `${prefix}-${String(count + 1).padStart(padding, '0')}`;
  }

  private async signVisitorToken(sessionId: string): Promise<string> {
    return this.jwtService.signAsync(
      { sub: sessionId, typ: VISITOR_TOKEN_TYPE },
      { expiresIn: VISITOR_TOKEN_EXPIRES_IN },
    );
  }

  private async requireVisitorSession(sessionId: string, token: string) {
    if (!token) throw new UnauthorizedException('缺少访客凭证');
    try {
      const payload = await this.jwtService.verifyAsync<{ sub?: string; typ?: string }>(token);
      if (payload.typ !== VISITOR_TOKEN_TYPE || payload.sub !== sessionId) {
        throw new UnauthorizedException('访客凭证无效');
      }
    } catch {
      throw new UnauthorizedException('访客凭证已过期，请重新发起咨询');
    }
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('会话不存在');
    return session;
  }

  private async requireServingSession(user: AuthenticatedUser, sessionId: string) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('会话不存在');
    if (session.status === 'closed') throw new BadRequestException('会话已结束');
    if (!this.canAccessSession(user, session)) {
      throw new ForbiddenException('该会话由其他客服接待，无法回复');
    }
    if (session.status === 'waiting') {
      // 管理者直接回复时自动接入，减少一步操作
      const now = new Date();
      await this.prisma.chatSession.update({
        where: { id: sessionId },
        data: { status: 'serving', agentId: user.id, acceptedAt: now, agentUnread: 0 },
      });
      await this.appendSystemMessage(
        sessionId,
        `客服 ${formatPersonName(user, user.username)} 已接入，正在为您服务`,
      );
      const updated = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
      if (!updated) throw new NotFoundException('会话不存在');
      return updated;
    }
    return session;
  }

  private canSeeAll(user: AuthenticatedUser): boolean {
    if (user.roles?.includes('admin')) return true;
    const item = user.permissions?.find(
      (permission) => permission.entity === 'LiveChat' && permission.action === 'read',
    );
    return item?.scope === 'all' || item?.scope === 'team';
  }

  private canAccessSession(
    user: AuthenticatedUser,
    session: { agentId: string | null; status: string },
  ): boolean {
    if (this.canSeeAll(user)) return true;
    if (!session.agentId) return true;
    return session.agentId === user.id;
  }

  /**
   * 刷新坐席活跃时间。
   * 只更新 lastActiveAt / maxSessions，不改 online：坐席手动下线后，
   * 查询会话不该把他重新变回在线（上线由 heartbeat({ online: true }) 显式开启）。
   */
  private async touchPresence(userId: string): Promise<void> {
    const existing = await this.prisma.chatAgentPresence.findFirst({ where: { userId } });
    if (existing) {
      await this.prisma.chatAgentPresence.update({
        where: { id: existing.id },
        data: { lastActiveAt: new Date() },
      });
      return;
    }
    await this.prisma.chatAgentPresence.create({
      data: { userId, online: false, lastActiveAt: new Date() },
    });
  }

  private async countOnlineAgents(): Promise<number> {
    return this.prisma.chatAgentPresence.count({
      where: { online: true, lastActiveAt: { gte: new Date(Date.now() - AGENT_ONLINE_TTL_MS) } },
    });
  }

  private async pickLeastLoadedAgent(settings: ChatSettings): Promise<string | null> {
    const since = new Date(Date.now() - AGENT_ONLINE_TTL_MS);
    const presences = await this.prisma.chatAgentPresence.findMany({
      where: { online: true, lastActiveAt: { gte: since } },
    });
    if (presences.length === 0) return null;
    const ids = presences.map((item) => item.userId);
    const [activeUsers, loads] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: ids }, status: 'active', deletedAt: null },
        select: { id: true },
      }),
      this.prisma.chatSession.groupBy({
        by: ['agentId'],
        where: { status: 'serving', agentId: { in: ids } },
        _count: { _all: true },
      }),
    ]);
    const loadMap = new Map(loads.map((item) => [item.agentId ?? '', item._count._all]));
    const candidates = activeUsers
      .map((item) => ({
        id: item.id,
        load: loadMap.get(item.id) ?? 0,
        max:
          presences.find((presence) => presence.userId === item.id)?.maxSessions ??
          settings.maxSessionsPerAgent,
      }))
      .filter((item) => item.load < item.max)
      .sort((a, b) => a.load - b.load);
    return candidates[0]?.id ?? null;
  }

  private async agentName(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    return user ? formatPersonName(user, user.username) : '客服';
  }

  private toMessageView(message: {
    id: string;
    senderType: string;
    senderName: string;
    content: string;
    contentType: string;
    fileId: string | null;
    meta: string;
    createdAt: Date;
  }): ChatMessageView {
    const meta = fromJsonString<{ fileName?: string | null; fileSize?: number | null }>(
      message.meta,
      {},
    );
    return {
      id: message.id,
      senderType: message.senderType,
      senderName: message.senderName,
      content: message.content,
      contentType: message.contentType,
      fileId: message.fileId,
      fileName: meta.fileName ?? null,
      fileSize: meta.fileSize ?? null,
      createdAt: message.createdAt.toISOString(),
    };
  }

  private toSessionView(
    session: {
      id: string;
      status: string;
      subject: string | null;
      sourceUrl: string | null;
      queuedAt: Date;
      acceptedAt: Date | null;
      closedAt: Date | null;
      lastMessageAt: Date;
      lastMessagePreview: string;
      visitorUnread: number;
      agentUnread: number;
      rating: number | null;
      ratingComment: string | null;
      summary: string | null;
      tags: string;
      transferCount: number;
      agentId: string | null;
      customerId: string | null;
      ticketId: string | null;
      ticketNumber: string | null;
      visitor?: {
        id: string;
        visitorKey: string;
        name: string | null;
        phone: string | null;
        email: string | null;
        company: string | null;
        sourceUrl: string | null;
        ip: string | null;
      } | null;
      agent?: {
        id: string;
        username: string;
        firstName: string;
        lastName: string;
        avatar: string | null;
      } | null;
      _count?: { messages: number };
    },
    currentUserId: string,
  ): ChatSessionView {
    const base = session.acceptedAt ?? session.queuedAt;
    const end = session.closedAt ?? new Date();
    return {
      id: session.id,
      status: session.status,
      subject: session.subject ?? '',
      sourceUrl: session.sourceUrl ?? '',
      queuedAt: session.queuedAt.toISOString(),
      acceptedAt: session.acceptedAt?.toISOString() ?? null,
      closedAt: session.closedAt?.toISOString() ?? null,
      lastMessageAt: session.lastMessageAt.toISOString(),
      lastMessagePreview: session.lastMessagePreview,
      visitorUnread: session.visitorUnread,
      agentUnread: session.agentUnread,
      rating: session.rating,
      ratingComment: session.ratingComment,
      summary: session.summary,
      tags: fromJsonString<string[]>(session.tags, []),
      transferCount: session.transferCount,
      waitingSeconds: Math.max(0, Math.floor((end.getTime() - base.getTime()) / 1000)),
      messageCount: session._count?.messages ?? 0,
      visitor: session.visitor
        ? {
            id: session.visitor.id,
            name: session.visitor.name ?? '',
            phone: session.visitor.phone ?? '',
            email: session.visitor.email ?? '',
            company: session.visitor.company ?? '',
            sourceUrl: session.visitor.sourceUrl ?? '',
            ip: session.visitor.ip ?? '',
            visitorKey: session.visitor.visitorKey,
          }
        : null,
      agent: session.agent
        ? {
            id: session.agent.id,
            displayName: formatPersonName(session.agent, session.agent.username),
            avatar: session.agent.avatar ?? null,
          }
        : null,
      mine: session.agentId === currentUserId,
      customerId: session.customerId ?? null,
      ticketId: session.ticketId ?? null,
      ticketNumber: session.ticketNumber ?? '',
    };
  }
}
