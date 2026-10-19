import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Workbook } from 'exceljs';
import dayjs, { Dayjs } from 'dayjs';
import { PrismaService } from '../../prisma/prisma.service';
import { loadExcelWorkbook } from '../../common/utils/excel';
import {
  dayCoverageSatisfied,
  hasCoverageRequirement,
  resolveCoverageDays,
} from './hrms-management.domain';
import { SettingsService } from '../settings/settings.service';
import {
  AttendanceAuditQueryDto,
  AttendanceRangeQueryDto,
  CreateHrmsEmployeeDto,
  CreateScheduleDto,
  CreateShiftTemplateDto,
  ReportAttendanceActivityDto,
  UpdateAttendanceSettingDto,
  UpdateHrmsEmployeeDto,
  UpdateScheduleDto,
  UpdateShiftTemplateDto,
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

@Injectable()
export class HrmsAttendanceService implements OnModuleInit, OnModuleDestroy {
  private sweepTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
  ) {}

  async onModuleInit() {
    await this.ensureDefaultShift();
    await this.ensureAttendanceSetting();
    await this.syncAccountEmployees();
    this.sweepTimer = setInterval(() => {
      void this.refreshTimedOutSessions();
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  async getCurrent(userId: string) {
    await this.refreshTimedOutSessions();
    const now = new Date();
    const [session, latestSession, setting] = await Promise.all([
      this.prisma.hrmsAttendanceSession.findFirst({
        where: { userId, checkOutAt: null },
        orderBy: { checkInAt: 'desc' },
        include: { schedule: { include: { shiftTemplate: true } } },
      }),
      this.prisma.hrmsAttendanceSession.findFirst({
        where: { userId },
        orderBy: { checkInAt: 'desc' },
        select: { checkoutReason: true, checkOutAt: true },
      }),
      this.getAttendanceSetting(),
    ]);
    const todaySeconds = await this.calculateUserSeconds(
      userId,
      dayjs().startOf('day'),
      dayjs().add(1, 'day').startOf('day'),
      now,
    );
    const nextSchedule = await this.prisma.hrmsSchedule.findFirst({
      where: {
        userId,
        status: 'scheduled',
        endAt: { gte: dayjs().startOf('day').toDate() },
      },
      orderBy: { startAt: 'asc' },
      include: { shiftTemplate: true },
    });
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
    const schedule = await this.findRelevantSchedule(userId, now);
    const latest = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { userId },
      orderBy: { checkInAt: 'desc' },
      select: { checkoutReason: true },
    });
    const session = await this.prisma.hrmsAttendanceSession.create({
      data: {
        userId,
        scheduleId: schedule?.id ?? null,
        checkInAt: now,
        lastHeartbeatAt: now,
        lastActivityAt: now,
        status: 'online',
        statusStartedAt: now,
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
    await this.prisma.hrmsAttendanceSession.update({
      where: { id: active.id },
      data: { lastActivityAt: now },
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
    return this.prisma.hrmsAttendanceSetting.upsert({
      where: { id: 'default' },
      create: { id: 'default', inactivityMinutes: 15 },
      update: {},
    });
  }

  async updateAttendanceSetting(dto: UpdateAttendanceSettingDto) {
    return this.prisma.hrmsAttendanceSetting.upsert({
      where: { id: 'default' },
      create: { id: 'default', inactivityMinutes: dto.inactivityMinutes },
      update: { inactivityMinutes: dto.inactivityMinutes },
    });
  }

  async getWorkHoursCalculationMode(): Promise<{ mode: WorkHoursCalculationMode }> {
    const mode = await this.settingsService.get<WorkHoursCalculationMode>(
      WORK_HOURS_MODE_SETTING_KEY,
      DEFAULT_WORK_HOURS_MODE,
    );
    const validModes: WorkHoursCalculationMode[] = ['session_based', 'first_last_check'];
    const validMode = validModes.includes(mode) ? mode : DEFAULT_WORK_HOURS_MODE;
    return { mode: validMode };
  }

  async updateWorkHoursCalculationMode(dto: UpdateWorkHoursCalculationModeDto): Promise<{ mode: WorkHoursCalculationMode }> {
    await this.settingsService.set(WORK_HOURS_MODE_SETTING_KEY, dto.mode, 'string');
    return { mode: dto.mode };
  }

  async listOperationAudits(query: AttendanceAuditQueryDto) {
    const { start, end } = this.resolveRange(query, 'week');
    const userScope = await this.resolveUserScopeFilter(query.userId);
    const items = await this.prisma.hrmsOperationAudit.findMany({
      where: {
        createdAt: { gte: start.toDate(), lt: end.toDate() },
        ...userScope,
        ...(query.teamId
          ? { user: { teams: { some: { teamId: query.teamId } } } }
          : {}),
        ...(query.actionType ? { actionType: query.actionType } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 200,
      include: {
        user: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
      },
    });
    return {
      range: { start: start.toISOString(), end: end.toISOString() },
      items: items.map((item) => ({
        ...item,
        user: {
          ...item.user,
          name: this.userName(item.user),
          teams: item.user.teams.map((entry) => entry.team),
        },
      })),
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
        },
      },
    });
    const dayStart = dayjs().startOf('day');
    const dayEnd = dayStart.add(1, 'day');
    const employees = await Promise.all(
      users.map(async (user) => {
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
          todaySeconds: await this.calculateUserSeconds(
            user.id,
            dayStart,
            dayEnd,
            now,
            workHoursMode,
          ),
        };
      }),
    );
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

  async createEmployee(dto: CreateHrmsEmployeeDto) {
    const employeeNo = dto.employeeNo?.trim() || null;
    if (employeeNo) {
      const exists = await this.prisma.hrmsEmployee.findUnique({
        where: { employeeNo },
        select: { id: true },
      });
      if (exists) throw new ConflictException('员工编号已存在');
    }
    const employee = await this.prisma.hrmsEmployee.create({
      data: {
        name: dto.name.trim(),
        employeeNo,
        department: dto.department?.trim() || null,
        employmentType: dto.employmentType ?? 'outsourced',
      },
      include: {
        user: {
          select: {
            username: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
      },
    });
    return this.formatEmployee(employee);
  }

  async updateEmployee(id: string, dto: UpdateHrmsEmployeeDto) {
    const current = await this.prisma.hrmsEmployee.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('员工档案不存在');
    const employeeNo =
      dto.employeeNo === undefined ? undefined : dto.employeeNo?.trim() || null;
    if (employeeNo && employeeNo !== current.employeeNo) {
      const exists = await this.prisma.hrmsEmployee.findUnique({
        where: { employeeNo },
        select: { id: true },
      });
      if (exists) throw new ConflictException('员工编号已存在');
    }
    const employee = await this.prisma.hrmsEmployee.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        employeeNo,
        department:
          dto.department === undefined ? undefined : dto.department?.trim() || null,
        employmentType: dto.employmentType,
        isActive: dto.isActive,
      },
      include: {
        user: {
          select: {
            username: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
      },
    });
    return this.formatEmployee(employee);
  }

  async deleteEmployee(id: string) {
    const current = await this.prisma.hrmsEmployee.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('员工档案不存在');
    const scheduleCount = await this.prisma.hrmsSchedule.count({
      where: { employeeId: id },
    });
    if (scheduleCount > 0 || current.userId) {
      return this.prisma.hrmsEmployee.update({
        where: { id },
        data: { isActive: false },
      });
    }
    await this.prisma.hrmsEmployee.delete({ where: { id } });
    return { id };
  }

  async listShiftTemplates() {
    return this.prisma.hrmsShiftTemplate.findMany({
      orderBy: [{ isActive: 'desc' }, { startTime: 'asc' }],
    });
  }

  async createShiftTemplate(dto: CreateShiftTemplateDto) {
    this.validateShiftTimes(dto.startTime, dto.endTime, dto.breakMinutes ?? 0);
    if (dto.projectId) {
      const project = await this.prisma.hrmsProject.findUnique({
        where: { id: dto.projectId },
        select: { id: true },
      });
      if (!project) throw new BadRequestException('所属项目不存在');
    }
    return this.prisma.hrmsShiftTemplate.create({
      data: {
        ...dto,
        breakMinutes: dto.breakMinutes ?? 0,
        color: dto.color ?? '#1677ff',
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateShiftTemplate(id: string, dto: UpdateShiftTemplateDto) {
    const current = await this.prisma.hrmsShiftTemplate.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException('班次不存在');
    this.validateShiftTimes(
      dto.startTime ?? current.startTime,
      dto.endTime ?? current.endTime,
      dto.breakMinutes ?? current.breakMinutes,
    );
    return this.prisma.hrmsShiftTemplate.update({
      where: { id },
      data: dto,
    });
  }

  async deleteShiftTemplate(id: string) {
    const count = await this.prisma.hrmsSchedule.count({
      where: { shiftTemplateId: id },
    });
    if (count > 0) {
      return this.prisma.hrmsShiftTemplate.update({
        where: { id },
        data: { isActive: false },
      });
    }
    await this.prisma.hrmsShiftTemplate.delete({ where: { id } });
    return { id };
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

  async createSchedule(dto: CreateScheduleDto) {
    const employee = await this.assertEmployee(dto.employeeId ?? dto.userId);
    const shift = await this.getShift(dto.shiftTemplateId);
    this.assertShiftBelongsToEmployee(shift, employee);
    const times = this.buildScheduleTimes(dto.workDate, shift);
    const workDate = dayjs(dto.workDate).startOf('day').toDate();
    const existing = await this.prisma.hrmsSchedule.findUnique({
      where: {
        employeeId_workDate: {
          employeeId: employee.id,
          workDate,
        },
      },
      select: { id: true },
    });
    if (existing) throw new ConflictException('该员工当天已有排班，可直接编辑或使用导入更新');
    await this.assertScheduleCoverage(employee, workDate, shift);
    return this.prisma.hrmsSchedule.create({
      data: {
        employeeId: employee.id,
        userId: employee.userId,
        shiftTemplateId: shift.id,
        workDate,
        startAt: times.startAt,
        endAt: times.endAt,
        scheduledMinutes: times.scheduledMinutes,
        expectedMinutes: dto.expectedMinutes ?? times.scheduledMinutes,
        note: dto.note || null,
      },
      include: { shiftTemplate: true },
    });
  }

  async updateSchedule(id: string, dto: UpdateScheduleDto) {
    const current = await this.prisma.hrmsSchedule.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('排班记录不存在');
    const employee = await this.assertEmployee(
      dto.employeeId ?? dto.userId ?? current.employeeId,
    );
    const shiftId = dto.shiftTemplateId ?? current.shiftTemplateId;
    if (!shiftId) throw new BadRequestException('请选择班次');
    const shift = await this.getShift(shiftId);
    const workDate = dto.workDate ?? dayjs(current.workDate).format('YYYY-MM-DD');
    const times = this.buildScheduleTimes(workDate, shift);
    const normalizedWorkDate = dayjs(workDate).startOf('day').toDate();
    const conflict = await this.prisma.hrmsSchedule.findUnique({
      where: {
        employeeId_workDate: {
          employeeId: employee.id,
          workDate: normalizedWorkDate,
        },
      },
      select: { id: true },
    });
    if (conflict && conflict.id !== id) {
      throw new ConflictException('该员工当天已有其他排班');
    }
    this.assertShiftBelongsToEmployee(shift, employee);
    await this.assertScheduleCoverage(
      employee,
      normalizedWorkDate,
      shift,
      id,
    );
    return this.prisma.hrmsSchedule.update({
      where: { id },
      data: {
        employeeId: employee.id,
        userId: employee.userId,
        shiftTemplateId: shift.id,
        workDate: normalizedWorkDate,
        startAt: times.startAt,
        endAt: times.endAt,
        scheduledMinutes: times.scheduledMinutes,
        expectedMinutes: dto.expectedMinutes ?? current.expectedMinutes,
        status: dto.status,
        note: dto.note === undefined ? undefined : dto.note || null,
      },
      include: { shiftTemplate: true },
    });
  }

  async deleteSchedule(id: string) {
    const current = await this.prisma.hrmsSchedule.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('排班记录不存在');
    await this.prisma.hrmsSchedule.delete({ where: { id } });
    return { id };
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
    const [employees, shifts] = await Promise.all([
      this.prisma.hrmsEmployee.findMany({ where: { isActive: true } }),
      this.prisma.hrmsShiftTemplate.findMany({ where: { isActive: true } }),
    ]);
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
      const workDate = date.startOf('day');
      const times = this.buildScheduleTimes(workDate.format('YYYY-MM-DD'), shift);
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
      const uniqueWhere = {
        employeeId_workDate: {
          employeeId: employee.id,
          workDate: workDate.toDate(),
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
          workDate: workDate.toDate(),
          startAt: times.startAt,
          endAt: times.endAt,
          scheduledMinutes: times.scheduledMinutes,
          expectedMinutes:
            expectedHours === undefined
              ? times.scheduledMinutes
              : Math.round(expectedHours * 60),
          note: note || null,
        },
        update: {
          userId: employee.userId,
          shiftTemplateId: shift.id,
          startAt: times.startAt,
          endAt: times.endAt,
          scheduledMinutes: times.scheduledMinutes,
          expectedMinutes:
            expectedHours === undefined
              ? times.scheduledMinutes
              : Math.round(expectedHours * 60),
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

        const workDate = date.startOf('day');
        const times = this.buildScheduleTimes(workDate.format('YYYY-MM-DD'), shift);
        const uniqueWhere = {
          employeeId_workDate: {
            employeeId: employee.id,
            workDate: workDate.toDate(),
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
            workDate: workDate.toDate(),
            startAt: times.startAt,
            endAt: times.endAt,
            scheduledMinutes: times.scheduledMinutes,
            expectedMinutes: times.scheduledMinutes,
            status: 'scheduled',
          },
          update: {
            userId: employee.userId,
            shiftTemplateId: shift.id,
            startAt: times.startAt,
            endAt: times.endAt,
            scheduledMinutes: times.scheduledMinutes,
            expectedMinutes: times.scheduledMinutes,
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
    const approvedLeaves = await this.prisma.hrmsLeave.findMany({
      where: {
        status: 'approved',
        employeeId: { in: employees.map((item) => item.id) },
        startDate: { lt: end.toDate() },
        endDate: { gte: start.toDate() },
      },
      select: { employeeId: true, startDate: true, endDate: true },
    });
    const rows = await Promise.all(
      employees.map(async (employee) => {
        const actualSeconds = employee.userId
          ? await this.calculateUserSeconds(employee.userId, start, end, now, workHoursMode)
          : 0;
        // 应出勤只统计「已到期」的排班：未来日期尚未发生，不应拉低当月达成率。
        const todayEnd = dayjs(now).endOf('day');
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
      }),
    );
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
    const userScope = await this.resolveUserScopeFilter(query.userId);
    const items = await this.prisma.hrmsAttendanceSession.findMany({
      where: {
        checkInAt: { lt: end.toDate() },
        OR: [{ checkOutAt: null }, { checkOutAt: { gt: start.toDate() } }],
        ...userScope,
        ...(query.teamId
          ? { user: { teams: { some: { teamId: query.teamId } } } }
          : {}),
      },
      orderBy: { checkInAt: 'desc' },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            teams: { select: { team: { select: { id: true, name: true } } } },
          },
        },
        schedule: { include: { shiftTemplate: true } },
      },
    });
    const now = new Date();
    return {
      range: { start: start.toISOString(), end: end.toISOString() },
      items: items.map((item) => ({
        ...item,
        durationSeconds:
          item.checkOutAt === null ? this.sessionSeconds(item, now) : item.durationSeconds,
        user: {
          ...item.user,
          name: this.userName(item.user),
          teams: item.user.teams.map((entry) => entry.team),
        },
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
        name: item.user.name,
        username: item.user.username,
        teams: item.user.teams.map((team) => team.name).join('、'),
        checkInAt: item.checkInAt,
        checkOutAt: item.checkOutAt,
        status: this.statusLabel(item.status),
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
    sheet.autoFilter = { from: 'A1', to: 'I1' };
    const buffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buffer),
      fileName: `HRMS上下线明细_${dayjs(result.range.start).format('YYYYMMDD')}_${dayjs(result.range.end).subtract(1, 'day').format('YYYYMMDD')}.xlsx`,
    };
  }

  async refreshTimedOutSessions(reference = new Date()) {
    const setting = await this.getAttendanceSetting();
    // 所有未签退的会话都要参与超时判断：小休/饭点/会议/辅导/培训等状态同样可能在
    // 员工关闭页面或忘记恢复后长期挂起，只处理 online/away 会让这些会话永不计入签退。
    const active = await this.prisma.hrmsAttendanceSession.findMany({
      where: { checkOutAt: null },
    });
    for (const session of active) {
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
      },
    });
  }

  private async ensureAttendanceSetting() {
    await this.getAttendanceSetting();
  }

  private async writeAudit(data: {
    userId: string;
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

  private async calculateUserSeconds(
    userId: string,
    start: Dayjs,
    end: Dayjs,
    reference: Date,
    mode?: WorkHoursCalculationMode,
  ) {
    const calculationMode = mode ?? (await this.getWorkHoursCalculationMode()).mode;
    if (calculationMode === 'first_last_check') {
      return this.calculateUserSecondsFirstLastCheck(userId, start, end, reference);
    }
    return this.calculateUserSecondsSessionBased(userId, start, end, reference);
  }

  /**
   * 会话累计模式：累加每个签入会话的有效时长（扣除小休、饭点等排除时间）
   */
  private async calculateUserSecondsSessionBased(
    userId: string,
    start: Dayjs,
    end: Dayjs,
    reference: Date,
  ) {
    const sessions = await this.prisma.hrmsAttendanceSession.findMany({
      where: {
        userId,
        checkInAt: { lt: end.toDate() },
        OR: [{ checkOutAt: null }, { checkOutAt: { gt: start.toDate() } }],
      },
      select: { checkInAt: true, checkOutAt: true, status: true, statusStartedAt: true, excludedSeconds: true },
    });
    return sessions.reduce((sum, session) => {
      const overlapStart = Math.max(
        session.checkInAt.getTime(),
        start.valueOf(),
      );
      const overlapEnd = Math.min(
        (session.checkOutAt ?? reference).getTime(),
        end.valueOf(),
      );
      let seconds = Math.max(0, Math.floor((overlapEnd - overlapStart) / 1000));
      let excluded = session.excludedSeconds;
      if (['break', 'lunch'].includes(session.status)) {
        excluded += Math.max(0, Math.floor((reference.getTime() - session.statusStartedAt.getTime()) / 1000));
      }
      seconds -= Math.min(seconds, excluded);
      return sum + Math.max(0, seconds);
    }, 0);
  }

  /**
   * 首末次签入签出模式：按天计算首次签入到最后一次签出的时长，扣除排除时间
   */
  private async calculateUserSecondsFirstLastCheck(
    userId: string,
    start: Dayjs,
    end: Dayjs,
    reference: Date,
  ) {
    const sessions = await this.prisma.hrmsAttendanceSession.findMany({
      where: {
        userId,
        checkInAt: { lt: end.toDate() },
        OR: [{ checkOutAt: null }, { checkOutAt: { gt: start.toDate() } }],
      },
      select: { checkInAt: true, checkOutAt: true, status: true, statusStartedAt: true, excludedSeconds: true },
      orderBy: { checkInAt: 'asc' },
    });

    if (sessions.length === 0) return 0;

    // 按天分组，计算每天的首次签入和末次签出
    const dayMap = new Map<string, { firstCheckIn: Date; lastCheckOut: Date; excludedSeconds: number }>();

    for (const session of sessions) {
      const checkInDay = dayjs(session.checkInAt).format('YYYY-MM-DD');
      const checkOutTime = session.checkOutAt ?? reference;
      const checkOutDay = dayjs(checkOutTime).format('YYYY-MM-DD');

      // 处理跨天的会话：按天拆分
      let currentDay = dayjs(session.checkInAt).startOf('day');
      const sessionEnd = dayjs(checkOutTime);

      while (currentDay.isBefore(sessionEnd.startOf('day').add(1, 'day'))) {
        const dayKey = currentDay.format('YYYY-MM-DD');
        const dayStart = currentDay;
        const dayEnd = currentDay.add(1, 'day');

        // 计算当前天内的会话起止时间
        const sessionStartInDay = dayjs(session.checkInAt).isAfter(dayStart) ? dayjs(session.checkInAt) : dayStart;
        const sessionEndInDay = dayjs(checkOutTime).isBefore(dayEnd) ? dayjs(checkOutTime) : dayEnd;

        if (sessionStartInDay.isBefore(sessionEndInDay)) {
          const existing = dayMap.get(dayKey);
          if (!existing) {
            dayMap.set(dayKey, {
              firstCheckIn: sessionStartInDay.toDate(),
              lastCheckOut: sessionEndInDay.toDate(),
              excludedSeconds: 0,
            });
          } else {
            if (sessionStartInDay.toDate().getTime() < existing.firstCheckIn.getTime()) {
              existing.firstCheckIn = sessionStartInDay.toDate();
            }
            if (sessionEndInDay.toDate().getTime() > existing.lastCheckOut.getTime()) {
              existing.lastCheckOut = sessionEndInDay.toDate();
            }
          }
        }

        currentDay = currentDay.add(1, 'day');
      }

      // 按比例分配排除时间到各天（简化：全部加到签入当天）
      const dayKey = checkInDay;
      const dayData = dayMap.get(dayKey);
      if (dayData) {
        let excluded = session.excludedSeconds;
        // 当前处于小休/饭点状态的时间
        if (['break', 'lunch'].includes(session.status) && session.statusStartedAt) {
          const statusStart = dayjs(session.statusStartedAt);
          const now = dayjs(reference);
          if (statusStart.isBefore(now)) {
            excluded += Math.max(0, Math.floor((now.valueOf() - statusStart.valueOf()) / 1000));
          }
        }
        dayData.excludedSeconds += excluded;
      }
    }

    // 汇总所有天的工时，并限制在查询范围内
    let totalSeconds = 0;
    const rangeStart = start.valueOf();
    const rangeEnd = end.valueOf();

    for (const dayData of dayMap.values()) {
      const effectiveStart = Math.max(dayData.firstCheckIn.getTime(), rangeStart);
      const effectiveEnd = Math.min(dayData.lastCheckOut.getTime(), rangeEnd);
      if (effectiveEnd > effectiveStart) {
        let daySeconds = Math.floor((effectiveEnd - effectiveStart) / 1000);
        daySeconds -= Math.min(daySeconds, dayData.excludedSeconds);
        totalSeconds += Math.max(0, daySeconds);
      }
    }

    return totalSeconds;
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

  private async findRelevantSchedule(userId: string, reference: Date) {
    const dayStart = dayjs(reference).startOf('day');
    return this.prisma.hrmsSchedule.findFirst({
      where: {
        userId,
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
    shift: { startTime: string; endTime: string; breakMinutes: number },
  ) {
    const date = dayjs(workDate).startOf('day');
    if (!date.isValid()) throw new BadRequestException('排班日期无效');
    const [startHour, startMinute] = shift.startTime.split(':').map(Number);
    const [endHour, endMinute] = shift.endTime.split(':').map(Number);
    const start = date.hour(startHour).minute(startMinute).second(0);
    let end = date.hour(endHour).minute(endMinute).second(0);
    if (!end.isAfter(start)) end = end.add(1, 'day');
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
    if (reason === 'admin') return '管理员签退';
    return '';
  }

  private round(value: number, digits = 1) {
    const base = 10 ** digits;
    return Math.round(value * base) / base;
  }
}
