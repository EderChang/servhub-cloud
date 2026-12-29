import { currentTenantId, tenantSingletonId } from '../../common/tenant';
import { runAsPlatform, runForEachTenant } from '../../common/tenant';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Workbook } from 'exceljs';
import dayjs, { Dayjs } from 'dayjs';
import { calculateFirstLastCheckSeconds } from './hrms-work-hours';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { loadExcelWorkbook } from '../../common/utils/excel';
import {
  dayCoverageSatisfied,
  distanceMeters,
  hasCoverageRequirement,
  resolveCoverageDays,
} from './hrms-management.domain';
import { SettingsService } from '../settings/settings.service';
import { GLOBAL_AUDIT_ACTIONS } from '../audit/operation-audit.constants';
import {
  AttendanceAuditQueryDto,
  AttendanceRangeQueryDto,
  ReportAttendanceActivityDto,
  UpdateAttendanceSettingDto,
  UpdateWorkHoursCalculationModeDto,
  type WorkHoursCalculationMode,
} from './dto';

const AWAY_AFTER_SECONDS = 3 * 60;
const CHECKOUT_AFTER_SECONDS = 5 * 60;
const SWEEP_INTERVAL_MS = Math.max(
  30_000,
  Number.parseInt(process.env.ATTENDANCE_SWEEP_INTERVAL_MS || '60000', 10) || 60_000,
);
const WORK_HOURS_MODE_SETTING_KEY = 'hrms.workHoursCalculationMode';
const DEFAULT_WORK_HOURS_MODE: WorkHoursCalculationMode = 'session_based';
const SETTING_CACHE_TTL_MS = 30_000;
const SWEEP_MIN_INTERVAL_MS = 1_500;
const WORK_SESSION_SELECT = {
  checkInAt: true,
  checkOutAt: true,
  status: true,
  statusStartedAt: true,
  excludedSeconds: true,
} as const;
type WorkSessionRow = {
  checkInAt: Date;
  checkOutAt: Date | null;
  status: string;
  statusStartedAt: Date;
  excludedSeconds: number;
};

/** 业务时区：打卡日期、考勤日、排班日期一律按上海时区自然日归属（无夏令时，偏移固定 +08:00） */
const SHANGHAI_TZ = 'Asia/Shanghai';
export function shanghaiDay(date: Date) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: SHANGHAI_TZ }).format(date);
}
function shanghaiDayBounds(day: string) {
  const start = new Date(`${day}T00:00:00+08:00`);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/** 门户打卡入参（zod 校验在管理模块完成） */
export interface PortalClockInput {
  /** 打卡截图；考勤设置 requireClockImage=false 时可省略 */
  image?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
}

@Injectable()
export class HrmsAttendanceService implements OnModuleInit, OnModuleDestroy {
  private sweepTimer?: NodeJS.Timeout;
  private readonly logger = new Logger(HrmsAttendanceService.name);
  // 考勤设置 / 工时口径在多个高频接口（/me、心跳、在线看板、月度统计）里反复读取，
  // 这些值很少变化：做 30 秒进程内缓存（按租户隔离，更新时立即失效），避免每次请求都查库。
  private readonly attendanceSettingCache = new Map<
    string,
    { value: { id: string; inactivityMinutes: number; updatedAt: Date }; expiresAt: number }
  >();
  private readonly workHoursModeCache = new Map<
    string,
    { value: WorkHoursCalculationMode; expiresAt: number }
  >();
  // 超时扫描合并：同一时刻多个请求（心跳/轮询/看板）只允许一次扫描，短时间内的重复触发直接跳过
  private sweepInFlight: Promise<void> | null = null;
  private lastSweepAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
  ) {}

  /**
   * 排班日期自检：workDate 必须是「UTC 零点」的纯日期。
   * 历史版本曾按本地零点写入 timestamp 列，容器时区为 +08 时会整体偏一天
   * （页面把 11-01 显示成 10-31，月末一天"消失"）。这里在启动时扫一遍并告警，
   * 避免升级后的实例带着错位数据静默运行。
   */
  private async auditScheduleDates() {
    try {
      const sample = await this.prisma.hrmsSchedule.findMany({
        select: { workDate: true },
        orderBy: { workDate: 'desc' },
        take: 5000,
      });
      const offset = sample.filter((item) => {
        const date = item.workDate;
        return (
          date.getUTCHours() !== 0
          || date.getUTCMinutes() !== 0
          || date.getUTCSeconds() !== 0
        );
      }).length;
      if (offset > 0) {
        this.logger.warn(
          `检测到 ${offset} 条排班日期不是 UTC 零点（历史时区写入），页面日期可能整体偏移一天。`
          + ` 回填语句：UPDATE "HrmsSchedule" SET "workDate" = date_trunc('day', "workDate" + interval '8 hours');`,
        );
      }
    } catch (error) {
      this.logger.warn(`排班日期自检失败：${error instanceof Error ? error.message : error}`);
    }
  }

  async onModuleInit() {
    // 启动初始化与超时扫描都要覆盖全部租户：定时器运行在 ROOT 上下文，
    // multi 模式下不逐个租户执行的话，只有 _default 的数据会被处理。
    await runForEachTenant(
      () => this.loadActiveTenantIds(),
      async () => {
        await this.ensureDefaultShift();
        await this.ensureAttendanceSetting();
        await this.syncAccountEmployees();
        await this.auditScheduleDates();
      },
    );
    this.sweepTimer = setInterval(() => {
      void this.sweepAllTenants();
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  private loadActiveTenantIds(): Promise<string[]> {
    return runAsPlatform(() =>
      this.prisma.tenant.findMany({ where: { status: 'active' }, select: { id: true } }),
    ).then((rows) => rows.map((row) => row.id));
  }

  private async sweepAllTenants() {
    const results = await runForEachTenant(
      () => this.loadActiveTenantIds(),
      () => this.refreshTimedOutSessions(),
    );
    for (const result of results) {
      if (!result.ok) {
        const message = result.error instanceof Error ? result.error.message : String(result.error);
        console.warn(`[tenant] 考勤超时扫描失败 tenant=${result.tenantId}: ${message}`);
      }
    }
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  async getCurrent(userId: string) {
    await this.refreshTimedOutSessions();
    const now = new Date();
    const dayStart = dayjs().startOf('day');
    const dayEnd = dayStart.add(1, 'day');
    const employee = await this.prisma.hrmsEmployee.findUnique({
      where: { userId },
      select: { id: true },
    });
    const [session, latestSession, setting, todaySeconds, nextSchedule] =
      await Promise.all([
        this.prisma.hrmsAttendanceSession.findFirst({
          where: { userId, checkOutAt: null },
          orderBy: { checkInAt: 'desc' },
          // 不返回 base64 打卡图片：/me 每 15 秒轮询一次，图片只通过图片接口按需读取
          select: {
            id: true,
            userId: true,
            employeeId: true,
            source: true,
            checkInAt: true,
            lastHeartbeatAt: true,
            lastActivityAt: true,
            checkOutAt: true,
            status: true,
            statusStartedAt: true,
            excludedSeconds: true,
            durationSeconds: true,
            autoCheckedOut: true,
            checkoutReason: true,
            attendanceStatus: true,
            latitude: true,
            longitude: true,
            distance: true,
            inRange: true,
            schedule: { include: { shiftTemplate: true } },
          },
        }),
        this.prisma.hrmsAttendanceSession.findFirst({
          where: { userId },
          orderBy: { checkInAt: 'desc' },
          select: { checkoutReason: true, checkOutAt: true },
        }),
        this.getAttendanceSetting(),
        this.calculateScopedSeconds(
          this.sessionScopeWhere(userId, employee?.id ?? null),
          dayStart,
          dayEnd,
          now,
        ),
        this.prisma.hrmsSchedule.findFirst({
          where: {
            OR: [
              { userId },
              ...(employee ? [{ employeeId: employee.id }] : []),
            ],
            status: 'scheduled',
            endAt: { gte: dayStart.toDate() },
          },
          orderBy: { startAt: 'asc' },
          include: { shiftTemplate: true },
        }),
      ]);
    return {
      status: session?.status ?? 'offline',
      session: session
        ? {
            ...session,
            liveSeconds: this.sessionSeconds(session, now),
          }
        : null,
      todaySeconds,
      nextSchedule,
      awayAfterSeconds: AWAY_AFTER_SECONDS,
      checkoutAfterSeconds: CHECKOUT_AFTER_SECONDS,
      inactivityMinutes: setting.inactivityMinutes,
      inactivityDeadline: session
        ? dayjs(session.lastActivityAt)
            .add(setting.inactivityMinutes, 'minute')
            .toISOString()
        : null,
      requiresCheckIn:
        !session &&
        latestSession?.checkOutAt !== null &&
        latestSession?.checkoutReason === 'inactivity_timeout',
      lastCheckoutReason: session ? null : latestSession?.checkoutReason ?? null,
      serverTime: now.toISOString(),
    };
  }

  async checkIn(
    userId: string,
    context?: { ipAddress?: string; userAgent?: string },
  ) {
    await this.refreshTimedOutSessions();
    const active = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId, checkOutAt: null },
    });
    if (active) throw new ConflictException('当前已经签到');

    const now = new Date();
    const employee = await this.prisma.hrmsEmployee.findUnique({
      where: { userId },
      select: { id: true },
    });
    const schedule = await this.findRelevantSchedule(userId, employee?.id ?? null, now);
    const settings = await this.getManagementSettings();
    const latest = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId },
      orderBy: { checkInAt: 'desc' },
      select: { checkoutReason: true },
    });
    const session = await this.prisma.hrmsAttendanceSession.create({
      data: {
        userId,
        employeeId: employee?.id ?? null,
        scheduleId: schedule?.id ?? null,
        source: 'system',
        checkInAt: now,
        lastHeartbeatAt: now,
        lastActivityAt: now,
        status: 'online',
        statusStartedAt: now,
        attendanceStatus: this.resolveAttendanceStatus(schedule, now, settings.graceMinutes),
      },
    });
    await this.writeAudit({
      userId,
      sessionId: session.id,
      actionType:
        latest?.checkoutReason === 'inactivity_timeout'
          ? 'recheck_in'
          : 'check_in',
      ...context,
    });
    return this.getCurrent(userId);
  }

  async heartbeat(userId: string) {
    await this.refreshTimedOutSessions();
    const active = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId, checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!active) return this.getCurrent(userId);
    // 心跳只代表「页面仍在前台」，不等同于用户有操作：仅刷新 lastHeartbeatAt。
    // lastActivityAt 只由 checkIn/reportActivity/updateStatus 写入，否则「无操作自动签退」永远不会触发。
    await this.prisma.hrmsAttendanceSession.update({
      where: { id: active.id },
      data: { lastHeartbeatAt: new Date() },
    });
    return this.getCurrent(userId);
  }

  async checkOut(
    userId: string,
    reason = 'manual',
    context?: { ipAddress?: string; userAgent?: string },
  ) {
    const active = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId, checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!active) throw new BadRequestException('当前没有进行中的签到');
    await this.closeSession(active, new Date(), reason, false);
    await this.writeAudit({
      userId,
      sessionId: active.id,
      actionType: 'check_out',
      ...context,
    });
    return this.getCurrent(userId);
  }

  /**
   * 门户上班打卡（GPS + 照片）。与系统签到共用同一会话模型：
   * source=portal，不参与心跳/无操作超时，由员工手动下班打卡签退。
   */
  async portalClockIn(userId: string, input: PortalClockInput) {
    await this.refreshTimedOutSessions();
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId, isActive: true },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('当前账号没有在职员工档案');
    const settings = await this.getManagementSettings();
    if (settings.requireClockImage !== false && !input.image) {
      throw new BadRequestException('当前考勤设置要求打卡上传截图，请先上传或粘贴打卡截图');
    }
    const now = new Date();
    const distance =
      input.latitude !== undefined && input.longitude !== undefined
        ? distanceMeters(input.latitude, input.longitude, settings.latitude, settings.longitude)
        : null;
    const inRange = distance !== null && distance <= settings.radius;
    if (
      settings.requireLocation &&
      (!inRange || input.accuracy === undefined || input.accuracy > settings.radius)
    ) {
      throw new BadRequestException('定位缺失、精度不足或不在公司范围内');
    }
    // 同一考勤日（上海时区自然日）只能上班打卡一次，系统签到也计入。
    const { start, end } = shanghaiDayBounds(shanghaiDay(now));
    const todaySession = await this.prisma.hrmsAttendanceSession.findFirst({
      where: {
        AND: [
          this.sessionScopeWhere(userId, employee.id),
          { checkInAt: { gte: start, lt: end } },
        ],
      },
      orderBy: { checkInAt: 'asc' },
    });
    if (todaySession) {
      // 页头签到等系统签到不采集照片：今日已有会话但没有上班截图且本次带了截图时，按「补传截图」处理。
      if (!todaySession.checkInImage && input.image) {
        return this.prisma.hrmsAttendanceSession.update({
          where: { id: todaySession.id },
          data: {
            checkInImage: input.image,
            latitude: input.latitude ?? todaySession.latitude,
            longitude: input.longitude ?? todaySession.longitude,
            accuracy: input.accuracy ?? todaySession.accuracy,
            distance: distance ?? todaySession.distance,
            inRange: distance === null ? todaySession.inRange : inRange,
          },
        });
      }
      throw new ConflictException(
        todaySession.checkOutAt ? '今日已上班打卡，请勿重复打卡' : '当前已有进行中的签到，请先签退',
      );
    }
    const schedule = await this.findRelevantSchedule(userId, employee.id, now);
    const session = await this.prisma.hrmsAttendanceSession.create({
      data: {
        userId,
        employeeId: employee.id,
        scheduleId: schedule?.id ?? null,
        source: 'portal',
        checkInAt: now,
        lastHeartbeatAt: now,
        lastActivityAt: now,
        status: 'online',
        statusStartedAt: now,
        latitude: input.latitude,
        longitude: input.longitude,
        accuracy: input.accuracy,
        distance,
        inRange,
        checkInImage: input.image ?? null,
        attendanceStatus: this.resolveAttendanceStatus(schedule, now, settings.graceMinutes),
      },
    });
    await this.writeAudit({
      userId,
      sessionId: session.id,
      actionType: 'check_in',
      metadata: JSON.stringify({ source: 'portal' }),
    });
    return session;
  }

  /** 门户下班打卡：关闭当前进行中的会话（不限来源），写入下班照片与定位 */
  async portalClockOut(userId: string, input: PortalClockInput) {
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId, isActive: true },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('当前账号没有在职员工档案');
    const settings = await this.getManagementSettings();
    if (settings.requireClockImage !== false && !input.image) {
      throw new BadRequestException('当前考勤设置要求打卡上传截图，请先上传或粘贴打卡截图');
    }
    const now = new Date();
    const distance =
      input.latitude !== undefined && input.longitude !== undefined
        ? distanceMeters(input.latitude, input.longitude, settings.latitude, settings.longitude)
        : null;
    const inRange = distance !== null && distance <= settings.radius;
    if (
      settings.requireLocation &&
      (!inRange || input.accuracy === undefined || input.accuracy > settings.radius)
    ) {
      throw new BadRequestException('定位缺失、精度不足或不在公司范围内');
    }
    const active = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId, checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!active) throw new BadRequestException('请先上班打卡');
    await this.closeSession(active, now, 'manual', false, {
      checkOutImage: input.image,
      distance,
      inRange,
    });
    await this.writeAudit({
      userId,
      sessionId: active.id,
      actionType: 'check_out',
      metadata: JSON.stringify({ source: 'portal' }),
    });
    return { success: true };
  }

  /**
   * 补传打卡截图：系统签到不采集照片，员工可在工作台给今日已有的考勤会话补上传，
   * 补传后人事管理的考勤记录就能查到对应截图。
   */
  async attachClockImage(userId: string, action: 'in' | 'out', image: string) {
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId, isActive: true },
      select: { id: true },
    });
    const { start, end } = shanghaiDayBounds(shanghaiDay(new Date()));
    const session = await this.prisma.hrmsAttendanceSession.findFirst({
      where: {
        AND: [
          this.sessionScopeWhere(userId, employee?.id),
          { checkInAt: { gte: start, lt: end } },
        ],
      },
      orderBy: { checkInAt: 'asc' },
    });
    if (!session) throw new NotFoundException('今日还没有打卡记录，请先打卡');
    await this.prisma.hrmsAttendanceSession.update({
      where: { id: session.id },
      data: action === 'in' ? { checkInImage: image } : { checkOutImage: image },
    });
    await this.writeAudit({
      userId,
      sessionId: session.id,
      actionType: action === 'in' ? 'check_in' : 'check_out',
      metadata: JSON.stringify({ source: 'image_retake' }),
    });
    return { sessionId: session.id, action };
  }

  /** 读取本人考勤会话的打卡照片（工作台查看自己的考勤明细用） */
  async selfSessionImage(userId: string, sessionId: string, action: string) {
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId },
      select: { id: true },
    });
    const session = await this.prisma.hrmsAttendanceSession.findFirst({
      where: {
        id: sessionId,
        ...this.sessionScopeWhere(userId, employee?.id),
      },
    });
    if (!session) throw new NotFoundException('打卡记录不存在');
    return { image: action === 'out' ? session.checkOutImage : session.checkInImage };
  }

  /** 读取人事管理设置中的打卡相关项（与 hrms-management.service 的默认值保持一致） */
  private async getManagementSettings() {
    const defaults = {
      graceMinutes: 10,
      latitude: 0,
      longitude: 0,
      radius: 200,
      requireLocation: false,
      requireClockImage: true,
    };
    const row = await this.prisma.setting.findFirst({
      where: { key: 'hrms.management.settings' },
    });
    if (!row?.value) return defaults;
    try {
      return { ...defaults, ...JSON.parse(row.value) };
    } catch {
      return defaults;
    }
  }

  /** 考勤判定：无排班=班次外；超过上班时间+宽限期=迟到；其余正常 */
  private resolveAttendanceStatus(
    schedule: { startAt: Date; expectedMinutes: number } | null,
    checkInAt: Date,
    graceMinutes: number,
  ) {
    if (!schedule || !schedule.expectedMinutes) return 'off_schedule';
    return checkInAt.getTime() > schedule.startAt.getTime() + graceMinutes * 60_000
      ? 'late'
      : 'normal';
  }

  async reportActivity(
    userId: string,
    dto: ReportAttendanceActivityDto,
    context?: { ipAddress?: string; userAgent?: string },
  ) {
    await this.refreshTimedOutSessions();
    const active = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId, checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!active) return this.getCurrent(userId);

    const now = new Date();
    // 真实操作意味着员工回到工位：away 状态自动恢复 online，无需手动切换。
    const recovering = active.status === 'away';
    await this.prisma.hrmsAttendanceSession.update({
      where: { id: active.id },
      data: {
        lastActivityAt: now,
        lastHeartbeatAt: now,
        ...(recovering ? { status: 'online', statusStartedAt: now } : {}),
      },
    });
    await this.writeAudit({
      userId,
      sessionId: active.id,
      actionType: dto.actionType,
      route: dto.route,
      target: dto.target,
      metadata: dto.metadata,
      ...context,
    });
    return this.getCurrent(userId);
  }

  async updateStatus(userId: string, status: string) {
    await this.refreshTimedOutSessions();
    // 「离线」只能通过签退产生，否则会出现 checkOutAt 为空但状态离线的脏会话。
    if (status === 'offline') {
      throw new BadRequestException('切换为离线请使用签退操作');
    }
    const active = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId, checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!active) throw new BadRequestException('当前没有进行中的签到');
    const now = new Date();
    const excluded = ['break', 'lunch'].includes(active.status)
      ? Math.max(0, Math.floor((now.getTime() - active.statusStartedAt.getTime()) / 1000))
      : 0;
    const updated = await this.prisma.hrmsAttendanceSession.update({
      where: { id: active.id },
      data: {
        status,
        statusStartedAt: now,
        excludedSeconds: active.excludedSeconds + excluded,
        lastHeartbeatAt: now,
        lastActivityAt: now,
      },
    });
    return { status: updated.status, session: updated };
  }

  async getAttendanceSetting() {
    const cacheKey = currentTenantId();
    const cached = this.attendanceSettingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    let setting = await this.prisma.hrmsAttendanceSetting.findUnique({
      where: { id: tenantSingletonId() },
      select: { id: true, inactivityMinutes: true, updatedAt: true },
    });
    if (!setting) {
      setting = await this.prisma.hrmsAttendanceSetting.upsert({
        where: { id: tenantSingletonId() },
        create: { id: tenantSingletonId(), inactivityMinutes: 15 },
        update: {},
        select: { id: true, inactivityMinutes: true, updatedAt: true },
      });
    }
    this.attendanceSettingCache.set(cacheKey, {
      value: setting,
      expiresAt: Date.now() + SETTING_CACHE_TTL_MS,
    });
    return setting;
  }

  async updateAttendanceSetting(dto: UpdateAttendanceSettingDto) {
    const updated = await this.prisma.hrmsAttendanceSetting.upsert({
      where: { id: tenantSingletonId() },
      create: { id: tenantSingletonId(), inactivityMinutes: dto.inactivityMinutes },
      update: { inactivityMinutes: dto.inactivityMinutes },
    });
    this.attendanceSettingCache.delete(currentTenantId());
    return updated;
  }

  async getWorkHoursCalculationMode(): Promise<{ mode: WorkHoursCalculationMode }> {
    const cacheKey = currentTenantId();
    const cached = this.workHoursModeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { mode: cached.value };
    const mode = await this.settingsService.get<WorkHoursCalculationMode>(
      WORK_HOURS_MODE_SETTING_KEY,
      DEFAULT_WORK_HOURS_MODE,
    );
    const validModes: WorkHoursCalculationMode[] = ['session_based', 'first_last_check'];
    const validMode = validModes.includes(mode) ? mode : DEFAULT_WORK_HOURS_MODE;
    this.workHoursModeCache.set(cacheKey, {
      value: validMode,
      expiresAt: Date.now() + SETTING_CACHE_TTL_MS,
    });
    return { mode: validMode };
  }

  async updateWorkHoursCalculationMode(dto: UpdateWorkHoursCalculationModeDto): Promise<{ mode: WorkHoursCalculationMode }> {
    await this.settingsService.set(WORK_HOURS_MODE_SETTING_KEY, dto.mode, 'string');
    this.workHoursModeCache.delete(currentTenantId());
    return { mode: dto.mode };
  }

  async listOperationAudits(query: AttendanceAuditQueryDto) {
    const { start, end } = this.resolveRange(query, 'week');
    const where = await this.buildOperationAuditWhere(query, start, end);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? query.limit ?? 30));
    const page = Math.max(1, query.page ?? 1);
    const [total, items] = await Promise.all([
      this.prisma.hrmsOperationAudit.count({ where }),
      this.prisma.hrmsOperationAudit.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { user: { select: OPERATION_AUDIT_USER_SELECT } },
      }),
    ]);
    return {
      range: { start: start.toISOString(), end: end.toISOString() },
      total,
      page,
      pageSize,
      items: items.map((item) => this.presentOperationAudit(item)),
    };
  }

  /** 导出当前筛选条件下的审计日志（CSV，最多 5000 条；响应头与 BOM 由控制器负责） */
  async exportOperationAuditsCsv(
    query: AttendanceAuditQueryDto,
  ): Promise<{ filename: string; csv: string; total: number }> {
    const { start, end } = this.resolveRange(query, 'week');
    const where = await this.buildOperationAuditWhere(query, start, end);
    const MAX_EXPORT = 5000;
    const [total, items] = await Promise.all([
      this.prisma.hrmsOperationAudit.count({ where }),
      this.prisma.hrmsOperationAudit.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: MAX_EXPORT,
        include: { user: { select: OPERATION_AUDIT_USER_SELECT } },
      }),
    ]);
    const header = [
      '时间', '员工', '账号', '团队/部门', '操作类型', '业务模块', '操作对象',
      '来源页面/请求', '结果', '状态码', '耗时(ms)', 'IP 地址', '设备/浏览器',
      '记录 ID', '详情与变更摘要',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const raw of items) {
      const item = this.presentOperationAudit(raw);
      const meta = parseAuditMetadata(item.metadata);
      const summary: string[] = [];
      if (meta?.error) summary.push(`失败原因：${meta.error}`);
      if (Array.isArray(meta?.changes) && meta.changes.length) {
        summary.push(`变更：${summarizeAuditChanges(meta.changes)}`);
      }
      if (meta?.body) summary.push(`提交：${JSON.stringify(meta.body)}`);
      else if (meta?.query) summary.push(`参数：${JSON.stringify(meta.query)}`);
      const resultText = meta?.status === 'failed' ? '失败' : meta?.status === 'success' ? '成功' : '—';
      lines.push(
        [
          dayjs(item.createdAt).format('YYYY-MM-DD HH:mm:ss'),
          item.user?.name ?? '系统',
          item.user?.username ?? meta?.account ?? '',
          item.user?.teams?.map((team: { name: string }) => team.name).join('、') ?? '',
          AUDIT_ACTION_LABELS[item.actionType] ?? item.actionType,
          meta?.module ?? '',
          meta?.object ?? '',
          item.route ?? '',
          resultText,
          meta?.statusCode ?? '',
          typeof meta?.durationMs === 'number' ? meta.durationMs : '',
          item.ipAddress ?? '',
          describeUserAgent(item.userAgent),
          meta?.resultId ?? '',
          summary.join('；'),
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return {
      filename: `audit-logs-${dayjs().format('YYYYMMDD-HHmmss')}.csv`,
      csv: lines.join('\r\n'),
      total,
    };
  }

  /** 组装审计查询条件：日期 / 操作者范围 / 团队 / 动作或记录范围 / 关键字 / 结果 / 业务模块 */
  private async buildOperationAuditWhere(
    query: AttendanceAuditQueryDto,
    start: Dayjs,
    end: Dayjs,
  ): Promise<Prisma.HrmsOperationAuditWhereInput> {
    const userScope = await this.resolveUserScopeFilter(query.userId);
    const base: Prisma.HrmsOperationAuditWhereInput = {
      createdAt: { gte: start.toDate(), lt: end.toDate() },
      ...userScope,
      ...(query.teamId
        ? { user: { teams: { some: { teamId: query.teamId } } } }
        : {}),
      ...(query.actionType
        ? { actionType: query.actionType }
        : query.scope === 'global'
          ? { actionType: { in: [...GLOBAL_AUDIT_ACTIONS] } }
          : query.scope === 'attendance'
            ? { actionType: { notIn: [...GLOBAL_AUDIT_ACTIONS] } }
            : {}),
    };
    const filters: Prisma.HrmsOperationAuditWhereInput[] = [];
    const keyword = query.keyword?.trim();
    if (keyword) {
      filters.push({
        OR: [
          { route: { contains: keyword } },
          { target: { contains: keyword } },
          { ipAddress: { contains: keyword } },
          { metadata: { contains: keyword } },
          { user: { is: { username: { contains: keyword } } } },
          { user: { is: { firstName: { contains: keyword } } } },
          { user: { is: { lastName: { contains: keyword } } } },
        ],
      });
    }
    if (query.result === 'failed') {
      filters.push({ metadata: { contains: '"status":"failed"' } });
    } else if (query.result === 'success') {
      // 失败记录 metadata 带 "status":"failed"；其余（含页面访问/签到等行为记录）均视为成功
      filters.push({ NOT: { metadata: { contains: '"status":"failed"' } } });
    }
    const moduleName = query.module?.replace(/["\\]/g, '').trim();
    if (moduleName) {
      // 全局操作记录的 target 固定以「业务模块」开头（如「运营管理 · 项目」）；
      // 不能用 metadata 包含匹配，否则请求参数 / 提交内容里出现同名文字会造成误命中。
      filters.push({ target: { startsWith: moduleName } });
    }
    return filters.length ? { AND: [base, ...filters] } : base;
  }

  private presentOperationAudit<T extends { user: any }>(item: T) {
    return {
      ...item,
      user: item.user
        ? {
            ...item.user,
            name: this.userName(item.user),
            teams: item.user.teams.map((entry: { team: { id: string; name: string } }) => entry.team),
          }
        : null,
    };
  }

  async getOnlineBoard(teamId?: string) {
    await this.refreshTimedOutSessions();
    const now = new Date();
    const { mode: workHoursMode } = await this.getWorkHoursCalculationMode();
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        status: 'active',
        ...(teamId
          ? { teams: { some: { teamId } } }
          : {}),
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        avatar: true,
        teams: {
          select: { team: { select: { id: true, name: true } } },
        },
        hrmsAttendanceSessions: {
          where: { checkOutAt: null },
          orderBy: { checkInAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            checkInAt: true,
            lastHeartbeatAt: true,
            statusStartedAt: true,
            excludedSeconds: true,
          },
        },
      },
    });
    const dayStart = dayjs().startOf('day');
    const dayEnd = dayStart.add(1, 'day');
    const userIds = users.map((user) => user.id);
    const userIdSet = new Set(userIds);
    // 批量取今日所有考勤会话一次算完，避免原先按 120+ 用户逐个查询造成 N+1
    const employeeRows = userIds.length
      ? await this.prisma.hrmsEmployee.findMany({
          where: { userId: { in: userIds } },
          select: { id: true, userId: true },
        })
      : [];
    const employeeToUser = new Map(
      employeeRows
        .filter((row): row is { id: string; userId: string } => Boolean(row.userId))
        .map((row) => [row.id, row.userId]),
    );
    const employeeIds = employeeRows.map((row) => row.id);
    const sessions: Array<
      WorkSessionRow & { userId: string | null; employeeId: string | null }
    > = userIds.length
      ? await this.prisma.hrmsAttendanceSession.findMany({
          where: {
            AND: [
              {
                OR: [
                  { userId: { in: userIds } },
                  ...(employeeIds.length
                    ? [{ employeeId: { in: employeeIds } }]
                    : []),
                ],
              },
              {
                checkInAt: { lt: dayEnd.toDate() },
                OR: [
                  { checkOutAt: null },
                  { checkOutAt: { gt: dayStart.toDate() } },
                ],
              },
            ],
          },
          select: {
            ...WORK_SESSION_SELECT,
            userId: true,
            employeeId: true,
          },
          orderBy: { checkInAt: 'asc' },
        })
      : [];
    const sessionsByUser = new Map<string, WorkSessionRow[]>();
    for (const session of sessions) {
      const ownerId =
        session.userId && userIdSet.has(session.userId)
          ? session.userId
          : session.employeeId
            ? employeeToUser.get(session.employeeId)
            : undefined;
      if (!ownerId) continue;
      const list = sessionsByUser.get(ownerId);
      if (list) list.push(session);
      else sessionsByUser.set(ownerId, [session]);
    }
    const employees = users.map((user) => {
      const active = user.hrmsAttendanceSessions[0] ?? null;
      return {
        id: user.id,
        username: user.username,
        name: this.userName(user),
        avatar: user.avatar,
        teams: user.teams.map((item) => item.team),
        status: active?.status ?? 'offline',
        checkInAt: active?.checkInAt ?? null,
        lastHeartbeatAt: active?.lastHeartbeatAt ?? null,
        liveSeconds: active ? this.sessionSeconds(active, now) : 0,
        todaySeconds: this.sumSessionSeconds(
          sessionsByUser.get(user.id) ?? [],
          dayStart,
          dayEnd,
          now,
          workHoursMode,
        ),
      };
    });
    return {
      serverTime: now.toISOString(),
      summary: {
        total: employees.length,
        online: employees.filter((item) => item.status === 'online').length,
        away: employees.filter((item) => item.status === 'away').length,
        offline: employees.filter((item) => item.status === 'offline').length,
        break: employees.filter((item) => item.status === 'break').length,
        lunch: employees.filter((item) => item.status === 'lunch').length,
        meeting: employees.filter((item) => item.status === 'meeting').length,
        coaching: employees.filter((item) => item.status === 'coaching').length,
        training: employees.filter((item) => item.status === 'training').length,
      },
      employees,
    };
  }

  async listEmployees() {
    await this.syncAccountEmployees();
    const employees = await this.prisma.hrmsEmployee.findMany({
      where: { isActive: true },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
      include: {
        user: {
          select: {
            username: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
      },
    });
    return employees.map((employee) => this.formatEmployee(employee));
  }








  async listSchedules(query: AttendanceRangeQueryDto) {
    const { start, end } = this.resolveRange(query, 'month');
    return this.prisma.hrmsSchedule.findMany({
      where: {
        workDate: { gte: start.toDate(), lt: end.toDate() },
        ...(query.userId ? { employeeId: query.userId } : {}),
        ...(query.teamId
          ? { employee: { user: { teams: { some: { teamId: query.teamId } } } } }
          : {}),
      },
      orderBy: [{ workDate: 'asc' }, { startAt: 'asc' }],
      include: {
        employee: {
          include: {
            user: {
              select: {
                username: true,
                teams: { select: { team: { select: { id: true, name: true } } } },
              },
            },
          },
        },
        shiftTemplate: true,
      },
    }).then((items) =>
      items.map((item) => ({
        ...item,
        employee: this.formatEmployee(item.employee),
      })),
    );
  }




  async importSchedules(file?: Express.Multer.File) {
    if (!file?.buffer) throw new BadRequestException('请选择 Excel 文件');
    const workbook = await loadExcelWorkbook(file);
    const worksheet = workbook.worksheets[0];
    if (!worksheet || worksheet.rowCount < 2) {
      throw new BadRequestException('导入文件没有可用的排班数据');
    }

    const headers = new Map<string, number>();
    worksheet.getRow(1).eachCell((cell, column) => {
      headers.set(this.normalizeImportHeader(cell.text), column);
    });
    const nameColumn = this.findImportColumn(headers, ['员工姓名', '员工', '姓名', 'employee', 'name']);
    const dateColumn = this.findImportColumn(headers, ['日期', '排班日期', 'date', 'workdate']);
    const shiftColumn = this.findImportColumn(headers, ['班次名称', '班次', 'shift']);

    // 横版格式检测：有员工姓名列，但没有日期/班次列，且第2列起表头能解析为日期
    const [employees, shifts, projects] = await Promise.all([
      this.prisma.hrmsEmployee.findMany({ where: { isActive: true } }),
      this.prisma.hrmsShiftTemplate.findMany({ where: { isActive: true } }),
      this.prisma.hrmsProject.findMany({
        select: { id: true, dailyHours: true },
      }),
    ]);
    // 工作日工时以「员工所属项目每日工时」为准，休息班次为 0
    const projectDailyMinutes = new Map(
      projects.map(project => [
        project.id,
        Math.round(project.dailyHours * 60),
      ]),
    );
    const employeesByName = new Map<string, typeof employees>();
    for (const employee of employees) {
      const key = employee.name.trim();
      employeesByName.set(key, [...(employeesByName.get(key) ?? []), employee]);
    }
    const shiftsByName = new Map(
      shifts.map((shift) => [shift.name.trim(), shift]),
    );

    const isHorizontal = !!nameColumn && !dateColumn && !shiftColumn;
    if (isHorizontal) {
      return this.parseHorizontalScheduleImport(
        worksheet,
        nameColumn,
        employeesByName,
        shiftsByName,
        projectDailyMinutes,
      );
    }

    if (!dateColumn || !nameColumn || !shiftColumn) {
      throw new BadRequestException(
        '表头必须包含“日期、员工姓名、班次”（竖版），或使用横版模板（员工姓名 + 日期列）',
      );
    }

    const expectedColumn = this.findImportColumn(headers, [
      '应出勤小时',
      '应时',
      '应出勤',
      'expectedhours',
    ]);
    const noteColumn = this.findImportColumn(headers, ['备注', 'note']);

    const errors: Array<{ row: number; message: string }> = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const dateText = row.getCell(dateColumn).text.trim();
      const employeeName = row.getCell(nameColumn).text.trim();
      const shiftName = row.getCell(shiftColumn).text.trim();
      if (!dateText && !employeeName && !shiftName) continue;

      const date = this.parseImportDate(
        row.getCell(dateColumn).value,
        dateText,
      );
      if (!date) {
        errors.push({ row: rowNumber, message: '日期格式无效' });
        skipped += 1;
        continue;
      }
      const matchedEmployees = employeesByName.get(employeeName) ?? [];
      if (matchedEmployees.length === 0) {
        errors.push({ row: rowNumber, message: `未找到员工“${employeeName}”` });
        skipped += 1;
        continue;
      }
      if (matchedEmployees.length > 1) {
        errors.push({
          row: rowNumber,
          message: `员工姓名“${employeeName}”存在重复，请先修改为唯一姓名`,
        });
        skipped += 1;
        continue;
      }
      const shift = shiftsByName.get(shiftName);
      if (!shift) {
        errors.push({ row: rowNumber, message: `未找到启用班次“${shiftName}”` });
        skipped += 1;
        continue;
      }
      const employee = matchedEmployees[0];
      // 排班日期统一存成「UTC 零点的纯日期」：与自动排班（scheduleData）保持一致，
      // 也不能用本地零点——容器时区为 Asia/Shanghai 时本地零点会变成前一天 16:00Z，
      // 前端按 YYYY-MM-DD 前缀取日期就会整体错一天。
      const dayText = date.format('YYYY-MM-DD');
      const workDate = new Date(`${dayText}T00:00:00Z`);
      const times = this.buildScheduleTimes(dayText, shift);
      const expectedText = expectedColumn
        ? row.getCell(expectedColumn).text.trim()
        : '';
      const expectedHours = expectedText ? Number.parseFloat(expectedText) : undefined;
      if (
        expectedHours !== undefined &&
        (!Number.isFinite(expectedHours) || expectedHours < 0 || expectedHours > 24)
      ) {
        errors.push({ row: rowNumber, message: '应出勤小时必须是 0–24 的数字' });
        skipped += 1;
        continue;
      }
      const note = noteColumn ? row.getCell(noteColumn).text.trim() : '';
      // 休息班次不计工时；工作日按员工所属项目的每日工时计，Excel 明确填写应出勤小时时以填写值为准
      const dailyMinutes = employee.projectId
        ? projectDailyMinutes.get(employee.projectId) ?? 0
        : 0;
      const scheduledMinutes = shift.isRest
        ? 0
        : dailyMinutes || times.scheduledMinutes;
      const expectedMinutes = shift.isRest
        ? 0
        : expectedHours === undefined
          ? dailyMinutes || times.scheduledMinutes
          : Math.round(expectedHours * 60);
      const uniqueWhere = {
        employeeId_workDate: {
          employeeId: employee.id,
          workDate,
        },
      };
      const exists = await this.prisma.hrmsSchedule.findUnique({
        where: uniqueWhere,
        select: { id: true },
      });
      await this.prisma.hrmsSchedule.upsert({
        where: uniqueWhere,
        create: {
          employeeId: employee.id,
          userId: employee.userId,
          shiftTemplateId: shift.id,
          workDate,
          startAt: times.startAt,
          endAt: times.endAt,
          scheduledMinutes,
          expectedMinutes,
          note: note || null,
        },
        update: {
          userId: employee.userId,
          shiftTemplateId: shift.id,
          startAt: times.startAt,
          endAt: times.endAt,
          scheduledMinutes,
          expectedMinutes,
          status: 'scheduled',
          note: note || null,
        },
      });
      if (exists) updated += 1;
      else created += 1;
    }

    if (created + updated === 0 && errors.length > 0) {
      throw new BadRequestException({
        message: '没有成功导入任何排班',
        errors,
      });
    }
    return {
      totalRows: worksheet.rowCount - 1,
      created,
      updated,
      skipped,
      errors,
    };
  }

  private async parseHorizontalScheduleImport(
    worksheet: import('exceljs').Worksheet,
    nameColumn: number,
    employeesByName: Map<string, any[]>,
    shiftsByName: Map<string, any>,
    projectDailyMinutes: Map<string, number>,
  ) {
    const errors: Array<{ row: number; message: string }> = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;

    // 解析日期列：跳过员工姓名列，从第2列开始检测日期表头
    const dateColumns: Array<{ column: number; date: Dayjs }> = [];
    worksheet.getRow(1).eachCell((cell, column) => {
      if (column === nameColumn) return;
      const date = this.parseImportDate(cell.value, cell.text);
      if (date && date.isValid()) {
        dateColumns.push({ column, date });
      }
    });

    if (dateColumns.length === 0) {
      throw new BadRequestException(
        '横版模板未识别到日期列，请确保第1行从第2列起为日期（YYYY-MM-DD）',
      );
    }

    // 数据从第3行开始（第1行=日期表头，第2行=星期）
    for (let rowNumber = 3; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const employeeName = row.getCell(nameColumn).text.trim();
      if (!employeeName) continue;

      const matchedEmployees = employeesByName.get(employeeName) ?? [];
      if (matchedEmployees.length === 0) {
        errors.push({ row: rowNumber, message: `未找到员工“${employeeName}”` });
        skipped += 1;
        continue;
      }
      if (matchedEmployees.length > 1) {
        errors.push({
          row: rowNumber,
          message: `员工姓名“${employeeName}”存在重复，请先修改为唯一姓名`,
        });
        skipped += 1;
        continue;
      }
      const employee = matchedEmployees[0];

      for (const { column, date } of dateColumns) {
        const shiftName = row.getCell(column).text.trim();
        if (!shiftName) continue; // 空单元格 = 不排班

        const shift = shiftsByName.get(shiftName);
        if (!shift) {
          errors.push({
            row: rowNumber,
            message: `未找到启用班次“${shiftName}”（员工 ${employeeName}，${date.format('YYYY-MM-DD')}）`,
          });
          skipped += 1;
          continue;
        }

        const dayText = date.format('YYYY-MM-DD');
        const workDate = new Date(`${dayText}T00:00:00Z`);
        const times = this.buildScheduleTimes(dayText, shift);
        // 休息班次不计工时；工作日按员工所属项目的每日工时计
        const dailyMinutes = employee.projectId
          ? projectDailyMinutes.get(employee.projectId) ?? 0
          : 0;
        const minutes = shift.isRest
          ? 0
          : dailyMinutes || times.scheduledMinutes;
        const uniqueWhere = {
          employeeId_workDate: {
            employeeId: employee.id,
            workDate,
          },
        };
        const exists = await this.prisma.hrmsSchedule.findUnique({
          where: uniqueWhere,
          select: { id: true },
        });
        await this.prisma.hrmsSchedule.upsert({
          where: uniqueWhere,
          create: {
            employeeId: employee.id,
            userId: employee.userId,
            shiftTemplateId: shift.id,
            workDate,
            startAt: times.startAt,
            endAt: times.endAt,
            scheduledMinutes: minutes,
            expectedMinutes: minutes,
            status: 'scheduled',
          },
          update: {
            userId: employee.userId,
            shiftTemplateId: shift.id,
            startAt: times.startAt,
            endAt: times.endAt,
            scheduledMinutes: minutes,
            expectedMinutes: minutes,
            status: 'scheduled',
          },
        });
        if (exists) updated += 1;
        else created += 1;
      }
    }

    if (created + updated === 0 && errors.length > 0) {
      throw new BadRequestException({
        message: '没有成功导入任何排班',
        errors,
      });
    }
    return {
      totalRows: worksheet.rowCount - 2,
      created,
      updated,
      skipped,
      errors,
    };
  }

  async createScheduleImportTemplate() {
    // 以当前月份为基准；若当月已过 27 号则使用下个月
    const now = dayjs();
    const monthStart = now.date() >= 27 ? now.add(1, 'month').startOf('month') : now.startOf('month');
    const monthEnd = monthStart.endOf('month');

    const days: Dayjs[] = [];
    let d = monthStart;
    while (d.isBefore(monthEnd) || d.isSame(monthEnd, 'day')) {
      days.push(d);
      d = d.add(1, 'day');
    }

    // 预填员工和班次列表
    const [employees, shifts] = await Promise.all([
      this.prisma.hrmsEmployee.findMany({
        where: { isActive: true },
        orderBy: [{ name: 'asc' }],
      }),
      this.prisma.hrmsShiftTemplate.findMany({ where: { isActive: true } }),
    ]);

    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('排班导入', {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }],
    });

    const weekdayLabels = ['日', '一', '二', '三', '四', '五', '六'];

    // 第1行：员工姓名 + 日期（完整 YYYY-MM-DD）
    const header1 = ['员工姓名'];
    for (const day of days) {
      header1.push(day.format('YYYY-MM-DD'));
    }
    worksheet.addRow(header1);

    // 第2行：空 + 星期
    const header2 = ['星期'];
    for (const day of days) {
      header2.push(weekdayLabels[day.day()]);
    }
    worksheet.addRow(header2);

    // 预填员工姓名行
    for (const employee of employees) {
      const row: (string)[] = [employee.name];
      for (let i = 0; i < days.length; i += 1) row.push('');
      worksheet.addRow(row);
    }

    // 列宽与样式
    worksheet.getColumn(1).width = 18;
    for (let i = 2; i <= days.length + 1; i += 1) {
      worksheet.getColumn(i).width = 12;
    }

    // 表头样式
    const headerRow1 = worksheet.getRow(1);
    const headerRow2 = worksheet.getRow(2);
    for (let i = 1; i <= days.length + 1; i += 1) {
      const day = i > 1 ? days[i - 2] : null;
      const isWeekend = day ? (day.day() === 0 || day.day() === 6) : false;
      const cell1 = headerRow1.getCell(i);
      const cell2 = headerRow2.getCell(i);
      cell1.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell1.alignment = { horizontal: 'center' };
      cell1.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isWeekend ? 'FFB91C1C' : 'FF2F5D8A' },
      };
      cell2.font = { bold: true, color: { argb: isWeekend ? 'FFFF4D4F' : 'FFBFBFBF' }, size: 10 };
      cell2.alignment = { horizontal: 'center' };
      cell2.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF5F5F5' },
      };
    }

    // 数据行样式：周末列加浅色背景
    for (let rowIdx = 3; rowIdx <= employees.length + 2; rowIdx += 1) {
      const row = worksheet.getRow(rowIdx);
      for (let i = 1; i <= days.length + 1; i += 1) {
        const cell = row.getCell(i);
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        if (i > 1) {
          const day = days[i - 2];
          if (day && (day.day() === 0 || day.day() === 6)) {
            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: 'FFFFF1F0' },
            };
          }
        }
      }
    }

    // 说明 sheet
    const instructions = workbook.addWorksheet('导入说明');
    instructions.columns = [
      { key: 'item', width: 20 },
      { key: 'detail', width: 90 },
    ];
    instructions.addRows([
      ['模板格式', '横版：第1列为员工姓名，第2列起为日期（YYYY-MM-DD），单元格填写班次名称。'],
      ['匹配规则', '系统按“员工姓名 + 日期”新增或更新当天排班；单元格留空表示不排班。'],
      ['员工姓名', '必须与系统员工档案完全一致；重名员工需先改为唯一姓名。模板已预填现有员工。'],
      ['班次名称', `可用班次：${shifts.map((s) => s.name).join('、') || '（请先在班次设置中创建）'}。填写时需与班次名称完全一致。`],
      ['日期', `当前模板已生成 ${monthStart.format('YYYY年M月')} 的日期列，可自行修改日期或增删列。`],
      ['兼容旧版', '仍支持竖版导入（表头含“日期、员工姓名、班次”列）。'],
    ]);
    instructions.getRow(1).font = { bold: true };

    return {
      fileName: `排班导入模板-${monthStart.format('YYYYMM')}.xlsx`,
      buffer: await workbook.xlsx.writeBuffer(),
    };
  }

  async getMonthlyStats(query: AttendanceRangeQueryDto) {
    await this.refreshTimedOutSessions();
    const { start, end } = this.resolveRange(query, 'month');
    const now = new Date();
    const { mode: workHoursMode } = await this.getWorkHoursCalculationMode();
    const employees = await this.prisma.hrmsEmployee.findMany({
      where: {
        isActive: true,
        ...(query.userId ? { id: query.userId } : {}),
        ...(query.teamId
          ? { user: { teams: { some: { teamId: query.teamId } } } }
          : {}),
      },
      orderBy: [{ name: 'asc' }],
      include: {
        user: {
          select: {
            username: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
        schedules: {
          where: {
            workDate: { gte: start.toDate(), lt: end.toDate() },
            status: { not: 'cancelled' },
          },
        },
      },
    });
    const employeeIds = employees.map((item) => item.id);
    const userIds = employees
      .map((item) => item.userId)
      .filter((value): value is string => Boolean(value));
    const [approvedLeaves, allSessions] = await Promise.all([
      employeeIds.length
        ? this.prisma.hrmsLeave.findMany({
            where: {
              status: 'approved',
              employeeId: { in: employeeIds },
              startDate: { lt: end.toDate() },
              endDate: { gte: start.toDate() },
            },
            select: { employeeId: true, startDate: true, endDate: true },
          })
        : Promise.resolve([]),
      employeeIds.length
        ? this.prisma.hrmsAttendanceSession.findMany({
            where: {
              AND: [
                {
                  OR: [
                    { employeeId: { in: employeeIds } },
                    ...(userIds.length ? [{ userId: { in: userIds } }] : []),
                  ],
                },
                {
                  checkInAt: { lt: end.toDate() },
                  OR: [
                    { checkOutAt: null },
                    { checkOutAt: { gt: start.toDate() } },
                  ],
                },
              ],
            },
            select: {
              ...WORK_SESSION_SELECT,
              userId: true,
              employeeId: true,
            },
            orderBy: { checkInAt: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    const todayEnd = dayjs(now).endOf('day');
    const rows = employees.map((employee) => {
      // 员工维度统计：系统签到与门户打卡统一累加，外包员工（无系统账号）不再断链。
      // 会话已在上面一次性批量取出，这里按员工归属在内存中过滤，避免逐员工查询。
      const employeeSessions = allSessions.filter(
        (session) =>
          session.employeeId === employee.id ||
          (employee.userId !== null && session.userId === employee.userId),
      );
      const actualSeconds = this.sumSessionSeconds(
        employeeSessions,
        start,
        end,
        now,
        workHoursMode,
      );
      // 应出勤只统计「已到期」的排班：未来日期尚未发生，不应拉低当月达成率。
      const dueSchedules = employee.schedules.filter(
        (item) => !dayjs(item.workDate).isAfter(todayEnd),
      );
      const leaveSchedules = dueSchedules.filter((item) =>
        approvedLeaves.some(
          (leave) =>
            leave.employeeId === employee.id &&
            leave.startDate.getTime() <= item.workDate.getTime() &&
            leave.endDate.getTime() >= item.workDate.getTime(),
        ),
      );
      const scheduledMinutes = employee.schedules.reduce(
        (sum, item) => sum + item.scheduledMinutes,
        0,
      );
      // 已批准的请假不应算作应出勤，否则员工正常请假仍会被判定工时不足。
      const leaveMinutes = leaveSchedules.reduce(
        (sum, item) => sum + item.expectedMinutes,
        0,
      );
      const expectedMinutes =
        dueSchedules.reduce((sum, item) => sum + item.expectedMinutes, 0) -
        leaveMinutes;
      const actualMinutes = Math.round(actualSeconds / 60);
      return {
        ...this.formatEmployee(employee),
        employeeId: employee.id,
        actualMinutes,
        scheduledMinutes,
        expectedMinutes,
        leaveMinutes,
        scheduleDays: employee.schedules.length,
        attendanceRate:
          expectedMinutes > 0
            ? this.round((actualMinutes / expectedMinutes) * 100)
            : null,
        varianceMinutes: actualMinutes - expectedMinutes,
      };
    });
    const totals = rows.reduce(
      (result, item) => ({
        actualMinutes: result.actualMinutes + item.actualMinutes,
        scheduledMinutes: result.scheduledMinutes + item.scheduledMinutes,
        expectedMinutes: result.expectedMinutes + item.expectedMinutes,
        leaveMinutes: result.leaveMinutes + item.leaveMinutes,
      }),
      { actualMinutes: 0, scheduledMinutes: 0, expectedMinutes: 0, leaveMinutes: 0 },
    );
    return {
      month: start.format('YYYY-MM'),
      range: { start: start.toISOString(), end: end.toISOString() },
      totals: {
        ...totals,
        attendanceRate:
          totals.expectedMinutes > 0
            ? this.round((totals.actualMinutes / totals.expectedMinutes) * 100)
            : null,
      },
      rows,
    };
  }

  async listAttendanceLogs(query: AttendanceRangeQueryDto) {
    await this.refreshTimedOutSessions();
    const { start, end } = this.resolveRange(query, 'week');
    const sessionScope = await this.resolveSessionScopeFilter(query.userId);
    // 只读取列表需要的字段（不拉取 base64 打卡图片），图片是否存在的标记用一条轻量 SQL 查询获取
    const items = await this.prisma.hrmsAttendanceSession.findMany({
      where: {
        AND: [
          sessionScope,
          {
            checkInAt: { lt: end.toDate() },
            OR: [{ checkOutAt: null }, { checkOutAt: { gt: start.toDate() } }],
          },
        ],
        ...(query.teamId
          ? { user: { teams: { some: { teamId: query.teamId } } } }
          : {}),
      },
      orderBy: { checkInAt: 'desc' },
      select: {
        id: true,
        userId: true,
        employeeId: true,
        source: true,
        checkInAt: true,
        lastHeartbeatAt: true,
        checkOutAt: true,
        status: true,
        statusStartedAt: true,
        durationSeconds: true,
        autoCheckedOut: true,
        checkoutReason: true,
        attendanceStatus: true,
        user: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
        employee: { select: { id: true, name: true, employeeNo: true } },
        schedule: {
          select: {
            shiftTemplate: { select: { name: true, startTime: true, endTime: true } },
          },
        },
      },
    });
    const imageMap = new Map<string, { hasIn: boolean; hasOut: boolean }>();
    if (items.length) {
      try {
        const ids = items.map((item) => item.id);
        const rows = await this.prisma.$queryRaw<
          Array<{ id: string; hasIn: boolean; hasOut: boolean }>
        >`SELECT id,
            ("checkInImage" IS NOT NULL AND "checkInImage" <> '') AS "hasIn",
            ("checkOutImage" IS NOT NULL AND "checkOutImage" <> '') AS "hasOut"
          FROM "HrmsAttendanceSession"
          WHERE id IN (${Prisma.join(ids)})`;
        for (const row of rows) imageMap.set(row.id, row);
      } catch {
        // 图片标记失败时降级为无截图，不阻塞明细加载
      }
    }
    const now = new Date();
    return {
      range: { start: start.toISOString(), end: end.toISOString() },
      // 明细只标记是否上传过照片，图片本身按需通过 /attendance/:id/image/:action 单独取，
      // 否则一次返回几十张 base64 会把响应撑到几十 MB。
      items: items.map((item) => ({
        ...item,
        hasCheckInImage: Boolean(imageMap.get(item.id)?.hasIn),
        hasCheckOutImage: Boolean(imageMap.get(item.id)?.hasOut),
        durationSeconds:
          item.checkOutAt === null ? this.sessionSeconds(item, now) : item.durationSeconds,
        user: item.user
          ? {
              ...item.user,
              name: this.userName(item.user),
              teams: item.user.teams.map((entry) => entry.team),
            }
          : null,
      })),
    };
  }

  async exportAttendanceLogs(query: AttendanceRangeQueryDto) {
    const result = await this.listAttendanceLogs(query);
    const workbook = new Workbook();
    workbook.creator = 'HRMS';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('上下线明细', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    sheet.columns = [
      { header: '员工', key: 'name', width: 16 },
      { header: '账号', key: 'username', width: 18 },
      { header: '团队/部门', key: 'teams', width: 24 },
      { header: '签到时间', key: 'checkInAt', width: 22 },
      { header: '签退时间', key: 'checkOutAt', width: 22 },
      { header: '状态', key: 'status', width: 12 },
      { header: '考勤判定', key: 'attendanceStatus', width: 12 },
      { header: '打卡方式', key: 'source', width: 12 },
      { header: '在线时长（小时）', key: 'durationHours', width: 18 },
      { header: '签退方式', key: 'checkoutReason', width: 18 },
      { header: '关联班次', key: 'shift', width: 16 },
    ];
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF24506B' },
    };
    sheet.getRow(1).alignment = { horizontal: 'center', vertical: 'middle' };
    for (const item of result.items) {
      sheet.addRow({
        name: item.user?.name ?? item.employee?.name ?? '',
        username: item.user?.username ?? '',
        teams: item.user?.teams.map((team) => team.name).join('、') ?? '',
        checkInAt: item.checkInAt,
        checkOutAt: item.checkOutAt,
        status: this.statusLabel(item.status),
        attendanceStatus: this.attendanceStatusLabel(item.attendanceStatus),
        source: item.source === 'portal' ? '门户打卡' : '系统签到',
        durationHours: this.round(item.durationSeconds / 3600, 2),
        checkoutReason: this.checkoutReasonLabel(item.checkoutReason),
        shift: item.schedule?.shiftTemplate?.name ?? '',
      });
    }
    sheet.getColumn('checkInAt').numFmt = 'yyyy-mm-dd hh:mm:ss';
    sheet.getColumn('checkOutAt').numFmt = 'yyyy-mm-dd hh:mm:ss';
    sheet.getColumn('durationHours').numFmt = '0.00';
    sheet.eachRow((row, rowNumber) => {
      row.alignment = {
        horizontal: rowNumber === 1 ? 'center' : 'left',
        vertical: 'middle',
      };
      row.height = rowNumber === 1 ? 24 : 20;
    });
    sheet.autoFilter = { from: 'A1', to: 'K1' };
    const buffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buffer),
      fileName: `HRMS上下线明细_${dayjs(result.range.start).format('YYYYMMDD')}_${dayjs(result.range.end).subtract(1, 'day').format('YYYYMMDD')}.xlsx`,
    };
  }

  async refreshTimedOutSessions(reference?: Date) {
    // 显式传入时间的调用（历史上用于按指定时刻补算）直接执行，不做节流
    if (reference) {
      await this.refreshTimedOutSessionsNow(reference);
      return;
    }
    if (this.sweepInFlight) return this.sweepInFlight;
    const nowMs = Date.now();
    if (nowMs - this.lastSweepAt < SWEEP_MIN_INTERVAL_MS) return;
    this.sweepInFlight = this.refreshTimedOutSessionsNow(new Date())
      .finally(() => {
        this.lastSweepAt = Date.now();
        this.sweepInFlight = null;
      });
    return this.sweepInFlight;
  }

  private async refreshTimedOutSessionsNow(reference: Date) {
    const setting = await this.getAttendanceSetting();
    // 所有未签退的会话都要参与超时判断：小休/饭点/会议/辅导/培训等状态同样可能在
    // 员工关闭页面或忘记恢复后长期挂起，只处理 online/away 会让这些会话永不计入签退。
    // 只取超时判断需要的字段，避免把 base64 打卡图片等大字段一起读出来。
    const active = await this.prisma.hrmsAttendanceSession.findMany({
      where: { checkOutAt: null },
      select: {
        id: true,
        userId: true,
        source: true,
        status: true,
        checkInAt: true,
        lastActivityAt: true,
        lastHeartbeatAt: true,
        statusStartedAt: true,
        excludedSeconds: true,
        schedule: { select: { endAt: true } },
      },
    });
    for (const session of active) {
      // 门户打卡会话不参与心跳/无操作超时：员工打卡后可能直接关闭页面。
      // 跨天仍未手动签退的，按班次结束时间（无排班按签到后 12 小时）补齐签退。
      if (session.source === 'portal') {
        const expectedEnd =
          session.schedule?.endAt ??
          new Date(session.checkInAt.getTime() + 12 * 3_600_000);
        if (
          reference.getTime() >= expectedEnd.getTime() &&
          shanghaiDay(reference) !== shanghaiDay(session.checkInAt)
        ) {
          await this.closeSession(session, expectedEnd, 'day_end_timeout', true);
        }
        continue;
      }
      const inactivitySeconds = Math.floor(
        (reference.getTime() - session.lastActivityAt.getTime()) / 1000,
      );
      const idleSeconds = Math.floor(
        (reference.getTime() - session.lastHeartbeatAt.getTime()) / 1000,
      );
      // 小休/饭点/会议等是员工主动声明的状态，不按「无操作」签退；
      // 但页面关闭（心跳中断）仍会在 5 分钟后自动签退。
      const declaredStatus = [
        'break',
        'lunch',
        'meeting',
        'coaching',
        'training',
      ].includes(session.status ?? '');
      if (!declaredStatus && inactivitySeconds >= setting.inactivityMinutes * 60) {
        const checkoutAt = dayjs(session.lastActivityAt)
          .add(setting.inactivityMinutes, 'minute')
          .toDate();
        await this.closeSession(
          session,
          checkoutAt,
          'inactivity_timeout',
          true,
        );
        await this.writeAudit({
          userId: session.userId,
          sessionId: session.id,
          actionType: 'inactivity_checkout',
          metadata: JSON.stringify({
            inactivityMinutes: setting.inactivityMinutes,
          }),
        });
      } else if (idleSeconds >= CHECKOUT_AFTER_SECONDS) {
        const checkoutAt = dayjs(session.lastHeartbeatAt)
          .add(CHECKOUT_AFTER_SECONDS, 'second')
          .toDate();
        await this.closeSession(
          session,
          checkoutAt,
          'heartbeat_timeout',
          true,
        );
      } else if (
        !declaredStatus &&
        inactivitySeconds >= AWAY_AFTER_SECONDS &&
        session.status !== 'away'
      ) {
        await this.prisma.hrmsAttendanceSession.update({
          where: { id: session.id },
          data: { status: 'away' },
        });
      }
    }
  }

  private async closeSession(
    session: { id: string; checkInAt: Date; status?: string; statusStartedAt?: Date; excludedSeconds?: number },
    checkoutAt: Date,
    reason: string,
    autoCheckedOut: boolean,
    extra?: {
      checkOutImage?: string;
      distance?: number | null;
      inRange?: boolean;
    },
  ) {
    const durationSeconds = Math.max(
      0,
      Math.floor((checkoutAt.getTime() - session.checkInAt.getTime()) / 1000),
    );
    const excludedSeconds = (session.excludedSeconds ?? 0) + (['break', 'lunch'].includes(session.status ?? '') && session.statusStartedAt
      ? Math.max(0, Math.floor((checkoutAt.getTime() - session.statusStartedAt.getTime()) / 1000)) : 0);
    await this.prisma.hrmsAttendanceSession.update({
      where: { id: session.id },
      data: {
        checkOutAt: checkoutAt,
        lastHeartbeatAt: checkoutAt,
        status: 'offline',
        durationSeconds,
        excludedSeconds,
        autoCheckedOut,
        checkoutReason: reason,
        ...(extra?.checkOutImage ? { checkOutImage: extra.checkOutImage } : {}),
        ...(extra?.distance !== undefined ? { distance: extra.distance } : {}),
        ...(extra?.inRange !== undefined ? { inRange: extra.inRange } : {}),
      },
    });
  }

  private async ensureAttendanceSetting() {
    await this.getAttendanceSetting();
  }

  private async writeAudit(data: {
    userId: string | null;
    sessionId?: string | null;
    actionType: string;
    route?: string;
    target?: string;
    metadata?: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    await this.prisma.hrmsOperationAudit.create({
      data: {
        userId: data.userId,
        sessionId: data.sessionId ?? null,
        actionType: data.actionType,
        route: data.route?.slice(0, 300) || null,
        target: data.target?.slice(0, 200) || null,
        metadata: data.metadata?.slice(0, 1000) || null,
        ipAddress: data.ipAddress?.slice(0, 100) || null,
        userAgent: data.userAgent?.slice(0, 500) || null,
      },
    });
  }

  /** 员工维度工时（月度统计用）：同时覆盖系统签到（userId）与门户打卡（employeeId）会话 */
  async calculateEmployeeSeconds(
    employee: { id: string; userId: string | null },
    start: Dayjs,
    end: Dayjs,
    reference: Date,
    mode?: WorkHoursCalculationMode,
  ) {
    return this.calculateScopedSeconds(
      this.sessionScopeWhere(employee.userId, employee.id),
      start,
      end,
      reference,
      mode,
    );
  }

  /**
   * 内存汇总一组会话在时间区间内的有效工时（会话累计 / 首末次打卡两种口径）。
   * 在线看板与月度工时统计把会话一次性批量取出后复用该函数，避免 N+1 查询。
   */
  private sumSessionSeconds(
    sessions: WorkSessionRow[],
    start: Dayjs,
    end: Dayjs,
    reference: Date,
    mode: WorkHoursCalculationMode,
  ): number {
    if (sessions.length === 0) return 0;
    if (mode === 'first_last_check') {
      return calculateFirstLastCheckSeconds(
        sessions,
        start.valueOf(),
        end.valueOf(),
        reference.getTime(),
      );
    }
    const startMs = start.valueOf();
    const endMs = end.valueOf();
    const referenceMs = reference.getTime();
    return sessions.reduce((sum, session) => {
      const overlapStart = Math.max(session.checkInAt.getTime(), startMs);
      const overlapEnd = Math.min(
        (session.checkOutAt ?? reference).getTime(),
        endMs,
      );
      let seconds = Math.max(0, Math.floor((overlapEnd - overlapStart) / 1000));
      let excluded = session.excludedSeconds;
      if (['break', 'lunch'].includes(session.status)) {
        excluded += Math.max(
          0,
          Math.floor((referenceMs - session.statusStartedAt.getTime()) / 1000),
        );
      }
      seconds -= Math.min(seconds, excluded);
      return sum + Math.max(0, seconds);
    }, 0);
  }

  private async calculateScopedSeconds(
    scope: Prisma.HrmsAttendanceSessionWhereInput,
    start: Dayjs,
    end: Dayjs,
    reference: Date,
    mode?: WorkHoursCalculationMode,
  ) {
    const calculationMode = mode ?? (await this.getWorkHoursCalculationMode()).mode;
    const sessions = await this.prisma.hrmsAttendanceSession.findMany({
      where: {
        AND: [
          scope,
          {
            checkInAt: { lt: end.toDate() },
            OR: [{ checkOutAt: null }, { checkOutAt: { gt: start.toDate() } }],
          },
        ],
      },
      select: WORK_SESSION_SELECT,
      orderBy: { checkInAt: 'asc' },
    });
    return this.sumSessionSeconds(
      sessions,
      start,
      end,
      reference,
      calculationMode,
    );
  }

  private sessionSeconds(
    session: { checkInAt: Date; checkOutAt?: Date | null; status?: string; statusStartedAt?: Date; excludedSeconds?: number },
    reference: Date,
  ) {
    const total = Math.max(
      0,
      Math.floor(
        ((session.checkOutAt ?? reference).getTime() -
          session.checkInAt.getTime()) /
          1000,
      ),
    );
    const excluded = (session.excludedSeconds ?? 0) + (['break', 'lunch'].includes(session.status ?? '') && session.statusStartedAt
      ? Math.max(0, Math.floor((reference.getTime() - session.statusStartedAt.getTime()) / 1000)) : 0);
    return Math.max(0, total - Math.min(total, excluded));
  }

  private async findRelevantSchedule(userId: string, employeeId: string | null, reference: Date) {
    const dayStart = dayjs(reference).startOf('day');
    return this.prisma.hrmsSchedule.findFirst({
      where: {
        OR: [
          { userId },
          ...(employeeId ? [{ employeeId }] : []),
        ],
        status: 'scheduled',
        workDate: {
          gte: dayStart.toDate(),
          lt: dayStart.add(1, 'day').toDate(),
        },
      },
      orderBy: { startAt: 'asc' },
    });
  }

  /**
   * 会话归属条件：同一考勤会话可能只记了账号 ID（系统签到）或员工档案 ID（外包打卡），
   * 查询时必须同时匹配两者，否则外包员工（无账号）的历史会整体丢失。
   */
  private sessionScopeWhere(
    userId: string | null | undefined,
    employeeId: string | null | undefined,
  ): Prisma.HrmsAttendanceSessionWhereInput {
    const OR: Prisma.HrmsAttendanceSessionWhereInput[] = [];
    if (userId) OR.push({ userId });
    if (employeeId) OR.push({ employeeId });
    if (!OR.length) return { id: '__unmatched__' };
    return OR.length === 1 ? OR[0] : { OR };
  }

  /**
   * 前端员工筛选器传的是员工档案 ID（HrmsEmployee.id），而上下线会话与操作审计存的是
   * 账号 ID（User.id）。人事管理里新建的员工两者并不相同，这里统一解析，避免「选了员工查不到数据」。
   */
  private async resolveUserScopeFilter(value?: string) {
    if (!value) return {};
    const user = await this.prisma.user.findUnique({
      where: { id: value },
      select: { id: true },
    });
    if (user) return { userId: value };
    const employee = await this.prisma.hrmsEmployee.findUnique({
      where: { id: value },
      select: { userId: true },
    });
    return { userId: employee?.userId ?? '__unmatched__' };
  }

  /**
   * 考勤会话筛选：员工档案 ID 或账号 ID 均可传入。
   * 优先按员工档案解析（外包员工可能没有系统账号，必须走 employeeId 匹配），
   * 同时带上其绑定账号，覆盖系统签到产生的会话。
   */
  private async resolveSessionScopeFilter(
    value?: string,
  ): Promise<Prisma.HrmsAttendanceSessionWhereInput> {
    if (!value) return {};
    const employee = await this.prisma.hrmsEmployee.findUnique({
      where: { id: value },
      select: { id: true, userId: true },
    });
    if (employee) return this.sessionScopeWhere(employee.userId, employee.id);
    const user = await this.prisma.user.findUnique({
      where: { id: value },
      select: { id: true },
    });
    if (user) return { userId: value };
    return { id: '__unmatched__' };
  }

  private resolveRange(
    query: AttendanceRangeQueryDto,
    fallback: 'week' | 'month',
  ) {
    if (query.month) {
      const start = dayjs(`${query.month}-01`).startOf('month');
      return { start, end: start.add(1, 'month') };
    }
    if (query.startDate || query.endDate) {
      const start = dayjs(query.startDate ?? query.endDate).startOf('day');
      const end = dayjs(query.endDate ?? query.startDate)
        .add(1, 'day')
        .startOf('day');
      if (!start.isValid() || !end.isValid() || !end.isAfter(start)) {
        throw new BadRequestException('日期范围无效');
      }
      return { start, end };
    }
    const start =
      fallback === 'month'
        ? dayjs().startOf('month')
        : dayjs().subtract(6, 'day').startOf('day');
    return {
      start,
      end:
        fallback === 'month'
          ? start.add(1, 'month')
          : dayjs().add(1, 'day').startOf('day'),
    };
  }

  private buildScheduleTimes(
    workDate: string,
    shift: {
      startTime: string;
      endTime: string;
      breakMinutes: number;
      isRest?: boolean;
    },
  ) {
    const date = dayjs(workDate).startOf('day');
    if (!date.isValid()) throw new BadRequestException('排班日期无效');
    const [startHour, startMinute] = shift.startTime.split(':').map(Number);
    const [endHour, endMinute] = shift.endTime.split(':').map(Number);
    const start = date.hour(startHour).minute(startMinute).second(0);
    let end = date.hour(endHour).minute(endMinute).second(0);
    if (!end.isAfter(start)) end = end.add(1, 'day');
    // 休息班次只占班表位置，不产生工时
    if (shift.isRest) {
      return {
        startAt: start.toDate(),
        endAt: end.toDate(),
        scheduledMinutes: 0,
      };
    }
    const totalMinutes = end.diff(start, 'minute');
    const scheduledMinutes = totalMinutes - shift.breakMinutes;
    if (scheduledMinutes <= 0) {
      throw new BadRequestException('班次休息时长不能大于班次总时长');
    }
    return {
      startAt: start.toDate(),
      endAt: end.toDate(),
      scheduledMinutes,
    };
  }

  private validateShiftTimes(
    startTime: string,
    endTime: string,
    breakMinutes: number,
  ) {
    this.buildScheduleTimes(dayjs().format('YYYY-MM-DD'), {
      startTime,
      endTime,
      breakMinutes,
    });
  }

  private async getShift(id: string) {
    const shift = await this.prisma.hrmsShiftTemplate.findUnique({
      where: { id },
    });
    if (!shift) throw new NotFoundException('班次不存在');
    return shift;
  }

  /** 班次归属校验：项目专属班次只能排给本项目员工；未绑定项目的公共班次可通用。 */
  private assertShiftBelongsToEmployee(
    shift: { projectId: string | null; name: string },
    employee: { projectId: string | null },
  ) {
    if (shift.projectId && employee.projectId && shift.projectId !== employee.projectId) {
      throw new BadRequestException(
        `班次「${shift.name}」属于其他项目，不能排给该员工`,
      );
    }
  }

  /**
   * 手动排班同样要满足项目「每日覆盖服务时间」要求，否则自动排班校验、手动调整绕过的两条路径会得出不同结果。
   */
  private async assertScheduleCoverage(
    employee: { id: string; projectId: string | null },
    workDate: Date,
    shift: { startTime: string; endTime: string; isRest: boolean; name: string },
    excludeScheduleId?: string,
  ) {
    if (!employee.projectId || shift.isRest) return;
    const project = await this.prisma.hrmsProject.findUnique({
      where: { id: employee.projectId },
    });
    if (!project || !hasCoverageRequirement(project)) return;
    const weekday = dayjs(workDate).day();
    if (!resolveCoverageDays(project).includes(weekday)) return;
    const dayShifts = await this.prisma.hrmsSchedule.findMany({
      where: {
        workDate,
        employee: { projectId: employee.projectId },
        shiftTemplate: { isRest: false },
        ...(excludeScheduleId ? { id: { not: excludeScheduleId } } : {}),
      },
      include: { shiftTemplate: true },
    });
    const shifts: Array<{ startTime: string; endTime: string }> = dayShifts
      .map((row) => row.shiftTemplate)
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .map((item) => ({ startTime: item.startTime, endTime: item.endTime }));
    // 候选班次尚未落库（新增）或已被排除（编辑），这里显式并入当天班次集合再校验。
    shifts.push({ startTime: shift.startTime, endTime: shift.endTime });
    if (
      !dayCoverageSatisfied(shifts, {
        startTime: project.coverageStartTime!,
        endTime: project.coverageEndTime!,
      })
    ) {
      throw new BadRequestException(
        `${dayjs(workDate).format('YYYY-MM-DD')} 的在班班次未完整覆盖「${project.name}」服务时间 ${project.coverageStartTime}-${project.coverageEndTime}，请调整班次或增派人员`,
      );
    }
  }

  private async assertEmployee(id?: string | null) {
    if (!id) throw new BadRequestException('请选择员工');
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { id, isActive: true },
      select: { id: true, userId: true, projectId: true },
    });
    if (!employee) throw new NotFoundException('员工档案不存在或已停用');
    return employee;
  }

  private async syncAccountEmployees() {
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null, status: 'active' },
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
      },
    });
    for (const user of users) {
      const current = await this.prisma.hrmsEmployee.findUnique({
        where: { userId: user.id },
        select: { id: true },
      });
      if (current) {
        await this.prisma.hrmsEmployee.update({
          where: { id: current.id },
          data: { name: this.userName(user), employmentType: 'internal' },
        });
      } else {
        await this.prisma.hrmsEmployee.create({
          data: {
            id: user.id,
            name: this.userName(user) || user.username,
            employmentType: 'internal',
            userId: user.id,
          },
        });
      }
    }
  }

  private formatEmployee(employee: {
    id: string;
    name: string;
    employeeNo: string | null;
    department: string | null;
    employmentType: string;
    userId: string | null;
    isActive: boolean;
    user?: {
      username: string;
      teams: Array<{ team: { id: string; name: string } }>;
    } | null;
  }) {
    return {
      id: employee.id,
      name: employee.name,
      employeeNo: employee.employeeNo,
      department: employee.department,
      employmentType: employee.employmentType,
      userId: employee.userId,
      username: employee.user?.username ?? null,
      isActive: employee.isActive,
      teams: employee.user?.teams.map((item) => item.team) ?? [],
    };
  }

  private normalizeImportHeader(value: string) {
    return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
  }

  private findImportColumn(headers: Map<string, number>, aliases: string[]) {
    for (const alias of aliases) {
      const column = headers.get(this.normalizeImportHeader(alias));
      if (column) return column;
    }
    return undefined;
  }

  private parseImportDate(value: unknown, text: string) {
    if (value instanceof Date) {
      const parsed = dayjs(value);
      return parsed.isValid() ? parsed : null;
    }
    if (typeof value === 'number') {
      const parsed = dayjs(new Date(Math.round((value - 25569) * 86400 * 1000)));
      return parsed.isValid() ? parsed : null;
    }
    const normalized = text
      .replace(/[年/.]/g, '-')
      .replace(/月/g, '-')
      .replace(/日/g, '')
      .trim();
    const parsed = dayjs(normalized);
    return parsed.isValid() ? parsed : null;
  }

  private async ensureDefaultShift() {
    const count = await this.prisma.hrmsShiftTemplate.count();
    if (count > 0) return;
    await this.prisma.hrmsShiftTemplate.createMany({
      data: [
        {
          id: 'hrms-shift-day',
          name: '白班',
          startTime: '09:00',
          endTime: '18:00',
          breakMinutes: 60,
          color: '#1677ff',
        },
        {
          id: 'hrms-shift-evening',
          name: '晚班',
          startTime: '14:00',
          endTime: '22:00',
          breakMinutes: 30,
          color: '#7c4d9b',
        },
      ],
    });
  }

  private userName(user: { firstName: string; lastName: string }) {
    return `${user.lastName}${user.firstName}`.trim();
  }

  private statusLabel(status: string) {
    if (status === 'online') return '在线';
    if (status === 'away') return '离开';
    return '离线';
  }

  private checkoutReasonLabel(reason: string | null) {
    if (reason === 'manual') return '员工签退';
    if (reason === 'heartbeat_timeout') return '心跳超时自动签退';
    if (reason === 'inactivity_timeout') return '无操作自动签退';
    if (reason === 'day_end_timeout') return '跨天自动补签退';
    if (reason === 'admin') return '管理员签退';
    return '';
  }

  private attendanceStatusLabel(status: string | null) {
    if (status === 'late') return '迟到';
    if (status === 'off_schedule') return '班次外';
    return '正常';
  }

  private round(value: number, digits = 1) {
    const base = 10 ** digits;
    return Math.round(value * base) / base;
  }
}

/** 审计查询 / 导出共用的操作者字段 */
const OPERATION_AUDIT_USER_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  teams: { select: { team: { select: { id: true, name: true } } } },
} as const;

/** 员工操作日志动作中文名（列表展示与 CSV 导出共用） */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  page_view: '访问页面',
  interaction: '页面操作',
  check_in: '签到',
  recheck_in: '重新签入',
  check_out: '主动签退',
  inactivity_checkout: '无操作签退',
  api_create: '新增',
  api_update: '修改',
  api_delete: '删除',
  api_action: '业务操作',
  api_export: '导出下载',
  api_read: '查询查看',
  login: '登录',
  logout: '退出登录',
};

function parseAuditMetadata(raw: string | null | undefined): Record<string, any> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

/** 把 metadata.changes 压成一行可读摘要：ServiceProject 修改[name: A → B；…] */
function summarizeAuditChanges(changes: unknown): string {
  if (!Array.isArray(changes)) return '';
  return changes
    .slice(0, 4)
    .map((entry: any) => {
      const actionLabel: Record<string, string> =
        { update: '修改', upsert: '更新', delete: '删除', updateMany: '批量修改', deleteMany: '批量删除' };
      const model = entry?.model ?? '记录';
      const fields = Array.isArray(entry?.changes) ? entry.changes : [];
      const fieldText = fields
        .slice(0, 8)
        .map((c: any) => `${c.field}: ${shortAuditValue(c.before)} → ${shortAuditValue(c.after)}`)
        .join('，');
      const header = `${model} ${actionLabel[entry?.action] ?? entry?.action ?? '变更'}${
        typeof entry?.count === 'number' ? ` ${entry.count} 条` : ''
      }`;
      return fieldText ? `${header}[${fieldText}]` : header;
    })
    .join('；');
}

function shortAuditValue(value: unknown): string {
  if (value === null || value === undefined) return '空';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

/** 由 User-Agent 粗略解析浏览器 / 系统，用于审计 CSV 展示 */
function describeUserAgent(ua?: string | null): string {
  if (!ua) return '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /HeadlessChrome/.test(ua)
      ? 'Chrome (Headless)'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua) && /Version\//.test(ua)
            ? 'Safari'
            : /^node$|undici|node-fetch|axios/i.test(ua)
              ? '服务端请求'
              : '其它';
  const os = /Windows NT/.test(ua)
    ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua)
      ? 'macOS'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /Android/.test(ua)
          ? 'Android'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

/** CSV 单元格转义：防公式注入（= + - @ 开头加单引号），并处理引号 / 逗号 / 换行 */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}
