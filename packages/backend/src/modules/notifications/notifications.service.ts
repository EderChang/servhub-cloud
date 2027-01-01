import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  PresenceHeartbeatDto,
  QueryNotificationDto,
  SaveBrowserPushSubscriptionDto,
  SendHelpRequestDto,
  UpsertTicketReminderRuleDto,
} from './dto';
import { toJsonString, fromJsonString, calculatePagination } from '../../common/utils/index';
import { AttachmentsService } from '../attachments/attachments.service';
import { SettingsService } from '../settings/settings.service';
import { WebPushService } from './web-push.service';
import { currentTenantId } from '../../common/tenant';

/** 工单提醒弹窗显示方式存在 Setting 表，按租户隔离 */
const NOTIFICATION_POPUP_SETTING_KEY = 'notification.popup';

interface NotificationPopupValue {
  ticketReminderMode: 'persistent' | 'timed';
  ticketReminderSeconds: number;
}

interface TicketCreatedPayload {
  id: string;
  name: string;
  data: Record<string, unknown>;
  assignedTeamId?: string | null;
  assignedToId?: string | null;
}

interface ReminderCondition {
  field: string;
  operator: 'equals' | 'notEquals' | 'includes' | 'notIncludes' | 'isEmpty' | 'isNotEmpty';
  value?: unknown;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly attachmentsService: AttachmentsService,
    private readonly settingsService: SettingsService,
    private readonly webPushService: WebPushService,
  ) {}
  async create(params: {
    userId: string;
    type: string;
    title: string;
    message: string;
    data?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          userId: params.userId,
          type: params.type,
          title: params.title,
          message: params.message,
          data: params.data !== undefined ? toJsonString(params.data) : null,
        },
      });
      this.pushToBrowsers([params.userId], {
        title: params.title,
        message: params.message,
        type: params.type,
        data: params.data,
      });
    } catch (err) {
      // 通知创建失败不应阻断主流程, 仅记录日志
      this.logger.error(`创建通知失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 批量创建通知 (供其他模块调用)
  async createMany(params: {
    userIds: string[];
    type: string;
    title: string;
    message: string;
    data?: Record<string, unknown>;
    /** 公告投递：关联广播主体 */
    announcementId?: string;
    /** 强通知：必须本人回执 */
    requireAck?: boolean;
    level?: string;
    createdById?: string;
  }): Promise<void> {
    if (!params.userIds.length) return;
    try {
      await this.prisma.notification.createMany({
        data: params.userIds.map((userId) => ({
          userId,
          type: params.type,
          title: params.title,
          message: params.message,
          data: params.data !== undefined ? toJsonString(params.data) : null,
          announcementId: params.announcementId ?? null,
          requireAck: params.requireAck ?? false,
          level: params.level ?? 'normal',
          createdById: params.createdById ?? null,
        })),
      });
      this.pushToBrowsers(params.userIds, {
        title: params.title,
        message: params.message,
        type: params.type,
        data: params.data,
      });
    } catch (err) {
      this.logger.error(`批量创建通知失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Send a direct “催办” notification. Keep this in the notification module so
   * the same payload shape and configurable sound are used by every caller.
   */
  async notifyRecordReminder(params: {
    userIds: string[];
    entityName: string;
    recordId: string;
    recordName: string;
    byUserId: string;
    message: string;
    reason?: string;
  }): Promise<void> {
    if (params.userIds.length === 0) return;
    const navigation = await this.settingsService.getNavigationSettings();
    await this.createMany({
      userIds: params.userIds,
      type: 'ticket_reminder',
      title: `工单催办：${params.recordName}`,
      message: params.message,
      data: {
        entity: params.entityName,
        recordId: params.recordId,
        by: params.byUserId,
        reason: params.reason,
        event: 'ticket_reminder',
        soundAttachmentId: navigation.ticketReminderSoundAttachmentId || null,
        ...(params.entityName === 'Ticket'
          ? { route: `/tickets/${params.recordId}` }
          : {}),
      },
    });
  }

  // 当前用户通知列表 (分页)
  async findAll(userId: string, query: QueryNotificationDto) {
    const { page = 1, pageSize = 20, isRead, type } = query;
    const where: Record<string, unknown> = { userId };
    if (typeof isRead === 'boolean') where.isRead = isRead;
    if (type) where.type = type;

    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.notification.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        data: fromJsonString<unknown>(item.data as string | null, null),
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // 未读数量
  async unreadCount(userId: string): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: { userId, isRead: false },
    });
    return { count };
  }

  // 标记单条已读
  async markAsRead(id: string, user: AuthenticatedUser) {
    const notification = await this.prisma.notification.findUnique({ where: { id } });
    if (!notification) {
      throw new NotFoundException('通知不存在');
    }
    // 强通知的回执只能本人操作，管理员也不能代签
    if (notification.requireAck && notification.userId !== user.id) {
      throw new ForbiddenException('强通知需本人阅读确认');
    }
    if (notification.userId !== user.id && !user.roles.includes('admin')) {
      throw new ForbiddenException('无权操作此通知');
    }
    const updated = await this.prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
    return {
      ...updated,
      data: fromJsonString<unknown>(updated.data as string | null, null),
    };
  }

  // 全部标记已读
  async markAllAsRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      // 未回执的强通知不能被「全部已读」清掉，必须去公告里逐条确认
      where: {
        userId,
        isRead: false,
        NOT: { requireAck: true, acknowledgedAt: null },
      },
      data: { isRead: true },
    });
    return { success: true, updated: result.count };
  }
  async remove(id: string, user: AuthenticatedUser) {
    const notification = await this.prisma.notification.findUnique({ where: { id } });
    if (!notification) {
      throw new NotFoundException('通知不存在');
    }
    if (notification.userId !== user.id && !user.roles.includes('admin')) {
      throw new ForbiddenException('无权删除此通知');
    }
    if (notification.requireAck && !notification.acknowledgedAt) {
      throw new BadRequestException('强通知需要先阅读确认，暂不能删除');
    }
    await this.prisma.notification.delete({ where: { id } });
    return { success: true, message: '通知已删除' };
  }

  async listReminderRules(user: AuthenticatedUser) {
    this.assertPermission(user, 'Setting', 'read');
    const items = await this.prisma.ticketReminderRule.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return items.map((item) => this.transformRule(item));
  }

  // ────────────────────── 通知弹窗显示设置 ──────────────────────

  /** 工单提醒弹窗的显示方式；其它通知前端固定为持久显示 */
  async getPopupSettings() {
    const row = await this.prisma.setting.findFirst({
      where: { key: NOTIFICATION_POPUP_SETTING_KEY },
    });
    const saved = row
      ? fromJsonString<Partial<NotificationPopupValue>>(row.value, {})
      : {};
    const seconds = Number(saved.ticketReminderSeconds);
    return {
      ticketReminderMode: saved.ticketReminderMode === 'timed' ? 'timed' : 'persistent',
      ticketReminderSeconds:
        Number.isFinite(seconds) && seconds >= 3 && seconds <= 300 ? Math.round(seconds) : 10,
    } as const;
  }

  async updatePopupSettings(
    dto: { ticketReminderMode?: string; ticketReminderSeconds?: number },
    user: AuthenticatedUser,
  ) {
    this.assertPermission(user, 'Setting', 'update');
    const seconds = Number(dto?.ticketReminderSeconds);
    const value: NotificationPopupValue = {
      ticketReminderMode: dto?.ticketReminderMode === 'timed' ? 'timed' : 'persistent',
      ticketReminderSeconds:
        Number.isFinite(seconds) && seconds >= 3 && seconds <= 300 ? Math.round(seconds) : 10,
    };
    await this.prisma.setting.upsert({
      where: {
        tenantId_key: { tenantId: currentTenantId(), key: NOTIFICATION_POPUP_SETTING_KEY },
      },
      create: {
        key: NOTIFICATION_POPUP_SETTING_KEY,
        value: toJsonString(value),
        type: 'json',
      },
      update: { value: toJsonString(value), type: 'json' },
    });
    return value;
  }

  async createReminderRule(dto: UpsertTicketReminderRuleDto, user: AuthenticatedUser) {
    this.assertPermission(user, 'Setting', 'update');
    await this.validateReminderRule(dto);
    const item = await this.prisma.ticketReminderRule.create({
      data: this.ruleData(dto, user.id),
    });
    return this.transformRule(item);
  }

  async updateReminderRule(
    id: string,
    dto: UpsertTicketReminderRuleDto,
    user: AuthenticatedUser,
  ) {
    this.assertPermission(user, 'Setting', 'update');
    const existing = await this.prisma.ticketReminderRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('提醒规则不存在');
    await this.validateReminderRule(dto);
    const item = await this.prisma.ticketReminderRule.update({
      where: { id },
      data: this.ruleData(dto),
    });
    return this.transformRule(item);
  }

  async removeReminderRule(id: string, user: AuthenticatedUser) {
    this.assertPermission(user, 'Setting', 'update');
    const existing = await this.prisma.ticketReminderRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('提醒规则不存在');
    await this.prisma.ticketReminderRule.delete({ where: { id } });
    return { success: true };
  }

  async reminderHistory(user: AuthenticatedUser, page = 1, pageSize = 20) {
    this.assertPermission(user, 'Setting', 'read');
    // 全局 ValidationPipe 隐式转换会把缺失的查询参数变成 NaN，显式归一避免 NaN 进入 Prisma
    const safePage = Math.max(1, Math.trunc(Number(page)) || 1);
    const safePageSize = Math.min(100, Math.max(1, Math.trunc(Number(pageSize)) || 20));
    const where = { type: 'ticket_reminder' };
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              firstName: true,
              lastName: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safePageSize,
        take: safePageSize,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return {
      items: items.map((item) => ({
        ...item,
        data: fromJsonString(item.data, null),
      })),
      pagination: calculatePagination(total, safePage, safePageSize),
    };
  }

  browserPushConfig() {
    return this.webPushService.getConfig();
  }

  subscribeBrowserPush(userId: string, dto: SaveBrowserPushSubscriptionDto) {
    return this.webPushService.subscribe(userId, dto);
  }

  unsubscribeBrowserPush(userId: string, endpoint: string) {
    return this.webPushService.unsubscribe(userId, endpoint);
  }

  async notifyTicketCreated(ticket: TicketCreatedPayload): Promise<void> {
    try {
      const navigation = await this.settingsService.getNavigationSettings();
      const defaultSoundAttachmentId = navigation.ticketNotificationSoundAttachmentId || null;
      const rules = await this.prisma.ticketReminderRule.findMany({
        where: { eventType: 'ticket_created', isEnabled: true },
      });
      for (const rule of rules) {
        try {
          const conditions = fromJsonString<ReminderCondition[]>(rule.conditions, []);
          if (!this.matchesConditions(ticket, conditions, rule.conditionMode)) continue;

          const teamIds = fromJsonString<string[]>(rule.teamIds, []);
          const configuredUserIds = fromJsonString<string[]>(rule.userIds, []);
          let recipientIds = configuredUserIds;
          // Accept the legacy singular value as well, so rules created by an
          // older build continue to deliver to their selected teams.
          const isTeamRecipient = ['teams', 'team'].includes(rule.recipientType);
          if (isTeamRecipient && teamIds.length > 0) {
            const members = await this.prisma.teamMember.findMany({
              where: {
                teamId: { in: teamIds },
                user: { status: 'active', deletedAt: null },
              },
              select: { userId: true },
            });
            recipientIds = members.map((item) => item.userId);
          }
          recipientIds = Array.from(new Set(recipientIds));
          if (recipientIds.length === 0) continue;

          const values = {
            id: ticket.id,
            name: ticket.name,
            ...(ticket.data ?? {}),
          };
          await this.createMany({
            userIds: recipientIds,
            type: 'ticket_reminder',
            title: this.renderTemplate(rule.toastTitle, values),
            message: this.renderTemplate(rule.toastMessage, values),
            data: {
              ticketId: ticket.id,
              ticketName: ticket.name,
              route: `/tickets/${ticket.id}`,
              ruleId: rule.id,
              soundAttachmentId: rule.soundAttachmentId || defaultSoundAttachmentId,
              event: 'ticket_created',
            },
          });
        } catch (error) {
          // One malformed rule must not prevent other team/user rules from
          // delivering their notifications.
          this.logger.error(
            `工单提醒规则 ${rule.id} 处理失败: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `工单提醒处理失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async heartbeat(userId: string, dto: PresenceHeartbeatDto) {
    const now = new Date();
    await this.prisma.userPresence.upsert({
      where: { userId },
      create: {
        userId,
        lastSeenAt: now,
        currentPath: dto.currentPath?.slice(0, 500) || null,
        status: 'online',
      },
      update: {
        lastSeenAt: now,
        currentPath: dto.currentPath?.slice(0, 500) || null,
        status: 'online',
      },
    });
    return { status: 'online', lastSeenAt: now };
  }

  async onlineColleagues(userId: string) {
    const cutoff = new Date(Date.now() - 90_000);
    const presence = await this.prisma.userPresence.findMany({
      where: { userId: { not: userId }, lastSeenAt: { gte: cutoff } },
      orderBy: { lastSeenAt: 'desc' },
    });
    if (presence.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: presence.map((item) => item.userId) },
        status: 'active',
        deletedAt: null,
      },
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        avatar: true,
      },
    });
    const presenceByUser = new Map(presence.map((item) => [item.userId, item]));
    return users.map((item) => ({
      ...item,
      status: 'online',
      lastSeenAt: presenceByUser.get(item.id)?.lastSeenAt,
      currentPath: presenceByUser.get(item.id)?.currentPath ?? null,
    }));
  }

  async sendHelpRequest(dto: SendHelpRequestDto, user: AuthenticatedUser) {
    const description = dto.description.trim();
    if (!description) throw new BadRequestException('请填写问题描述');
    if (dto.recipientUserId === user.id) {
      throw new BadRequestException('不能向自己发送求助');
    }
    const recipient = await this.prisma.user.findFirst({
      where: { id: dto.recipientUserId, status: 'active', deletedAt: null },
      select: { id: true },
    });
    if (!recipient) throw new NotFoundException('接收人不存在或已停用');

    const requesterName =
      `${user.firstName ?? ''}${user.lastName ?? ''}`.trim() || user.username;
    const navigation = await this.settingsService.getNavigationSettings();
    const notification = await this.prisma.notification.create({
      data: {
        userId: recipient.id,
        type: 'help_request',
        title: `${requesterName} 发起在线求助`,
        message: description,
        data: toJsonString({
          requesterId: user.id,
          requesterName,
          description,
          sourcePage: dto.sourcePage,
          route: dto.sourcePage,
          event: 'help_request',
          soundAttachmentId: navigation.helpNotificationSoundAttachmentId || null,
        }),
      },
    });
    this.pushToBrowsers([recipient.id], {
      title: notification.title,
      message: notification.message,
      type: notification.type,
      data: fromJsonString<Record<string, unknown>>(notification.data, {}),
    });
    return {
      ...notification,
      data: fromJsonString(notification.data, null),
    };
  }

  private assertPermission(
    user: AuthenticatedUser,
    entity: string,
    action: string,
  ) {
    if (user.roles.includes('admin')) return;
    const allowed = user.permissions.some(
      (permission) =>
        (permission.entity === entity || permission.entity === '*') &&
        (permission.action === action || permission.action === '*'),
    );
    if (!allowed) {
      throw new ForbiddenException('权限不足，无法管理工单提醒');
    }
  }

  private pushToBrowsers(
    userIds: string[],
    payload: {
      title: string;
      message: string;
      type: string;
      data?: Record<string, unknown>;
    },
  ) {
    void this.webPushService.sendToUsers(userIds, payload).catch((error) => {
      this.logger.warn(
        `浏览器推送任务失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private async validateReminderRule(dto: UpsertTicketReminderRuleDto) {
    if (!dto.name.trim()) throw new BadRequestException('规则名称不能为空');
    const recipientIds = dto.recipientType === 'teams' ? dto.teamIds : dto.userIds;
    if (!recipientIds?.length) throw new BadRequestException('请选择提醒对象');
    if (dto.soundAttachmentId) {
      const attachment = await this.attachmentsService.findOne(dto.soundAttachmentId);
      if (!attachment.mimeType.startsWith('audio/')) {
        throw new BadRequestException('提醒声音必须是音频文件');
      }
    }
  }

  private ruleData(dto: UpsertTicketReminderRuleDto, createdById?: string) {
    return {
      name: dto.name.trim(),
      eventType: 'ticket_created',
      recipientType: dto.recipientType,
      teamIds: toJsonString(dto.teamIds ?? []),
      userIds: toJsonString(dto.userIds ?? []),
      conditionMode: dto.conditionMode ?? 'all',
      conditions: toJsonString(dto.conditions ?? []),
      soundAttachmentId: dto.soundAttachmentId || null,
      toastTitle: dto.toastTitle?.trim() || '新工单',
      toastMessage: dto.toastMessage?.trim() || '{name}',
      isEnabled: dto.isEnabled ?? true,
      ...(createdById ? { createdById } : {}),
    };
  }

  private transformRule(rule: {
    teamIds: string;
    userIds: string;
    conditions: string;
    [key: string]: unknown;
  }) {
    return {
      ...rule,
      teamIds: fromJsonString(rule.teamIds, []),
      userIds: fromJsonString(rule.userIds, []),
      conditions: fromJsonString(rule.conditions, []),
    };
  }

  private matchesConditions(
    ticket: TicketCreatedPayload,
    conditions: ReminderCondition[],
    mode: string,
  ) {
    if (conditions.length === 0) return true;
    const values: Record<string, unknown> = {
      ...ticket.data,
      assignedTeamId: ticket.assignedTeamId,
      assignedToId: ticket.assignedToId,
      id: ticket.id,
      name: ticket.name,
    };
    const match = (condition: ReminderCondition) => {
      const actual = values[condition.field];
      const expected = condition.value;
      const empty = actual == null || actual === '' || (Array.isArray(actual) && actual.length === 0);
      switch (condition.operator) {
        case 'equals':
          return String(actual ?? '') === String(expected ?? '');
        case 'notEquals':
          return String(actual ?? '') !== String(expected ?? '');
        case 'includes':
          return Array.isArray(actual)
            ? actual.map(String).includes(String(expected))
            : String(actual ?? '').includes(String(expected ?? ''));
        case 'notIncludes':
          return Array.isArray(actual)
            ? !actual.map(String).includes(String(expected))
            : !String(actual ?? '').includes(String(expected ?? ''));
        case 'isEmpty':
          return empty;
        case 'isNotEmpty':
          return !empty;
      }
    };
    return mode === 'any' ? conditions.some(match) : conditions.every(match);
  }

  private renderTemplate(template: string, values: Record<string, unknown>) {
    return template.replace(/\{([^}]+)\}/g, (_match, field: string) =>
      values[field] == null ? '' : String(values[field]),
    );
  }
}
