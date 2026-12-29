import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ensureEmployeeProfile } from './employee-profile';
import { Prisma, HrmsEmployee, HrmsPosition, HrmsProject, HrmsShiftTemplate } from '@prisma/client';
import { z } from 'zod';
import * as argon2 from 'argon2';
import { generateCompliantPassword, nextPasswordHistory, validatePasswordPolicy } from '../../common/security/password-policy';
import { randomInt, randomUUID } from 'crypto';
import * as XLSX from 'xlsx';
import { Workbook } from 'exceljs';
import { PrismaService } from '../../prisma/prisma.service';
import { SeatPolicyService } from '../seats/seat-policy.service';
import { currentTenantId, runAsPlatform, tenantUserScope } from '../../common/tenant';
import { buildUsernameSuggestions } from '../../common/security/username';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { HrmsAttendanceService, shanghaiDay } from './hrms-attendance.service';
import { HrmsLeaveService } from './hrms-leave.service';
import { progressiveTax } from './hrms-extras.service';
import * as schemas from './hrms-management.schemas';
import { ALL_WEEK_DAYS, allocateMonth, coverageWorkDays, dayCoverageSatisfied, netSalary, parseCoverageDays, resolveCoverageDays, ratingFor, roundMoney } from './hrms-management.domain';

const employeeInclude = {
  project: true,
  organization: true,
  position: true,
  user: { select: { id: true, username: true, status: true } },
} as const;
const defaultSettings = { companyName: '公司', workTime: '09:00-18:00', graceMinutes: 10, lateThreshold: 30, latitude: 0, longitude: 0, radius: 200, requireLocation: false, requireClockImage: true, insuranceRate: 0.105, taxRate: 0, taxAllowance: 5000 };
type Filter = z.infer<typeof schemas.filterSchema>;
type Tx = Prisma.TransactionClient;
export function parseInput<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException(result.error.issues.map(item => `${item.path.join('.')}: ${item.message}`).join('；'));
  return result.data;
}
function dates(month: string) {
  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { start, end, days: Math.round((end.getTime() - start.getTime()) / 86400000) };
}
/** 员工 × 自然日的聚合考勤记录（由统一考勤会话推导） */
interface AttendanceDay {
  id: string;
  employeeId: string;
  date: string;
  status: string;
  source: string;
  checkInAt: Date;
  checkOutAt: Date | null;
  seconds: number;
  effectiveSeconds: number;
  distance: number | null;
  inRange: boolean;
  checkInSessionId: string;
  checkOutSessionId: string;
  hasCheckInImage: boolean;
  hasCheckOutImage: boolean;
}
function workerBase(employee: HrmsEmployee & { position: HrmsPosition | null }): number {
  return employee.position?.baseSalary ?? 0;
}
function employeeWhere(filter: Filter): Prisma.HrmsEmployeeWhereInput {
  return { projectId: filter.projectId, departmentId: filter.departmentId,
    isActive: filter.status === 'active' ? true : filter.status === 'inactive' ? false : undefined,
    OR: filter.search ? [{ name: { contains: filter.search } }, { employeeNo: { contains: filter.search } }] : undefined };
}

@Injectable()
export class HrmsManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatPolicy: SeatPolicyService,
    private readonly attendance: HrmsAttendanceService,
    private readonly leaveService: HrmsLeaveService,
  ) {}

  /**
   * 数据权限：null 表示不限制（all/管理员）；否则返回可见的员工 id 集合。
   * team 级 = 我所在团队的全部成员（含自己）绑定的员工档案。
   */
  private async resolveScope(user?: AuthenticatedUser): Promise<{ employeeIds: string[] } | null> {
    if (!user || user.type !== 'user' || user.roles.includes('admin')) return null;
    const grant = user.permissions.find(p => (p.entity === 'HrmsManagement' || p.entity === '*') && (p.scope === 'all' || p.scope === 'team'));
    if (!grant || grant.scope === 'all') return null;
    const memberships = await this.prisma.teamMember.findMany({ where: { userId: user.id }, select: { teamId: true } });
    const teamIds = memberships.map(item => item.teamId);
    const members = teamIds.length ? await this.prisma.teamMember.findMany({ where: { teamId: { in: teamIds } }, select: { userId: true } }) : [];
    const userIds = Array.from(new Set([user.id, ...members.map(item => item.userId)]));
    const employees = await this.prisma.hrmsEmployee.findMany({ where: { userId: { in: userIds } }, select: { id: true } });
    return { employeeIds: employees.map(item => item.id) };
  }
  private scopeEmployeeFilter(scope: { employeeIds: string[] } | null): Prisma.HrmsEmployeeWhereInput {
    return scope ? { id: { in: scope.employeeIds } } : {};
  }
  private assertEmployeeInScope(scope: { employeeIds: string[] } | null, employeeId: string) {
    if (scope && !scope.employeeIds.includes(employeeId)) throw new ForbiddenException('该员工不在你的数据权限范围内');
  }

  /**
   * 统一考勤日聚合：一套考勤体系（系统签到 + 门户打卡）唯一事实来源是 HrmsAttendanceSession。
   * 按「员工 + 上海时区自然日」聚合会话：上班=当日最早签到、下班=当日最晚签退（存在未签退会话则为空）、
   * 考勤判定取当日首个会话，有效工时扣除小休/饭点。单日出勤秒数 >= 1800 才算一个出勤日。
   */
  private async monthAttendanceDays(employees: Array<{ id: string; userId: string | null }>, month: string, tx: Tx | PrismaService = this.prisma) {
    const range = dates(month);
    const employeeIds = employees.map(item => item.id);
    const userIds = employees.map(item => item.userId).filter((value): value is string => Boolean(value));
    if (!employeeIds.length) return [] as AttendanceDay[];
    const employeeByUser = new Map(employees.filter(item => item.userId).map(item => [item.userId as string, item.id]));
    const sessions = await tx.hrmsAttendanceSession.findMany({
      where: {
        OR: [{ employeeId: { in: employeeIds } }, ...(userIds.length ? [{ userId: { in: userIds } }] : [])],
        // 跨天会话（如前一日夜班签到）按签到日归属，范围向前后各扩 12 小时再按自然日过滤
        checkInAt: { gte: new Date(range.start.getTime() - 12 * 3600_000), lt: new Date(range.end.getTime() + 12 * 3600_000) },
      },
      orderBy: { checkInAt: 'asc' },
    });
    const now = Date.now();
    const days = new Map<string, AttendanceDay>();
    for (const session of sessions) {
      const employeeId = session.employeeId ?? (session.userId ? employeeByUser.get(session.userId) : undefined);
      if (!employeeId) continue;
      const date = shanghaiDay(session.checkInAt);
      if (!date.startsWith(month)) continue;
      const seconds = session.checkOutAt ? session.durationSeconds : Math.max(0, Math.floor((now - session.checkInAt.getTime()) / 1000));
      const key = `${employeeId}:${date}`;
      const day = days.get(key) ?? {
        id: key, employeeId, date,
        status: session.attendanceStatus, source: session.source,
        checkInAt: session.checkInAt, checkOutAt: session.checkOutAt,
        seconds: 0, effectiveSeconds: 0,
        distance: null as number | null, inRange: false,
        checkInSessionId: session.id, checkOutSessionId: session.id,
        hasCheckInImage: false, hasCheckOutImage: false,
      };
      day.seconds += seconds;
      day.effectiveSeconds += Math.max(0, seconds - session.excludedSeconds);
      if (session.checkInAt < day.checkInAt) { day.checkInAt = session.checkInAt; day.checkInSessionId = session.id; day.status = session.attendanceStatus; day.source = session.source; }
      if (session.checkOutAt === null || day.checkOutAt === null) { day.checkOutAt = null; if (session.checkOutAt === null) day.checkOutSessionId = session.id; }
      else if (session.checkOutAt > day.checkOutAt) { day.checkOutAt = session.checkOutAt; day.checkOutSessionId = session.id; }
      if (day.distance === null && session.distance !== null) { day.distance = session.distance; day.inRange = session.inRange; }
      day.hasCheckInImage = day.hasCheckInImage || Boolean(session.checkInImage);
      day.hasCheckOutImage = day.hasCheckOutImage || Boolean(session.checkOutImage);
      days.set(key, day);
    }
    return Array.from(days.values()).sort((a, b) => b.date.localeCompare(a.date));
  }

  /**
   * 单员工月度出勤事实：出勤天数（在线 >= 30 分钟）、加班分钟与应出勤天数。
   * 应出勤天数优先取当月排班的工作日天数（expectedMinutes > 0），没有排班时回退考核规则/默认 22 天。
   * 已批准的请假日期、补卡/出差/外勤申请日期视为出勤；已批准的加班申请计入加班分钟。
   */
  private async monthPayrollFacts(employee: { id: string; userId: string | null }, month: string, tx: Tx) {
    const range = dates(month);
    const [days, schedules, leaves, requests] = await Promise.all([
      this.monthAttendanceDays([employee], month, tx),
      tx.hrmsSchedule.findMany({ where: { employeeId: employee.id, workDate: { gte: range.start, lt: range.end } }, select: { workDate: true, expectedMinutes: true } }),
      tx.hrmsLeave.findMany({
        where: {
          employeeId: employee.id,
          status: 'approved',
          startDate: { lt: range.end },
          endDate: { gte: range.start },
        },
        select: { startDate: true, endDate: true },
      }),
      tx.hrmsAttendanceRequest.findMany({
        where: {
          employeeId: employee.id,
          status: 'approved',
          startAt: { gte: range.start, lt: range.end },
          type: { in: ['overtime', 'makeup', 'trip', 'field'] },
        },
        select: { type: true, startAt: true, hours: true },
      }),
    ]);
    const expected = new Map(schedules.map(item => [item.workDate.toISOString().slice(0, 10), item.expectedMinutes]));
    const scheduledWorkDays = schedules.filter(item => item.expectedMinutes > 0).map(item => item.workDate.toISOString().slice(0, 10));
    const scheduledSet = new Set(scheduledWorkDays);
    const attendedSet = new Set<string>();
    let overtimeMinutes = 0;
    for (const day of days) {
      if (day.seconds < 1800) continue;
      attendedSet.add(day.date);
      overtimeMinutes += Math.max(0, day.effectiveSeconds / 60 - (expected.get(day.date) ?? 0));
    }
    for (const request of requests) {
      if (request.type === 'overtime') {
        overtimeMinutes += Math.max(0, request.hours * 60);
      } else {
        const key = shanghaiDay(request.startAt);
        if (key.startsWith(month) && !attendedSet.has(key)) {
          const isWorkday = scheduledSet.size > 0 ? scheduledSet.has(key) : new Date(`${key}T00:00:00Z`).getUTCDay() % 6 !== 0;
          if (isWorkday || request.type === 'trip' || request.type === 'field') attendedSet.add(key);
        }
      }
    }
    // 请假日期计入出勤：有排班时只补排班工作日；无排班时按工作日（周一至周五）补
    let leaveDays = 0;
    for (let cursor = range.start.getTime(); cursor < range.end.getTime(); cursor += 86_400_000) {
      const current = new Date(cursor);
      const key = current.toISOString().slice(0, 10);
      if (attendedSet.has(key)) continue;
      const isWorkday = scheduledSet.size > 0 ? scheduledSet.has(key) : current.getUTCDay() !== 0 && current.getUTCDay() !== 6;
      if (!isWorkday) continue;
      if (leaves.some(leave => leave.startDate.toISOString().slice(0, 10) <= key && leave.endDate.toISOString().slice(0, 10) >= key)) leaveDays += 1;
    }
    return {
      attendedDays: attendedSet.size + leaveDays,
      scheduledWorkDays: scheduledWorkDays.length,
      overtimeMinutes: roundMoney(overtimeMinutes),
    };
  }

  /**
   * 工资公式唯一入口：基本工资=底薪/应出勤×实际出勤；奖金=奖金基数/应出勤×实际出勤×系数×绩效分/100；
   * 加班费=加班分钟/60 × 底薪/应出勤/8 × 1.5；社保=底薪×费率；个税=max(0, 应发-社保-起征点)×税率；
   * 扣款在重新核算时保留现有草稿值（人工调整不被覆盖）。
   */
  private async computePayrollValues(employee: HrmsEmployee & { position: HrmsPosition | null }, month: string, tx: Tx, settings: typeof defaultSettings, existingDeduction = 0) {
    if (!employee.position) throw new BadRequestException('未配置岗位底薪');
    const [rule, performance, facts, configRow] = await Promise.all([
      employee.projectId ? tx.hrmsPerformanceRule.findUnique({ where: { projectId_month: { projectId: employee.projectId, month } } }) : Promise.resolve(null),
      tx.hrmsPerformance.findUnique({ where: { employeeId_month: { employeeId: employee.id, month } } }),
      this.monthPayrollFacts(employee, month, tx),
      tx.hrmsPayrollConfig.findUnique({ where: { id: 'default' } }),
    ]);
    const config = configRow ?? {
      pensionPersonal: 0.08, pensionCompany: 0.16, medicalPersonal: 0.02, medicalCompany: 0.09,
      unemploymentPersonal: 0.005, unemploymentCompany: 0.005, injuryCompany: 0.002, maternityCompany: 0.008,
      housingFundPersonal: 0.07, housingFundCompany: 0.07, socialBaseMin: 0, socialBaseMax: 0, taxThreshold: 5000,
    };
    // 应出勤天数：优先按当月排班工作日，未排班时回退考核规则或 22 天
    const workingDays = facts.scheduledWorkDays > 0 ? facts.scheduledWorkDays : rule?.workingDays ?? 22;
    const payableDays = Math.min(facts.attendedDays, workingDays);
    const baseSalary = roundMoney(workingDays > 0 ? employee.position.baseSalary / workingDays * payableDays : 0);
    const bonus = rule && performance ? roundMoney(rule.bonusBase / workingDays * payableDays * rule.coefficient * performance.totalScore / 100) : 0;
    const overtime = roundMoney(facts.overtimeMinutes / 60 * (employee.position.baseSalary / workingDays / 8) * 1.5);
    const deduction = existingDeduction;
    const leaveDeduction = await this.leaveService.deductionFor(employee.id, month, employee.position.baseSalary, workingDays, tx);
    const grossSalary = roundMoney(baseSalary + overtime + bonus);
    const taxableSalary = Math.max(0, grossSalary - leaveDeduction - deduction);
    // 五险一金：按缴费基数（员工档案覆盖或岗位底薪，受上下限约束）与配置比例拆分个人/公司部分
    const clampBase = (raw: number) => {
      let base = raw;
      if (config.socialBaseMin > 0) base = Math.max(base, config.socialBaseMin);
      if (config.socialBaseMax > 0) base = Math.min(base, config.socialBaseMax);
      return base;
    };
    const active = payableDays > 0;
    // 未在档案单独设置缴费基数时按当月应发基本工资计，避免低出勤月份出现社保高于工资
    const socialBase = clampBase(employee.socialInsuranceBase ?? baseSalary);
    const housingBase = clampBase(employee.housingFundBase ?? baseSalary);
    const pensionPersonal = active ? roundMoney(socialBase * config.pensionPersonal) : 0;
    const medicalPersonal = active ? roundMoney(socialBase * config.medicalPersonal) : 0;
    const unemploymentPersonal = active ? roundMoney(socialBase * config.unemploymentPersonal) : 0;
    const housingFundPersonal = active ? roundMoney(housingBase * config.housingFundPersonal) : 0;
    const pensionCompany = active ? roundMoney(socialBase * config.pensionCompany) : 0;
    const medicalCompany = active ? roundMoney(socialBase * config.medicalCompany) : 0;
    const unemploymentCompany = active ? roundMoney(socialBase * config.unemploymentCompany) : 0;
    const injuryCompany = active ? roundMoney(socialBase * config.injuryCompany) : 0;
    const maternityCompany = active ? roundMoney(socialBase * config.maternityCompany) : 0;
    const housingFundCompany = active ? roundMoney(housingBase * config.housingFundCompany) : 0;
    const personalInsurance = roundMoney(pensionPersonal + medicalPersonal + unemploymentPersonal + housingFundPersonal);
    const specialDeduction = active ? roundMoney(employee.specialAdditionalDeduction ?? 0) : 0;
    // 居民个人工资薪金累计预扣法：累计应纳税所得额 × 预扣率 - 速算扣除数 - 已预扣税额
    const year = month.slice(0, 4);
    const prior = await tx.hrmsPayroll.findMany({
      where: { employeeId: employee.id, month: { gte: `${year}-01`, lt: month } },
      select: { grossSalary: true, leaveDeduction: true, deduction: true, pensionPersonal: true, medicalPersonal: true, unemploymentPersonal: true, housingFundPersonal: true, specialDeduction: true, tax: true },
    });
    const priorMonths = prior.filter((item) => item.grossSalary > 0).length;
    const priorIncome = prior.reduce((sum, item) => sum + Math.max(0, item.grossSalary - item.leaveDeduction - item.deduction), 0);
    const priorPersonal = prior.reduce((sum, item) => sum + item.pensionPersonal + item.medicalPersonal + item.unemploymentPersonal + item.housingFundPersonal, 0);
    const priorSpecial = prior.reduce((sum, item) => sum + item.specialDeduction, 0);
    const priorTax = prior.reduce((sum, item) => sum + item.tax, 0);
    const monthCount = priorMonths + (taxableSalary > 0 ? 1 : 0);
    const cumulativeTaxable = roundMoney(Math.max(0, priorIncome + taxableSalary - config.taxThreshold * monthCount - (priorPersonal + personalInsurance) - (priorSpecial + specialDeduction)));
    const cumulativeTax = active && taxableSalary > 0 ? progressiveTax(cumulativeTaxable) : 0;
    const tax = active && taxableSalary > 0 ? roundMoney(Math.max(0, cumulativeTax - priorTax)) : 0;
    const insurance = personalInsurance;
    void settings;
    return {
      baseSalary,
      overtime,
      bonus,
      deduction,
      leaveDeduction,
      insurance,
      tax,
      netSalary: netSalary({ baseSalary, overtime, bonus, deduction, leaveDeduction, insurance, tax }),
      grossSalary,
      pensionPersonal,
      medicalPersonal,
      unemploymentPersonal,
      housingFundPersonal,
      pensionCompany,
      medicalCompany,
      unemploymentCompany,
      injuryCompany,
      maternityCompany,
      housingFundCompany,
      specialDeduction,
      taxableIncome: taxableSalary,
      cumulativeTaxable,
      cumulativeTax,
    };
  }

  async settings() {
    const row = await this.prisma.setting.findFirst({ where: { key: 'hrms.management.settings' } });
    return row ? { ...defaultSettings, ...JSON.parse(row.value) } as typeof defaultSettings : defaultSettings;
  }
  async saveSettings(body: unknown) {
    const data = parseInput(schemas.settingSchema, body);
    await this.prisma.setting.upsert({ where: { tenantId_key: { tenantId: currentTenantId(), key: 'hrms.management.settings' } }, create: { key: 'hrms.management.settings', value: JSON.stringify(data), type: 'json' }, update: { value: JSON.stringify(data) } });
    return data;
  }
  async snapshot(query: unknown, user?: AuthenticatedUser) {
    const filter = parseInput(schemas.filterSchema, query);
    const nowShanghai = shanghaiDay(new Date());
    const month = filter.month ?? nowShanghai.slice(0, 7);
    const range = dates(month);
    const scope = { ...employeeWhere({ ...filter, status: undefined }), ...this.scopeEmployeeFilter(await this.resolveScope(user)) };
    // 考勤管理分区只需要考勤日聚合与考勤申请/申诉：走精简快照，避免每次加载 2MB 的工资/绩效/排班等全量数据
    if (filter.section === 'attendance') {
      return this.attendanceSnapshot(filter, scope, month, nowShanghai);
    }
    const [projects, departments, positions, employees, shifts, schedules, leaves, payrolls, performances, rules, settings, payrollTrend] = await Promise.all([
      this.prisma.hrmsProject.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.hrmsDepartment.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.hrmsPosition.findMany({ orderBy: { level: 'asc' } }),
      this.prisma.hrmsEmployee.findMany({ where: scope, include: employeeInclude, orderBy: { employeeNo: 'asc' } }),
      this.prisma.hrmsShiftTemplate.findMany({ where: { isActive: true, ...(filter.projectId ? { OR: [{ projectId: filter.projectId }, { projectId: null }] } : {}) }, orderBy: { startTime: 'asc' } }),
      this.prisma.hrmsSchedule.findMany({ where: { employee: scope, workDate: { gte: range.start, lt: range.end } }, include: { shiftTemplate: true, employee: { select: { name: true, employeeNo: true } } }, orderBy: { workDate: 'asc' } }),
      // 请假不分月份：人事管理要能看到员工工作台提交的全部申请（含跨月与未来），否则两侧列表不一致
      this.prisma.hrmsLeave.findMany({ where: { employee: scope }, include: { employee: { select: { name: true, employeeNo: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }),
      this.prisma.hrmsPayroll.findMany({ where: { month, employee: scope }, include: { employee: { select: { name: true, employeeNo: true } } } }),
      this.prisma.hrmsPerformance.findMany({ where: { month, employee: scope }, include: { employee: { select: { name: true, employeeNo: true } } } }),
      this.prisma.hrmsPerformanceRule.findMany({ where: { month, projectId: filter.projectId } }),
      this.settings(),
      this.prisma.hrmsPayroll.groupBy({ by: ['month'], where: { employee: scope }, _sum: { netSalary: true }, orderBy: { month: 'asc' } }),
    ]);
    // 考勤唯一事实来源是统一考勤会话：系统签到与门户打卡聚合为「员工 × 自然日」考勤记录
    const attendanceDays = await this.monthAttendanceDays(employees, month);
    const employeeById = new Map(employees.map(item => [item.id, item]));
    const attendance = attendanceDays.map(({ seconds, effectiveSeconds, ...day }) => {
      const employee = employeeById.get(day.employeeId);
      return { ...day, employee: { name: employee?.name ?? '', employeeNo: employee?.employeeNo ?? '', departmentId: employee?.departmentId ?? null } };
    });
    const year = Number(month.slice(0, 4));
    const employeeIds = employees.map(item => item.id);
    const [holidays, monthLocks, leaveBalances, contracts, employeeChanges, attendanceRequests, attendanceAppeals, payrollConfig] = await Promise.all([
      this.prisma.hrmsHoliday.findMany({ where: { year }, orderBy: { date: 'asc' } }),
      this.prisma.hrmsAttendanceMonthLock.findMany({ orderBy: { month: 'desc' } }),
      employeeIds.length ? this.prisma.hrmsLeaveBalance.findMany({ where: { year, employeeId: { in: employeeIds } } }) : Promise.resolve([]),
      employeeIds.length ? this.prisma.hrmsEmployeeContract.findMany({ where: { employeeId: { in: employeeIds } }, orderBy: { endDate: 'asc' } }) : Promise.resolve([]),
      employeeIds.length ? this.prisma.hrmsEmployeeChange.findMany({ where: { employeeId: { in: employeeIds } }, orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }], take: 200 }) : Promise.resolve([]),
      employeeIds.length ? this.prisma.hrmsAttendanceRequest.findMany({ where: { employeeId: { in: employeeIds } }, orderBy: { createdAt: 'desc' }, take: 200, include: { employee: { select: { id: true, name: true, employeeNo: true } } } }) : Promise.resolve([]),
      employeeIds.length ? this.prisma.hrmsAttendanceAppeal.findMany({ where: { employeeId: { in: employeeIds } }, orderBy: { createdAt: 'desc' }, take: 200, include: { employee: { select: { id: true, name: true, employeeNo: true } } } }) : Promise.resolve([]),
      this.prisma.hrmsPayrollConfig.findUnique({ where: { id: 'default' } }),
    ]);
    const leaveTypeRows = await this.prisma.hrmsLeaveType.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    const balanceRows = leaveBalances.map(row => {
      const type = leaveTypeRows.find(item => item.id === row.typeId);
      const employee = employees.find(item => item.id === row.employeeId);
      const used = leaves.filter(leave => leave.employeeId === row.employeeId && leave.typeId === row.typeId && leave.status === 'approved' && leave.startDate.getUTCFullYear() === year).reduce((sum, leave) => sum + leave.days, 0);
      return {
        ...row,
        typeName: type?.name ?? '假期',
        typeCode: type?.code ?? '',
        employeeName: employee?.name ?? '',
        employeeNo: employee?.employeeNo ?? '',
        usedDays: roundMoney(used),
        remainingDays: roundMoney(Math.max(0, row.totalDays - used)),
      };
    });
    const active = employees.filter(item => item.isActive);
    const scheduled = schedules.filter(item => item.expectedMinutes > 0);
    const attended = new Set(attendanceDays.filter(item => item.seconds >= 1800).map(item => `${item.employeeId}:${item.date}`));
    const today = nowShanghai.slice(0, 10);
    const absence = scheduled.filter(item => item.workDate.toISOString().slice(0, 10) < today && !attended.has(`${item.employeeId}:${item.workDate.toISOString().slice(0, 10)}`) && !leaves.some(leave => leave.employeeId === item.employeeId && leave.status === 'approved' && leave.startDate <= item.workDate && leave.endDate >= item.workDate));
    return { month, projects, departments, positions, employees: employees.map(item => ({ ...item, shiftPreferences: JSON.parse(item.shiftPreferences) })), shifts, schedules, leaves, payrolls,
      performances: performances.map(item => ({ ...item, scores: JSON.parse(item.scores) })), rules: rules.map(item => ({ ...item, indicators: JSON.parse(item.indicators) })),
      leaveTypes: await this.leaveService.listTypes(),
      holidays, monthLocks, leaveBalances: balanceRows, contracts, employeeChanges, attendanceRequests, attendanceAppeals,
      payrollConfig: payrollConfig ?? { id: 'default', pensionPersonal: 0.08, pensionCompany: 0.16, medicalPersonal: 0.02, medicalCompany: 0.09, unemploymentPersonal: 0.005, unemploymentCompany: 0.005, injuryCompany: 0.002, maternityCompany: 0.008, housingFundPersonal: 0.07, housingFundCompany: 0.07, socialBaseMin: 0, socialBaseMax: 0, taxThreshold: 5000 },
      lockedMonths: monthLocks.map(item => item.month),
      attendance, settings,
      summary: { activeEmployees: active.length, pendingLeaves: leaves.filter(item => item.status === 'pending').length, pendingPayrolls: payrolls.filter(item => item.status === 'draft').length,
        projectCount: filter.projectId ? projects.filter(item => item.id === filter.projectId).length : projects.length, departmentCount: new Set(active.map(item => item.departmentId).filter(Boolean)).size,
        male: active.filter(item => item.gender === 'male').length, female: active.filter(item => item.gender === 'female').length,
        averageScore: performances.length ? roundMoney(performances.reduce((sum, item) => sum + item.totalScore, 0) / performances.length) : 0,
        ratings: Object.fromEntries(['A', 'B', 'C', 'D'].map(rating => [rating, performances.filter(item => item.rating === rating).length])),
        normal: attendance.filter(item => item.status === 'normal').length, late: attendance.filter(item => item.status === 'late').length, absent: absence.length,
        leaveDays: scheduled.filter(item => leaves.some(leave => leave.employeeId === item.employeeId && leave.status === 'approved' && leave.startDate <= item.workDate && leave.endDate >= item.workDate)).length,
        scheduledHours: roundMoney(schedules.reduce((sum, item) => sum + item.expectedMinutes / 60, 0)),
        averageTenure: active.length ? roundMoney(active.reduce((sum, item) => sum + (item.hireDate ? Math.max(0, Date.now() - item.hireDate.getTime()) / 86400000 / 365 : 0), 0) / active.length) : 0,
        payrollTrend: payrollTrend.map(item => ({ month: item.month, total: item._sum.netSalary ?? 0 })) } };
  }

  /**
   * 考勤管理精简快照：只查询考勤分区渲染所需的数据（考勤日聚合、申请、申诉、部门与项目筛选项），
   * 其余字段返回空数组保持响应结构一致，显著减小响应体积与数据库查询量。
   */
  private async attendanceSnapshot(
    filter: Filter,
    scope: Prisma.HrmsEmployeeWhereInput,
    month: string,
    nowShanghai: string,
  ) {
    const range = dates(month);
    const employeeRows = await this.prisma.hrmsEmployee.findMany({
      where: scope,
      select: {
        id: true,
        userId: true,
        name: true,
        employeeNo: true,
        departmentId: true,
        isActive: true,
        projectId: true,
      },
    });
    const employeeIds = employeeRows.map((item) => item.id);
    const [projects, departments, schedules, leaves, attendanceRequests, attendanceAppeals, settings] = await Promise.all([
      this.prisma.hrmsProject.findMany({ select: { id: true, name: true, color: true }, orderBy: { name: 'asc' } }),
      this.prisma.hrmsDepartment.findMany({ orderBy: { sortOrder: 'asc' } }),
      employeeIds.length
        ? this.prisma.hrmsSchedule.findMany({
            where: { employeeId: { in: employeeIds }, workDate: { gte: range.start, lt: range.end }, status: { not: 'cancelled' } },
            select: { employeeId: true, workDate: true, expectedMinutes: true },
          })
        : Promise.resolve([]),
      employeeIds.length
        ? this.prisma.hrmsLeave.findMany({
            where: { status: 'approved', employeeId: { in: employeeIds }, startDate: { lt: range.end }, endDate: { gte: range.start } },
            select: { employeeId: true, startDate: true, endDate: true },
          })
        : Promise.resolve([]),
      employeeIds.length
        ? this.prisma.hrmsAttendanceRequest.findMany({
            where: { employeeId: { in: employeeIds } },
            orderBy: { createdAt: 'desc' },
            take: 200,
            include: { employee: { select: { id: true, name: true, employeeNo: true } } },
          })
        : Promise.resolve([]),
      employeeIds.length
        ? this.prisma.hrmsAttendanceAppeal.findMany({
            where: { employeeId: { in: employeeIds } },
            orderBy: { createdAt: 'desc' },
            take: 200,
            include: { employee: { select: { id: true, name: true, employeeNo: true } } },
          })
        : Promise.resolve([]),
      this.settings(),
    ]);
    const attendanceDays = await this.monthAttendanceDays(employeeRows, month);
    const employeeById = new Map(employeeRows.map((item) => [item.id, item]));
    const attendance = attendanceDays.map(({ seconds, effectiveSeconds, ...day }) => {
      const employee = employeeById.get(day.employeeId);
      return {
        ...day,
        employee: {
          name: employee?.name ?? '',
          employeeNo: employee?.employeeNo ?? '',
          departmentId: employee?.departmentId ?? null,
        },
      };
    });
    const scheduled = schedules.filter((item) => item.expectedMinutes > 0);
    const attended = new Set(
      attendanceDays
        .filter((item) => item.seconds >= 1800)
        .map((item) => `${item.employeeId}:${item.date}`),
    );
    const today = nowShanghai.slice(0, 10);
    const absence = scheduled.filter(
      (item) =>
        item.workDate.toISOString().slice(0, 10) < today &&
        !attended.has(`${item.employeeId}:${item.workDate.toISOString().slice(0, 10)}`) &&
        !leaves.some(
          (leave) =>
            leave.employeeId === item.employeeId &&
            leave.startDate <= item.workDate &&
            leave.endDate >= item.workDate,
        ),
    );
    const active = employeeRows.filter((item) => item.isActive);
    const summary = {
      activeEmployees: active.length,
      pendingLeaves: 0,
      pendingPayrolls: 0,
      projectCount: filter.projectId ? projects.filter((item) => item.id === filter.projectId).length : projects.length,
      departmentCount: new Set(active.map((item) => item.departmentId).filter(Boolean)).size,
      male: 0,
      female: 0,
      averageScore: 0,
      ratings: { A: 0, B: 0, C: 0, D: 0 },
      normal: attendance.filter((item) => item.status === 'normal').length,
      late: attendance.filter((item) => item.status === 'late').length,
      absent: absence.length,
      leaveDays: scheduled.filter((item) =>
        leaves.some(
          (leave) =>
            leave.employeeId === item.employeeId &&
            leave.startDate <= item.workDate &&
            leave.endDate >= item.workDate,
        ),
      ).length,
      scheduledHours: roundMoney(schedules.reduce((sum, item) => sum + item.expectedMinutes / 60, 0)),
      averageTenure: 0,
      payrollTrend: [],
    };
    return {
      month,
      projects,
      departments,
      positions: [],
      employees: [],
      shifts: [],
      schedules: [],
      leaves: [],
      leaveTypes: [],
      payrolls: [],
      performances: [],
      rules: [],
      holidays: [],
      monthLocks: [],
      leaveBalances: [],
      contracts: [],
      employeeChanges: [],
      attendanceRequests,
      attendanceAppeals,
      payrollConfig: null,
      lockedMonths: [],
      attendance,
      settings,
      summary,
    };
  }

  private async assertMonthUnlocked(month: string, tx: Tx | PrismaService = this.prisma) {
    const lock = await tx.hrmsAttendanceMonthLock.findUnique({ where: { month } });
    if (lock) throw new ConflictException(`${month} 已考勤月结锁定，请先解锁后再操作`);
  }

  async saveOrganization(kind: string, body: unknown, id?: string, user?: AuthenticatedUser) {
    const scope = await this.resolveScope(user);
    try {
      // 组织级数据维护需要全局权限；员工编辑限权限范围内，员工新增需要全局权限
      if (scope && kind !== 'employees') throw new ForbiddenException('组织数据需要全局 HRMS 管理权限');
      if (scope && kind === 'employees') {
        if (!id) throw new ForbiddenException('新增员工需要全局 HRMS 管理权限');
        this.assertEmployeeInScope(scope, id);
      }
      if (kind === 'projects') {
        const input = parseInput(schemas.projectSchema, body);
        const data = { ...input, startDate: input.startDate ? new Date(input.startDate) : null };
        // 项目保存与运营管理侧同步合并为一个事务：避免出现「HRMS 已保存、运营侧未同步」的中间态
        return await this.prisma.$transaction(async tx => {
          const project = id ? await tx.hrmsProject.update({ where: { id }, data }) : await tx.hrmsProject.create({ data });
          await this.syncServiceProject(project, tx);
          return project;
        });
      }
      if (kind === 'departments') {
        const data = parseInput(schemas.departmentSchema, body);
        if (data.managerId && !await this.prisma.hrmsEmployee.findUnique({ where: { id: data.managerId } })) throw new BadRequestException('负责人不存在');
        if (data.parentId) {
          if (id && data.parentId === id) throw new BadRequestException('上级部门不能是自己');
          let cursor: string | null = data.parentId;
          for (let depth = 0; cursor && depth < 50; depth += 1) {
            if (id && cursor === id) throw new BadRequestException('部门层级不能形成循环');
            const parent: { parentId: string | null } | null = await this.prisma.hrmsDepartment.findUnique({ where: { id: cursor }, select: { parentId: true } });
            if (!parent) throw new BadRequestException('上级部门不存在');
            cursor = parent.parentId;
          }
        }
        return id ? await this.prisma.hrmsDepartment.update({ where: { id }, data }) : await this.prisma.hrmsDepartment.create({ data });
      }
      if (kind === 'positions') {
        const data = parseInput(schemas.positionSchema, body);
        return id ? await this.prisma.hrmsPosition.update({ where: { id }, data }) : await this.prisma.hrmsPosition.create({ data });
      }
      if (kind === 'shifts') {
        const data = parseInput(schemas.shiftSchema, body);
        if (data.projectId && !await this.prisma.hrmsProject.findUnique({ where: { id: data.projectId } })) throw new BadRequestException('项目不存在');
        if (id && await this.prisma.hrmsSchedule.count({ where: { shiftTemplateId: id } })) throw new ConflictException('已使用的班次不可更改，请新增班次');
        return id ? await this.prisma.hrmsShiftTemplate.update({ where: { id }, data }) : await this.prisma.hrmsShiftTemplate.create({ data });
      }
      if (kind === 'employees') {
        // 员工档案与账号必须同成败：开账号失败不能留下没有账号的孤儿员工
        return await this.prisma.$transaction((tx) => this.saveEmployee(body, id, tx));
      }
      throw new BadRequestException('未知管理类型');
    } catch (error) { this.databaseError(error); }
  }
  // HRMS 项目 -> 运营管理-项目与合同 双向同步（保持两个板块项目信息一致）
  private async syncServiceProject(project: HrmsProject & { serviceProjectId?: string | null }, tx: Tx = this.prisma) {
    const statusMap: Record<string, string> = { active: 'active', paused: 'on_hold', completed: 'completed' };
    const coverage = {
      coverageStartTime: project.coverageStartTime ?? null,
      coverageEndTime: project.coverageEndTime ?? null,
      coverageDays: project.coverageDays || '1,2,3,4,5',
      coverageMode: project.coverageMode || 'custom',
      coverageRestDays: project.coverageRestDays ?? null,
    };
    const shared = {
      name: project.name,
      customerName: project.customer || project.name,
      status: statusMap[project.status] ?? 'active',
      startDate: project.startDate,
      description: project.description || null,
      ...coverage,
    };
    const existing = await tx.serviceProject.findFirst({ where: { hrmsProjectId: project.id } });
    if (existing) {
      await tx.serviceProject.update({ where: { id: existing.id }, data: shared });
      return;
    }
    if (project.serviceProjectId) {
      const linked = await tx.serviceProject.findUnique({ where: { id: project.serviceProjectId } });
      if (linked) {
        await tx.serviceProject.update({ where: { id: linked.id }, data: { ...shared, hrmsProjectId: project.id } });
        return;
      }
    }
    let code = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      code = `PRJ-${Date.now().toString(36).toUpperCase()}${randomInt(0, 1296).toString(36).toUpperCase().padStart(2, '0')}`;
      if (!await tx.serviceProject.findFirst({ where: { code } })) break;
    }
    await tx.serviceProject.create({ data: { ...shared, code, hrmsProjectId: project.id } });
  }
  private databaseError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') throw new ConflictException('工号、名称或登录账号已存在');
      if (error.code === 'P2003') throw new ConflictException('关联记录不存在或仍被使用');
      if (error.code === 'P2025') throw new NotFoundException('记录不存在');
    }
    throw error;
  }

  /**
   * 人员 ↔ 用户账号同步。
   *
   * 员工档案是人事侧的唯一事实来源：姓名、邮箱、在职状态都以此为准；
   * 账号不存在时按工号自动开通员工门户账号（仅首次需要密码，使用随机值，
   * 管理员可通过「重置密码」下发；也可后续接入短信/邮件通知）。
   */
  /** 多租户下用户名全局唯一：工号作为账号名若被其他租户占用，自动分配带序号的可用账号名 */
  private async allocateGlobalUsername(base: string, tx: Tx): Promise<string> {
    const candidate = String(base ?? '').trim();
    const taken = await runAsPlatform(() =>
      tx.user.findMany({
        where: { username: { startsWith: candidate.slice(0, 40) } },
        select: { username: true },
      }),
    );
    const check = buildUsernameSuggestions(candidate, taken.map((row) => row.username));
    return check.available ? candidate : check.suggestion;
  }

  private async ensureEmployeeAccount(employee: HrmsEmployee, tx: Tx): Promise<HrmsEmployee> {
    const username = (employee.employeeNo ?? '').trim();
    if (!username) return employee;

    const email = (employee.email ?? '').trim();
    let user = employee.userId
      ? await tx.user.findUnique({ where: { id: employee.userId } })
      : await tx.user.findFirst({ where: { username, ...tenantUserScope() } });

    if (!user) {
      await this.seatPolicy.assertCanCreateAccount();
      const accountUsername = await this.allocateGlobalUsername(username, tx);
      const role = await tx.role.upsert({
        where: { tenantId_name: { tenantId: currentTenantId(), name: 'hrms_employee' } },
        create: { name: 'hrms_employee', label: '员工门户', dataScope: 'self', isSystem: true },
        update: {},
      });
      // 邮箱被其他账号占用时回落到内部邮箱，避免唯一键冲突导致整个保存失败
      const duplicated = email
        ? await runAsPlatform(() => tx.user.findFirst({ where: { email }, select: { id: true } }))
        : null;
      user = await tx.user.create({
        data: {
          username: accountUsername,
          email: duplicated || !email ? `${employee.id}@hrms.local` : email,
          passwordHash: await argon2.hash(generateCompliantPassword()),
          passwordChangedAt: new Date(),
          mustChangePassword: true,
          firstName: employee.name,
          lastName: '',
          status: employee.isActive ? 'active' : 'inactive',
          roles: { create: { roleId: role.id } },
        },
      });
    } else {
      const existingUser = user;
      const duplicated = email
        ? await runAsPlatform(() =>
            tx.user.findFirst({ where: { email, id: { not: existingUser.id } }, select: { id: true } }),
          )
        : null;
      await tx.user.update({
        where: { id: existingUser.id },
        data: {
          firstName: employee.name,
          lastName: '',
          ...(email && !duplicated ? { email } : {}),
          status: employee.isActive ? 'active' : 'inactive',
        },
      });
    }

    if (employee.userId !== user.id) {
      return tx.hrmsEmployee.update({ where: { id: employee.id }, data: { userId: user.id } });
    }
    return employee;
  }

  /**
   * 反向同步：把系统用户补成人员档案。
   * 之前只能在人事里建人再开账号，用户管理里新建的账号在排班、考勤、绩效里选不到。
   */
  async syncEmployeesFromUsers() {
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        email: true,
        status: true,
      },
      orderBy: { username: 'asc' },
    });

    let created = 0;
    let linked = 0;
    let updated = 0;
    const failed: string[] = [];

    for (const user of users) {
      try {
        const result = await this.prisma.$transaction((tx) => ensureEmployeeProfile(tx, user));
        if (result.conflict) {
          failed.push(`${user.username}: 工号已被其他人员占用，请先调整工号`);
        } else if (result.created) {
          created += 1;
        } else if (result.linked) {
          linked += 1;
        } else {
          updated += 1;
        }
      } catch (error) {
        failed.push(`${user.username}: ${error instanceof Error ? error.message : '同步失败'}`);
      }
    }

    return { total: users.length, created, linked, updated, failed };
  }

  /** 批量补开/校正账号：给历史员工补账号，一次性对齐 */
  async syncEmployeeAccounts() {
    const employees = await this.prisma.hrmsEmployee.findMany({
      where: { employeeNo: { not: null } },
    });
    let linked = 0;
    const failed: string[] = [];
    for (const employee of employees) {
      try {
        const updated = await this.prisma.$transaction((tx) => this.ensureEmployeeAccount(employee, tx));
        if (updated.userId) linked += 1;
      } catch (error) {
        failed.push(`${employee.employeeNo ?? employee.name}: ${error instanceof Error ? error.message : '同步失败'}`);
      }
    }
    return { total: employees.length, linked, failed };
  }


    private async saveEmployee(body: unknown, id?: string, tx: Tx = this.prisma) {
    const input = parseInput(schemas.employeeSchema, body);
    const department = input.departmentId ? await tx.hrmsDepartment.findUnique({ where: { id: input.departmentId } }) : null;
    if (input.departmentId && !department) throw new BadRequestException('部门不存在');
    if (input.projectId && !await tx.hrmsProject.findUnique({ where: { id: input.projectId } })) throw new BadRequestException('项目不存在');
    if (input.positionId && !await tx.hrmsPosition.findUnique({ where: { id: input.positionId } })) throw new BadRequestException('岗位不存在');
    const current = id ? await tx.hrmsEmployee.findUnique({ where: { id } }) : null;
    if (id && !current) throw new NotFoundException('员工不存在');

    // 手动关联系统账号：校验账号存在且未绑定其他人员
    const requestedUserId = input.userId?.trim() || null;
    if (requestedUserId) {
      const account = await tx.user.findFirst({
        where: { id: requestedUserId, deletedAt: null },
        select: { id: true },
      });
      if (!account) throw new BadRequestException('关联的系统账号不存在');
      const bound = await tx.hrmsEmployee.findFirst({
        where: { userId: requestedUserId, ...(id ? { NOT: { id } } : {}) },
        select: { id: true, name: true },
      });
      if (bound) throw new BadRequestException(`该账号已关联人员「${bound.name}」，请先解除绑定`);
    }
    // 允许员工改派项目：历史排班保留（排班带着班次，报表按班次所属项目归集工时），
    // 之前「有排班就不能改项目」会让入职后再调整归属完全走不通。
    const numbers = !input.employeeNo && !current?.employeeNo ? await tx.hrmsEmployee.findMany({ select: { employeeNo: true } }) : [];
    const next = numbers.reduce((max, item) => Math.max(max, /^HR\d+$/.test(item.employeeNo ?? '') ? Number(item.employeeNo!.slice(2)) : 0), 0) + 1;
    const data = { ...input, userId: requestedUserId ?? current?.userId ?? null, employeeNo: input.employeeNo || current?.employeeNo || `HR${String(next).padStart(3, '0')}`, department: department?.name ?? null,
      projectId: input.projectId ?? null, departmentId: input.departmentId ?? null, positionId: input.positionId ?? null,
      hireDate: input.hireDate ? new Date(input.hireDate) : null, shiftPreferences: JSON.stringify(input.shiftPreferences) };
    const employee = id ? await tx.hrmsEmployee.update({ where: { id }, data }) : await tx.hrmsEmployee.create({ data });
    // 人员与用户账号保持同步：新增员工自动开通员工门户账号，改名/停用/邮箱变更同步到账号
    return this.ensureEmployeeAccount(employee, tx);
  }
  async deleteOrganization(kind: string, id: string, user?: AuthenticatedUser) {
    const scope = await this.resolveScope(user);
    try {
      if (kind === 'employees') {
        this.assertEmployeeInScope(scope, id);
        return await this.prisma.$transaction(async tx => {
          const employee = await tx.hrmsEmployee.update({ where: { id }, data: { isActive: false } });
          if (employee.userId) await tx.user.update({ where: { id: employee.userId }, data: { status: 'inactive' } });
          // 离职联动：删除今天及以后的排班（不再参与覆盖校验与缺勤统计），待审批请假自动拒绝
          const today = new Date(`${shanghaiDay(new Date())}T00:00:00Z`);
          await tx.hrmsSchedule.deleteMany({ where: { employeeId: id, workDate: { gte: today } } });
          await tx.hrmsLeave.updateMany({ where: { employeeId: id, status: 'pending' }, data: { status: 'rejected' } });
          return employee;
        });
      }
      // 组织级数据（项目/部门/岗位/班次）只允许全局权限维护
      if (scope && ['projects', 'departments', 'positions', 'shifts'].includes(kind)) throw new ForbiddenException('组织数据需要全局 HRMS 管理权限');
      if (kind === 'projects') return await this.prisma.$transaction(async tx => {
        if (await tx.hrmsEmployee.count({ where: { projectId: id } }) || await tx.hrmsPerformanceRule.count({ where: { projectId: id } })) throw new ConflictException('项目下有员工或绩效规则，不可删除');
        const shifts = await tx.hrmsShiftTemplate.findMany({ where: { projectId: id }, select: { id: true } });
        if (await tx.hrmsSchedule.count({ where: { shiftTemplateId: { in: shifts.map(item => item.id) } } })) throw new ConflictException('项目下有排班，不可删除');
        await tx.hrmsShiftTemplate.deleteMany({ where: { projectId: id } });
        const linked = await tx.serviceProject.findFirst({ where: { hrmsProjectId: id }, select: { id: true, _count: { select: { contracts: true } } } });
        if (linked?._count.contracts) throw new ConflictException('运营管理侧该项目已关联合同，请先在运营管理中处理合同');
        if (linked) await tx.serviceProject.delete({ where: { id: linked.id } });
        return tx.hrmsProject.delete({ where: { id } });
      });
      if (kind === 'departments') {
        const count = await this.prisma.hrmsEmployee.count({ where: { departmentId: id } });
        if (count) throw new ConflictException(`部门下仍有 ${count} 名员工，请先调整员工归属`);
        return await this.prisma.hrmsDepartment.delete({ where: { id } });
      }
      if (kind === 'positions') {
        const count = await this.prisma.hrmsEmployee.count({ where: { positionId: id } });
        if (count) throw new ConflictException(`岗位下仍有 ${count} 名员工，请先调整员工岗位`);
        return await this.prisma.hrmsPosition.delete({ where: { id } });
      }
      if (kind === 'shifts') {
        if (await this.prisma.hrmsSchedule.count({ where: { shiftTemplateId: id } })) throw new ConflictException('班次已被排班使用');
        return await this.prisma.hrmsShiftTemplate.delete({ where: { id } });
      }
      // 工资草稿：允许删除重算；已确认的工资是结算凭证，不可删除
      if (kind === 'payrolls') {
        const payroll = await this.prisma.hrmsPayroll.findUnique({ where: { id }, select: { employeeId: true } });
        if (payroll) this.assertEmployeeInScope(scope, payroll.employeeId);
        const result = await this.prisma.hrmsPayroll.deleteMany({ where: { id, status: 'draft' } });
        if (!result.count) throw new ConflictException('工资记录不存在或已确认，已确认的工资不可删除');
        return { id };
      }
      // 绩效评分：录入错误允许删除重录
      if (kind === 'performances') {
        const performance = await this.prisma.hrmsPerformance.findUnique({ where: { id }, select: { employeeId: true } });
        if (performance) this.assertEmployeeInScope(scope, performance.employeeId);
        return await this.prisma.hrmsPerformance.delete({ where: { id } });
      }
      throw new BadRequestException('未知管理类型');
    } catch (error) { this.databaseError(error); }
  }
  /** 批量清空某月工资草稿（可按项目范围），已确认的不动 */
  async clearPayrollDrafts(body: unknown) {
    const input = parseInput(z.object({ month: schemas.monthSchema, projectId: z.string().optional() }), body);
    const result = await this.prisma.hrmsPayroll.deleteMany({
      where: { month: input.month, status: 'draft', ...(input.projectId ? { employee: { projectId: input.projectId } } : {}) },
    });
    return { count: result.count };
  }
  /** 批量把员工归属到同一项目（人员-项目绑定的主入口） */
  async assignEmployeesProject(body: unknown, user?: AuthenticatedUser) {
    const input = parseInput(z.object({ employeeIds: z.array(z.string().min(1)).min(1), projectId: z.string().nullable() }), body);
    const scope = await this.resolveScope(user);
    if (scope) for (const employeeId of input.employeeIds) this.assertEmployeeInScope(scope, employeeId);
    if (input.projectId && !await this.prisma.hrmsProject.findUnique({ where: { id: input.projectId } })) throw new BadRequestException('项目不存在');
    const result = await this.prisma.hrmsEmployee.updateMany({ where: { id: { in: input.employeeIds } }, data: { projectId: input.projectId } });
    return { count: result.count };
  }
  /** 全部启用班次：项目/班次左右布局需要跨项目取数，不受页头项目筛选影响 */
  async allShifts() {
    return this.prisma.hrmsShiftTemplate.findMany({ where: { isActive: true }, orderBy: [{ projectId: 'asc' }, { startTime: 'asc' }] });
  }
  /** 每个项目的在职人数与班次数（左侧项目列表用，不随页头项目筛选变化） */
  async projectStats() {
    const [employees, shifts] = await Promise.all([
      this.prisma.hrmsEmployee.groupBy({ by: ['projectId'], where: { isActive: true }, _count: true }),
      this.prisma.hrmsShiftTemplate.groupBy({ by: ['projectId'], where: { isActive: true }, _count: true }),
    ]);
    const toMap = (rows: Array<{ projectId: string | null; _count: number }>) => Object.fromEntries(rows.filter(row => row.projectId).map(row => [row.projectId as string, row._count]));
    return { employees: toMap(employees), shifts: toMap(shifts) };
  }
  async resetPassword(id: string, body: unknown, user?: AuthenticatedUser) {
    this.assertEmployeeInScope(await this.resolveScope(user), id);
    const { password } = parseInput(z.object({ password: z.string().min(10).max(128) }), body);
    const employee = await this.prisma.hrmsEmployee.findFirst({ where: { id } });
    if (!employee?.employeeNo) throw new BadRequestException('请先设置工号');
    const employeeNo = employee.employeeNo;
    const policyError = validatePasswordPolicy(password, { username: employeeNo, email: employee.email });
    if (policyError) throw new BadRequestException(policyError);
    const hash = await argon2.hash(password);
    return this.prisma.$transaction(async tx => {
      if (employee.userId) {
        const roles = await tx.userRole.findMany({ where: { userId: employee.userId }, include: { role: true } });
        if (!roles.some(item => item.role.name === 'hrms_employee') || roles.some(item => item.role.name === 'admin')) throw new ConflictException('该档案绑定系统管理账号，请通过用户管理重置密码');
        const target = await tx.user.findUnique({ where: { id: employee.userId }, select: { passwordHash: true, passwordHistory: true } });
        await tx.user.update({ where: { id: employee.userId }, data: { passwordHash: hash, passwordHistory: nextPasswordHistory(target?.passwordHash, target?.passwordHistory), passwordChangedAt: new Date(), mustChangePassword: true } });
        await tx.refreshToken.deleteMany({ where: { userId: employee.userId } });
      } else {
        // 员工门户账号同样占用席位，必须与普通建号走同一准入判断
        await this.seatPolicy.assertCanCreateAccount();
        const role = await tx.role.upsert({ where: { tenantId_name: { tenantId: currentTenantId(), name: 'hrms_employee' } }, create: { name: 'hrms_employee', label: '员工门户', dataScope: 'self', isSystem: true }, update: {} });
        const accountUsername = await this.allocateGlobalUsername(employeeNo, tx);
        const user = await tx.user.create({ data: { username: accountUsername, email: `${employee.id}@hrms.local`, passwordHash: hash, passwordChangedAt: new Date(), mustChangePassword: true, firstName: employee.name, lastName: '', status: employee.isActive ? 'active' : 'inactive', roles: { create: { roleId: role.id } } } });
        await tx.hrmsEmployee.update({ where: { id }, data: { userId: user.id } });
      }
      return { success: true };
    });
  }
  /**
   * 请假统一入口：工作台申请、人事管理代申请都走 HrmsLeaveService，
   * 保证「类型快照 + 审批实例 + 班表同步」在两条入口上完全一致。
   */
  async saveLeave(body: unknown, ownId?: string, user?: AuthenticatedUser) {
    if (ownId) {
      if (!user) throw new BadRequestException('缺少申请人信息');
      const input = parseInput(z.object({ employeeId: z.string().optional() }), body ?? {});
      if (input.employeeId && input.employeeId !== ownId) throw new BadRequestException('只能为自己申请请假');
      return this.leaveService.apply(user, body);
    }
    const input = parseInput(z.object({ employeeId: z.string().min(1, '请选择员工') }), body ?? {});
    this.assertEmployeeInScope(await this.resolveScope(user), input.employeeId);
    return this.leaveService.applyForEmployee(input.employeeId, body, user as AuthenticatedUser);
  }
  /**
   * 人事管理的请假处理：
   * - body 带 status（approved / rejected）→ 直接审批，有审批单时同步审批中心
   * - 其他字段 → 视为修改待审批的请假（类型 / 区间 / 原因）
   */
  async approveLeave(id: string, body: unknown, _approverId: string, user?: AuthenticatedUser) {
    const scope = await this.resolveScope(user);
    if (scope) {
      const leave = await this.prisma.hrmsLeave.findUnique({ where: { id }, select: { employeeId: true } });
      if (leave) this.assertEmployeeInScope(scope, leave.employeeId);
    }
    const status = (body as { status?: string })?.status;
    if (status === 'approved' || status === 'rejected') {
      const result = await this.leaveService.decide(id, status, user as AuthenticatedUser);
      return result ?? { id, status };
    }
    return this.leaveService.update(id, body, user as AuthenticatedUser);
  }
  async deleteLeave(id: string) {
    return this.leaveService.remove(id);
  }
  private scheduleData(employee: HrmsEmployee, shift: HrmsShiftTemplate, date: string, dailyHours: number, isFixed: boolean, extra: { note?: string | null; status?: 'scheduled' | 'completed' | 'cancelled' } = {}) {
    const workDate = new Date(`${date}T00:00:00Z`);
    const startAt = new Date(`${date}T${shift.startTime}:00+08:00`);
    let endAt = new Date(`${date}T${shift.endTime}:00+08:00`);
    if (endAt <= startAt) endAt = new Date(endAt.getTime() + 86400000);
    return { employeeId: employee.id, userId: employee.userId, shiftTemplateId: shift.id, workDate, startAt, endAt, scheduledMinutes: shift.isRest ? 0 : Math.round(dailyHours * 60), expectedMinutes: shift.isRest ? 0 : Math.round(dailyHours * 60), isFixed, note: extra.note ?? undefined, status: extra.status ?? undefined };
  }
  async generateSchedule(body: unknown, user?: AuthenticatedUser) {
    // 整月自动生成是项目级操作：会重建所有员工排班，团队级权限只允许逐条调整（updateSchedules）
    if (await this.resolveScope(user)) throw new ForbiddenException('自动生成排班需要全局 HRMS 管理权限');
    const { projectId, month } = parseInput(z.object({ projectId: z.string().min(1), month: schemas.monthSchema }), body);
    return this.prisma.$transaction(async tx => {
      const project = await tx.hrmsProject.findUnique({ where: { id: projectId } });
      if (!project) throw new NotFoundException('项目不存在');
      const range = dates(month);
      const employees = await tx.hrmsEmployee.findMany({ where: { projectId, isActive: true }, orderBy: { employeeNo: 'asc' } });
      if (!employees.length) throw new BadRequestException('项目没有在职员工');
      // 项目专属班次优先；没有配置时回退到「公共班次」（projectId 为空，例如在考勤排班页维护的班次）。
      const projectShifts = await tx.hrmsShiftTemplate.findMany({ where: { projectId, isActive: true } });
      const shifts = projectShifts.length
        ? projectShifts
        : await tx.hrmsShiftTemplate.findMany({ where: { projectId: null, isActive: true } });
      if (!shifts.length) throw new BadRequestException('请先为该单位配置班次（项目班次或公共班次）');
      // 工作天数由覆盖模式推导：六休一=6 天、五休二=5 天，休息日不固定到星期，
      // 由排班在 7 天内轮休（每人每周休 1/2 天），保证每天都有在班人员；
      // 自定义模式仅在填写了覆盖服务时间时，未选中的星期作为固定休息日；
      // 全覆盖表示每天都要有服务，人员按项目休息规则轮休。
      const coverageDays = resolveCoverageDays(project);
      const coverageMode = project.coverageMode || 'custom';
      const hasCoverageWindow = Boolean(project.coverageStartTime && project.coverageEndTime);
      const pinnedRest = coverageMode === 'custom' && hasCoverageWindow && coverageDays.length > 0 && coverageDays.length < 7;
      const modeWorkDays = coverageWorkDays(project);
      const workDays = pinnedRest
        ? coverageDays.length
        : modeWorkDays ?? (project.restRule === '5work2rest' ? 5 : 6);
      const restWeekdays = pinnedRest
        ? ALL_WEEK_DAYS.filter((day) => !coverageDays.includes(day))
        : [];
      const current = await tx.hrmsSchedule.findMany({ where: { employeeId: { in: employees.map(item => item.id) }, workDate: { gte: range.start, lt: range.end } } });
      const fixed: Record<string, Record<number, string>> = {};
      for (const item of current.filter(item => item.isFixed)) {
        if (!item.shiftTemplateId) throw new BadRequestException('固定班次缺少班次模板');
        (fixed[item.employeeId] ??= {})[Math.floor((item.workDate.getTime() - range.start.getTime()) / 86400000)] = item.shiftTemplateId;
      }
      let result: ReturnType<typeof allocateMonth>;
      try { result = allocateMonth({ workers: employees.map(item => ({ id: item.id, offset: item.hireDate ? Math.max(0, Math.ceil((item.hireDate.getTime() - range.start.getTime()) / 86400000)) : 0, preferences: JSON.parse(item.shiftPreferences) })), shifts, days: range.days, workDays, dailyHours: project.dailyHours, budgetHours: project.budgetHours, minimum: project.minimumPerShift, noLateToEarly: project.noLateToEarly, fixed, restWeekdays, startWeekday: range.start.getUTCDay() }); }
      catch (error) { throw new BadRequestException((error as Error).message); }
      if (project.coverageStartTime && project.coverageEndTime) {
        const coverageDays = resolveCoverageDays(project);
        const violations: string[] = [];
        for (let day = 0; day < range.days; day += 1) {
          const date = `${month}-${String(day + 1).padStart(2, '0')}`;
          if (!coverageDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) continue;
          const dayShifts = employees
            .map((employee) => shifts.find((item) => item.id === result.grid[employee.id][day]))
            .filter((shift): shift is HrmsShiftTemplate => shift != null && !shift.isRest);
          if (!dayShifts.length || !dayCoverageSatisfied(dayShifts, { startTime: project.coverageStartTime, endTime: project.coverageEndTime })) violations.push(date);
        }
        if (violations.length) {
          // 六休一/五休二为轮休制，每天都要有服务，必须保证当天至少有人在班
          const rotateHint = coverageMode === 'rest1' || coverageMode === 'rest2'
            ? '（六休一/五休二为轮休制，人员不足会导致轮休当天无人值班，请增加人员或改用「自定义星期」）'
            : '';
          throw new BadRequestException(`${violations.slice(0, 8).join('、')}${violations.length > 8 ? ' 等' : ''}共 ${violations.length} 天的在班班次未完整覆盖服务时间 ${project.coverageStartTime}-${project.coverageEndTime}，请增加班次或人员后重试${rotateHint}`);
        }
      }
      for (const employee of employees) for (let day = 0; day < range.days; day++) {
        const shiftId = result.grid[employee.id][day];
        if (!shiftId) continue;
        const date = `${month}-${String(day + 1).padStart(2, '0')}`;
        const data = this.scheduleData(employee, shifts.find(item => item.id === shiftId)!, date, project.dailyHours, Boolean(fixed[employee.id]?.[day]));
        await tx.hrmsSchedule.upsert({ where: { employeeId_workDate: { employeeId: employee.id, workDate: data.workDate } }, create: data, update: data });
      }
      // 重新生成后清掉本月不应存在的排班（休息日、入职前、已移出项目），固定班次保留；
      // 否则调整覆盖模式后休息日仍会残留旧班次，导致重复计算工时。
      const validKeys = new Set<string>();
      for (const employee of employees) {
        for (let day = 0; day < range.days; day += 1) {
          if (result.grid[employee.id][day]) validKeys.add(`${employee.id}:${day}`);
        }
      }
      const existingRows = await tx.hrmsSchedule.findMany({
        where: { workDate: { gte: range.start, lt: range.end }, employee: { projectId } },
        select: { id: true, employeeId: true, workDate: true, isFixed: true },
      });
      const staleIds = existingRows
        .filter((row) => !row.isFixed)
        .filter((row) => !validKeys.has(`${row.employeeId}:${Math.round((row.workDate.getTime() - range.start.getTime()) / 86400000)}`))
        .map((row) => row.id);
      if (staleIds.length) await tx.hrmsSchedule.deleteMany({ where: { id: { in: staleIds } } });
      return { scheduledHours: result.assignedHours, removed: staleIds.length };
    }, { timeout: 60000 });
  }
  async updateSchedules(body: unknown, user?: AuthenticatedUser) {
    const { items } = parseInput(z.object({ items: z.array(z.object({ employeeId: z.string().min(1), date: schemas.dateSchema, shiftId: z.string().min(1), isFixed: z.boolean(), note: z.string().max(500).nullable().optional(), status: z.enum(['scheduled', 'completed', 'cancelled']).optional() })).min(1).max(3100) }), body);
    const scope = await this.resolveScope(user);
    if (scope) for (const item of items) this.assertEmployeeInScope(scope, item.employeeId);
    return this.prisma.$transaction(async tx => {
      const projectIds = new Set<string>();
      for (const item of items) {
        const employee = await tx.hrmsEmployee.findUnique({ where: { id: item.employeeId } });
        const shift = await tx.hrmsShiftTemplate.findUnique({ where: { id: item.shiftId } });
        if (!employee || !shift || !employee.projectId || (shift.projectId && shift.projectId !== employee.projectId)) throw new BadRequestException('员工和班次必须属于同一项目');
        if (employee.hireDate && new Date(item.date) < employee.hireDate) throw new BadRequestException('入职前不可排班');
        const project = await tx.hrmsProject.findUniqueOrThrow({ where: { id: employee.projectId } });
        projectIds.add(project.id);
        const data = this.scheduleData(employee, shift, item.date, project.dailyHours, item.isFixed, { note: item.note, status: item.status });
        await tx.hrmsSchedule.upsert({ where: { employeeId_workDate: { employeeId: employee.id, workDate: data.workDate } }, create: data, update: data });
      }
      // 覆盖服务时间校验：被修改日期的当天，项目在班班次并集必须覆盖服务窗口
      const affectedDates = Array.from(new Set(items.map((item) => item.date)));
      for (const date of affectedDates) {
        const workDate = new Date(`${date}T00:00:00Z`);
        const weekday = workDate.getUTCDay();
        for (const projectId of projectIds) {
          const project = await tx.hrmsProject.findUniqueOrThrow({ where: { id: projectId } });
          if (!project.coverageStartTime || !project.coverageEndTime) continue;
          if (!resolveCoverageDays(project).includes(weekday)) continue;
          const dayShifts = await tx.hrmsSchedule.findMany({
            where: { workDate, employee: { projectId }, shiftTemplate: { isRest: false } },
            include: { shiftTemplate: true },
          });
          const shifts = dayShifts.map((row) => row.shiftTemplate).filter((shift): shift is HrmsShiftTemplate => Boolean(shift));
          if (!shifts.length || !dayCoverageSatisfied(shifts, { startTime: project.coverageStartTime, endTime: project.coverageEndTime })) {
            throw new BadRequestException(`${date} 的在班班次未完整覆盖「${project.name}」服务时间 ${project.coverageStartTime}-${project.coverageEndTime}，请调整班次或增派人员`);
          }
        }
      }
      return { updated: items.length };
    }, { timeout: 60000 });
  }
  /**
   * 批量生成工资草稿：按统一工资公式完整计算（出勤/加班/奖金/社保/个税）。
   * 逐人独立事务，已确认的工资不覆盖；单人失败不影响其他人，失败原因汇总返回。
   */
  async generatePayroll(body: unknown, user?: AuthenticatedUser) {
    const input = parseInput(z.object({ month: schemas.monthSchema, projectId: z.string().optional() }), body);
    const scope = await this.resolveScope(user);
    await this.assertMonthUnlocked(input.month);
    const settings = await this.settings();
    const employees = await this.prisma.hrmsEmployee.findMany({
      where: { projectId: input.projectId, isActive: true, ...this.scopeEmployeeFilter(scope) },
      include: { position: true },
      orderBy: { employeeNo: 'asc' },
    });
    const failed: Array<{ employeeId: string; name: string; message: string }> = [];
    let count = 0;
    for (const employee of employees) {
      try {
        await this.prisma.$transaction(async tx => {
          const existing = await tx.hrmsPayroll.findUnique({ where: { employeeId_month: { employeeId: employee.id, month: input.month } } });
          if (existing?.status === 'confirmed' || existing?.status === 'paid') return;
          const values = await this.computePayrollValues(employee, input.month, tx, settings, existing?.deduction ?? 0);
          await tx.hrmsPayroll.upsert({ where: { employeeId_month: { employeeId: employee.id, month: input.month } }, create: { employeeId: employee.id, month: input.month, ...values }, update: values });
        });
        count += 1;
      } catch (error) {
        failed.push({ employeeId: employee.id, name: employee.name, message: (error as Error).message });
      }
    }
    return { count, failed };
  }
  async savePayroll(id: string, body: unknown, user?: AuthenticatedUser) {
    const scope = await this.resolveScope(user);
    const payroll = await this.prisma.hrmsPayroll.findUnique({ where: { id }, select: { employeeId: true, leaveDeduction: true, month: true } });
    if (payroll) { this.assertEmployeeInScope(scope, payroll.employeeId); await this.assertMonthUnlocked(payroll.month); }
    const data = parseInput(schemas.payrollSchema, body);
    // 请假扣款由请假规则自动核算，人工调整工资时保留，不参与表单覆盖
    const leaveDeduction = payroll?.leaveDeduction ?? 0;
    const result = await this.prisma.hrmsPayroll.updateMany({ where: { id, status: 'draft' }, data: { ...data, netSalary: netSalary({ ...data, leaveDeduction }) } });
    if (!result.count) throw new ConflictException('工资不存在或已确认');
    return { id };
  }
  async confirmPayroll(id: string, user?: AuthenticatedUser) {
    const scope = await this.resolveScope(user);
    const payroll = await this.prisma.hrmsPayroll.findUnique({ where: { id }, select: { employeeId: true, month: true } });
    if (payroll) { this.assertEmployeeInScope(scope, payroll.employeeId); await this.assertMonthUnlocked(payroll.month); }
    const result = await this.prisma.hrmsPayroll.updateMany({ where: { id, status: 'draft' }, data: { status: 'confirmed', confirmedAt: new Date() } });
    if (!result.count) throw new ConflictException('工资不存在或已确认');
    return { id };
  }
  async saveRule(body: unknown) {
    const input = parseInput(schemas.ruleSchema, body);
    if (!await this.prisma.hrmsProject.findUnique({ where: { id: input.projectId } })) throw new BadRequestException('项目不存在');
    if (await this.prisma.hrmsPerformance.count({ where: { month: input.month, employee: { projectId: input.projectId } } })) throw new ConflictException('该周期已有评分，不能修改规则');
    const data = { ...input, indicators: JSON.stringify(input.indicators) };
    return this.prisma.hrmsPerformanceRule.upsert({ where: { projectId_month: { projectId: input.projectId, month: input.month } }, create: data, update: data });
  }
  /** 按 id 编辑考核规则：项目/周期可改，但目标组合不能被其它规则占用 */
  async updateRule(id: string, body: unknown) {
    const existing = await this.prisma.hrmsPerformanceRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('考核规则不存在');
    const input = parseInput(schemas.ruleSchema, body);
    if (!await this.prisma.hrmsProject.findUnique({ where: { id: input.projectId } })) {
      throw new BadRequestException('项目不存在');
    }
    // 已有评分的周期不允许改规则：权重变化会让已出分的口径与总评不一致
    const scored = await this.prisma.hrmsPerformance.count({
      where: { month: existing.month, employee: { projectId: existing.projectId } },
    });
    if (scored) throw new ConflictException(`该周期已有 ${scored} 条评分，不能修改规则`);
    const conflict = await this.prisma.hrmsPerformanceRule.findFirst({
      where: { projectId: input.projectId, month: input.month, NOT: { id } },
      select: { id: true },
    });
    if (conflict) throw new ConflictException('该项目该周期已有考核规则，请直接编辑现有规则');
    return this.prisma.hrmsPerformanceRule.update({
      where: { id },
      data: { ...input, indicators: JSON.stringify(input.indicators) },
    });
  }

  /** 删除考核规则：已有评分的周期不允许删除，避免评分失去口径 */
  async deleteRule(id: string) {
    const rule = await this.prisma.hrmsPerformanceRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundException('考核规则不存在');
    const scored = await this.prisma.hrmsPerformance.count({
      where: { month: rule.month, employee: { projectId: rule.projectId } },
    });
    if (scored) throw new ConflictException(`该周期已有 ${scored} 条评分，不能删除规则`);
    await this.prisma.hrmsPerformanceRule.delete({ where: { id } });
    return { success: true, id };
  }

  private async upsertPerformance(employeeId: string, month: string, scores: Record<string, number>, tx: Tx = this.prisma) {
    const employee = await tx.hrmsEmployee.findUnique({ where: { id: employeeId } });
    if (!employee?.projectId) throw new BadRequestException('员工未分配项目');
    const rule = await tx.hrmsPerformanceRule.findUnique({ where: { projectId_month: { projectId: employee.projectId, month } } });
    if (!rule) throw new BadRequestException('请先配置该项目该周期的考核规则');
    const indicators: Array<{ key: string; weight: number }> = JSON.parse(rule.indicators);
    if (indicators.some(item => scores[item.key] === undefined) || Object.keys(scores).some(key => !indicators.some(item => item.key === key))) throw new BadRequestException('指标得分不完整或存在未知指标');
    const totalScore = roundMoney(indicators.reduce((sum, item) => sum + scores[item.key] * item.weight / 100, 0));
    const data = { employeeId, month, scores: JSON.stringify(scores), totalScore, rating: ratingFor(totalScore) };
    return tx.hrmsPerformance.upsert({ where: { employeeId_month: { employeeId, month } }, create: data, update: data });
  }
  async savePerformance(body: unknown, user?: AuthenticatedUser) {
    const { employeeId, month, scores } = parseInput(z.object({ employeeId: z.string().min(1), month: schemas.monthSchema, scores: z.record(z.number().min(0).max(100)) }), body);
    this.assertEmployeeInScope(await this.resolveScope(user), employeeId);
    return this.upsertPerformance(employeeId, month, scores);
  }
  /** 批量录入绩效：逐条独立保存，失败原因汇总返回（部分成功不整体回滚） */
  async savePerformances(body: unknown, user?: AuthenticatedUser) {
    const { items } = parseInput(z.object({
      items: z.array(z.object({ employeeId: z.string().min(1), month: schemas.monthSchema, scores: z.record(z.number().min(0).max(100)) })).min(1).max(500),
    }), body);
    const scope = await this.resolveScope(user);
    const failed: Array<{ employeeId: string; message: string }> = [];
    let saved = 0;
    for (const item of items) {
      try {
        this.assertEmployeeInScope(scope, item.employeeId);
        await this.upsertPerformance(item.employeeId, item.month, item.scores);
        saved += 1;
      } catch (error) {
        failed.push({ employeeId: item.employeeId, message: (error as Error).message });
      }
    }
    return { saved, failed };
  }
  /**
   * 批量工资核算：对「有规则 + 有绩效评分」的员工按统一公式核算并覆盖工资草稿。
   * body 支持按月份 + 项目/员工子集过滤；已确认工资不覆盖（记为失败）。
   */
  async settlePerformance(body: unknown, user?: AuthenticatedUser) {
    const input = parseInput(z.object({
      month: schemas.monthSchema,
      projectId: z.string().optional(),
      employeeIds: z.array(z.string().min(1)).min(1).max(500).optional(),
    }), body);
    const scope = await this.resolveScope(user);
    await this.assertMonthUnlocked(input.month);
    const settings = await this.settings();
    const employees = await this.prisma.hrmsEmployee.findMany({
      where: { isActive: true, projectId: input.projectId, ...(input.employeeIds ? { id: { in: input.employeeIds } } : {}), ...this.scopeEmployeeFilter(scope) },
      include: { position: true },
      orderBy: { employeeNo: 'asc' },
    });
    const failed: Array<{ employeeId: string; name: string; message: string }> = [];
    let settled = 0;
    for (const employee of employees) {
      try {
        await this.prisma.$transaction(async tx => {
          if (!employee.projectId || !employee.position) throw new BadRequestException('员工必须配置项目和岗位底薪');
          const [rule, performance] = await Promise.all([
            tx.hrmsPerformanceRule.findUnique({ where: { projectId_month: { projectId: employee.projectId, month: input.month } } }),
            tx.hrmsPerformance.findUnique({ where: { employeeId_month: { employeeId: employee.id, month: input.month } } }),
          ]);
          if (!rule || !performance) throw new BadRequestException('缺少考核规则或绩效评分');
          const existing = await tx.hrmsPayroll.findUnique({ where: { employeeId_month: { employeeId: employee.id, month: input.month } } });
          if (existing?.status === 'confirmed' || existing?.status === 'paid') throw new ConflictException('已确认或已发放的工资不可覆盖');
          const values = await this.computePayrollValues(employee, input.month, tx, settings, existing?.deduction ?? 0);
          await tx.hrmsPayroll.upsert({ where: { employeeId_month: { employeeId: employee.id, month: input.month } }, create: { employeeId: employee.id, month: input.month, ...values }, update: values });
        });
        settled += 1;
      } catch (error) {
        failed.push({ employeeId: employee.id, name: employee.name, message: (error as Error).message });
      }
    }
    return { settled, failed };
  }

  async employeeForUser(userId: string) {
    const employee = await this.prisma.hrmsEmployee.findFirst({ where: { userId, isActive: true } });
    if (!employee) throw new NotFoundException('当前账号没有在职员工档案');
    return employee;
  }
  async portal(userId: string, rawMonth: unknown) {
    const employee = await this.employeeForUser(userId);
    const month = parseInput(schemas.monthSchema, rawMonth);
    const { start, end } = dates(month);
    const [schedules, attendanceDays, payrolls, performances, leaves, settings] = await Promise.all([
      this.prisma.hrmsSchedule.findMany({ where: { employeeId: employee.id, workDate: { gte: start, lt: end } }, include: { shiftTemplate: true } }),
      // 门户考勤与后台考勤同源：统一考勤会话按自然日聚合（系统签到 + 门户打卡）
      this.monthAttendanceDays([employee], month),
      this.prisma.hrmsPayroll.findMany({ where: { employeeId: employee.id, month, status: 'confirmed' } }),
      this.prisma.hrmsPerformance.findMany({ where: { employeeId: employee.id, month } }),
      this.prisma.hrmsLeave.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' } }), this.settings(),
    ]);
    const attendance = attendanceDays.map(day => ({
      id: day.id, employeeId: day.employeeId, date: day.date, status: day.status, source: day.source,
      checkInAt: day.checkInAt, checkOutAt: day.checkOutAt, distance: day.distance, inRange: day.inRange,
    }));
    return { employee, schedules, attendance, payrolls, performances: performances.map(item => ({ ...item, scores: JSON.parse(item.scores) })), leaves, settings: { companyName: settings.companyName, graceMinutes: settings.graceMinutes, requireLocation: settings.requireLocation, requireClockImage: settings.requireClockImage !== false, radius: settings.radius } };
  }
  /** 门户打卡：统一走考勤服务（zod 校验在此完成），与系统签到共用同一会话模型 */
  async clock(userId: string, body: unknown) {
    // 截图是否必填由考勤设置 requireClockImage 决定；请求体允许省略 image
    const input = parseInput(z.object({ action: z.enum(['in', 'out']), image: z.string().max(500000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/).optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), accuracy: z.number().min(0).max(100000).optional() }), body);
    const payload = { image: input.image, latitude: input.latitude, longitude: input.longitude, accuracy: input.accuracy };
    return input.action === 'in' ? this.attendance.portalClockIn(userId, payload) : this.attendance.portalClockOut(userId, payload);
  }
  /** 打卡照片：按统一考勤会话 id 取上班/下班照片 */
  async screenshot(id: string, action: string, user?: AuthenticatedUser) {
    const session = await this.prisma.hrmsAttendanceSession.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('打卡记录不存在');
    if (session.employeeId) this.assertEmployeeInScope(await this.resolveScope(user), session.employeeId);
    return { image: action === 'out' ? session.checkOutImage : session.checkInImage };
  }
  async csv(kind: string, query: unknown, template = false, user?: AuthenticatedUser) {
    const snapshot = await this.snapshot(query, user);
    let rows: Record<string, unknown>[];
    if (kind === 'employees') rows = template ? [{ employeeNo: '', name: '', gender: 'unknown', phone: '', email: '', projectId: '', departmentId: '', positionId: '', hireDate: '', shiftPreferences: '' }] : snapshot.employees.map(item => ({ employeeNo: item.employeeNo, name: item.name, gender: item.gender, phone: item.phone, email: item.email, projectId: item.projectId, departmentId: item.departmentId, positionId: item.positionId, hireDate: item.hireDate?.toISOString().slice(0, 10), shiftPreferences: item.shiftPreferences.join('|') }));
    else if (kind === 'schedules') rows = snapshot.employees.filter(item => item.isActive).map(employee => {
      const row: Record<string, unknown> = { employeeNo: employee.employeeNo, name: employee.name };
      for (let day = 1; day <= dates(snapshot.month).days; day++) {
        const date = `${snapshot.month}-${String(day).padStart(2, '0')}`;
        row[date] = template ? '' : snapshot.schedules.find(item => item.employeeId === employee.id && item.workDate.toISOString().slice(0, 10) === date)?.shiftTemplate?.name ?? '';
      }
      return row;
    });
    else if (kind === 'payrolls') rows = snapshot.payrolls.map(({ employee, ...item }) => ({ employeeNo: employee.employeeNo, name: employee.name, ...item }));
    else if (kind === 'attendance') rows = snapshot.attendance.map(({ employee, ...item }) => ({ employeeNo: employee.employeeNo, name: employee.name, ...item }));
    else throw new BadRequestException('不支持的导出类型');
    // Escape spreadsheet formula prefixes while retaining proper CSV quoting.
    rows = rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' && /^[=+@\-\t\r]/.test(value) ? `'${value}` : value])));
    return '\uFEFF' + XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows));
  }
  /** 导出美观的 Excel 报表：中文表头、VI 主色表头、隔行底色、冻结首行与筛选、金额/日期格式 */
  async exportReport(kind: string, query: unknown, user?: AuthenticatedUser) {
    const snapshot = await this.snapshot(query, user);
    const workbook = new Workbook();
    workbook.creator = 'ServHub HRMS';
    workbook.created = new Date();
    const finish = async (sheet: ReturnType<Workbook['addWorksheet']>, widths: number[], moneyCols: number[] = [], totalRow?: number) => {
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.columns = widths.map((width) => ({ width }));
      const header = sheet.getRow(1);
      header.height = 26;
      header.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0085D0' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = { top: { style: 'thin', color: { argb: 'FF0085D0' } }, left: { style: 'thin', color: { argb: 'FFD9E2EC' } }, bottom: { style: 'thin', color: { argb: 'FF0085D0' } }, right: { style: 'thin', color: { argb: 'FFD9E2EC' } } };
      });
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        row.height = 22;
        const isTotal = totalRow !== undefined && rowNumber === totalRow;
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          cell.alignment = { vertical: 'middle', horizontal: moneyCols.includes(colNumber) ? 'right' : 'left' };
          cell.border = { top: { style: 'thin', color: { argb: 'FFE5EAF0' } }, left: { style: 'thin', color: { argb: 'FFE5EAF0' } }, bottom: { style: 'thin', color: { argb: 'FFE5EAF0' } }, right: { style: 'thin', color: { argb: 'FFE5EAF0' } } };
          if (isTotal) cell.font = { bold: true };
          else if (rowNumber % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F9FC' } };
          if (moneyCols.includes(colNumber) && typeof cell.value === 'number') cell.numFmt = '#,##0.00';
        });
      });
      const colCount = widths.length;
      if (kind === 'payrolls') {
        const last = sheet.rowCount;
        const totalRowData = new Array(colCount).fill('');
        totalRowData[0] = '合计';
        for (const col of moneyCols) {
          let sum = 0;
          sheet.getColumn(col).eachCell((cell, rowNumber) => { if (rowNumber > 1 && rowNumber !== last + 1 && typeof cell.value === 'number') sum += cell.value; });
          totalRowData[col - 1] = roundMoney(sum);
        }
        const total = sheet.addRow(totalRowData);
        total.height = 24;
        total.eachCell((cell, colNumber) => {
          cell.font = { bold: true };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF4FB' } };
          cell.border = { top: { style: 'thin', color: { argb: 'FFB9D9EE' } }, bottom: { style: 'thin', color: { argb: 'FFB9D9EE' } } };
          cell.alignment = { vertical: 'middle', horizontal: moneyCols.includes(colNumber) ? 'right' : 'left' };
          if (moneyCols.includes(colNumber) && typeof cell.value === 'number') cell.numFmt = '#,##0.00';
        });
      }
      sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colCount } };
    };
    if (kind === 'employees') {
      const sheet = workbook.addWorksheet('员工花名册', { views: [{ state: 'frozen', ySplit: 1 }] });
      sheet.addRow(['工号', '姓名', '性别', '手机号', '邮箱', '项目', '部门', '岗位', '入职日期', '人员类型', '在职状态']);
      const projectName = new Map(snapshot.projects.map((item) => [item.id, item.name]));
      const deptName = new Map(snapshot.departments.map((item) => [item.id, item.name]));
      const posName = new Map(snapshot.positions.map((item) => [item.id, item.name]));
      for (const item of snapshot.employees) {
        sheet.addRow([
          item.employeeNo ?? '', item.name, item.gender === 'male' ? '男' : item.gender === 'female' ? '女' : '未知', item.phone ?? '', item.email ?? '',
          projectName.get(item.projectId ?? '') ?? '', deptName.get(item.departmentId ?? '') ?? '', posName.get(item.positionId ?? '') ?? '',
          item.hireDate ? item.hireDate.toISOString().slice(0, 10) : '', item.employmentType === 'outsourced' ? '外包' : '内部', item.isActive ? '在职' : '离职',
        ]);
      }
      await finish(sheet, [14, 12, 8, 16, 24, 22, 16, 16, 14, 10, 10]);
      return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `员工花名册_${snapshot.month}.xlsx` };
    }
    if (kind === 'schedules') {
      const days = dates(snapshot.month).days;
      const sheet = workbook.addWorksheet('排班明细');
      const header = ['工号', '姓名', ...Array.from({ length: days }, (_, index) => `${String(index + 1).padStart(2, '0')}日`)];
      sheet.addRow(header);
      for (const employee of snapshot.employees.filter((item) => item.isActive)) {
        const cells: Array<string> = [employee.employeeNo ?? '', employee.name];
        for (let day = 1; day <= days; day += 1) {
          const date = `${snapshot.month}-${String(day).padStart(2, '0')}`;
          const schedule = snapshot.schedules.find((item) => item.employeeId === employee.id && item.workDate.toISOString().slice(0, 10) === date);
          cells.push(schedule?.shiftTemplate?.name ?? '');
        }
        sheet.addRow(cells);
      }
      await finish(sheet, [12, 10, ...Array.from({ length: days }, () => 7)]);
      return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `排班明细_${snapshot.month}.xlsx` };
    }
    if (kind === 'payrolls') {
      const sheet = workbook.addWorksheet('工资表');
      sheet.addRow(['月份', '工号', '姓名', '基本工资', '加班费', '绩效奖金', '应发合计', '请假扣款', '其他扣款', '养老(个人)', '医疗(个人)', '失业(个人)', '公积金(个人)', '社保公积金合计', '个税', '实发工资', '状态']);
      for (const item of snapshot.payrolls) {
        sheet.addRow([
          item.month, item.employee?.employeeNo ?? '', item.employee?.name ?? '', roundMoney(item.baseSalary), roundMoney(item.overtime), roundMoney(item.bonus), roundMoney(item.grossSalary ?? item.baseSalary + item.overtime + item.bonus),
          roundMoney(item.leaveDeduction ?? 0), roundMoney(item.deduction), roundMoney(item.pensionPersonal ?? 0), roundMoney(item.medicalPersonal ?? 0), roundMoney(item.unemploymentPersonal ?? 0), roundMoney(item.housingFundPersonal ?? 0),
          roundMoney(item.insurance), roundMoney(item.tax), roundMoney(item.netSalary),
          item.status === 'paid' ? '已发放' : item.status === 'confirmed' ? '已确认' : '草稿',
        ]);
      }
      await finish(sheet, [10, 12, 10, 12, 10, 10, 12, 10, 10, 11, 11, 11, 12, 14, 10, 12, 10], [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
      return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `工资表_${snapshot.month}.xlsx` };
    }
    if (kind === 'attendance') {
      const sheet = workbook.addWorksheet('考勤明细');
      sheet.addRow(['日期', '工号', '姓名', '上班时间', '下班时间', '考勤状态', '打卡方式', '是否在范围', '距离(米)']);
      for (const item of snapshot.attendance) {
        sheet.addRow([
          item.date, item.employee?.employeeNo ?? '', item.employee?.name ?? '',
          item.checkInAt ? new Date(item.checkInAt).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '',
          item.checkOutAt ? new Date(item.checkOutAt).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '',
          item.status === 'normal' ? '正常' : item.status === 'late' ? '迟到' : item.status === 'off_schedule' ? '非排班日' : item.status,
          item.source === 'portal' ? '门户打卡' : '系统签到', item.inRange ? '是' : '否', item.distance == null ? '' : Math.round(item.distance),
        ]);
      }
      await finish(sheet, [12, 12, 10, 12, 12, 12, 12, 12, 10], [9]);
      return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: `考勤明细_${snapshot.month}.xlsx` };
    }
    throw new BadRequestException('不支持的导出类型');
  }

  async importCsv(kind: string, buffer: Buffer, query: unknown, user?: AuthenticatedUser) {
    // 批量导入绕过了单条保存的权限检查，团队级权限不允许导入
    if (await this.resolveScope(user)) throw new ForbiddenException('批量导入需要全局 HRMS 管理权限');
    if (buffer.length > 2000000) throw new BadRequestException('CSV 不得超过 2MB');
    const workbook = XLSX.read(buffer.toString('utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: true });
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(workbook.Sheets[workbook.SheetNames[0]], { defval: '' });
    if (!rows.length || rows.length > 1000) throw new BadRequestException('请导入 1-1000 行');
    const filter = parseInput(schemas.filterSchema, query);
    const errors: string[] = [];
    let imported = 0;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      try {
        if (kind === 'employees') {
          // 工号已存在时按更新处理：否则重复导入同一份员工表会全部报“工号重复”，无法批量维护。
          const employeeNo = row.employeeNo?.trim();
          const existing = employeeNo ? await this.prisma.hrmsEmployee.findFirst({ where: { employeeNo }, select: { id: true } }) : null;
          await this.prisma.$transaction(tx => this.saveEmployee({ ...row, employeeNo: row.employeeNo || undefined, projectId: row.projectId || filter.projectId || null, departmentId: row.departmentId || null, positionId: row.positionId || null, hireDate: row.hireDate || null, gender: row.gender || 'unknown', shiftPreferences: row.shiftPreferences ? row.shiftPreferences.split('|') : [] }, existing?.id, tx));
        }
        else if (kind === 'schedules') {
          const employee = await this.prisma.hrmsEmployee.findFirst({ where: { employeeNo: row.employeeNo } });
          if (!employee || (filter.projectId && employee.projectId !== filter.projectId)) throw new BadRequestException('工号不存在或不属于当前项目');
          const shifts = await this.prisma.hrmsShiftTemplate.findMany({ where: { projectId: employee.projectId, isActive: true } });
          const items = Object.entries(row).filter(([key, value]) => key.startsWith(`${filter.month}-`) && value).map(([date, value]) => {
            const shift = shifts.find(item => item.name === value);
            if (!shift) throw new BadRequestException(`未知班次 ${value}`);
            return { employeeId: employee.id, date, shiftId: shift.id, isFixed: false };
          });
          if (!items.length) throw new BadRequestException('没有选中月份的排班数据');
          await this.updateSchedules({ items });
        } else throw new BadRequestException('不支持的导入类型');
        imported++;
      } catch (error) { errors.push(`第 ${index + 2} 行：${error instanceof Prisma.PrismaClientKnownRequestError ? '工号重复或关联记录无效' : (error as Error).message}`); }
    }
    return { imported, errors };
  }
}
