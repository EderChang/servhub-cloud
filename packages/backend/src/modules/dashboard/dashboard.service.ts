import { currentTenantId } from '../../common/tenant';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString } from '../../common/utils/index';

// 从 JSON data 中安全提取字段值
function extractField(data: unknown, field: string): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const obj = data as Record<string, unknown>;
  return obj[field];
}

// 格式化日期为 YYYY-MM-DD
function formatDate(date: Date): string {
  const yyyy = date.getFullYear().toString();
  const mm = (date.getMonth() + 1).toString().padStart(2, '0');
  const dd = date.getDate().toString().padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// 已关闭类状态 (用于过滤待办) - 与 Ticket 实体 enumOptions 对齐
const CLOSED_STATUSES = ['closed', 'resolved'];
// 待处理类状态 (用于统计 pending)
const PENDING_STATUSES = ['open', 'inProgress', 'pending', 'reopened'];
const HOME_DASHBOARD_WIDGET_TYPES: Record<string, string> = {
  total: 'kpi',
  todayNew: 'kpi',
  pending: 'kpi',
  assignedToMe: 'kpi',
  status: 'pie',
  priority: 'bar',
  trend: 'line',
  tasks: 'table',
  activities: 'table',
};

// 工单记录行 (用于聚合统计的投影)
interface TicketRecordRow {
  id: string;
  name: string;
  data: unknown;
  assignedTeamId: string | null;
  assignedToId: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// 团队成员行 (含团队与成员信息)
interface TeamMembershipRow {
  teamId: string;
  role: string;
  team: {
    id: string;
    name: string;
    members: Array<{
      userId: string;
      role: string;
      user: {
        id: string;
        username: string;
        firstName: string;
        lastName: string;
      };
    }>;
  };
}

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(private readonly prisma: PrismaService) {}

  // 获取 Ticket 实体 ID (通过 EntityDef name = 'Ticket')
  private async getTicketEntityId(): Promise<string | null> {
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      select: { id: true },
    });
    return entity?.id ?? null;
  }

  // 获取所有 Ticket 记录 (简化: 一次性加载用于 JSON 聚合, 生产环境应分页或使用 PostgreSQL JSON 路径查询)
  private async getTicketRecords(): Promise<TicketRecordRow[]> {
    const entityId = await this.getTicketEntityId();
    if (!entityId) return [];
    const records = await this.prisma.record.findMany({
      where: { entityId, deletedAt: null },
      select: {
        id: true,
        name: true,
        data: true,
        assignedTeamId: true,
        assignedToId: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return records.map((r) => ({
      ...r,
      data: fromJsonString<Record<string, unknown>>(r.data as string | null, {}),
    })) as unknown as TicketRecordRow[];
  }
  async getStats(user: AuthenticatedUser) {
    const records = await this.getTicketRecords();
    const total = records.length;

    // 按状态分布
    const statusMap = new Map<string, number>();
    for (const r of records) {
      const status = String(extractField(r.data, 'status') ?? 'unknown');
      statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
    }

    // 今日新增
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    let todayNew = 0;
    for (const r of records) {
      if (r.createdAt >= todayStart) todayNew++;
    }

    // 待处理 (status 处于待处理类)
    let pending = 0;
    for (const r of records) {
      const status = String(extractField(r.data, 'status') ?? '').toLowerCase();
      if (PENDING_STATUSES.includes(status)) pending++;
    }

    const myTeamIds = (
      await this.prisma.teamMember.findMany({
        where: { userId: user.id },
        select: { teamId: true },
      })
    ).map((membership) => membership.teamId);

    // 指派给我或我所在团队
    let assignedToMe = 0;
    for (const r of records) {
      if (
        r.assignedToId === user.id ||
        (r.assignedTeamId && myTeamIds.includes(r.assignedTeamId))
      ) {
        assignedToMe++;
      }
    }

    return {
      total,
      todayNew,
      pending,
      assignedToMe,
      byStatus: Array.from(statusMap.entries()).map(([name, value]) => ({ name, value })),
    };
  }

  // 按状态分组统计 (ECharts pie: [{name, value}])
  async getTicketsByStatus() {
    const records = await this.getTicketRecords();
    const map = new Map<string, number>();
    for (const r of records) {
      const status = String(extractField(r.data, 'status') ?? 'unknown');
      map.set(status, (map.get(status) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }

  // 按优先级分组统计 (ECharts pie/bar)
  async getTicketsByPriority() {
    const records = await this.getTicketRecords();
    const map = new Map<string, number>();
    for (const r of records) {
      const priority = String(extractField(r.data, 'priority') ?? 'normal');
      map.set(priority, (map.get(priority) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }

  // 近 30 天创建趋势 (ECharts line: {dates, values})
  async getTicketsTrend() {
    const entityId = await this.getTicketEntityId();
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    const records: Array<{ createdAt: Date }> = entityId
      ? ((await this.prisma.record.findMany({
          where: { entityId, deletedAt: null, createdAt: { gte: thirtyDaysAgo } },
          select: { createdAt: true },
        })) as Array<{ createdAt: Date }>)
      : [];

    // 初始化 30 天日期桶
    const dates: string[] = [];
    const dateCountMap = new Map<string, number>();
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      d.setHours(0, 0, 0, 0);
      const key = formatDate(d);
      dates.push(key);
      dateCountMap.set(key, 0);
    }

    for (const r of records) {
      const key = formatDate(r.createdAt);
      if (dateCountMap.has(key)) {
        dateCountMap.set(key, (dateCountMap.get(key) ?? 0) + 1);
      }
    }

    const values = dates.map((d) => dateCountMap.get(d) ?? 0);
    return { dates, values };
  }

  // 最近活动
  async getRecentActivities(limit = 20) {
    return this.prisma.activity.findMany({
      take: Math.min(Math.max(limit, 1), 100),
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            avatar: true,
          },
        },
      },
    });
  }

  // 我的待办 (指派给当前用户或其所在团队, 排除已关闭)
  // SQLite 下 JSON 字段查询使用字符串 LIKE (contains) 简化处理
  async getMyTasks(user: AuthenticatedUser) {
    const entityId = await this.getTicketEntityId();
    if (!entityId) return [];

    // 使用 contains (LIKE) 过滤掉已关闭工单
    const myTeamIds = (
      await this.prisma.teamMember.findMany({
        where: { userId: user.id },
        select: { teamId: true },
      })
    ).map((membership) => membership.teamId);

    const records = await this.prisma.record.findMany({
      where: {
        entityId,
        deletedAt: null,
        OR: [
          { assignedToId: user.id },
          ...(myTeamIds.length > 0
            ? [{ assignedTeamId: { in: myTeamIds } }]
            : []),
        ],
        NOT: {
          OR: CLOSED_STATUSES.map((s) => ({
            data: { contains: `"status":"${s}"` },
          })) as any,
        } as any,
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        entity: { select: { id: true, name: true, label: true } },
      },
    });

    return records.map((r) => ({
      ...r,
      data: fromJsonString<Record<string, unknown>>(r.data as string | null, {}),
    }));
  }

  // 团队统计 (如果用户在团队中)
  async getTeamStats(user: AuthenticatedUser) {
    const teamMemberships = (await this.prisma.teamMember.findMany({
      where: { userId: user.id },
      include: {
        team: {
          include: {
            members: {
              include: {
                user: {
                  select: { id: true, username: true, firstName: true, lastName: true },
                },
              },
            },
          },
        },
      },
    })) as TeamMembershipRow[];

    if (teamMemberships.length === 0) {
      return { hasTeam: false, teams: [] };
    }

    const entityId = await this.getTicketEntityId();

    const teams = await Promise.all(
      teamMemberships.map(async (tm: TeamMembershipRow) => {
        const teamMemberIds = tm.team.members.map((m: { userId: string }) => m.userId);
        const rawRecords = entityId
          ? await this.prisma.record.findMany({
              where: {
                entityId,
                deletedAt: null,
                OR: [
                  { assignedTeamId: tm.team.id },
                  { assignedToId: { in: teamMemberIds } },
                ],
              },
              select: {
                id: true,
                data: true,
                assignedTeamId: true,
                assignedToId: true,
              },
            })
          : [];
        const records: Array<{
          id: string;
          data: unknown;
          assignedTeamId: string | null;
          assignedToId: string | null;
        }> =
          rawRecords.map((r) => ({
            id: r.id,
            data: fromJsonString<Record<string, unknown>>(r.data as string | null, {}),
            assignedTeamId: r.assignedTeamId,
            assignedToId: r.assignedToId,
          }));

        const statusMap = new Map<string, number>();
        for (const r of records) {
          const status = String(extractField(r.data, 'status') ?? 'unknown');
          statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
        }

        return {
          teamId: tm.team.id,
          teamName: tm.team.name,
          myRole: tm.role,
          memberCount: tm.team.members.length,
          ticketCount: records.length,
          byStatus: Array.from(statusMap.entries()).map(([name, value]) => ({ name, value })),
        };
      }),
    );

    return { hasTeam: true, teams };
  }

  async getLayout(userId: string) {
    const setting = await this.prisma.setting.findFirst({
      where: { key: `dashboard.layout.${userId}` },
    });
    return {
      customized: Boolean(setting),
      widgets: setting
        ? fromJsonString<Array<Record<string, unknown>>>(setting.value, [])
        : [],
    };
  }

  async saveLayout(userId: string, widgets: Array<Record<string, unknown>>) {
    if (!Array.isArray(widgets) || widgets.length > 30) {
      throw new BadRequestException('仪表盘组件配置无效');
    }

    const normalized = widgets.flatMap((widget, index) => {
      const config = widget.config && typeof widget.config === 'object'
        ? widget.config as Record<string, unknown>
        : {};
      const source = String(config.source ?? '');
      const type = HOME_DASHBOARD_WIDGET_TYPES[source];
      if (!type) return [];
      const width = Math.min(48, Math.max(6, Number(widget.w) || 12));
      return [{
        id: String(widget.id || `widget-${source}-${index}`).slice(0, 120),
        type,
        title: String(widget.title || '未命名组件').slice(0, 100),
        x: Math.min(48 - width, Math.max(0, Number(widget.x) || 0)),
        y: Math.min(300, Math.max(0, Number(widget.y) || 0)),
        w: width,
        h: Math.min(60, Math.max(3, Number(widget.h) || 5)),
        config: { source },
      }];
    });

    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key: `dashboard.layout.${userId}` } },
      create: {
        key: `dashboard.layout.${userId}`,
        value: JSON.stringify(normalized),
        type: 'json',
      },
      update: { value: JSON.stringify(normalized), type: 'json' },
    });
    return { customized: true, widgets: normalized };
  }
}
