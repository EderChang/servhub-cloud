import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { roundMoney, ratingFor } from './hrms-management.domain';
import { shanghaiDay } from './hrms-attendance.service';

const currentYear = () => new Date().getFullYear();
const dateOnly = (value: Date | string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const profileSchema = z.object({
  idCard: z.string().trim().max(30).nullable().optional(),
  birthDate: z.string().nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  education: z.string().trim().max(40).nullable().optional(),
  maritalStatus: z.string().trim().max(20).nullable().optional(),
  bankName: z.string().trim().max(80).nullable().optional(),
  bankAccount: z.string().trim().max(60).nullable().optional(),
  emergencyContact: z.string().trim().max(40).nullable().optional(),
  emergencyPhone: z.string().trim().max(40).nullable().optional(),
  workLocation: z.string().trim().max(120).nullable().optional(),
  probationEndDate: z.string().nullable().optional(),
  hireDate: z.string().nullable().optional(),
  socialInsuranceBase: z.number().min(0).nullable().optional(),
  housingFundBase: z.number().min(0).nullable().optional(),
  specialAdditionalDeduction: z.number().min(0).max(100000).optional(),
});

const contractSchema = z.object({
  contractNo: z.string().trim().min(1, '请填写合同编号').max(60),
  type: z.enum(['labor', 'intern', 'service', 'dispatch', 'other']).default('labor'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '开始日期格式应为 YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '结束日期格式应为 YYYY-MM-DD'),
  probationMonths: z.number().int().min(0).max(12).default(0),
  status: z.enum(['active', 'expired', 'terminated', 'pending']).optional(),
  remark: z.string().trim().max(300).default(''),
}).refine((value) => value.endDate >= value.startDate, '合同结束日期不得早于开始日期');

const requestSchema = z.object({
  type: z.enum(['overtime', 'makeup', 'trip', 'field']),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '开始日期格式应为 YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '结束日期格式应为 YYYY-MM-DD').optional(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  hours: z.number().min(0).max(500).optional(),
  reason: z.string().trim().min(2, '请填写申请原因').max(500),
  attachment: z.string().max(2000).optional(),
});

const appealSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  reason: z.string().trim().min(2, '请填写申诉原因').max(500),
});

const payrollConfigSchema = z.object({
  pensionPersonal: z.number().min(0).max(1),
  pensionCompany: z.number().min(0).max(1),
  medicalPersonal: z.number().min(0).max(1),
  medicalCompany: z.number().min(0).max(1),
  unemploymentPersonal: z.number().min(0).max(1),
  unemploymentCompany: z.number().min(0).max(1),
  injuryCompany: z.number().min(0).max(1),
  maternityCompany: z.number().min(0).max(1),
  housingFundPersonal: z.number().min(0).max(1),
  housingFundCompany: z.number().min(0).max(1),
  socialBaseMin: z.number().min(0),
  socialBaseMax: z.number().min(0),
  taxThreshold: z.number().min(0),
}).refine((value) => value.socialBaseMax === 0 || value.socialBaseMin <= value.socialBaseMax, '社保基数上限不得低于下限');

const performanceReviewSchema = z.object({
  employeeId: z.string().min(1),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  selfScores: z.record(z.number().min(0).max(100)).optional(),
  managerScores: z.record(z.number().min(0).max(100)).optional(),
  reviewScore: z.number().min(0).max(100).optional(),
  comment: z.string().max(1000).optional(),
  reviewComment: z.string().max(1000).optional(),
});

export const DEFAULT_PAYROLL_CONFIG = {
  id: 'default',
  pensionPersonal: 0.08,
  pensionCompany: 0.16,
  medicalPersonal: 0.02,
  medicalCompany: 0.09,
  unemploymentPersonal: 0.005,
  unemploymentCompany: 0.005,
  injuryCompany: 0.002,
  maternityCompany: 0.008,
  housingFundPersonal: 0.07,
  housingFundCompany: 0.07,
  socialBaseMin: 0,
  socialBaseMax: 0,
  taxThreshold: 5000,
};

export function progressiveTax(cumulativeTaxable: number): number {
  if (cumulativeTaxable <= 0) return 0;
  const brackets: Array<{ limit: number; rate: number; quick: number }> = [
    { limit: 36000, rate: 0.03, quick: 0 },
    { limit: 144000, rate: 0.1, quick: 2520 },
    { limit: 300000, rate: 0.2, quick: 16920 },
    { limit: 420000, rate: 0.25, quick: 31920 },
    { limit: 660000, rate: 0.3, quick: 52920 },
    { limit: 960000, rate: 0.35, quick: 85920 },
    { limit: Infinity, rate: 0.45, quick: 181920 },
  ];
  const hit = brackets.find((item) => cumulativeTaxable <= item.limit) ?? brackets[brackets.length - 1];
  return roundMoney(Math.max(0, cumulativeTaxable * hit.rate - hit.quick));
}

@Injectable()
export class HrmsExtrasService {
  constructor(private readonly prisma: PrismaService) {}

  private parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
    const result = schema.safeParse(input);
    if (!result.success) {
      throw new BadRequestException(result.error.issues.map((item) => `${item.path.join('.')}: ${item.message}`).join('；'));
    }
    return result.data;
  }

  private async currentEmployee(user: AuthenticatedUser) {
    if (!user || user.type !== 'user') throw new BadRequestException('当前凭证不支持员工自助操作');
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId: user.id, isActive: true },
      include: { organization: true, position: true, project: true },
    });
    if (!employee) throw new NotFoundException('当前账号没有绑定在职员工档案');
    return employee;
  }

  private async assertEmployee(employeeId: string) {
    const employee = await this.prisma.hrmsEmployee.findUnique({
      where: { id: employeeId },
      include: { organization: true, position: true, project: true },
    });
    if (!employee) throw new NotFoundException('员工不存在');
    return employee;
  }

  // ─────────────────────────── 员工 360° 档案 ───────────────────────────

  async getProfile(employeeId: string) {
    const employee = await this.assertEmployee(employeeId);
    const year = currentYear();
    const [contracts, changes, balances, requests, appeals] = await Promise.all([
      this.prisma.hrmsEmployeeContract.findMany({ where: { employeeId }, orderBy: { endDate: 'desc' } }),
      this.prisma.hrmsEmployeeChange.findMany({ where: { employeeId }, orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }], take: 100 }),
      this.listLeaveBalances(year, employeeId),
      this.prisma.hrmsAttendanceRequest.findMany({ where: { employeeId }, orderBy: { createdAt: 'desc' }, take: 30 }),
      this.prisma.hrmsAttendanceAppeal.findMany({ where: { employeeId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);
    return { employee, contracts, changes, balances: balances.items, requests, appeals };
  }

  async updateProfile(employeeId: string, body: unknown) {
    const employee = await this.assertEmployee(employeeId);
    const input = this.parse(profileSchema, body ?? {});
    const data: Prisma.HrmsEmployeeUpdateInput = {};
    const textFields = ['idCard', 'address', 'education', 'maritalStatus', 'bankName', 'bankAccount', 'emergencyContact', 'emergencyPhone', 'workLocation'] as const;
    for (const field of textFields) {
      if (input[field] !== undefined) (data as Record<string, unknown>)[field] = input[field] || null;
    }
    for (const field of ['birthDate', 'probationEndDate', 'hireDate'] as const) {
      if (input[field] !== undefined) {
        const parsed = input[field] ? dateOnly(input[field] as string) : null;
        if (input[field] && !parsed) throw new BadRequestException('日期格式无效');
        (data as Record<string, unknown>)[field] = parsed;
      }
    }
    for (const field of ['socialInsuranceBase', 'housingFundBase', 'specialAdditionalDeduction'] as const) {
      if (input[field] !== undefined) (data as Record<string, unknown>)[field] = input[field];
    }
    const updated = await this.prisma.hrmsEmployee.update({ where: { id: employeeId }, data, include: { organization: true, position: true, project: true } });
    if (input.hireDate !== undefined && String(input.hireDate ?? '') !== (employee.hireDate ? employee.hireDate.toISOString().slice(0, 10) : '')) {
      await this.prisma.hrmsEmployeeChange.create({
        data: {
          employeeId,
          type: 'onboard',
          effectiveDate: updated.hireDate ?? new Date(),
          title: '入职日期维护',
          fromJson: JSON.stringify({ hireDate: employee.hireDate }),
          toJson: JSON.stringify({ hireDate: updated.hireDate }),
          remark: '更新员工档案',
        },
      });
    }
    return updated;
  }

  // ─────────────────────────── 劳动合同 ───────────────────────────

  async saveContract(employeeId: string, body: unknown, id?: string) {
    await this.assertEmployee(employeeId);
    const input = this.parse(contractSchema, body ?? {});
    const end = new Date(`${input.endDate}T00:00:00Z`);
    const start = new Date(`${input.startDate}T00:00:00Z`);
    const derivedStatus = end.getTime() < Date.now() ? 'expired' : 'active';
    const data = {
      employeeId,
      contractNo: input.contractNo,
      type: input.type,
      startDate: start,
      endDate: end,
      probationMonths: input.probationMonths,
      status: input.status ?? derivedStatus,
      remark: input.remark,
    };
    if (id) {
      const existing = await this.prisma.hrmsEmployeeContract.findFirst({ where: { id, employeeId } });
      if (!existing) throw new NotFoundException('合同不存在');
      const updated = await this.prisma.hrmsEmployeeContract.update({ where: { id }, data });
      return updated;
    }
    const created = await this.prisma.hrmsEmployeeContract.create({ data });
    await this.prisma.hrmsEmployeeChange.create({
      data: {
        employeeId,
        type: 'contract',
        effectiveDate: start,
        title: `${updatedContractTypeLabel(input.type)}签订`,
        remark: `合同编号 ${input.contractNo}，期限 ${input.startDate} 至 ${input.endDate}`,
      },
    });
    return created;
  }

  async deleteContract(employeeId: string, id: string) {
    const existing = await this.prisma.hrmsEmployeeContract.findFirst({ where: { id, employeeId } });
    if (!existing) throw new NotFoundException('合同不存在');
    await this.prisma.hrmsEmployeeContract.delete({ where: { id } });
    return { success: true, id };
  }

  // ─────────────────────────── 入转调离与异动 ───────────────────────────

  async addChange(employeeId: string, body: unknown, operatorId?: string) {
    const employee = await this.assertEmployee(employeeId);
    const input = this.parse(z.object({
      type: z.enum(['regularize', 'transfer', 'promotion', 'salary', 'other']),
      effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      title: z.string().trim().max(120).optional(),
      projectId: z.string().nullable().optional(),
      departmentId: z.string().nullable().optional(),
      positionId: z.string().nullable().optional(),
      baseSalaryAdjust: z.number().optional(),
      remark: z.string().max(500).optional(),
    }), body ?? {});
    const effectiveDate = new Date(`${input.effectiveDate}T00:00:00Z`);
    const from = {
      projectId: employee.projectId,
      departmentId: employee.departmentId,
      positionId: employee.positionId,
    };
    const updateData: Prisma.HrmsEmployeeUncheckedUpdateInput = {};
    if (input.projectId !== undefined) updateData.projectId = input.projectId || null;
    if (input.departmentId !== undefined) updateData.departmentId = input.departmentId || null;
    if (input.positionId !== undefined) {
      updateData.positionId = input.positionId || null;
      if (input.positionId && input.baseSalaryAdjust !== undefined) {
        await this.prisma.hrmsPosition.update({ where: { id: input.positionId }, data: { baseSalary: input.baseSalaryAdjust } });
      }
    }
    if (input.type === 'regularize') updateData.regularDate = effectiveDate;
    const labels: Record<string, string> = { regularize: '转正', transfer: '调岗', promotion: '晋升', salary: '调薪', other: '异动' };
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.hrmsEmployee.update({
        where: { id: employeeId },
        data: updateData,
        include: { organization: true, position: true, project: true },
      });
      await tx.hrmsEmployeeChange.create({
        data: {
          employeeId,
          type: input.type,
          effectiveDate,
          title: input.title || labels[input.type] || '人事异动',
          fromJson: JSON.stringify(from),
          toJson: JSON.stringify({
            projectId: row.projectId,
            departmentId: row.departmentId,
            positionId: row.positionId,
            baseSalary: row.position?.baseSalary ?? null,
            baseSalaryAdjust: input.baseSalaryAdjust ?? null,
          }),
          remark: input.remark ?? '',
          operatorId,
        },
      });
      return row;
    });
    return updated;
  }

  async regularize(employeeId: string, body: unknown, operatorId?: string) {
    const input = this.parse(z.object({ regularDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), remark: z.string().max(500).optional() }), body ?? {});
    return this.addChange(employeeId, { type: 'regularize', effectiveDate: input.regularDate, title: '试用期转正', remark: input.remark ?? '' }, operatorId);
  }

  async terminate(employeeId: string, body: unknown, operatorId?: string) {
    const employee = await this.assertEmployee(employeeId);
    const input = this.parse(z.object({ leaveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), leaveReason: z.string().trim().min(2, '请填写离职原因').max(300) }), body ?? {});
    const leaveDate = new Date(`${input.leaveDate}T00:00:00Z`);
    const today = new Date(`${shanghaiDay(new Date())}T00:00:00Z`);
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.hrmsEmployee.update({
        where: { id: employeeId },
        data: { isActive: false, leaveDate, leaveReason: input.leaveReason },
        include: { organization: true, position: true, project: true },
      });
      if (employee.userId) {
        await tx.user.updateMany({ where: { id: employee.userId }, data: { status: 'inactive' } });
      }
      const cutoff = leaveDate > today ? leaveDate : today;
      await tx.hrmsSchedule.deleteMany({ where: { employeeId, workDate: { gte: cutoff } } });
      await tx.hrmsLeave.updateMany({ where: { employeeId, status: 'pending' }, data: { status: 'rejected' } });
      await tx.hrmsAttendanceRequest.updateMany({ where: { employeeId, status: 'pending' }, data: { status: 'rejected', decidedAt: new Date(), decisionNote: '员工离职自动终止' } });
      await tx.hrmsEmployeeChange.create({
        data: {
          employeeId,
          type: 'leave',
          effectiveDate: leaveDate,
          title: '离职',
          fromJson: JSON.stringify({ isActive: true }),
          toJson: JSON.stringify({ isActive: false, leaveReason: input.leaveReason }),
          remark: input.leaveReason,
          operatorId,
        },
      });
      return updated;
    });
    return result;
  }

  // ─────────────────────────── 考勤申请 / 申诉 ───────────────────────────

  async createAttendanceRequest(employeeId: string, body: unknown) {
    const employee = await this.assertEmployee(employeeId);
    const input = this.parse(requestSchema, body ?? {});
    const endDate = input.endDate || input.startDate;
    if (endDate < input.startDate) throw new BadRequestException('结束日期不得早于开始日期');
    const startTime = input.startTime || (input.type === 'makeup' ? '09:00' : '09:00');
    const endTime = input.endTime || (input.type === 'makeup' ? '18:00' : '18:00');
    const startAt = new Date(`${input.startDate}T${startTime}:00+08:00`);
    const endAt = new Date(`${endDate}T${endTime}:00+08:00`);
    if (endAt <= startAt) {
      if (input.type === 'makeup' || input.startTime || input.endTime) endAt.setDate(endAt.getDate() + 1);
    }
    const hours = input.hours ?? Math.max(0, Math.round((endAt.getTime() - startAt.getTime()) / 36000) / 100);
    return this.prisma.hrmsAttendanceRequest.create({
      data: {
        employeeId: employee.id,
        type: input.type,
        startAt,
        endAt,
        hours: input.type === 'overtime' ? Math.max(0, Number(hours)) : 0,
        reason: input.reason,
        attachment: input.attachment || null,
      },
    });
  }

  async listAttendanceRequests(query: { month?: string; status?: string; employeeId?: string }) {
    const where: Prisma.HrmsAttendanceRequestWhereInput = {};
    if (query.employeeId) where.employeeId = query.employeeId;
    if (query.status) where.status = query.status;
    if (query.month && /^\d{4}-\d{2}$/.test(query.month)) {
      const start = new Date(`${query.month}-01T00:00:00+08:00`);
      const end = new Date(start); end.setMonth(end.getMonth() + 1);
      where.startAt = { gte: start, lt: end };
    }
    const items = await this.prisma.hrmsAttendanceRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: { employee: { select: { id: true, name: true, employeeNo: true } } },
    });
    return { items };
  }

  async decideAttendanceRequest(id: string, body: unknown, user: AuthenticatedUser) {
    const input = this.parse(z.object({ status: z.enum(['approved', 'rejected']), note: z.string().max(500).optional() }), body ?? {});
    const existing = await this.prisma.hrmsAttendanceRequest.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('考勤申请不存在');
    if (existing.status !== 'pending') throw new ConflictException('该申请已处理');
    if (input.status === 'approved') {
      const month = shanghaiDay(existing.startAt).slice(0, 7);
      if (await this.prisma.hrmsAttendanceMonthLock.findUnique({ where: { month } })) {
        throw new ConflictException(`${month} 已考勤月结锁定，不能审批该月申请`);
      }
    }
    return this.prisma.hrmsAttendanceRequest.update({
      where: { id },
      data: {
        status: input.status,
        approverId: user?.id ?? null,
        decidedAt: new Date(),
        decisionNote: input.note ?? '',
      },
    });
  }

  async cancelAttendanceRequest(id: string, user: AuthenticatedUser) {
    const employee = await this.currentEmployee(user);
    const existing = await this.prisma.hrmsAttendanceRequest.findFirst({ where: { id, employeeId: employee.id } });
    if (!existing) throw new NotFoundException('考勤申请不存在');
    if (existing.status !== 'pending') throw new ConflictException('只有待审批的申请可以撤回');
    return this.prisma.hrmsAttendanceRequest.update({ where: { id }, data: { status: 'cancelled' } });
  }

  async createAppeal(employeeId: string, body: unknown) {
    const employee = await this.assertEmployee(employeeId);
    const input = this.parse(appealSchema, body ?? {});
    const date = new Date(`${input.date}T00:00:00Z`);
    const start = new Date(`${input.date}T00:00:00+08:00`);
    const end = new Date(start.getTime() + 86400000);
    const session = await this.prisma.hrmsAttendanceSession.findFirst({
      where: { employeeId: employee.id, checkInAt: { gte: start, lt: end } },
      orderBy: { checkInAt: 'asc' },
      select: { id: true },
    });
    return this.prisma.hrmsAttendanceAppeal.create({
      data: { employeeId: employee.id, date, sessionId: session?.id ?? null, reason: input.reason },
    });
  }

  async listAppeals(query: { status?: string; employeeId?: string }) {
    const where: Prisma.HrmsAttendanceAppealWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.employeeId) where.employeeId = query.employeeId;
    const items = await this.prisma.hrmsAttendanceAppeal.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: { employee: { select: { id: true, name: true, employeeNo: true } } },
    });
    return { items };
  }

  async decideAppeal(id: string, body: unknown, user: AuthenticatedUser) {
    const input = this.parse(z.object({ status: z.enum(['approved', 'rejected']), note: z.string().max(500).optional() }), body ?? {});
    const existing = await this.prisma.hrmsAttendanceAppeal.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('考勤申诉不存在');
    if (existing.status !== 'pending') throw new ConflictException('该申诉已处理');
    const dateKey = existing.date.toISOString().slice(0, 10);
    const month = dateKey.slice(0, 7);
    if (input.status === 'approved' && await this.prisma.hrmsAttendanceMonthLock.findUnique({ where: { month } })) {
      throw new ConflictException(`${month} 已考勤月结锁定，不能处理该月申诉`);
    }
    return this.prisma.$transaction(async (tx) => {
      if (input.status === 'approved') {
        const start = new Date(`${dateKey}T00:00:00+08:00`);
        const end = new Date(start.getTime() + 86400000);
        await tx.hrmsAttendanceSession.updateMany({
          where: { employeeId: existing.employeeId, checkInAt: { gte: start, lt: end } },
          data: { attendanceStatus: 'normal' },
        });
      }
      return tx.hrmsAttendanceAppeal.update({
        where: { id },
        data: { status: input.status, handlerId: user?.id ?? null, handledAt: new Date(), handleNote: input.note ?? '' },
      });
    });
  }

  // ─────────────────────────── 假期余额 / 节假日 / 月结 ───────────────────────────

  async listLeaveBalances(year: number, employeeId?: string) {
    const types = await this.prisma.hrmsLeaveType.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    const employees = await this.prisma.hrmsEmployee.findMany({ where: { isActive: true, ...(employeeId ? { id: employeeId } : {}) }, orderBy: { employeeNo: 'asc' }, select: { id: true, name: true, employeeNo: true } });
    const [balances, leaves] = await Promise.all([
      this.prisma.hrmsLeaveBalance.findMany({ where: { year, ...(employeeId ? { employeeId } : {}) } }),
      this.prisma.hrmsLeave.findMany({
        where: {
          status: 'approved',
          startDate: { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${year + 1}-01-01T00:00:00Z`) },
          ...(employeeId ? { employeeId } : {}),
        },
        select: { employeeId: true, typeId: true, days: true, startDate: true },
      }),
    ]);
    const balanceMap = new Map(balances.map((item) => [`${item.employeeId}:${item.typeId}`, item]));
    const usedMap = new Map<string, number>();
    for (const leave of leaves) {
      if (!leave.typeId) continue;
      const key = `${leave.employeeId}:${leave.typeId}`;
      usedMap.set(key, (usedMap.get(key) ?? 0) + leave.days);
    }
    const items = [];
    for (const employee of employees) {
      for (const type of types) {
        if (type.code !== 'annual' && type.code !== 'compensatory' && !balanceMap.has(`${employee.id}:${type.id}`)) continue;
        const row = balanceMap.get(`${employee.id}:${type.id}`);
        const totalDays = row?.totalDays ?? 0;
        const usedDays = roundMoney(usedMap.get(`${employee.id}:${type.id}`) ?? 0);
        items.push({
          id: row?.id ?? `${employee.id}:${type.id}:${year}`,
          employeeId: employee.id,
          employeeName: employee.name,
          employeeNo: employee.employeeNo,
          typeId: type.id,
          typeName: type.name,
          typeCode: type.code,
          year,
          totalDays,
          usedDays,
          remainingDays: roundMoney(Math.max(0, totalDays - usedDays)),
          note: row?.note ?? '',
        });
      }
    }
    return { year, items, types: types.map((type) => ({ id: type.id, name: type.name, code: type.code })) };
  }

  async setLeaveBalance(body: unknown) {
    const input = this.parse(z.object({ employeeId: z.string().min(1), typeId: z.string().min(1), year: z.number().int().min(2000).max(2100), totalDays: z.number().min(0).max(366), note: z.string().max(200).optional() }), body ?? {});
    const where = { employeeId_typeId_year: { employeeId: input.employeeId, typeId: input.typeId, year: input.year } };
    const row = await this.prisma.hrmsLeaveBalance.upsert({
      where,
      create: { employeeId: input.employeeId, typeId: input.typeId, year: input.year, totalDays: input.totalDays, note: input.note ?? '' },
      update: { totalDays: input.totalDays, note: input.note ?? '' },
    });
    return row;
  }

  /** 按司龄生成年假额度：满 1 年 5 天、满 10 年 10 天、满 20 年 15 天（未满 1 年暂不生成） */
  async generateLeaveBalances(body: unknown) {
    const input = this.parse(z.object({ year: z.number().int().min(2000).max(2100).optional() }), body ?? {});
    const year = input.year ?? currentYear();
    const annual = await this.prisma.hrmsLeaveType.findFirst({ where: { code: 'annual', isActive: true } });
    if (!annual) throw new BadRequestException('未找到年假类型，请先在请假类型中启用年假');
    const employees = await this.prisma.hrmsEmployee.findMany({ where: { isActive: true }, select: { id: true, hireDate: true } });
    let generated = 0;
    for (const employee of employees) {
      if (!employee.hireDate) continue;
      const tenure = (Date.now() - employee.hireDate.getTime()) / (365.25 * 86400000);
      if (tenure < 1) continue;
      const totalDays = tenure >= 20 ? 15 : tenure >= 10 ? 10 : 5;
      await this.prisma.hrmsLeaveBalance.upsert({
        where: { employeeId_typeId_year: { employeeId: employee.id, typeId: annual.id, year } },
        create: { employeeId: employee.id, typeId: annual.id, year, totalDays, note: '按司龄自动生成' },
        update: { totalDays },
      });
      generated += 1;
    }
    return { year, generated };
  }

  async listHolidays(year: number) {
    const items = await this.prisma.hrmsHoliday.findMany({ where: { year }, orderBy: { date: 'asc' } });
    return { year, items };
  }

  async createHoliday(body: unknown) {
    const input = this.parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().trim().min(1).max(50), isWorkday: z.boolean().default(false) }), body ?? {});
    const date = new Date(`${input.date}T00:00:00Z`);
    const existing = await this.prisma.hrmsHoliday.findFirst({ where: { date } });
    if (existing) {
      return this.prisma.hrmsHoliday.update({ where: { id: existing.id }, data: { name: input.name, isWorkday: input.isWorkday, year: date.getUTCFullYear() } });
    }
    return this.prisma.hrmsHoliday.create({ data: { date, name: input.name, isWorkday: input.isWorkday, year: date.getUTCFullYear() } });
  }

  async deleteHoliday(id: string) {
    await this.prisma.hrmsHoliday.delete({ where: { id } }).catch(() => { throw new NotFoundException('节假日不存在'); });
    return { success: true, id };
  }

  async listMonthLocks() {
    const items = await this.prisma.hrmsAttendanceMonthLock.findMany({ orderBy: { month: 'desc' } });
    return { items };
  }

  async lockMonth(month: string, user: AuthenticatedUser) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('月份格式应为 YYYY-MM');
    const existing = await this.prisma.hrmsAttendanceMonthLock.findUnique({ where: { month } });
    if (existing) return existing;
    return this.prisma.hrmsAttendanceMonthLock.create({ data: { month, lockedById: user?.id ?? null } });
  }

  async unlockMonth(month: string) {
    await this.prisma.hrmsAttendanceMonthLock.delete({ where: { month } }).catch(() => { throw new NotFoundException('该月份未锁定'); });
    return { success: true, month };
  }

  // ─────────────────────────── 薪酬配置与发放 ───────────────────────────

  async getPayrollConfig() {
    const row = await this.prisma.hrmsPayrollConfig.findUnique({ where: { id: 'default' } });
    return row ?? { ...DEFAULT_PAYROLL_CONFIG, updatedAt: new Date() };
  }

  async updatePayrollConfig(body: unknown) {
    const input = this.parse(payrollConfigSchema, body ?? {});
    return this.prisma.hrmsPayrollConfig.upsert({
      where: { id: 'default' },
      create: { id: 'default', ...input },
      update: input,
    });
  }

  async markPayrollPaid(id: string) {
    const payroll = await this.prisma.hrmsPayroll.findUnique({ where: { id } });
    if (!payroll) throw new NotFoundException('工资记录不存在');
    if (payroll.status === 'paid') throw new ConflictException('该工资已发放');
    if (payroll.status !== 'confirmed') throw new ConflictException('请先确认工资后再发放');
    return this.prisma.hrmsPayroll.update({ where: { id }, data: { status: 'paid', paidAt: new Date() } });
  }

  // ─────────────────────────── 绩效过程（自评 / 上级评 / 复核） ───────────────────────────

  async savePerformanceReview(body: unknown) {
    const input = this.parse(performanceReviewSchema, body ?? {});
    const employee = await this.prisma.hrmsEmployee.findUnique({ where: { id: input.employeeId } });
    if (!employee?.projectId) throw new BadRequestException('员工未分配项目');
    const rule = await this.prisma.hrmsPerformanceRule.findUnique({ where: { projectId_month: { projectId: employee.projectId, month: input.month } } });
    if (!rule) throw new BadRequestException('请先配置该项目该周期的考核规则');
    const indicators: Array<{ key: string; name: string; weight: number }> = JSON.parse(rule.indicators || '[]');
    const totalFor = (scores?: Record<string, number>) => {
      if (!scores) return null;
      if (indicators.some((item) => scores[item.key] === undefined) || Object.keys(scores).some((key) => !indicators.some((item) => item.key === key))) {
        throw new BadRequestException('绩效评分不完整或存在未知指标');
      }
      return roundMoney(indicators.reduce((sum, item) => sum + scores[item.key] * item.weight / 100, 0));
    };
    const selfTotal = totalFor(input.selfScores);
    const managerTotal = totalFor(input.managerScores);
    const existing = await this.prisma.hrmsPerformance.findUnique({ where: { employeeId_month: { employeeId: input.employeeId, month: input.month } } });
    const baseScores = input.managerScores ?? input.selfScores ?? (existing ? JSON.parse(existing.scores || '{}') : null);
    if (!baseScores) throw new BadRequestException('请填写自评或上级评分');
    const baseTotal = managerTotal ?? selfTotal ?? existing?.totalScore ?? 0;
    const finalScore = input.reviewScore ?? existing?.finalScore ?? baseTotal;
    const data = {
      employeeId: input.employeeId,
      month: input.month,
      scores: JSON.stringify(baseScores),
      totalScore: finalScore,
      rating: ratingFor(finalScore),
      selfScores: JSON.stringify(input.selfScores ?? (existing ? JSON.parse(existing.selfScores || '{}') : {})),
      selfTotalScore: selfTotal ?? existing?.selfTotalScore ?? null,
      managerScores: JSON.stringify(input.managerScores ?? (existing ? JSON.parse(existing.managerScores || '{}') : {})),
      managerTotalScore: managerTotal ?? existing?.managerTotalScore ?? null,
      reviewScore: input.reviewScore ?? existing?.reviewScore ?? null,
      finalScore,
      comment: input.comment ?? existing?.comment ?? '',
      reviewComment: input.reviewComment ?? existing?.reviewComment ?? '',
    };
    return this.prisma.hrmsPerformance.upsert({
      where: { employeeId_month: { employeeId: input.employeeId, month: input.month } },
      create: data,
      update: data,
    });
  }

  // ─────────────────────────── 员工自助汇总 ───────────────────────────

  async selfSummary(user: AuthenticatedUser, month?: string) {
    const employee = await this.currentEmployee(user);
    const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : shanghaiDay(new Date()).slice(0, 7);
    const year = Number(targetMonth.slice(0, 4));
    const [balances, requests, appeals, payslips, contracts, holidays] = await Promise.all([
      this.listLeaveBalances(year, employee.id),
      this.prisma.hrmsAttendanceRequest.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.prisma.hrmsAttendanceAppeal.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.prisma.hrmsPayroll.findMany({ where: { employeeId: employee.id, status: { in: ['confirmed', 'paid'] } }, orderBy: { month: 'desc' }, take: 12 }),
      this.prisma.hrmsEmployeeContract.findMany({ where: { employeeId: employee.id }, orderBy: { endDate: 'desc' } }),
      this.prisma.hrmsHoliday.findMany({ where: { year }, orderBy: { date: 'asc' } }),
    ]);
    return {
      employee: {
        id: employee.id,
        name: employee.name,
        employeeNo: employee.employeeNo,
        departmentName: employee.organization?.name ?? employee.department ?? '',
        positionName: employee.position?.name ?? '',
        hireDate: employee.hireDate,
        regularDate: employee.regularDate,
        probationEndDate: employee.probationEndDate,
      },
      month: targetMonth,
      balances: balances.items,
      requests,
      appeals,
      payslips,
      contracts,
      holidays,
    };
  }

  async selfCreateRequest(user: AuthenticatedUser, body: unknown) {
    const employee = await this.currentEmployee(user);
    return this.createAttendanceRequest(employee.id, body);
  }

  async selfCreateAppeal(user: AuthenticatedUser, body: unknown) {
    const employee = await this.currentEmployee(user);
    return this.createAppeal(employee.id, body);
  }

  async selfAcknowledgePayslip(user: AuthenticatedUser, id: string) {
    const employee = await this.currentEmployee(user);
    const payroll = await this.prisma.hrmsPayroll.findFirst({ where: { id, employeeId: employee.id } });
    if (!payroll) throw new NotFoundException('工资条不存在');
    if (!['confirmed', 'paid'].includes(payroll.status)) throw new ConflictException('工资条尚未发布');
    return this.prisma.hrmsPayroll.update({ where: { id }, data: { acknowledgedAt: payroll.acknowledgedAt ?? new Date() } });
  }
}

function updatedContractTypeLabel(type: string): string {
  const labels: Record<string, string> = { labor: '劳动合同', intern: '实习协议', service: '劳务合同', dispatch: '派遣协议', other: '合同' };
  return labels[type] ?? '合同';
}
