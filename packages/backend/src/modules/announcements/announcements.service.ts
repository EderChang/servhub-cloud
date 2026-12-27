import { sanitizeRichHtml } from '../../common/security/rich-html';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';

export interface CreateAnnouncementInput {
  title: string;
  content: string;
  summary?: string;
  level?: 'normal' | 'important' | 'urgent';
  requireAck?: boolean;
  audienceType?: 'all' | 'teams' | 'users';
  teamIds?: string[];
  userIds?: string[];
  pinned?: boolean;
  expireAt?: string | null;
  publish?: boolean;
}

const LEVELS = new Set(['normal', 'important', 'urgent']);

/** 富文本 → 纯文本摘要 */
function toPlainText(html: string): string {
  return String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private isAdmin(user: AuthenticatedUser): boolean {
    return Boolean(user?.roles?.includes('admin') || (user as any)?.role === 'admin');
  }

  /** 解析受众为具体的在职用户 ID */
  private async resolveAudience(input: {
    audienceType?: string;
    teamIds?: string[];
    userIds?: string[];
  }): Promise<string[]> {
    const audienceType = input.audienceType ?? 'all';
    if (audienceType === 'users') {
      const ids = (input.userIds ?? []).filter(Boolean);
      if (!ids.length) throw new BadRequestException('请至少选择一位接收人');
      const users = await this.prisma.user.findMany({
        where: { id: { in: ids }, status: 'active', deletedAt: null },
        select: { id: true },
      });
      return users.map((item) => item.id);
    }
    if (audienceType === 'teams') {
      const teamIds = (input.teamIds ?? []).filter(Boolean);
      if (!teamIds.length) throw new BadRequestException('请至少选择一个团队');
      const members = await this.prisma.teamMember.findMany({
        where: { teamId: { in: teamIds }, user: { status: 'active', deletedAt: null } },
        select: { userId: true },
      });
      return [...new Set(members.map((item) => item.userId))];
    }
    const users = await this.prisma.user.findMany({
      where: { status: 'active', deletedAt: null },
      select: { id: true },
    });
    return users.map((item) => item.id);
  }

  async create(input: CreateAnnouncementInput, user: AuthenticatedUser) {
    const title = String(input.title ?? '').trim();
    if (!title) throw new BadRequestException('请填写通知标题');
    const content = sanitizeRichHtml(String(input.content ?? '')).trim();
    if (!content) throw new BadRequestException('请填写通知内容');
    const level = LEVELS.has(String(input.level)) ? String(input.level) : 'normal';
    const audienceType = ['all', 'teams', 'users'].includes(String(input.audienceType))
      ? String(input.audienceType)
      : 'all';
    const recipientIds = await this.resolveAudience({
      audienceType,
      teamIds: input.teamIds,
      userIds: input.userIds,
    });
    if (!recipientIds.length) throw new BadRequestException('接收人为空，请检查所选范围');

    const summary = String(input.summary ?? '').trim() || toPlainText(content).slice(0, 120);
    const publish = input.publish !== false;
    const announce = await this.prisma.announcement.create({
      data: {
        title,
        content,
        summary,
        level,
        requireAck: Boolean(input.requireAck),
        audienceType,
        teamIds: toJsonString(input.teamIds ?? []),
        userIds: toJsonString(input.userIds ?? []),
        status: publish ? 'published' : 'draft',
        pinned: Boolean(input.pinned),
        publishAt: new Date(),
        expireAt: input.expireAt ? new Date(input.expireAt) : null,
        createdById: user?.id ?? null,
      },
    });

    if (publish) {
      await this.deliver(announce.id, recipientIds, {
        title,
        message: summary,
        level,
        requireAck: Boolean(input.requireAck),
        createdById: user?.id ?? null,
      });
    }

    return { ...announce, recipientCount: recipientIds.length };
  }

  private async deliver(
    announcementId: string,
    userIds: string[],
    payload: {
      title: string;
      message: string;
      level: string;
      requireAck: boolean;
      createdById: string | null;
    },
  ) {
    await this.notificationsService.createMany({
      userIds,
      type: 'announcement',
      title: payload.title,
      message: payload.message,
      announcementId,
      requireAck: payload.requireAck,
      level: payload.level,
      createdById: payload.createdById ?? undefined,
      data: {
        event: 'announcement',
        announcementId,
        level: payload.level,
        requireAck: payload.requireAck,
        route: '/',
      },
    });
  }

  /** 管理列表：含送达/已读统计 */
  async list(query: { page?: number; pageSize?: number; status?: string }, user: AuthenticatedUser) {
    if (!this.isAdmin(user)) {
      // 主管可看自己发布的
      const page = Math.max(1, Number(query.page) || 1);
      const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 10));
      const where = {
        createdById: user.id,
        ...(query.status && query.status !== 'all' ? { status: query.status } : {}),
      };
      return this.listWithStats(where, page, pageSize);
    }
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 10));
    const where = query.status && query.status !== 'all' ? { status: query.status } : {};
    return this.listWithStats(where, page, pageSize);
  }

  private async listWithStats(where: Record<string, unknown>, page: number, pageSize: number) {
    const [total, items] = await Promise.all([
      this.prisma.announcement.count({ where }),
      this.prisma.announcement.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { publishAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const ids = items.map((item) => item.id);
    const grouped = ids.length
      ? await this.prisma.notification.groupBy({
          by: ['announcementId'],
          where: { announcementId: { in: ids } },
          _count: { _all: true },
        })
      : [];
    const ackedGrouped = ids.length
      ? await this.prisma.notification.groupBy({
          by: ['announcementId'],
          where: { announcementId: { in: ids }, acknowledgedAt: { not: null } },
          _count: { _all: true },
        })
      : [];
    const deliveredMap = new Map(grouped.map((row) => [row.announcementId, row._count._all]));
    const ackedMap = new Map(ackedGrouped.map((row) => [row.announcementId, row._count._all]));
    return {
      items: items.map((item) => ({
        ...item,
        teamIds: fromJsonString<string[]>(item.teamIds, []),
        userIds: fromJsonString<string[]>(item.userIds, []),
        recipientCount: deliveredMap.get(item.id) ?? 0,
        ackCount: ackedMap.get(item.id) ?? 0,
      })),
      total,
      page,
      pageSize,
    };
  }

  /** 员工端：我收到的已发布公告（最近 20 条） */
  async active(user: AuthenticatedUser, limit = 20) {
    const notifications = await this.prisma.notification.findMany({
      where: { userId: user.id, type: 'announcement', announcementId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(50, Math.max(1, limit)),
    });
    if (!notifications.length) return [];
    const announcementIds = [...new Set(notifications.map((item) => item.announcementId as string))];
    const announcements = await this.prisma.announcement.findMany({
      where: {
        id: { in: announcementIds },
        status: 'published',
        OR: [{ expireAt: null }, { expireAt: { gt: new Date() } }],
      },
    });
    const map = new Map(announcements.map((item) => [item.id, item]));
    return notifications
      .map((notification) => {
        const announce = notification.announcementId ? map.get(notification.announcementId) : undefined;
        if (!announce) return null;
        return {
          id: announce.id,
          title: announce.title,
          summary: announce.summary ?? '',
          level: announce.level,
          requireAck: announce.requireAck,
          pinned: announce.pinned,
          publishAt: announce.publishAt,
          expireAt: announce.expireAt,
          createdById: announce.createdById,
          notificationId: notification.id,
          isRead: notification.isRead,
          acknowledgedAt: notification.acknowledgedAt,
        };
      })
      .filter(Boolean)
      .sort((left, right) => {
        const a = left as { pinned: boolean; publishAt: Date };
        const b = right as { pinned: boolean; publishAt: Date };
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return new Date(b.publishAt).getTime() - new Date(a.publishAt).getTime();
      });
  }

  /** 强通知闸门：我必须阅读但还没确认的公告 */
  async pending(user: AuthenticatedUser) {
    const notifications = await this.prisma.notification.findMany({
      where: {
        userId: user.id,
        type: 'announcement',
        requireAck: true,
        acknowledgedAt: null,
        announcementId: { not: null },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!notifications.length) return [];
    const announcementIds = [...new Set(notifications.map((item) => item.announcementId as string))];
    const announcements = await this.prisma.announcement.findMany({
      where: {
        id: { in: announcementIds },
        status: 'published',
        OR: [{ expireAt: null }, { expireAt: { gt: new Date() } }],
      },
    });
    const map = new Map(announcements.map((item) => [item.id, item]));
    return notifications
      .map((notification) => {
        const announce = notification.announcementId ? map.get(notification.announcementId) : undefined;
        if (!announce) return null;
        return {
          id: announce.id,
          notificationId: notification.id,
          title: announce.title,
          content: announce.content,
          summary: announce.summary ?? '',
          level: announce.level,
          requireAck: announce.requireAck,
          publishAt: announce.publishAt,
        };
      })
      .filter(Boolean);
  }

  /** 公告详情（收到通知的人或发布人都可看） */
  async detail(id: string, user: AuthenticatedUser) {
    const announce = await this.prisma.announcement.findUnique({ where: { id } });
    if (!announce) throw new NotFoundException('通知不存在');
    const notification = await this.prisma.notification.findFirst({
      where: { announcementId: id, userId: user.id },
      select: { id: true, isRead: true, acknowledgedAt: true },
    });
    if (!notification && !this.isAdmin(user) && announce.createdById !== user.id) {
      throw new ForbiddenException('没有查看这条通知的权限');
    }
    return {
      ...announce,
      notificationId: notification?.id ?? null,
      isRead: notification?.isRead ?? false,
      acknowledgedAt: notification?.acknowledgedAt ?? null,
    };
  }

  /** 阅读回执（只能本人） */
  async ack(id: string, user: AuthenticatedUser) {
    const notify = await this.prisma.notification.findFirst({
      where: { announcementId: id, userId: user.id },
      select: { id: true },
    });
    if (!notify) throw new NotFoundException('没有收到这条通知');
    await this.prisma.notification.updateMany({
      where: { announcementId: id, userId: user.id },
      data: { acknowledgedAt: new Date(), isRead: true },
    });
    return { success: true, acknowledgedAt: new Date().toISOString() };
  }

  /** 阅读状态明细（管理员/发布人） */
  async stats(
    id: string,
    query: { page?: number; pageSize?: number; status?: 'all' | 'acked' | 'pending'; search?: string },
    user: AuthenticatedUser,
  ) {
    const announce = await this.prisma.announcement.findUnique({ where: { id } });
    if (!announce) throw new NotFoundException('通知不存在');
    if (!this.isAdmin(user) && announce.createdById !== user.id) {
      throw new ForbiddenException('只能查看自己发布的通知');
    }
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const status = query.status ?? 'all';
    const search = String(query.search ?? '').trim();
    const where = {
      announcementId: id,
      ...(status === 'acked' ? { acknowledgedAt: { not: null } } : {}),
      ...(status === 'pending' ? { acknowledgedAt: null } : {}),
      ...(search
        ? {
            user: {
              OR: [
                { username: { contains: search } },
                { firstName: { contains: search } },
                { lastName: { contains: search } },
              ],
            },
          }
        : {}),
    };
    const [total, ackedTotal, rows] = await Promise.all([
      this.prisma.notification.count({ where: { announcementId: id } }),
      this.prisma.notification.count({
        where: { announcementId: id, acknowledgedAt: { not: null } },
      }),
      this.prisma.notification.findMany({
        where,
        orderBy: [{ acknowledgedAt: 'desc' }, { createdAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          user: {
            select: { id: true, username: true, firstName: true, lastName: true, avatar: true },
          },
        },
      }),
    ]);
    const userIds = rows.map((row) => row.userId);
    const employees = userIds.length
      ? await this.prisma.hrmsEmployee.findMany({
          where: { userId: { in: userIds } },
          select: { userId: true, department: true, organization: { select: { name: true } } },
        })
      : [];
    const departmentMap = new Map(
      employees.map((item) => [item.userId as string, item.organization?.name || item.department || '']),
    );
    return {
      announcement: announce,
      total,
      acked: ackedTotal,
      pending: total - ackedTotal,
      ackRate: total ? Math.round((ackedTotal / total) * 100) : 0,
      items: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        name:
          `${row.user?.firstName ?? ''}${row.user?.lastName ?? ''}`.trim() ||
          row.user?.username ||
          '',
        username: row.user?.username ?? '',
        avatar: row.user?.avatar ?? null,
        department: departmentMap.get(row.userId) ?? '',
        isRead: row.isRead,
        acknowledgedAt: row.acknowledgedAt,
        createdAt: row.createdAt,
      })),
      page,
      pageSize,
    };
  }

  async update(
    id: string,
    input: Partial<CreateAnnouncementInput>,
    user: AuthenticatedUser,
  ) {
    const announce = await this.prisma.announcement.findUnique({ where: { id } });
    if (!announce) throw new NotFoundException('通知不存在');
    if (!this.isAdmin(user) && announce.createdById !== user.id) {
      throw new ForbiddenException('只能修改自己发布的通知');
    }
    const updated = await this.prisma.announcement.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: String(input.title).trim() } : {}),
        ...(input.content !== undefined
          ? {
              content: sanitizeRichHtml(String(input.content)),
              summary:
                String(input.summary ?? '').trim() ||
                toPlainText(String(input.content)).slice(0, 120),
            }
          : {}),
        ...(input.level !== undefined && LEVELS.has(String(input.level))
          ? { level: String(input.level) }
          : {}),
        ...(input.pinned !== undefined ? { pinned: Boolean(input.pinned) } : {}),
        ...(input.expireAt !== undefined
          ? { expireAt: input.expireAt ? new Date(input.expireAt) : null }
          : {}),
      },
    });
    return updated;
  }

  async revoke(id: string, user: AuthenticatedUser) {
    const announce = await this.prisma.announcement.findUnique({ where: { id } });
    if (!announce) throw new NotFoundException('通知不存在');
    if (!this.isAdmin(user) && announce.createdById !== user.id) {
      throw new ForbiddenException('只能撤回自己发布的通知');
    }
    const updated = await this.prisma.announcement.update({
      where: { id },
      data: { status: 'revoked' },
    });
    return updated;
  }

  async remove(id: string, user: AuthenticatedUser) {
    const announce = await this.prisma.announcement.findUnique({ where: { id } });
    if (!announce) throw new NotFoundException('通知不存在');
    if (!this.isAdmin(user) && announce.createdById !== user.id) {
      throw new ForbiddenException('只能删除自己发布的通知');
    }
    await this.prisma.$transaction([
      this.prisma.notification.deleteMany({ where: { announcementId: id } }),
      this.prisma.announcement.delete({ where: { id } }),
    ]);
    return { success: true };
  }
}
