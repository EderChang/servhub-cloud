import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, HrmsEmployee, HrmsProject, HrmsShiftTemplate } from '@prisma/client';
import { z } from 'zod';
import * as argon2 from 'argon2';
import * as XLSX from 'xlsx';
import { PrismaService } from '../../prisma/prisma.service';
import * as schemas from './hrms-management.schemas';
import { ALL_WEEK_DAYS, allocateMonth, coverageWorkDays, dayCoverageSatisfied, distanceMeters, netSalary, parseCoverageDays, resolveCoverageDays, ratingFor, roundMoney } from './hrms-management.domain';

const employeeInclude = { project: true, organization: true, position: true } as const;
const defaultSettings = { companyName: '公司', workTime: '09:00-18:00', graceMinutes: 10, lateThreshold: 30, latitude: 0, longitude: 0, radius: 200, requireLocation: false, insuranceRate: 0.105, taxRate: 0, taxAllowance: 5000 };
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
function employeeWhere(filter: Filter): Prisma.HrmsEmployeeWhereInput {
  return { projectId: filter.projectId, departmentId: filter.departmentId,
    isActive: filter.status === 'active' ? true : filter.status === 'inactive' ? false : undefined,
    OR: filter.search ? [{ name: { contains: filter.search } }, { employeeNo: { contains: filter.search } }] : undefined };
}

@Injectable()
export class HrmsManagementService {
  constructor(private readonly prisma: PrismaService) {}

  async settings() {
    const row = await this.prisma.setting.findUnique({ where: { key: 'hrms.management.settings' } });
    return row ? { ...defaultSettings, ...JSON.parse(row.value) } as typeof defaultSettings : defaultSettings;
  }
  async saveSettings(body: unknown) {
    const data = parseInput(schemas.settingSchema, body);
    await this.prisma.setting.upsert({ where: { key: 'hrms.management.settings' }, create: { key: 'hrms.management.settings', value: JSON.stringify(data), type: 'json' }, update: { value: JSON.stringify(data) } });
    return data;
  }
  async snapshot(query: unknown) {
    const filter = parseInput(schemas.filterSchema, query);
    const nowShanghai = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
    const month = filter.month ?? nowShanghai.slice(0, 7);
    const range = dates(month);
    const scope = employeeWhere({ ...filter, status: undefined });
    const [projects, departments, positions, employees, shifts, schedules, leaves, payrolls, performances, rules, attendance, settings, payrollTrend] = await Promise.all([
      this.prisma.hrmsProject.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.hrmsDepartment.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.hrmsPosition.findMany({ orderBy: { level: 'asc' } }),
      this.prisma.hrmsEmployee.findMany({ where: scope, include: employeeInclude, orderBy: { employeeNo: 'asc' } }),
      this.prisma.hrmsShiftTemplate.findMany({ where: { isActive: true, ...(filter.projectId ? { OR: [{ projectId: filter.projectId }, { projectId: null }] } : {}) }, orderBy: { startTime: 'asc' } }),
      this.prisma.hrmsSchedule.findMany({ where: { employee: scope, workDate: { gte: range.start, lt: range.end } }, include: { shiftTemplate: true, employee: { select: { name: true, employeeNo: true } } }, orderBy: { workDate: 'asc' } }),
      this.prisma.hrmsLeave.findMany({ where: { employee: scope, startDate: { lt: range.end }, endDate: { gte: range.start } }, include: { employee: { select: { name: true, employeeNo: true } } }, orderBy: { createdAt: 'desc' } }),
      this.prisma.hrmsPayroll.findMany({ where: { month, employee: scope }, include: { employee: { select: { name: true, employeeNo: true } } } }),
      this.prisma.hrmsPerformance.findMany({ where: { month, employee: scope }, include: { employee: { select: { name: true, employeeNo: true } } } }),
      this.prisma.hrmsPerformanceRule.findMany({ where: { month, projectId: filter.projectId } }),
      this.prisma.hrmsDailyAttendance.findMany({ where: { employee: scope, date: { startsWith: month } }, include: { employee: { select: { name: true, employeeNo: true, departmentId: true } } }, orderBy: { date: 'desc' } }),
      this.settings(),
      this.prisma.hrmsPayroll.groupBy({ by: ['month'], where: { employee: scope }, _sum: { netSalary: true }, orderBy: { month: 'asc' } }),
    ]);
    const active = employees.filter(item => item.isActive);
    const scheduled = schedules.filter(item => item.expectedMinutes > 0);
    const attended = new Set(attendance.map(item => `${item.employeeId}:${item.date}`));
    // 系统签到（页眉考勤）同样视为出勤，避免内部员工在人事考勤里被统计成缺勤。
    const employeeByUser = new Map(employees.filter(item => item.userId).map(item => [item.userId as string, item.id]));
    if (employeeByUser.size) {
      const sessions = await this.prisma.hrmsAttendanceSession.findMany({
        where: { userId: { in: Array.from(employeeByUser.keys()) }, checkInAt: { gte: range.start, lt: range.end } },
        select: { userId: true, checkInAt: true, checkOutAt: true, durationSeconds: true },
      });
      for (const session of sessions) {
        const seconds = session.checkOutAt ? session.durationSeconds : Math.floor((Date.now() - session.checkInAt.getTime()) / 1000);
        if (seconds < 1800) continue;
        const employeeId = employeeByUser.get(session.userId);
        if (!employeeId) continue;
        attended.add(`${employeeId}:${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(session.checkInAt)}`);
      }
    }
    const today = nowShanghai.slice(0, 10);
    const absence = scheduled.filter(item => item.workDate.toISOString().slice(0, 10) < today && !attended.has(`${item.employeeId}:${item.workDate.toISOString().slice(0, 10)}`) && !leaves.some(leave => leave.employeeId === item.employeeId && leave.status === 'approved' && leave.startDate <= item.workDate && leave.endDate >= item.workDate));
    return { month, projects, departments, positions, employees: employees.map(item => ({ ...item, shiftPreferences: JSON.parse(item.shiftPreferences) })), shifts, schedules, leaves, payrolls,
      performances: performances.map(item => ({ ...item, scores: JSON.parse(item.scores) })), rules: rules.map(item => ({ ...item, indicators: JSON.parse(item.indicators) })),
      attendance: attendance.map(({ checkInImage, checkOutImage, ...item }) => ({ ...item, hasCheckInImage: Boolean(checkInImage), hasCheckOutImage: Boolean(checkOutImage) })), settings,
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

  async saveOrganization(kind: string, body: unknown, id?: string) {
    try {
      if (kind === 'projects') {
        const input = parseInput(schemas.projectSchema, body);
        const data = { ...input, startDate: input.startDate ? new Date(input.startDate) : null };
        const project = id ? await this.prisma.hrmsProject.update({ where: { id }, data }) : await this.prisma.hrmsProject.create({ data });
        await this.syncServiceProject(project);
        return project;
      }
      if (kind === 'departments') {
        const data = parseInput(schemas.departmentSchema, body);
        if (data.managerId && !await this.prisma.hrmsEmployee.findUnique({ where: { id: data.managerId } })) throw new BadRequestException('负责人不存在');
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
      if (kind === 'employees') return await this.saveEmployee(body, id);
      throw new BadRequestException('未知管理类型');
    } catch (error) { this.databaseError(error); }
  }
  // HRMS 项目 -> 运营管理-项目与合同 双向同步（保持两个板块项目信息一致）
  private async syncServiceProject(project: HrmsProject & { serviceProjectId?: string | null }) {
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
    const existing = await this.prisma.serviceProject.findFirst({ where: { hrmsProjectId: project.id } });
    if (existing) {
      await this.prisma.serviceProject.update({ where: { id: existing.id }, data: shared });
      return;
    }
    if (project.serviceProjectId) {
      const linked = await this.prisma.serviceProject.findUnique({ where: { id: project.serviceProjectId } });
      if (linked) {
        await this.prisma.serviceProject.update({ where: { id: linked.id }, data: { ...shared, hrmsProjectId: project.id } });
        return;
      }
    }
    let code = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      code = `PRJ-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0')}`;
      if (!await this.prisma.serviceProject.findUnique({ where: { code } })) break;
    }
    await this.prisma.serviceProject.create({ data: { ...shared, code, hrmsProjectId: project.id } });
  }
  private databaseError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') throw new ConflictException('工号、名称或登录账号已存在');
      if (error.code === 'P2003') throw new ConflictException('关联记录不存在或仍被使用');
      if (error.code === 'P2025') throw new NotFoundException('记录不存在');
    }
    throw error;
  }
  private async saveEmployee(body: unknown, id?: string, tx: Tx = this.prisma) {
    const input = parseInput(schemas.employeeSchema, body);
    const department = input.departmentId ? await tx.hrmsDepartment.findUnique({ where: { id: input.departmentId } }) : null;
    if (input.departmentId && !department) throw new BadRequestException('部门不存在');
    if (input.projectId && !await tx.hrmsProject.findUnique({ where: { id: input.projectId } })) throw new BadRequestException('项目不存在');
    if (input.positionId && !await tx.hrmsPosition.findUnique({ where: { id: input.positionId } })) throw new BadRequestException('岗位不存在');
    const current = id ? await tx.hrmsEmployee.findUnique({ where: { id } }) : null;
    if (id && !current) throw new NotFoundException('员工不存在');
    // 允许员工改派项目：历史排班保留（排班带着班次，报表按班次所属项目归集工时），
    // 之前「有排班就不能改项目」会让入职后再调整归属完全走不通。
    const numbers = !input.employeeNo && !current?.employeeNo ? await tx.hrmsEmployee.findMany({ select: { employeeNo: true } }) : [];
    const next = numbers.reduce((max, item) => Math.max(max, /^HR\d+$/.test(item.employeeNo ?? '') ? Number(item.employeeNo!.slice(2)) : 0), 0) + 1;
    const data = { ...input, employeeNo: input.employeeNo || current?.employeeNo || `HR${String(next).padStart(3, '0')}`, department: department?.name ?? null,
      projectId: input.projectId ?? null, departmentId: input.departmentId ?? null, positionId: input.positionId ?? null,
      hireDate: input.hireDate ? new Date(input.hireDate) : null, shiftPreferences: JSON.stringify(input.shiftPreferences) };
    const employee = id ? await tx.hrmsEmployee.update({ where: { id }, data }) : await tx.hrmsEmployee.create({ data });
    if (employee.userId && current?.isActive !== employee.isActive) await tx.user.update({ where: { id: employee.userId }, data: { status: employee.isActive ? 'active' : 'inactive' } });
    return employee;
  }
  async deleteOrganization(kind: string, id: string) {
    try {
      if (kind === 'employees') {
        return await this.prisma.$transaction(async tx => {
          const employee = await tx.hrmsEmployee.update({ where: { id }, data: { isActive: false } });
          if (employee.userId) await tx.user.update({ where: { id: employee.userId }, data: { status: 'inactive' } });
          return employee;
        });
      }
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
      if (kind === 'departments') return await this.prisma.hrmsDepartment.delete({ where: { id } });
      if (kind === 'positions') return await this.prisma.hrmsPosition.delete({ where: { id } });
      if (kind === 'shifts') {
        if (await this.prisma.hrmsSchedule.count({ where: { shiftTemplateId: id } })) throw new ConflictException('班次已被排班使用');
        return await this.prisma.hrmsShiftTemplate.delete({ where: { id } });
      }
      // 工资草稿：允许删除重算；已确认的工资是结算凭证，不可删除
      if (kind === 'payrolls') {
        const result = await this.prisma.hrmsPayroll.deleteMany({ where: { id, status: 'draft' } });
        if (!result.count) throw new ConflictException('工资记录不存在或已确认，已确认的工资不可删除');
        return { id };
      }
      // 绩效评分：录入错误允许删除重录
      if (kind === 'performances') return await this.prisma.hrmsPerformance.delete({ where: { id } });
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
  async assignEmployeesProject(body: unknown) {
    const input = parseInput(z.object({ employeeIds: z.array(z.string().min(1)).min(1), projectId: z.string().nullable() }), body);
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
  async resetPassword(id: string, body: unknown) {
    const { password } = parseInput(z.object({ password: z.string().min(10).max(128) }), body);
    const hash = await argon2.hash(password);
    return this.prisma.$transaction(async tx => {
      const employee = await tx.hrmsEmployee.findUnique({ where: { id } });
      if (!employee?.employeeNo) throw new BadRequestException('请先设置工号');
      if (employee.userId) {
        const roles = await tx.userRole.findMany({ where: { userId: employee.userId }, include: { role: true } });
        if (!roles.some(item => item.role.name === 'hrms_employee') || roles.some(item => item.role.name === 'admin')) throw new ConflictException('该档案绑定系统管理账号，请通过用户管理重置密码');
        await tx.user.update({ where: { id: employee.userId }, data: { passwordHash: hash } });
        await tx.refreshToken.deleteMany({ where: { userId: employee.userId } });
      } else {
        const role = await tx.role.upsert({ where: { name: 'hrms_employee' }, create: { name: 'hrms_employee', label: '员工门户', dataScope: 'self', isSystem: true }, update: {} });
        const user = await tx.user.create({ data: { username: employee.employeeNo, email: `${employee.id}@hrms.local`, passwordHash: hash, firstName: employee.name, lastName: '', status: employee.isActive ? 'active' : 'inactive', roles: { create: { roleId: role.id } } } });
        await tx.hrmsEmployee.update({ where: { id }, data: { userId: user.id } });
      }
      return { success: true };
    });
  }
  async saveLeave(body: unknown, ownId?: string) {
    const data = parseInput(schemas.leaveSchema, body);
    if (ownId && data.employeeId !== ownId) throw new BadRequestException('只能为自己申请请假');
    if (!await this.prisma.hrmsEmployee.findFirst({ where: { id: data.employeeId, isActive: true } })) throw new BadRequestException('员工不存在或已离职');
    return this.prisma.hrmsLeave.create({ data: { ...data, startDate: new Date(data.startDate), endDate: new Date(data.endDate) } });
  }
  async approveLeave(id: string, body: unknown, approverId: string) {
    const { status } = parseInput(z.object({ status: z.enum(['approved', 'rejected']) }), body);
    const result = await this.prisma.hrmsLeave.updateMany({ where: { id, status: 'pending' }, data: { status, approverId, approvedAt: new Date() } });
    if (!result.count) throw new ConflictException('请假不存在或已审批');
    return { id, status };
  }
  async deleteLeave(id: string) {
    const result = await this.prisma.hrmsLeave.deleteMany({ where: { id, status: { not: 'approved' } } });
    if (!result.count) throw new ConflictException('已通过的请假不可删除');
    return { id };
  }
  private scheduleData(employee: HrmsEmployee, shift: HrmsShiftTemplate, date: string, dailyHours: number, isFixed: boolean, extra: { note?: string | null; status?: 'scheduled' | 'completed' | 'cancelled' } = {}) {
    const workDate = new Date(`${date}T00:00:00Z`);
    const startAt = new Date(`${date}T${shift.startTime}:00+08:00`);
    let endAt = new Date(`${date}T${shift.endTime}:00+08:00`);
    if (endAt <= startAt) endAt = new Date(endAt.getTime() + 86400000);
    return { employeeId: employee.id, userId: employee.userId, shiftTemplateId: shift.id, workDate, startAt, endAt, scheduledMinutes: shift.isRest ? 0 : Math.round((endAt.getTime() - startAt.getTime()) / 60000), expectedMinutes: shift.isRest ? 0 : Math.round(dailyHours * 60), isFixed, note: extra.note ?? undefined, status: extra.status ?? undefined };
  }
  async generateSchedule(body: unknown) {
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
  async updateSchedules(body: unknown) {
    const { items } = parseInput(z.object({ items: z.array(z.object({ employeeId: z.string().min(1), date: schemas.dateSchema, shiftId: z.string().min(1), isFixed: z.boolean(), note: z.string().max(500).nullable().optional(), status: z.enum(['scheduled', 'completed', 'cancelled']).optional() })).min(1).max(3100) }), body);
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
  async generatePayroll(body: unknown) {
    const input = parseInput(z.object({ month: schemas.monthSchema, projectId: z.string().optional() }), body);
    return this.prisma.$transaction(async tx => {
      const employees = await tx.hrmsEmployee.findMany({ where: { projectId: input.projectId, isActive: true }, include: { position: true } });
      for (const employee of employees) {
        const baseSalary = employee.position?.baseSalary ?? 0;
        await tx.hrmsPayroll.upsert({ where: { employeeId_month: { employeeId: employee.id, month: input.month } }, create: { employeeId: employee.id, month: input.month, baseSalary, netSalary: baseSalary }, update: {} });
      }
      return { count: employees.length };
    });
  }
  async savePayroll(id: string, body: unknown) {
    const data = parseInput(schemas.payrollSchema, body);
    const result = await this.prisma.hrmsPayroll.updateMany({ where: { id, status: 'draft' }, data: { ...data, netSalary: netSalary(data) } });
    if (!result.count) throw new ConflictException('工资不存在或已确认');
    return { id };
  }
  async confirmPayroll(id: string) {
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
  async savePerformance(body: unknown) {
    const { employeeId, month, scores } = parseInput(z.object({ employeeId: z.string().min(1), month: schemas.monthSchema, scores: z.record(z.number().min(0).max(100)) }), body);
    const employee = await this.prisma.hrmsEmployee.findUnique({ where: { id: employeeId } });
    if (!employee?.projectId) throw new BadRequestException('员工未分配项目');
    const rule = await this.prisma.hrmsPerformanceRule.findUnique({ where: { projectId_month: { projectId: employee.projectId, month } } });
    if (!rule) throw new BadRequestException('请先配置该项目该周期的考核规则');
    const indicators: Array<{ key: string; weight: number }> = JSON.parse(rule.indicators);
    if (indicators.some(item => scores[item.key] === undefined) || Object.keys(scores).some(key => !indicators.some(item => item.key === key))) throw new BadRequestException('指标得分不完整或存在未知指标');
    const totalScore = roundMoney(indicators.reduce((sum, item) => sum + scores[item.key] * item.weight / 100, 0));
    const data = { employeeId, month, scores: JSON.stringify(scores), totalScore, rating: ratingFor(totalScore) };
    return this.prisma.hrmsPerformance.upsert({ where: { employeeId_month: { employeeId, month } }, create: data, update: data });
  }
  async settlePerformance(body: unknown) {
    const { employeeId, month } = parseInput(z.object({ employeeId: z.string().min(1), month: schemas.monthSchema }), body);
    const settings = await this.settings();
    return this.prisma.$transaction(async tx => {
      const employee = await tx.hrmsEmployee.findUnique({ where: { id: employeeId }, include: { position: true } });
      if (!employee?.projectId || !employee.position) throw new BadRequestException('员工必须配置项目和岗位底薪');
      const rule = await tx.hrmsPerformanceRule.findUnique({ where: { projectId_month: { projectId: employee.projectId, month } } });
      const performance = await tx.hrmsPerformance.findUnique({ where: { employeeId_month: { employeeId, month } } });
      if (!rule || !performance) throw new BadRequestException('缺少规则或绩效评分');
      const range = dates(month);
      // 出勤天数同时认「员工门户打卡」与「系统签到」：内部员工日常用页眉签到，
      // 若只统计打卡记录会被判成 0 天，导致工资核算为 0。
      const [attendanceDays, sessions] = await Promise.all([
        tx.hrmsDailyAttendance.findMany({ where: { employeeId, date: { startsWith: month }, checkOutAt: { not: null }, status: { in: ['normal', 'late'] } }, select: { date: true } }),
        employee.userId
          ? tx.hrmsAttendanceSession.findMany({ where: { userId: employee.userId, checkInAt: { gte: range.start, lt: range.end } }, select: { checkInAt: true, checkOutAt: true, durationSeconds: true } })
          : Promise.resolve([] as Array<{ checkInAt: Date; checkOutAt: Date | null; durationSeconds: number }>),
      ]);
      const attended = new Set(attendanceDays.map(item => item.date));
      for (const session of sessions) {
        // 至少 30 分钟或仍在进行中才算一个出勤日，避免误点签到被计入工资天数。
        const seconds = session.checkOutAt ? session.durationSeconds : Math.floor((Date.now() - session.checkInAt.getTime()) / 1000);
        if (seconds < 1800) continue;
        attended.add(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(session.checkInAt));
      }
      const actualDays = attended.size;
      const baseSalary = roundMoney(employee.position.baseSalary / rule.workingDays * actualDays);
      const bonus = roundMoney(rule.bonusBase / rule.workingDays * actualDays * rule.coefficient * performance.totalScore / 100);
      const insurance = roundMoney(employee.position.baseSalary * settings.insuranceRate);
      const tax = roundMoney(Math.max(0, baseSalary + bonus - insurance - settings.taxAllowance) * settings.taxRate);
      const data = { baseSalary, bonus, insurance, tax, overtime: 0, deduction: 0, netSalary: netSalary({ baseSalary, bonus, insurance, tax, overtime: 0, deduction: 0 }) };
      const existing = await tx.hrmsPayroll.findUnique({ where: { employeeId_month: { employeeId, month } } });
      if (existing?.status === 'confirmed') throw new ConflictException('已确认工资不可覆盖');
      return tx.hrmsPayroll.upsert({ where: { employeeId_month: { employeeId, month } }, create: { employeeId, month, ...data }, update: data });
    });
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
    const [schedules, attendance, payrolls, performances, leaves, settings] = await Promise.all([
      this.prisma.hrmsSchedule.findMany({ where: { employeeId: employee.id, workDate: { gte: start, lt: end } }, include: { shiftTemplate: true } }),
      this.prisma.hrmsDailyAttendance.findMany({ where: { employeeId: employee.id, date: { startsWith: month } }, select: { id: true, date: true, status: true, checkInAt: true, checkOutAt: true, distance: true, inRange: true } }),
      this.prisma.hrmsPayroll.findMany({ where: { employeeId: employee.id, month, status: 'confirmed' } }),
      this.prisma.hrmsPerformance.findMany({ where: { employeeId: employee.id, month } }),
      this.prisma.hrmsLeave.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' } }), this.settings(),
    ]);
    return { employee, schedules, attendance, payrolls, performances: performances.map(item => ({ ...item, scores: JSON.parse(item.scores) })), leaves, settings: { companyName: settings.companyName, graceMinutes: settings.graceMinutes, requireLocation: settings.requireLocation, radius: settings.radius } };
  }
  async clock(userId: string, body: unknown) {
    const input = parseInput(z.object({ action: z.enum(['in', 'out']), image: z.string().max(500000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), accuracy: z.number().min(0).max(100000).optional() }), body);
    const employee = await this.employeeForUser(userId);
    const settings = await this.settings();
    const now = new Date();
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
    const distance = input.latitude !== undefined && input.longitude !== undefined ? distanceMeters(input.latitude, input.longitude, settings.latitude, settings.longitude) : null;
    const inRange = distance !== null && distance <= settings.radius;
    if (settings.requireLocation && (!inRange || input.accuracy === undefined || input.accuracy > settings.radius)) throw new BadRequestException('定位缺失、精度不足或不在公司范围内');
    const schedule = await this.prisma.hrmsSchedule.findUnique({ where: { employeeId_workDate: { employeeId: employee.id, workDate: new Date(date) } } });
    const status = !schedule || !schedule.expectedMinutes ? 'off_schedule' : now.getTime() > schedule.startAt.getTime() + settings.graceMinutes * 60000 ? 'late' : 'normal';
    const data = { employeeId: employee.id, date, latitude: input.latitude, longitude: input.longitude, accuracy: input.accuracy, distance, inRange };
    try {
      if (input.action === 'in') {
        const existing = await this.prisma.hrmsDailyAttendance.findUnique({ where: { employeeId_date: { employeeId: employee.id, date } } });
        // 先显式判断当天记录，避免唯一键冲突被统一映射成「工号已存在」这类无关提示。
        if (existing?.checkInAt) throw new ConflictException('今日已上班打卡，请勿重复打卡');
        if (existing) {
          return await this.prisma.hrmsDailyAttendance.update({ where: { id: existing.id }, data: { ...data, status, checkInAt: now, checkInImage: input.image, checkOutAt: null, checkOutImage: null } });
        }
        return await this.prisma.hrmsDailyAttendance.create({ data: { ...data, status, checkInAt: now, checkInImage: input.image } });
      }
      const result = await this.prisma.hrmsDailyAttendance.updateMany({ where: { employeeId: employee.id, date, checkInAt: { not: null }, checkOutAt: null }, data: { checkOutAt: now, checkOutImage: input.image, distance, inRange } });
      if (!result.count) throw new ConflictException('请先上班打卡，或今天已下班打卡');
      return { success: true };
    } catch (error) { this.databaseError(error); }
  }
  async screenshot(id: string, action: string) {
    const attendance = await this.prisma.hrmsDailyAttendance.findUnique({ where: { id } });
    if (!attendance) throw new NotFoundException('打卡记录不存在');
    return { image: action === 'out' ? attendance.checkOutImage : attendance.checkInImage };
  }
  async csv(kind: string, query: unknown, template = false) {
    const snapshot = await this.snapshot(query);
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
  async importCsv(kind: string, buffer: Buffer, query: unknown) {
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
          const existing = employeeNo ? await this.prisma.hrmsEmployee.findUnique({ where: { employeeNo }, select: { id: true } }) : null;
          await this.prisma.$transaction(tx => this.saveEmployee({ ...row, employeeNo: row.employeeNo || undefined, projectId: row.projectId || filter.projectId || null, departmentId: row.departmentId || null, positionId: row.positionId || null, hireDate: row.hireDate || null, gender: row.gender || 'unknown', shiftPreferences: row.shiftPreferences ? row.shiftPreferences.split('|') : [] }, existing?.id, tx));
        }
        else if (kind === 'schedules') {
          const employee = await this.prisma.hrmsEmployee.findUnique({ where: { employeeNo: row.employeeNo } });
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
