import { currentTenantId } from '../../common/tenant';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';
import { ApprovalService, type ApprovalLevel } from '../approval/approval.service';

/** 请假审批使用的流程编码：首次申请时自动创建 */
const LEAVE_FLOW_CODE = 'hrms_leave';
const LEAVE_FLOW_NAME = '请假审批';

const DAY_MS = 86_400_000;

/** 默认请假类型：企业可在工作台「类型设置」中直接调整计薪规则 */
const DEFAULT_TYPES = [
  { code: 'annual', name: '年假', paid: true, payRatio: 1, deductMethod: 'none', deductDays: 0, color: '#52c41a', description: '带薪年假，不扣工资', sortOrder: 10 },
  { code: 'compensatory', name: '调休', paid: true, payRatio: 1, deductMethod: 'none', deductDays: 0, color: '#13c2c2', description: '加班调休，不扣工资', sortOrder: 20 },
  { code: 'sick', name: '病假', paid: true, payRatio: 0.7, deductMethod: 'ratio', deductDays: 1, color: '#faad14', description: '按 70% 计薪，扣除 30% 日薪', sortOrder: 30 },
  { code: 'personal', name: '事假', paid: false, payRatio: 0, deductMethod: 'full', deductDays: 1, color: '#fa541c', description: '无薪，按天全额扣减', sortOrder: 40 },
  { code: 'marriage', name: '婚假', paid: true, payRatio: 1, deductMethod: 'none', deductDays: 0, color: '#eb2f96', description: '带薪婚假', sortOrder: 50 },
  { code: 'maternity', name: '产假', paid: true, payRatio: 1, deductMethod: 'none', deductDays: 0, color: '#722ed1', description: '带薪产假/陪产假', sortOrder: 60 },
  { code: 'bereavement', name: '丧假', paid: true, payRatio: 1, deductMethod: 'none', deductDays: 0, color: '#595959', description: '带薪丧假', sortOrder: 70 },
];

const typeSchema = z.object({
  code: z.string().trim().min(1).max(40).optional(),
  name: z.string().trim().min(1, '请填写类型名称').max(40),
  paid: z.boolean().optional(),
  payRatio: z.number().min(0).max(1).optional(),
  deductMethod: z.enum(['none', 'ratio', 'full']).optional(),
  deductDays: z.number().min(0).max(5).optional(),
  maxDaysPerYear: z.number().int().min(0).max(366).optional(),
  requiresApproval: z.boolean().optional(),
  affectsAttendance: z.boolean().optional(),
  color: z.string().trim().max(20).optional(),
  description: z.string().trim().max(200).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});

const applySchema = z.object({
  typeId: z.string().trim().min(1, '请选择请假类型'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '开始日期格式应为 YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '结束日期格式应为 YYYY-MM-DD'),
  period: z.enum(['full', 'am', 'pm']).optional(),
  reason: z.string().trim().min(2, '请填写请假原因').max(500),
  handover: z.string().trim().max(500).optional(),
});

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException(
      result.error.issues.map((item) => `${item.path.join('.')}: ${item.message}`).join('；'),
    );
  }
  return result.data;
}

function utcDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function overlapDays(
  start: Date,
  end: Date,
  monthStart: Date,
  monthEnd: Date,
  scheduled: Set<string>,
  holidays?: Map<string, boolean>,
): number {
  const from = start > monthStart ? start : monthStart;
  const to = end < monthEnd ? end : monthEnd;
  if (to < from) return 0;
  let scheduledCount = 0;
  let workdayCount = 0;
  let holidayWorkCount = 0;
  for (let cursor = from.getTime(); cursor <= to.getTime(); cursor += DAY_MS) {
    const current = new Date(cursor);
    const key = dayKey(current);
    const holiday = holidays?.get(key);
    // 法定节假日不计入请假天数；调休补班日按工作日计入
    if (holiday === false) continue;
    if (holiday === true) {
      holidayWorkCount += 1;
      continue;
    }
    if (scheduled.has(key)) scheduledCount += 1;
    const weekday = current.getUTCDay();
    if (weekday !== 0 && weekday !== 6) workdayCount += 1;
  }
  // 有排班时按排班天数（真实工作日），没有排班时退回「排除周末」的自然工作日；调休补班日额外计入
  return (scheduledCount > 0 ? scheduledCount : workdayCount) + holidayWorkCount;
}

@Injectable()
export class HrmsLeaveService {
  private readonly logger = new Logger(HrmsLeaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly approval: ApprovalService,
  ) {}

  // ─────────────────────────── 类型配置 ───────────────────────────

  /** 首次访问时写入默认类型，避免空列表导致无法申请 */
  private async ensureDefaults(): Promise<void> {
    const count = await this.prisma.hrmsLeaveType.count();
    if (count > 0) return;
    await this.prisma.hrmsLeaveType.createMany({
      data: DEFAULT_TYPES.map((item) => ({ ...item, paid: item.paid, isActive: true })),
    });
  }

  async listTypes(): Promise<
    Array<{
      id: string;
      code: string;
      name: string;
      paid: boolean;
      payRatio: number;
      deductMethod: string;
      deductDays: number;
      maxDaysPerYear: number;
      requiresApproval: boolean;
      affectsAttendance: boolean;
      color: string;
      description: string;
      isActive: boolean;
      sortOrder: number;
    }>
  > {
    await this.ensureDefaults();
    return this.prisma.hrmsLeaveType.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async saveType(body: unknown, id?: string) {
    await this.ensureDefaults();
    const input = parse(typeSchema, body);
    if (id) {
      const exists = await this.prisma.hrmsLeaveType.findUnique({ where: { id } });
      if (!exists) throw new NotFoundException('请假类型不存在');
      const data: Record<string, unknown> = { ...input };
      delete data.code; // 编码创建后不允许变更，避免历史数据错位
      return this.prisma.hrmsLeaveType.update({ where: { id }, data });
    }
    const code = input.code || `custom_${Date.now().toString(36)}`;
    if (await this.prisma.hrmsLeaveType.findFirst({ where: { code } })) {
      throw new ConflictException('类型编码已存在');
    }
    return this.prisma.hrmsLeaveType.create({
      data: {
        ...input,
        code,
        paid: input.paid ?? (input.payRatio ?? 1) > 0,
      },
    });
  }

  async deleteType(id: string) {
    const used = await this.prisma.hrmsLeave.count({ where: { typeId: id } });
    if (used > 0) {
      throw new ConflictException(`该类型已被 ${used} 条请假记录使用，只能停用不能删除`);
    }
    await this.prisma.hrmsLeaveType.delete({ where: { id } });
    return { id };
  }

  // ─────────────────────────── 我的请假 ───────────────────────────

  private async employeeOf(user: AuthenticatedUser) {
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { userId: user.id, isActive: true },
      include: { organization: true, position: true },
    });
    if (!employee) {
      throw new BadRequestException('当前账号还没有员工档案，请联系管理员在人事管理中绑定');
    }
    return employee;
  }

  async mine(user: AuthenticatedUser) {
    const employee = await this.employeeOf(user);
    const [types, leaves] = await Promise.all([
      this.listTypes(),
      this.prisma.hrmsLeave.findMany({
        where: { employeeId: employee.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    // 年度额度使用情况（按类型统计已通过的请假天数）
    const year = new Date().getUTCFullYear();
    const approved = await this.prisma.hrmsLeave.findMany({
      where: {
        employeeId: employee.id,
        status: 'approved',
        startDate: { gte: new Date(`${year}-01-01T00:00:00Z`) },
      },
      select: { typeId: true, days: true },
    });
    const used = new Map<string, number>();
    for (const item of approved) {
      if (!item.typeId) continue;
      used.set(item.typeId, (used.get(item.typeId) ?? 0) + item.days);
    }
    const balances = await this.prisma.hrmsLeaveBalance.findMany({ where: { employeeId: employee.id, year } });
    const balanceByType = new Map(balances.map((item) => [item.typeId, item.totalDays]));
    return {
      employee: {
        id: employee.id,
        name: employee.name,
        employeeNo: employee.employeeNo,
        departmentName: employee.organization?.name ?? employee.department ?? '',
        positionName: employee.position?.name ?? '',
      },
      types: types.map((type) => {
        const limit = balanceByType.has(type.id) ? balanceByType.get(type.id)! : type.maxDaysPerYear;
        return {
          ...type,
          totalDays: balanceByType.has(type.id) ? balanceByType.get(type.id)! : null,
          usedDays: used.get(type.id) ?? 0,
          remainingDays: limit > 0 ? Math.max(0, limit - (used.get(type.id) ?? 0)) : null,
        };
      }),
      leaves: leaves.map((leave) => ({
        id: leave.id,
        typeId: leave.typeId,
        typeName: leave.typeName || leave.type,
        startDate: dayKey(leave.startDate),
        endDate: dayKey(leave.endDate),
        days: leave.days,
        reason: leave.reason,
        status: leave.status,
        approvalId: leave.approvalId,
        approverId: leave.approverId,
        approvedAt: leave.approvedAt,
        createdAt: leave.createdAt,
      })),
    };
  }

  /**
   * 申请请假：写入请假单后立即提交到审批中心（同一事务外串行完成），
   * 审批通过时由 ApprovalEffectsService 回写状态并同步班表。
   */
  async apply(user: AuthenticatedUser, body: unknown) {
    const input = parse(applySchema, body);
    const employee = await this.employeeOf(user);
    return this.applyWith(employee, input, user);
  }

  /** 人事管理代员工发起请假：与工作台申请同一条链路（类型快照 + 审批 + 班表同步） */
  async applyForEmployee(employeeId: string, body: unknown, user: AuthenticatedUser) {
    const input = parse(applySchema, body);
    const employee = await this.prisma.hrmsEmployee.findFirst({
      where: { id: employeeId, isActive: true },
      include: { organization: true, position: true },
    });
    if (!employee) throw new BadRequestException('员工不存在或已离职');
    return this.applyWith(employee, input, user);
  }

  private async applyWith(
    employee: { id: string; name: string; departmentId?: string | null },
    input: { typeId: string; startDate: string; endDate: string; reason: string; handover?: string; period?: 'full' | 'am' | 'pm' },
    user: AuthenticatedUser,
  ) {
    const start = utcDate(input.startDate);
    const end = utcDate(input.endDate);
    if (end < start) throw new BadRequestException('结束日期不能早于开始日期');
    if (end.getTime() - start.getTime() > 366 * DAY_MS) {
      throw new BadRequestException('单次请假不能超过一年');
    }

    const type = await this.prisma.hrmsLeaveType.findUnique({ where: { id: input.typeId } });
    if (!type || !type.isActive) throw new BadRequestException('请假类型不存在或已停用');

    // 区间重叠校验：同员工同类型已存在待审批/已通过的请假时不允许重复提交
    const overlap = await this.prisma.hrmsLeave.findFirst({
      where: {
        employeeId: employee.id,
        status: { in: ['pending', 'approved'] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
    });
    if (overlap) {
      throw new ConflictException(
        `与已有请假（${dayKey(overlap.startDate)} ~ ${dayKey(overlap.endDate)}）时间重叠`,
      );
    }

    // 请假天数：同日可选择上午/下午半天假；跨天按排班工作日计算并跳过法定节假日
    const period = input.startDate === input.endDate ? input.period ?? 'full' : 'full';
    let days = await this.countDays(employee.id, start, end);
    if (input.startDate === input.endDate && period !== 'full' && days > 0) days = 0.5;
    if (days <= 0) throw new BadRequestException('所选区间没有工作日，无需请假');
    const year = start.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const usedAggregate = await this.prisma.hrmsLeave.aggregate({
      where: { employeeId: employee.id, typeId: type.id, status: 'approved', startDate: { gte: yearStart } },
      _sum: { days: true },
    });
    const usedDays = usedAggregate._sum.days ?? 0;
    const balance = await this.prisma.hrmsLeaveBalance.findUnique({
      where: { employeeId_typeId_year: { employeeId: employee.id, typeId: type.id, year } },
    });
    const limit = balance ? balance.totalDays : type.maxDaysPerYear > 0 ? type.maxDaysPerYear : 0;
    if (limit > 0 && usedDays + days > limit) {
      throw new BadRequestException(
        `${type.name}年度余额 ${limit} 天，已使用 ${usedDays} 天，本次申请 ${days} 天`,
      );
    }

    const leave = await this.prisma.hrmsLeave.create({
      data: {
        employeeId: employee.id,
        type: type.code,
        typeId: type.id,
        typeName: type.name,
        startDate: start,
        endDate: end,
        days,
        period,
        hours: days * 8,
        payRatio: type.payRatio,
        deductMethod: type.deductMethod,
        reason: input.reason,
        status: type.requiresApproval ? 'pending' : 'approved',
        approvedAt: type.requiresApproval ? null : new Date(),
      },
    });

    if (!type.requiresApproval) {
      await this.syncSchedules(leave.id, employee.id, start, end, type.name);
      return { ...leave, approval: null };
    }

    const flow = await this.ensureLeaveFlow({
      id: employee.id,
      departmentId: employee.departmentId ?? null,
    });
    if (!flow) {
      // 没有任何可用的审批人（未配置管理员/部门负责人）时退化为自动通过
      await this.prisma.hrmsLeave.update({
        where: { id: leave.id },
        data: { status: 'approved', approvedAt: new Date() },
      });
      await this.syncSchedules(leave.id, employee.id, start, end, type.name);
      this.logger.warn(`请假 ${leave.id} 没有可用审批人，已自动通过`);
      return { ...leave, status: 'approved', approval: null };
    }

    const instance = await this.approval.submitApproval(
      {
        flowId: flow,
        title: `${employee.name} 的${type.name}申请（${input.startDate} ~ ${input.endDate}）`,
        content: [
          `类型：${type.name}`,
          `时间：${input.startDate} ~ ${input.endDate}（${days} 天）`,
          `原因：${input.reason}`,
          input.handover ? `交接：${input.handover}` : '',
          `计薪：${this.describeRule(type)}`,
        ]
          .filter(Boolean)
          .join('\n'),
        bizType: 'hrms_leave',
        bizId: leave.id,
      },
      user,
    );

    const updated = await this.prisma.hrmsLeave.update({
      where: { id: leave.id },
      data: { approvalId: instance.id },
    });
    return { ...updated, approval: instance };
  }

  /** 撤回：仅待审批状态可撤回，同时撤销审批中心的实例 */
  async cancel(user: AuthenticatedUser, id: string) {
    const employee = await this.employeeOf(user);
    const leave = await this.prisma.hrmsLeave.findFirst({
      where: { id, employeeId: employee.id },
    });
    if (!leave) throw new NotFoundException('请假记录不存在');
    if (leave.status !== 'pending') throw new ConflictException('只有待审批的请假可以撤回');
    if (leave.approvalId) {
      try {
        await this.approval.cancel(leave.approvalId, user);
      } catch (error) {
        // 审批已流转完成时忽略，下面再按请假状态拦截
        this.logger.warn(`撤回审批失败：${(error as Error).message}`);
      }
    }
    return this.prisma.hrmsLeave.update({
      where: { id: leave.id },
      data: { status: 'cancelled' },
    });
  }

  /**
   * 人事管理直接处理请假（通过 / 拒绝）：
   * 有审批单时走审批服务的「管理员代处理」，保证审批中心状态同步；
   * 没有审批单（历史数据 / 免审批类型）时直接改状态并按规则同步班表。
   */
  async decide(id: string, status: 'approved' | 'rejected', user: AuthenticatedUser) {
    const leave = await this.prisma.hrmsLeave.findUnique({ where: { id } });
    if (!leave) throw new NotFoundException('请假记录不存在');
    if (leave.status !== 'pending') throw new ConflictException('该请假已处理');

    if (leave.approvalId) {
      const instance = await this.prisma.approvalInstance.findUnique({
        where: { id: leave.approvalId },
        select: { status: true },
      });
      if (instance?.status === 'pending') {
        await this.approval.decideAsAdmin(leave.approvalId, status, '人事管理直接处理', user);
        return this.prisma.hrmsLeave.findUnique({ where: { id } });
      }
    }

    await this.prisma.hrmsLeave.update({
      where: { id },
      data: {
        status,
        approverId: user.id,
        approvedAt: status === 'approved' ? new Date() : leave.approvedAt,
      },
    });
    if (status === 'approved') {
      await this.syncSchedules(leave.id, leave.employeeId, leave.startDate, leave.endDate, leave.typeName || '请假');
    }
    return this.prisma.hrmsLeave.findUnique({ where: { id } });
  }

  /** 修改待审批的请假（类型、区间、原因），同步更新审批单标题与内容 */
  async update(id: string, body: unknown, user: AuthenticatedUser) {
    const input = parse(applySchema, body);
    const leave = await this.prisma.hrmsLeave.findUnique({ where: { id } });
    if (!leave) throw new NotFoundException('请假记录不存在');
    if (leave.status !== 'pending') throw new ConflictException('只有待审批的请假可以修改');

    const type = await this.prisma.hrmsLeaveType.findUnique({ where: { id: input.typeId } });
    if (!type || !type.isActive) throw new BadRequestException('请假类型不存在或已停用');
    const start = utcDate(input.startDate);
    const end = utcDate(input.endDate);
    if (end < start) throw new BadRequestException('结束日期不能早于开始日期');
    const days = await this.countDays(leave.employeeId, start, end);
    if (days <= 0) throw new BadRequestException('所选区间没有工作日，无需请假');

    const updated = await this.prisma.hrmsLeave.update({
      where: { id },
      data: {
        type: type.code,
        typeId: type.id,
        typeName: type.name,
        startDate: start,
        endDate: end,
        days,
        payRatio: type.payRatio,
        deductMethod: type.deductMethod,
        reason: input.reason,
      },
    });

    if (leave.approvalId) {
      const employee = await this.prisma.hrmsEmployee.findUnique({
        where: { id: leave.employeeId },
        select: { name: true },
      });
      await this.prisma.approvalInstance.updateMany({
        where: { id: leave.approvalId, status: 'pending' },
        data: {
          title: `${employee?.name ?? ''} 的${type.name}申请（${input.startDate} ~ ${input.endDate}）`,
          content: [
            `类型：${type.name}`,
            `时间：${input.startDate} ~ ${input.endDate}（${days} 天）`,
            `原因：${input.reason}`,
            input.handover ? `交接：${input.handover}` : '',
            `计薪：${this.describeRule(type)}`,
            `修改人：${user.username ?? user.id}`,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });
    }
    return updated;
  }

  /** 删除未通过的请假，同时撤销仍在流转的审批单，避免审批中心留下孤儿待办 */
  async remove(id: string) {
    const leave = await this.prisma.hrmsLeave.findUnique({ where: { id } });
    if (!leave) throw new NotFoundException('请假记录不存在');
    if (leave.status === 'approved') throw new ConflictException('已通过的请假不可删除');
    if (leave.approvalId) {
      await this.prisma.approvalInstance.updateMany({
        where: { id: leave.approvalId, status: 'pending' },
        data: { status: 'cancelled', finishedAt: new Date() },
      });
    }
    await this.prisma.hrmsLeave.delete({ where: { id } });
    return { id };
  }

  /** 计薪规则的文字说明，展示在审批内容与前端提示中 */
  describeRule(type: {
    deductMethod: string;
    payRatio: number;
    deductDays: number;
    paid: boolean;
  }): string {
    if (type.deductMethod === 'none') return '不扣工资';
    if (type.deductMethod === 'full') {
      return `按天全额扣减${type.deductDays && type.deductDays !== 1 ? `（每天 ${type.deductDays} 倍日薪）` : ''}`;
    }
    return `按 ${Math.round(type.payRatio * 100)}% 计薪（扣除 ${Math.round((1 - type.payRatio) * 100)}% 日薪）`;
  }

  /** 请假天数：优先按排班天数，其次排除周末的自然日 */
  private async countDays(employeeId: string, start: Date, end: Date): Promise<number> {
    const schedules = await this.prisma.hrmsSchedule.findMany({
      where: {
        employeeId,
        workDate: { gte: start, lte: end },
        status: { not: 'cancelled' },
      },
      select: { workDate: true },
    });
    const scheduled = new Set(schedules.map((item) => dayKey(item.workDate)));
    const monthStart = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    const holidays = await this.prisma.hrmsHoliday.findMany({ where: { date: { gte: start, lte: end } }, select: { date: true, isWorkday: true } });
    const holidayMap = new Map(holidays.map((item) => [dayKey(item.date), item.isWorkday]));
    return overlapDays(start, end, monthStart, monthEnd, scheduled, holidayMap);
  }

  /** 审批通过后把请假区间的排班标记为取消（与审批回写保持一致，供自动通过分支复用） */
  private async syncSchedules(
    leaveId: string,
    employeeId: string,
    start: Date,
    end: Date,
    typeName: string,
  ): Promise<void> {
    await this.prisma.hrmsLeave.update({
      where: { id: leaveId },
      data: { approvedAt: new Date() },
    });
    await this.prisma.hrmsSchedule.updateMany({
      where: {
        employeeId,
        workDate: { gte: start, lte: end },
        status: 'scheduled',
      },
      data: { status: 'cancelled', note: `${typeName}（已审批）` },
    });
  }

  /**
   * 请假审批流程：优先部门负责人 → 兜底管理员。
   * 流程首次使用时按当前组织数据自动创建，之后可在审批中心修改审批人。
   */
  private async ensureLeaveFlow(employee: {
    id: string;
    departmentId: string | null;
  }): Promise<string | null> {
    const exists = await this.prisma.approvalFlow.findFirst({
      where: { code: LEAVE_FLOW_CODE },
    });
    if (exists && !exists.deletedAt) return exists.code;

    const approverIds: string[] = [];
    if (employee.departmentId) {
      const department = await this.prisma.hrmsDepartment.findUnique({
        where: { id: employee.departmentId },
        select: { managerId: true },
      });
      if (department?.managerId) {
        const manager = await this.prisma.hrmsEmployee.findUnique({
          where: { id: department.managerId },
          select: { userId: true },
        });
        if (manager?.userId) approverIds.push(manager.userId);
      }
    }
    if (!approverIds.length) {
      const admins = await this.prisma.userRole.findMany({
        where: { role: { name: 'admin' } },
        select: { userId: true },
        take: 3,
      });
      approverIds.push(...admins.map((item) => item.userId));
    }
    if (!approverIds.length) return null;

    const levels: ApprovalLevel[] = [
      { level: 1, name: '直属审批', approverType: 'user', approverIds },
    ];
    const created = await this.prisma.approvalFlow.upsert({
      where: { tenantId_code: { tenantId: currentTenantId(), code: LEAVE_FLOW_CODE } },
      create: {
        code: LEAVE_FLOW_CODE,
        name: LEAVE_FLOW_NAME,
        description: '由工作台请假申请自动发起：部门负责人审批，未配置负责人时由管理员审批',
        config: toJsonString(levels),
        isActive: true,
      },
      update: { isActive: true, deletedAt: null },
    });
    return created.code;
  }

  /**
   * 工资核算用：当月已通过请假的扣款合计。
   * 日薪 = 底薪 / 应出勤天数；扣款金额按请假类型快照规则计算。
   */
  async deductionFor(
    employeeId: string,
    month: string,
    baseSalary: number,
    workingDays: number,
    // 允许传入事务客户端，工资核算与请假查询保持同一事务快照
    tx: any = this.prisma,
  ): Promise<number> {
    if (!baseSalary || !workingDays) return 0;
    const [year, mon] = month.split('-').map(Number);
    const monthStart = new Date(Date.UTC(year, mon - 1, 1));
    const monthEnd = new Date(Date.UTC(year, mon, 0));
    const dailyRate = baseSalary / workingDays;

    const leaves: Array<{
      startDate: Date;
      endDate: Date;
      payRatio: number;
      deductMethod: string;
      leaveType: { deductMethod: string; payRatio: number; deductDays: number } | null;
    }> = await tx.hrmsLeave.findMany({
      where: {
        employeeId,
        status: 'approved',
        startDate: { lte: monthEnd },
        endDate: { gte: monthStart },
      },
      include: { leaveType: true },
    });
    if (!leaves.length) return 0;

    const schedules: Array<{ workDate: Date }> = await tx.hrmsSchedule.findMany({
      where: { employeeId, workDate: { gte: monthStart, lte: monthEnd } },
      select: { workDate: true },
    });
    const scheduled = new Set<string>(schedules.map((item) => dayKey(item.workDate)));

    let total = 0;
    for (const leave of leaves) {
      const method = leave.leaveType?.deductMethod ?? leave.deductMethod ?? 'ratio';
      if (method === 'none') continue;
      const ratio = leave.leaveType?.payRatio ?? leave.payRatio ?? 1;
      const factor = leave.leaveType?.deductDays ?? 1;
      const days = overlapDays(leave.startDate, leave.endDate, monthStart, monthEnd, scheduled);
      if (days <= 0) continue;
      const perDay = method === 'full' ? dailyRate * factor : dailyRate * factor * (1 - ratio);
      total += days * perDay;
    }
    return Math.round(total * 100) / 100;
  }

  /** 审批步骤（供审批详情展示）：解析审批实例的流转记录 */
  static parseSteps(raw: string | null): Array<Record<string, unknown>> {
    return fromJsonString<Array<Record<string, unknown>>>(raw ?? '[]', []);
  }
}
