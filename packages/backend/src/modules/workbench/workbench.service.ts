import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalService } from '../approval/approval.service';
import { HrmsManagementService } from '../hrms/hrms-management.service';
import { HrmsAttendanceService } from '../hrms/hrms-attendance.service';
import { calculateFirstLastCheckSeconds } from '../hrms/hrms-work-hours';
import type { WorkHoursCalculationMode } from '../hrms/dto';
import dayjs from 'dayjs';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, formatPersonName } from '../../common/utils';

const CLOSED_STATUSES = ['closed', 'resolved'];
const TZ_OFFSET_MINUTES = 480;
const MAX_DEPT_MEMBERS = 300;
const MAX_NOTES = 50;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 东八区当前时间偏移后的「墙上时间」 */
function tzNow(): Date {
  return new Date(Date.now() + TZ_OFFSET_MINUTES * 60_000);
}

/** 东八区今天 00:00 对应的 UTC 时刻 */
function todayStart(): Date {
  const shifted = tzNow();
  const utcMidnight = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  );
  return new Date(utcMidnight - TZ_OFFSET_MINUTES * 60_000);
}

function monthKey(input?: string): string {
  if (input && /^\d{4}-\d{2}$/.test(input)) return input;
  const shifted = tzNow();
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}`;
}

/** 某月（东八区）的起止时刻 */
function monthRange(month: string): { start: Date; end: Date } {
  const [year, mon] = month.split('-').map((part) => Number(part));
  const start = new Date(Date.UTC(year, mon - 1, 1) - TZ_OFFSET_MINUTES * 60_000);
  const end = new Date(Date.UTC(year, mon, 1) - TZ_OFFSET_MINUTES * 60_000 - 1);
  return { start, end };
}

function dateKey(input: Date | string | null | undefined): string | null {
  if (!input) return null;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const shifted = new Date(date.getTime() + TZ_OFFSET_MINUTES * 60_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

@Injectable()
export class WorkbenchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvalService: ApprovalService,
    private readonly hrms: HrmsManagementService,
    private readonly attendanceService: HrmsAttendanceService,
  ) {}

  private isAdmin(user: AuthenticatedUser): boolean {
    return Boolean(user?.roles?.includes('admin') || (user as any)?.role === 'admin');
  }

  private hasPermission(user: AuthenticatedUser, entity: string, action = 'read'): boolean {
    if (this.isAdmin(user)) return true;
    return (user?.permissions ?? []).some(
      (permission) => permission.entity === entity && permission.action === action,
    );
  }

  private hasAllScope(user: AuthenticatedUser, entities: string[]): boolean {
    if (this.isAdmin(user)) return true;
    return (user?.permissions ?? []).some(
      (permission) =>
        entities.includes(permission.entity) &&
        permission.action === 'read' &&
        permission.scope === 'all',
    );
  }

  // ─────────────────────────── 个人信息 ───────────────────────────

  async profile(user: AuthenticatedUser) {
    const [dbUser, employee, memberships, managedDepartments] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: user.id },
        select: {
          id: true,
          username: true,
          email: true,
          firstName: true,
          lastName: true,
          avatar: true,
        },
      }),
      this.prisma.hrmsEmployee.findUnique({
        where: { userId: user.id },
        select: {
          id: true,
          name: true,
          employeeNo: true,
          employmentType: true,
          department: true,
          hireDate: true,
          organization: { select: { id: true, name: true } },
          position: { select: { id: true, name: true } },
        },
      }),
      this.prisma.teamMember.findMany({
        where: { userId: user.id },
        select: { role: true, team: { select: { id: true, name: true } } },
      }),
      this.prisma.hrmsEmployee.findUnique({
        where: { userId: user.id },
        select: { id: true },
      }),
    ]);

    const isAdmin = this.isAdmin(user);
    const allScope = this.hasAllScope(user, ['HrmsManagement', 'HrmsAttendance']);
    const canViewAllDepartments = isAdmin || allScope;
    const managerDepartments = managedDepartments
      ? await this.prisma.hrmsDepartment.findMany({
          where: { managerId: managedDepartments.id },
          select: { id: true, name: true },
          orderBy: { sortOrder: 'asc' },
        })
      : [];

    const departmentCounts = await this.prisma.hrmsEmployee.groupBy({
      by: ['departmentId'],
      where: { isActive: true, departmentId: { not: null } },
      _count: { _all: true },
    });
    const countMap = new Map(
      departmentCounts.map((row) => [row.departmentId as string, row._count._all]),
    );

    let departments: Array<{ id: string; name: string; headcount: number; manager: boolean }> = [];
    if (canViewAllDepartments) {
      const all = await this.prisma.hrmsDepartment.findMany({
        select: { id: true, name: true },
        orderBy: { sortOrder: 'asc' },
      });
      const managedIds = new Set(managerDepartments.map((item) => item.id));
      departments = all.map((item) => ({
        id: item.id,
        name: item.name,
        headcount: countMap.get(item.id) ?? 0,
        manager: managedIds.has(item.id),
      }));
    } else if (managerDepartments.length) {
      departments = managerDepartments.map((item) => ({
        id: item.id,
        name: item.name,
        headcount: countMap.get(item.id) ?? 0,
        manager: true,
      }));
    }

    const fullName = formatPersonName(dbUser) || employee?.name || user.username;

    return {
      id: user.id,
      name: fullName,
      username: dbUser?.username ?? user.username,
      email: dbUser?.email ?? user.email ?? '',
      avatar: dbUser?.avatar ?? null,
      employeeId: employee?.id ?? null,
      employeeNo: employee?.employeeNo ?? null,
      employmentType: employee?.employmentType ?? null,
      hireDate: employee?.hireDate ?? null,
      departmentId: employee?.organization?.id ?? null,
      departmentName: employee?.organization?.name ?? employee?.department ?? '',
      positionName: employee?.position?.name ?? '',
      teams: memberships.map((item) => ({
        id: item.team.id,
        name: item.team.name,
        role: item.role,
      })),
      roles: user.roles ?? [],
      isAdmin,
      canViewDepartmentAttendance: departments.length > 0,
      departments,
    };
  }

  // ─────────────────────────── 待办 ───────────────────────────

  async todos(user: AuthenticatedUser, limit = 6) {
    const [tickets, approvals, projectTasks] = await Promise.all([
      this.myTickets(user, limit),
      this.myPendingApprovals(user, limit),
      this.myProjectTasks(user.id, limit),
    ]);
    return { tickets, approvals, projectTasks };
  }

  /** 项目任务（运营管理 → 项目与合同 → 任务）：指派给我且未完成的任务 */
  private async myProjectTasks(userId: string, limit: number) {
    try {
      const rows = await this.prisma.projectTask.findMany({
        where: { assigneeId: userId, status: { in: ['todo', 'in_progress', 'review'] } },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
        take: 200,
        include: { project: { select: { id: true, name: true, code: true } } },
      });
      const now = Date.now();
      const items = rows.map((row) => {
        const overdue = Boolean(row.dueDate && row.dueDate.getTime() < now);
        return {
          id: row.id,
          projectId: row.projectId,
          projectName: row.project?.name ?? '未命名项目',
          projectCode: row.project?.code ?? '',
          title: row.title,
          status: row.status,
          priority: row.priority,
          dueDate: row.dueDate ? row.dueDate.toISOString() : null,
          overdue,
        };
      });
      return { total: rows.length, overdue: items.filter((item) => item.overdue).length, items: items.slice(0, limit) };
    } catch {
      return { total: 0, overdue: 0, items: [] as Array<Record<string, unknown>> };
    }
  }

  private async myTickets(user: AuthenticatedUser, limit: number) {
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      select: { id: true },
    });
    if (!entity) {
      return { total: 0, overdue: 0, items: [], byStatus: {} as Record<string, number> };
    }
    const rows = await this.prisma.record.findMany({
      where: {
        entityId: entity.id,
        deletedAt: null,
        assignedToId: user.id,
        NOT: {
          OR: CLOSED_STATUSES.map((status) => ({
            data: { contains: `"status":"${status}"` },
          })) as any,
        } as any,
      },
      orderBy: { updatedAt: 'desc' },
      take: 800,
      select: { id: true, name: true, data: true, createdAt: true, updatedAt: true },
    });
    const now = Date.now();
    const byStatus: Record<string, number> = {};
    let overdue = 0;
    const items = rows.map((row) => {
      const data = fromJsonString<Record<string, unknown>>(row.data as string | null, {});
      const status = String(data.status ?? 'open');
      byStatus[status] = (byStatus[status] ?? 0) + 1;
      const due = data.dueDate ? new Date(String(data.dueDate)) : null;
      const isOverdue = Boolean(due && !Number.isNaN(due.getTime()) && due.getTime() < now);
      if (isOverdue) overdue += 1;
      return {
        id: row.id,
        name: String(data.subject ?? row.name ?? '未命名工单'),
        ticketNumber: String(data.ticketNumber ?? ''),
        status,
        priority: String(data.priority ?? 'medium'),
        dueDate: due ? due.toISOString() : null,
        overdue: isOverdue,
        updatedAt: row.updatedAt,
      };
    });
    return { total: rows.length, overdue, byStatus, items: items.slice(0, limit) };
  }

  private async myPendingApprovals(user: AuthenticatedUser, limit: number) {
    try {
      const pending = await this.approvalService.getMyPending(user);
      return {
        total: pending.length,
        items: pending.slice(0, limit).map((item: any) => ({
          id: item.id,
          title: item.title,
          applicantName: item.applicantName ?? '',
          currentLevel: item.currentLevel,
          totalLevels: item.totalLevels,
          submittedAt: item.submittedAt ?? item.createdAt,
          status: item.status,
        })),
      };
    } catch {
      return { total: 0, items: [] };
    }
  }

  // ─────────────────────────── 考勤 ───────────────────────────

  async attendance(
    user: AuthenticatedUser,
    query: { scope?: string; month?: string; departmentId?: string },
  ) {
    const month = monthKey(query.month);
    const { start, end } = monthRange(month);
    const dayStart = todayStart();
    const [employee, profile] = await Promise.all([
      this.prisma.hrmsEmployee.findUnique({
        where: { userId: user.id },
        select: { id: true, name: true, departmentId: true },
      }),
      this.profile(user),
    ]);

    const { mode: workHoursMode } = await this.attendanceService.getWorkHoursCalculationMode();
    const self = await this.selfAttendance(
      user,
      employee?.id ?? null,
      start,
      end,
      dayStart,
      workHoursMode,
    );

    const wanted = query.scope === 'department' ? 'department' : 'self';
    const canSwitch = profile.canViewDepartmentAttendance;
    if (wanted !== 'department' || !canSwitch) {
      return { month, scope: 'self' as const, canSwitch, self, departments: profile.departments, department: null };
    }

    const targetDepartmentId =
      query.departmentId && profile.departments.some((item) => item.id === query.departmentId)
        ? query.departmentId
        : profile.departments[0]?.id;
    if (!targetDepartmentId) {
      return { month, scope: 'self' as const, canSwitch, self, departments: profile.departments, department: null };
    }
    const department = await this.departmentAttendance(
      targetDepartmentId,
      month,
      start,
      end,
      dayStart,
      workHoursMode,
    );
    return { month, scope: 'department' as const, canSwitch, self, departments: profile.departments, department };
  }

  private sessionMinutes(row: {
    durationSeconds: number | null;
    excludedSeconds: number | null;
    checkInAt: Date;
    checkOutAt: Date | null;
  }): number {
    if (row.durationSeconds && row.durationSeconds > 0) return Math.round(row.durationSeconds / 60);
    if (row.checkOutAt) {
      const seconds = (row.checkOutAt.getTime() - row.checkInAt.getTime()) / 1000;
      return Math.max(0, Math.round((seconds - (row.excludedSeconds ?? 0)) / 60));
    }
    const seconds = (Date.now() - row.checkInAt.getTime()) / 1000;
    return Math.max(0, Math.round((seconds - (row.excludedSeconds ?? 0)) / 60));
  }

  private async selfAttendance(
    user: AuthenticatedUser,
    employeeId: string | null,
    monthStart: Date,
    monthEnd: Date,
    dayStart: Date,
    workHoursMode: WorkHoursCalculationMode,
  ) {
    const employeeFilter = employeeId
      ? { OR: [{ employeeId }, { userId: user.id }] }
      : { userId: user.id };
    const [todaySessions, monthSessions, schedules] = await Promise.all([
      this.prisma.hrmsAttendanceSession.findMany({
        where: { ...employeeFilter, checkInAt: { gte: dayStart } },
        orderBy: { checkInAt: 'desc' },
        select: {
          id: true,
          checkInAt: true,
          checkOutAt: true,
          status: true,
          statusStartedAt: true,
          durationSeconds: true,
          excludedSeconds: true,
          attendanceStatus: true,
        },
      }),
      this.prisma.hrmsAttendanceSession.findMany({
        where: { ...employeeFilter, checkInAt: { gte: monthStart, lte: monthEnd } },
        select: {
          id: true,
          checkInAt: true,
          checkOutAt: true,
          status: true,
          statusStartedAt: true,
          durationSeconds: true,
          excludedSeconds: true,
          attendanceStatus: true,
        },
      }),
      employeeId
        ? this.prisma.hrmsSchedule.findMany({
            where: {
              employeeId,
              workDate: { gte: monthStart, lte: monthEnd },
              status: { not: 'cancelled' },
            },
            select: { workDate: true, expectedMinutes: true, scheduledMinutes: true },
          })
        : Promise.resolve([] as Array<{ workDate: Date; expectedMinutes: number; scheduledMinutes: number }>),
    ]);

    const openSession = todaySessions.find((item) => !item.checkOutAt) ?? null;
    const now = new Date();
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const todayMinutes =
      workHoursMode === 'first_last_check'
        ? Math.round(
            calculateFirstLastCheckSeconds(
              todaySessions,
              dayStart.getTime(),
              dayEnd.getTime(),
              now.getTime(),
            ) / 60,
          )
        : todaySessions.reduce((sum, item) => sum + this.sessionMinutes(item), 0);
    const monthMinutes =
      workHoursMode === 'first_last_check'
        ? Math.round(
            calculateFirstLastCheckSeconds(
              monthSessions,
              monthStart.getTime(),
              monthEnd.getTime(),
              now.getTime(),
            ) / 60,
          )
        : monthSessions.reduce((sum, item) => sum + this.sessionMinutes(item), 0);
    const expectedMinutes = schedules.reduce(
      (sum, item) => sum + (item.expectedMinutes || item.scheduledMinutes || 0),
      0,
    );
    const days = new Set(
      monthSessions.map((item) => dateKey(item.checkInAt)).filter(Boolean) as string[],
    );
    const lateDays = new Set(
      monthSessions
        .filter((item) => item.attendanceStatus === 'late')
        .map((item) => dateKey(item.checkInAt))
        .filter(Boolean) as string[],
    );
    const scheduledDays = new Set(schedules.map((item) => dateKey(item.workDate)).filter(Boolean) as string[]);

    return {
      hasEmployee: Boolean(employeeId),
      today: {
        checkedIn: Boolean(openSession || todaySessions.length),
        online: Boolean(openSession),
        // todaySessions 按签到时间倒序：首条是最新一次签到，末条才是当天首次打卡
        checkInAt: todaySessions[todaySessions.length - 1]?.checkInAt ?? null,
        checkOutAt: openSession ? null : todaySessions[0]?.checkOutAt ?? null,
        status: openSession?.status ?? (todaySessions.length ? 'offline' : 'not_checked_in'),
        todayMinutes,
        late: todaySessions.some((item) => item.attendanceStatus === 'late'),
      },
      month: {
        month: `${dateKey(monthStart)?.slice(0, 7)}`,
        actualMinutes: monthMinutes,
        expectedMinutes,
        attendanceDays: days.size,
        scheduledDays: scheduledDays.size,
        lateDays: lateDays.size,
        attendanceRate:
          expectedMinutes > 0 ? Math.min(100, Math.round((monthMinutes / expectedMinutes) * 100)) : null,
      },
    };
  }

  private async departmentAttendance(
    departmentId: string,
    month: string,
    monthStart: Date,
    monthEnd: Date,
    dayStart: Date,
    workHoursMode: WorkHoursCalculationMode,
  ) {
    const department = await this.prisma.hrmsDepartment.findUnique({
      where: { id: departmentId },
      select: { id: true, name: true },
    });
    if (!department) throw new NotFoundException('部门不存在');
    const employees = await this.prisma.hrmsEmployee.findMany({
      where: { departmentId, isActive: true },
      select: {
        id: true,
        name: true,
        employeeNo: true,
        userId: true,
        user: { select: { avatar: true, username: true } },
      },
      orderBy: { name: 'asc' },
      take: MAX_DEPT_MEMBERS,
    });
    const employeeIds = employees.map((item) => item.id);
    if (!employeeIds.length) {
      return {
        id: department.id,
        name: department.name,
        month,
        headcount: 0,
        online: 0,
        checkedIn: 0,
        summary: { actualMinutes: 0, expectedMinutes: 0, attendanceRate: null as number | null, lateDays: 0 },
        members: [],
      };
    }
    const [sessions, schedules, todaySessions] = await Promise.all([
      this.prisma.hrmsAttendanceSession.findMany({
        where: { employeeId: { in: employeeIds }, checkInAt: { gte: monthStart, lte: monthEnd } },
        select: {
          employeeId: true,
          checkInAt: true,
          checkOutAt: true,
          status: true,
          statusStartedAt: true,
          durationSeconds: true,
          excludedSeconds: true,
          attendanceStatus: true,
        },
      }),
      this.prisma.hrmsSchedule.findMany({
        where: {
          employeeId: { in: employeeIds },
          workDate: { gte: monthStart, lte: monthEnd },
          status: { not: 'cancelled' },
        },
        select: { employeeId: true, workDate: true, expectedMinutes: true, scheduledMinutes: true },
      }),
      this.prisma.hrmsAttendanceSession.findMany({
        where: { employeeId: { in: employeeIds }, checkInAt: { gte: dayStart } },
        select: {
          employeeId: true,
          checkOutAt: true,
          checkInAt: true,
          status: true,
          statusStartedAt: true,
          durationSeconds: true,
          excludedSeconds: true,
        },
      }),
    ]);

    const minutesMap = new Map<string, number>();
    const sessionsByEmployee = new Map<
      string,
      Array<{
        checkInAt: Date;
        checkOutAt: Date | null;
        status: string | null;
        statusStartedAt: Date | null;
        excludedSeconds: number;
        durationSeconds?: number | null;
      }>
    >();
    const lateDayMap = new Map<string, Set<string>>();
    const dayMap = new Map<string, Set<string>>();
    for (const session of sessions) {
      const key = session.employeeId as string;
      if (workHoursMode !== 'first_last_check') {
        minutesMap.set(key, (minutesMap.get(key) ?? 0) + this.sessionMinutes(session));
      }
      const list = sessionsByEmployee.get(key) ?? [];
      list.push(session);
      sessionsByEmployee.set(key, list);
      const day = dateKey(session.checkInAt);
      if (day) {
        if (!dayMap.has(key)) dayMap.set(key, new Set());
        dayMap.get(key)!.add(day);
        if (session.attendanceStatus === 'late') {
          if (!lateDayMap.has(key)) lateDayMap.set(key, new Set());
          lateDayMap.get(key)!.add(day);
        }
      }
    }
    if (workHoursMode === 'first_last_check') {
      const reference = Date.now();
      for (const [key, list] of sessionsByEmployee) {
        minutesMap.set(
          key,
          Math.round(
            calculateFirstLastCheckSeconds(
              list,
              monthStart.getTime(),
              monthEnd.getTime(),
              reference,
            ) / 60,
          ),
        );
      }
    }
    const expectedMap = new Map<string, number>();
    const scheduledDayMap = new Map<string, Set<string>>();
    for (const schedule of schedules) {
      const key = schedule.employeeId as string;
      expectedMap.set(
        key,
        (expectedMap.get(key) ?? 0) + (schedule.expectedMinutes || schedule.scheduledMinutes || 0),
      );
      const day = dateKey(schedule.workDate);
      if (day) {
        if (!scheduledDayMap.has(key)) scheduledDayMap.set(key, new Set());
        scheduledDayMap.get(key)!.add(day);
      }
    }
    const todayMap = new Map<
      string,
      { online: boolean; checkedIn: boolean; status: string; sessions: typeof todaySessions }
    >();
    for (const session of todaySessions) {
      const key = session.employeeId as string;
      const previous = todayMap.get(key);
      todayMap.set(key, {
        checkedIn: true,
        online: Boolean(previous?.online) || !session.checkOutAt,
        status: session.checkOutAt ? previous?.status ?? 'offline' : session.status,
        sessions: [...(previous?.sessions ?? []), session],
      });
    }
    const todayMinutesMap = new Map<string, number>();
    const todayEnd = new Date(dayStart.getTime() + 86_400_000);
    for (const [key, item] of todayMap) {
      todayMinutesMap.set(
        key,
        workHoursMode === 'first_last_check'
          ? Math.round(
              calculateFirstLastCheckSeconds(
                item.sessions,
                dayStart.getTime(),
                todayEnd.getTime(),
                Date.now(),
              ) / 60,
            )
          : item.sessions.reduce((sum, session) => sum + this.sessionMinutes(session), 0),
      );
    }

    let totalActual = 0;
    let totalExpected = 0;
    let totalLate = 0;
    let online = 0;
    let checkedIn = 0;
    const members = employees.map((employee) => {
      const actual = minutesMap.get(employee.id) ?? 0;
      const expected = expectedMap.get(employee.id) ?? 0;
      const late = lateDayMap.get(employee.id)?.size ?? 0;
      const today = todayMap.get(employee.id);
      totalActual += actual;
      totalExpected += expected;
      totalLate += late;
      if (today?.online) online += 1;
      if (today?.checkedIn) checkedIn += 1;
      return {
        employeeId: employee.id,
        name: employee.name || employee.user?.username || '',
        avatar: employee.user?.avatar ?? null,
        employeeNo: employee.employeeNo ?? '',
        todayStatus: today?.online ? 'online' : today?.checkedIn ? 'offline' : 'not_checked_in',
        todayMinutes: todayMinutesMap.get(employee.id) ?? 0,
        actualMinutes: actual,
        expectedMinutes: expected,
        attendanceDays: dayMap.get(employee.id)?.size ?? 0,
        scheduledDays: scheduledDayMap.get(employee.id)?.size ?? 0,
        lateDays: late,
        attendanceRate: expected > 0 ? Math.min(100, Math.round((actual / expected) * 100)) : null,
      };
    });

    return {
      id: department.id,
      name: department.name,
      month,
      headcount: employees.length,
      online,
      checkedIn,
      summary: {
        actualMinutes: totalActual,
        expectedMinutes: totalExpected,
        attendanceRate:
          totalExpected > 0 ? Math.min(100, Math.round((totalActual / totalExpected) * 100)) : null,
        lateDays: totalLate,
      },
      members: members.sort((left, right) => (left.attendanceRate ?? 999) - (right.attendanceRate ?? 999)),
    };
  }

  // ─────────────────────────── 知识库动态 ───────────────────────────

  async recentKnowledge(user: AuthenticatedUser, limit = 6) {
    if (!this.hasPermission(user, 'KnowledgeBase', 'read')) return [];
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null, type: 'document' },
      orderBy: { updatedAt: 'desc' },
      take: Math.min(20, Math.max(1, limit)),
      select: {
        id: true,
        title: true,
        projectId: true,
        source: true,
        category: true,
        updatedAt: true,
        createdAt: true,
        updatedById: true,
      },
    });
    const userIds = [...new Set(docs.map((item) => item.updatedById).filter(Boolean) as string[])];
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, firstName: true, lastName: true, username: true },
        })
      : [];
    const userMap = new Map(
      users.map((item) => [
        item.id,
        `${item.firstName ?? ''}${item.lastName ?? ''}`.trim() || item.username,
      ]),
    );
    return docs.map((doc) => ({
      id: doc.id,
      title: doc.title,
      category: doc.category ?? '',
      source: doc.source,
      projectId: doc.projectId,
      updatedAt: doc.updatedAt,
      isNew: doc.createdAt.getTime() === doc.updatedAt.getTime(),
      editor: doc.updatedById ? userMap.get(doc.updatedById) ?? '' : '',
    }));
  }

  // ─────────────────────────── 日程 ───────────────────────────

  async listSchedules(user: AuthenticatedUser, from?: string, to?: string) {
    const start = from ? new Date(from) : todayStart();
    const end = to ? new Date(to) : new Date(start.getTime() + 14 * 86_400_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('日期格式不正确');
    }
    return this.prisma.workbenchSchedule.findMany({
      where: { userId: user.id, startAt: { gte: start, lte: end } },
      orderBy: { startAt: 'asc' },
      take: 200,
    });
  }

  async createSchedule(
    user: AuthenticatedUser,
    input: { title?: string; note?: string; startAt?: string; endAt?: string | null; allDay?: boolean; color?: string },
  ) {
    const title = String(input.title ?? '').trim();
    if (!title) throw new BadRequestException('请填写日程标题');
    const startAt = input.startAt ? new Date(input.startAt) : null;
    if (!startAt || Number.isNaN(startAt.getTime())) throw new BadRequestException('请选择开始时间');
    const endAt = input.endAt ? new Date(input.endAt) : null;
    if (endAt && endAt.getTime() < startAt.getTime()) {
      throw new BadRequestException('结束时间不能早于开始时间');
    }
    return this.prisma.workbenchSchedule.create({
      data: {
        userId: user.id,
        title,
        note: input.note ? String(input.note) : null,
        startAt,
        endAt,
        allDay: Boolean(input.allDay),
        color: String(input.color ?? 'blue'),
      },
    });
  }

  async updateSchedule(
    user: AuthenticatedUser,
    id: string,
    input: { title?: string; note?: string; startAt?: string; endAt?: string | null; allDay?: boolean; color?: string; done?: boolean },
  ) {
    const existing = await this.prisma.workbenchSchedule.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('日程不存在');
    const startAt = input.startAt ? new Date(input.startAt) : undefined;
    const endAt = input.endAt === undefined ? undefined : input.endAt ? new Date(input.endAt) : null;
    return this.prisma.workbenchSchedule.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: String(input.title).trim() } : {}),
        ...(input.note !== undefined ? { note: input.note ? String(input.note) : null } : {}),
        ...(startAt && !Number.isNaN(startAt.getTime()) ? { startAt } : {}),
        ...(endAt !== undefined ? { endAt } : {}),
        ...(input.allDay !== undefined ? { allDay: Boolean(input.allDay) } : {}),
        ...(input.color !== undefined ? { color: String(input.color) } : {}),
        ...(input.done !== undefined ? { done: Boolean(input.done) } : {}),
      },
    });
  }

  async removeSchedule(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.workbenchSchedule.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('日程不存在');
    await this.prisma.workbenchSchedule.delete({ where: { id } });
    return { success: true };
  }

  // ─────────────────────────── 便签 ───────────────────────────

  async listNotes(user: AuthenticatedUser) {
    return this.prisma.workbenchNote.findMany({
      where: { userId: user.id },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      take: MAX_NOTES,
    });
  }

  async createNote(user: AuthenticatedUser, input: { content?: string; color?: string }) {
    const content = String(input.content ?? '').trim();
    if (!content) throw new BadRequestException('便签内容不能为空');
    const count = await this.prisma.workbenchNote.count({ where: { userId: user.id } });
    if (count >= MAX_NOTES) throw new BadRequestException(`最多保留 ${MAX_NOTES} 条便签，请先删除不用的`);
    return this.prisma.workbenchNote.create({
      data: { userId: user.id, content, color: String(input.color ?? 'yellow') },
    });
  }

  async updateNote(
    user: AuthenticatedUser,
    id: string,
    input: { content?: string; color?: string; pinned?: boolean },
  ) {
    const existing = await this.prisma.workbenchNote.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('便签不存在');
    return this.prisma.workbenchNote.update({
      where: { id },
      data: {
        ...(input.content !== undefined ? { content: String(input.content) } : {}),
        ...(input.color !== undefined ? { color: String(input.color) } : {}),
        ...(input.pinned !== undefined ? { pinned: Boolean(input.pinned) } : {}),
      },
    });
  }

  async removeNote(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.workbenchNote.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw new NotFoundException('便签不存在');
    await this.prisma.workbenchNote.delete({ where: { id } });
    return { success: true };
  }

  // ─────────────────────────── 我的考勤 / 排班 / 薪酬（原员工门户内容） ───────────────────────────

  /**
   * 工作台「我的工作」聚合：员工档案、今日打卡、本周班表、请假记录与额度、当月工资、最近绩效。
   * 原员工门户（/employee）的内容在这里统一输出，首页不再需要单独门户。
   */
  async hr(user: AuthenticatedUser) {
    const employee = await this.prisma.hrmsEmployee.findUnique({
      where: { userId: user.id },
      include: {
        organization: { select: { id: true, name: true } },
        position: { select: { id: true, name: true, baseSalary: true } },
        project: { select: { id: true, name: true } },
      },
    });

    const settings = await this.hrms.settings();
    const base = {
      hasEmployee: false,
      employee: null as null | Record<string, unknown>,
      today: null as null | Record<string, unknown>,
      week: [] as Array<Record<string, unknown>>,
      leaves: [] as Array<Record<string, unknown>>,
      leaveTypes: [] as Array<Record<string, unknown>>,
      payroll: null as null | Record<string, unknown>,
      performance: null as null | Record<string, unknown>,
      settings: {
        companyName: settings.companyName,
        requireLocation: settings.requireLocation,
        requireClockImage: settings.requireClockImage !== false,
        radius: settings.radius,
        graceMinutes: settings.graceMinutes,
      },
    };
    if (!employee) return base;

    const dayStart = todayStart();
    // 「我的班表」始终展示今天及未来 7 天（共 8 天），不再按自然周截断
    const weekFrom = dayStart;
    const weekTo = new Date(weekFrom.getTime() + 8 * 86_400_000 - 1);
    const now = tzNow();
    const month = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;

    const [todaySessions, weekSchedules, leaves, leaveTypes, payroll, performance] =
      await Promise.all([
        this.prisma.hrmsAttendanceSession.findMany({
          where: {
            OR: [{ employeeId: employee.id }, { userId: user.id }],
            checkInAt: { gte: dayStart },
          },
          orderBy: { checkInAt: 'asc' },
        }),
        this.prisma.hrmsSchedule.findMany({
          where: { employeeId: employee.id, workDate: { gte: weekFrom, lte: weekTo } },
          include: { shiftTemplate: true },
          orderBy: { workDate: 'asc' },
        }),
        this.prisma.hrmsLeave.findMany({
          where: { employeeId: employee.id },
          orderBy: { createdAt: 'desc' },
          take: 12,
        }),
        this.prisma.hrmsLeaveType.findMany({
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        this.prisma.hrmsPayroll.findFirst({ where: { employeeId: employee.id, month, status: 'confirmed' } }),
        this.prisma.hrmsPerformance.findFirst({
          where: { employeeId: employee.id },
          orderBy: { month: 'desc' },
        }),
      ]);

    const openSession = todaySessions.find((item) => !item.checkOutAt) ?? null;
    const { mode: workHoursMode } = await this.attendanceService.getWorkHoursCalculationMode();
    const nowMs = Date.now();
    const todayMinutes =
      workHoursMode === 'first_last_check'
        ? Math.round(
            calculateFirstLastCheckSeconds(
              todaySessions,
              dayStart.getTime(),
              dayStart.getTime() + 86_400_000,
              nowMs,
            ) / 60,
          )
        : todaySessions.reduce((sum, item) => sum + this.sessionMinutes(item), 0);
    const todayKey = dateKey(dayStart);
    const todaySchedule =
      weekSchedules.find((item) => dateKey(item.workDate) === todayKey) ?? null;
    const todayLeave =
      leaves.find(
        (item) =>
          item.status === 'approved' &&
          dateKey(item.startDate)! <= (todayKey as string) &&
          dateKey(item.endDate)! >= (todayKey as string),
      ) ?? null;

    // 请假额度：按类型汇总本年度已通过天数
    const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    const approvedThisYear = await this.prisma.hrmsLeave.findMany({
      where: { employeeId: employee.id, status: 'approved', startDate: { gte: yearStart } },
      select: { typeId: true, days: true },
    });
    const used = new Map<string, number>();
    for (const item of approvedThisYear) {
      if (!item.typeId) continue;
      used.set(item.typeId, (used.get(item.typeId) ?? 0) + item.days);
    }

    return {
      ...base,
      hasEmployee: true,
      employee: {
        id: employee.id,
        name: employee.name,
        employeeNo: employee.employeeNo,
        employmentType: employee.employmentType,
        hireDate: employee.hireDate,
        departmentName: employee.organization?.name ?? employee.department ?? '',
        positionName: employee.position?.name ?? '',
        projectName: employee.project?.name ?? '',
      },
      today: {
        date: todayKey,
        checkedIn: todaySessions.length > 0,
        online: Boolean(openSession),
        checkInAt: todaySessions[0]?.checkInAt ?? null,
        checkOutAt: openSession ? null : todaySessions[todaySessions.length - 1]?.checkOutAt ?? null,
        status: openSession?.status ?? (todaySessions.length ? 'offline' : 'not_checked_in'),
        late: todaySessions.some((item) => item.attendanceStatus === 'late'),
        minutes: todayMinutes,
        leaveName: todayLeave?.typeName || null,
        // 打卡截图：系统签到不采集照片，前端据此提示「补传截图」
        hasCheckInImage: todaySessions.some((item) => Boolean(item.checkInImage)),
        hasCheckOutImage: Boolean(
          openSession ? null : todaySessions[todaySessions.length - 1]?.checkOutImage,
        ),
        checkInSessionId: todaySessions[0]?.id ?? null,
        checkOutSessionId: openSession
          ? null
          : todaySessions[todaySessions.length - 1]?.id ?? null,
        schedule: todaySchedule
          ? {
              id: todaySchedule.id,
              shiftName: todaySchedule.shiftTemplate?.name ?? '自定义班次',
              startTime: todaySchedule.shiftTemplate?.startTime ?? null,
              endTime: todaySchedule.shiftTemplate?.endTime ?? null,
              color: todaySchedule.shiftTemplate?.color ?? '#1677ff',
              isRest: todaySchedule.shiftTemplate?.isRest ?? false,
              status: todaySchedule.status,
              expectedMinutes: todaySchedule.expectedMinutes,
            }
          : null,
      },
      week: weekSchedules.map((item) => ({
        id: item.id,
        date: dateKey(item.workDate),
        shiftName: item.shiftTemplate?.name ?? '自定义班次',
        startTime: item.shiftTemplate?.startTime ?? null,
        endTime: item.shiftTemplate?.endTime ?? null,
        color: item.shiftTemplate?.color ?? '#1677ff',
        isRest: item.shiftTemplate?.isRest ?? false,
        status: item.status,
        note: item.note,
        expectedMinutes: item.expectedMinutes,
      })),
      leaves: leaves.map((item) => ({
        id: item.id,
        typeId: item.typeId,
        typeName: item.typeName || item.type,
        startDate: dateKey(item.startDate),
        endDate: dateKey(item.endDate),
        days: item.days,
        reason: item.reason,
        status: item.status,
        approvalId: item.approvalId,
        approvedAt: item.approvedAt,
        createdAt: item.createdAt,
      })),
      leaveTypes: leaveTypes.map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        paid: item.paid,
        payRatio: item.payRatio,
        deductMethod: item.deductMethod,
        deductDays: item.deductDays,
        maxDaysPerYear: item.maxDaysPerYear,
        color: item.color,
        description: item.description,
        isActive: item.isActive,
        usedDays: used.get(item.id) ?? 0,
        remainingDays:
          item.maxDaysPerYear > 0
            ? Math.max(0, item.maxDaysPerYear - (used.get(item.id) ?? 0))
            : null,
      })),
      payroll: payroll
        ? {
            id: payroll.id,
            month: payroll.month,
            baseSalary: payroll.baseSalary,
            overtime: payroll.overtime,
            bonus: payroll.bonus,
            deduction: payroll.deduction,
            leaveDeduction: payroll.leaveDeduction,
            insurance: payroll.insurance,
            tax: payroll.tax,
            netSalary: payroll.netSalary,
            status: payroll.status,
          }
        : null,
      performance: performance
        ? {
            id: performance.id,
            month: performance.month,
            totalScore: performance.totalScore,
            rating: performance.rating,
            scores: fromJsonString<Record<string, number>>(performance.scores, {}),
          }
        : null,
    };
  }

  /** 打卡：复用统一考勤会话（GPS + 截图），与页眉签到同一套数据 */
  async clock(user: AuthenticatedUser, body: unknown) {
    return this.hrms.clock(user.id, body);
  }

  /** 补传打卡截图（系统签到不采集照片，员工可给今日会话补上传） */
  async retakeImage(user: AuthenticatedUser, body: unknown) {
    const input = body as { action?: string; image?: string };
    const action = input?.action === 'out' ? 'out' : 'in';
    const image = String(input?.image ?? '');
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/.test(image)) {
      throw new BadRequestException('截图格式不支持，请上传 PNG/JPG/WEBP 图片');
    }
    if (image.length > 500_000) throw new BadRequestException('截图过大，请重新压缩后上传');
    return this.attendanceService.attachClockImage(user.id, action, image);
  }

  /** 查看本人某次考勤会话的打卡照片 */
  async sessionImage(user: AuthenticatedUser, sessionId: string, action: string) {
    return this.attendanceService.selfSessionImage(user.id, sessionId, action);
  }

  /**
   * 我的本月考勤明细：按自然日聚合考勤会话（与人事管理同一数据源），
   * 附带每日班次、上下班时间、有效工时与打卡截图可用性。
   */
  async attendanceDaily(user: AuthenticatedUser, monthInput?: string) {
    const month = monthKey(monthInput);
    const { start, end } = monthRange(month);
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId: user.id, isActive: true },
      select: { id: true, name: true, employeeNo: true },
    });
    const scope = employee
      ? { OR: [{ userId: user.id }, { employeeId: employee.id }] }
      : { userId: user.id };
    const { mode: workHoursMode } = await this.attendanceService.getWorkHoursCalculationMode();
    const [sessions, schedules, leaves] = await Promise.all([
      this.prisma.hrmsAttendanceSession.findMany({
        where: { AND: [scope, { checkInAt: { gte: start, lte: end } }] },
        orderBy: { checkInAt: 'asc' },
      }),
      employee
        ? this.prisma.hrmsSchedule.findMany({
            where: { employeeId: employee.id, workDate: { gte: start, lte: end } },
            include: { shiftTemplate: true },
          })
        : Promise.resolve([]),
      employee
        ? this.prisma.hrmsLeave.findMany({
            where: {
              employeeId: employee.id,
              status: 'approved',
              startDate: { lte: end },
              endDate: { gte: start },
            },
          })
        : Promise.resolve([]),
    ]);

    const days = new Map<string, Record<string, any>>();
    const sessionsByDay = new Map<string, typeof sessions>();
    for (const session of sessions) {
      const key = dateKey(session.checkInAt) as string;
      if (!key) continue;
      sessionsByDay.set(key, [...(sessionsByDay.get(key) ?? []), session]);
      const entry = days.get(key) ?? {
        date: key,
        checkInAt: session.checkInAt,
        checkOutAt: session.checkOutAt as Date | null,
        checkInSessionId: session.id,
        checkOutSessionId: session.id,
        minutes: 0,
        status: session.attendanceStatus,
        source: session.source,
        hasCheckInImage: false,
        hasCheckOutImage: false,
        distance: session.distance,
        inRange: session.inRange,
      };
      if (!entry.hasCheckInImage && session.checkInImage) entry.hasCheckInImage = true;
      if (!entry.hasCheckOutImage && session.checkOutImage) entry.hasCheckOutImage = true;
      if (session.checkInAt < entry.checkInAt) {
        entry.checkInAt = session.checkInAt;
        entry.checkInSessionId = session.id;
        entry.status = session.attendanceStatus;
        entry.source = session.source;
      }
      if (workHoursMode !== 'first_last_check') {
        entry.minutes += this.sessionMinutes(session);
      }
      entry.checkOutSessionId = session.id;
      if (session.checkOutAt && (!entry.checkOutAt || session.checkOutAt > entry.checkOutAt)) {
        entry.checkOutAt = session.checkOutAt;
      }
      days.set(key, entry);
    }

    if (workHoursMode === 'first_last_check') {
      const referenceMs = Date.now();
      for (const [key, entry] of days) {
        const daySessions = sessionsByDay.get(key) ?? [];
        if (!daySessions.length) continue;
        const dayStartMs = new Date(`${key}T00:00:00+08:00`).getTime();
        entry.minutes = Math.round(
          calculateFirstLastCheckSeconds(
            daySessions,
            dayStartMs,
            dayStartMs + 86_400_000,
            referenceMs,
          ) / 60,
        );
      }
    }

    const scheduleByDate = new Map(
      schedules.map((item) => [dateKey(item.workDate) as string, item]),
    );
    const leaveByDate = new Map<string, string>();
    for (const leave of leaves) {
      for (let cursor = leave.startDate.getTime(); cursor <= leave.endDate.getTime(); cursor += 86_400_000) {
        // dateKey 内部已统一加东八区偏移，这里不要再加一次，否则下午的时间点会跨到第二天
        const key = dateKey(new Date(cursor)) as string;
        if (key) leaveByDate.set(key, leave.typeName || leave.type);
      }
    }

    // 请假当天没有打卡记录时也补一行，让「请假」在考勤明细里可见（请假 → 考勤的联动）
    const todayKey = dateKey(new Date()) as string;
    for (const [key, leaveName] of leaveByDate) {
      if (days.has(key)) continue;
      if (key > todayKey) continue;
      days.set(key, {
        date: key,
        checkInAt: null,
        checkOutAt: null,
        checkInSessionId: null,
        checkOutSessionId: null,
        minutes: 0,
        status: 'leave',
        source: null,
        hasCheckInImage: false,
        hasCheckOutImage: false,
        distance: null,
        inRange: null,
        leaveName,
      });
    }

    const rows = Array.from(days.values())
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .map((entry): Record<string, any> => {
        const schedule = scheduleByDate.get(String(entry.date));
        return {
          ...entry,
          minutes: Number(entry.minutes ?? 0),
          checkInAt: entry.checkInAt ? entry.checkInAt.toISOString() : null,
          checkOutAt: entry.checkOutAt ? entry.checkOutAt.toISOString() : null,
          shiftName: schedule?.shiftTemplate?.name ?? null,
          shiftColor: schedule?.shiftTemplate?.color ?? null,
          leaveName: leaveByDate.get(String(entry.date)) ?? null,
          expectedMinutes: schedule?.expectedMinutes ?? 0,
        };
      });

    return {
      month,
      hasEmployee: Boolean(employee),
      employee: employee ? { id: employee.id, name: employee.name, employeeNo: employee.employeeNo } : null,
      days: rows,
      summary: {
        days: rows.filter((item) => item.status !== 'leave').length,
        minutes: rows.reduce((sum, item) => sum + Number(item.minutes ?? 0), 0),
        lateDays: rows.filter((item) => item.status === 'late').length,
        leaveDays: rows.filter((item) => item.status === 'leave').length,
        // 请假当天没有打卡是正常情况，不计入「缺上班截图」
        missingScreenshots: rows.filter((item) => item.status !== 'leave' && !item.hasCheckInImage).length,
      },
    };
  }

  // ─────────────────────────── 头像 ───────────────────────────

  /** 更新当前用户头像（data URL 或空字符串表示清空） */
  async updateAvatar(user: AuthenticatedUser, input: { avatar?: string | null }) {
    const avatar = input.avatar ?? '';
    if (avatar === '') {
      await this.prisma.user.update({ where: { id: user.id }, data: { avatar: null } });
      return { avatar: null };
    }
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(avatar)) {
      throw new BadRequestException('头像格式不支持，请上传 PNG/JPG/WEBP 图片');
    }
    // 头像走数据库存储，限制 400KB 避免拖慢登录与列表接口
    if (avatar.length > 400_000) {
      throw new BadRequestException('头像文件过大，请选择 400KB 以内的图片');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { avatar } });
    return { avatar };
  }
}
