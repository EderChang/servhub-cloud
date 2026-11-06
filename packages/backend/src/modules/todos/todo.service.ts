import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

const TEN_MINUTES = 10 * 60 * 1000;

/** 把 YYYY-MM-DD 或 Date 归一化成 UTC 零点，避免时区导致同一天出现两条记录 */
function parseDay(value?: string | Date | null): Date {
  const source = value ? new Date(value instanceof Date ? value : `${value}T00:00:00.000Z`) : new Date();
  if (Number.isNaN(source.getTime())) throw new BadRequestException('日期格式不正确');
  return new Date(Date.UTC(source.getUTCFullYear(), source.getUTCMonth(), source.getUTCDate()));
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export type TodoRecurrence = 'once' | 'daily' | 'weekly' | 'monthly';

export interface CreateTodoInput {
  title: string;
  description?: string;
  assigneeIds: string[];
  recurrence?: TodoRecurrence;
  /** 当日循环次数：检查清单每天要做几次，只有 daily 生效 */
  dailyRepeat?: number;
  startDate?: string;
  endDate?: string | null;
}

/** 周期描述，用于通知与日志文案 */
const RECURRENCE_LABEL: Record<TodoRecurrence, string> = {
  once: '单次',
  daily: '每日循环',
  weekly: '每周循环',
  monthly: '每月循环',
};

/**
 * 判断某一天是否命中循环规则：
 * - weekly  与起始日期同星期几
 * - monthly 与起始日期同一「日」；起始日为 29/30/31 时，短月按当月最后一天执行
 */
function matchesRecurrence(recurrence: string, start: Date, date: Date): boolean {
  const sameDay = dayKey(date) === dayKey(start);
  if (recurrence === 'once') return sameDay;
  if (recurrence === 'daily') return true;
  if (recurrence === 'weekly') return date.getUTCDay() === start.getUTCDay();
  if (recurrence === 'monthly') {
    if (date.getUTCDate() === start.getUTCDate()) return true;
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    return start.getUTCDate() > lastDay && date.getUTCDate() === lastDay;
  }
  return sameDay;
}

@Injectable()
export class TodoService implements OnModuleInit {
  private readonly logger = new Logger(TodoService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    // 每日循环待办：定时补齐当天记录（唯一键幂等，重复执行无副作用）
    const tick = () => {
      this.ensureDate(parseDay()).catch((error) => {
        this.logger.error(`待办日切失败：${error instanceof Error ? error.message : error}`);
      });
    };
    this.timer = setInterval(tick, TEN_MINUTES);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    setTimeout(tick, 20_000).unref?.();
  }

  /** 下发待办（单次 / 每日循环）；notify=false 供批量添加时合并通知 */
  async createTask(
    input: CreateTodoInput,
    user: AuthenticatedUser,
    options?: { notify?: boolean },
  ) {
    const title = String(input.title ?? '').trim();
    if (!title) throw new BadRequestException('请填写待办标题');
    if (title.length > 200) throw new BadRequestException('标题不能超过 200 字');

    const assigneeIds = Array.from(
      new Set((input.assigneeIds ?? []).map((id) => String(id)).filter(Boolean)),
    );
    if (!assigneeIds.length) throw new BadRequestException('请选择接收人');

    const allowed: TodoRecurrence[] = ['once', 'daily', 'weekly', 'monthly'];
    const recurrence: TodoRecurrence = allowed.includes(input.recurrence as TodoRecurrence)
      ? (input.recurrence as TodoRecurrence)
      : 'once';
    // 当日循环次数只对「每日」有意义；其它循环强制 1 次
    const rawRepeat = Math.round(Number(input.dailyRepeat));
    const dailyRepeat =
      recurrence === 'daily' && Number.isFinite(rawRepeat)
        ? Math.min(99, Math.max(1, rawRepeat))
        : 1;
    const startDate = parseDay(input.startDate);
    const endDate = input.endDate ? parseDay(input.endDate) : null;
    if (endDate && endDate < startDate) throw new BadRequestException('结束日期不能早于开始日期');

    const task = await this.prisma.todoTask.create({
      data: {
        title,
        description: String(input.description ?? ''),
        recurrence,
        dailyRepeat,
        startDate,
        endDate,
        assigneeIds: JSON.stringify(assigneeIds),
        createdById: user.id,
      },
    });

    // 今天的（含今天开始的单次）立即生成，未来的交给定时任务
    await this.ensureTaskItems(task, parseDay());

    if (options?.notify !== false) {
      await this.notifications
        .createMany({
          userIds: assigneeIds,
          type: 'todo_assigned',
          title: `新待办：${title}`,
          message:
            recurrence === 'once'
              ? '请在「我的待办」中处理'
              : `${RECURRENCE_LABEL[recurrence]}待办${
                  dailyRepeat > 1 ? `（每日 ${dailyRepeat} 次）` : ''
                }，请在「我的待办」中处理`,
          createdById: user.id,
          data: { event: 'todo_assigned', taskId: task.id, route: '/todos' },
        })
        .catch((error) => {
          this.logger.warn(`待办通知发送失败：${error instanceof Error ? error.message : error}`);
        });
    }

    await this.writeLog({
      taskId: task.id,
      ownerId: user.id,
      action: 'created',
      detail: `下发${RECURRENCE_LABEL[recurrence]}待办「${title}」${
        dailyRepeat > 1 ? `（每日 ${dailyRepeat} 次）` : ''
      }，接收人 ${assigneeIds.length} 人`,
      user,
    });

    return this.withStats(task);
  }

  /**
   * 批量下发：一行一条待办（检查清单常见用法）。
   * 每条独立成任务，通知合并成一条，避免一次粘贴 20 行就弹 20 次。
   */
  async createTasksBatch(inputs: CreateTodoInput[], user: AuthenticatedUser) {
    const list = (inputs ?? []).filter((item) => String(item?.title ?? '').trim());
    if (!list.length) throw new BadRequestException('请填写待办内容');
    if (list.length > 100) throw new BadRequestException('一次最多添加 100 条待办');

    const created: Array<{ id: string; title: string; assigneeIds: string }> = [];
    for (const input of list) {
      const task = await this.createTask(input, user, { notify: false });
      created.push({
        id: String(task.id),
        title: String(task.title),
        assigneeIds: String(task.assigneeIds ?? '[]'),
      });
    }

    const userIds = Array.from(
      new Set(created.flatMap((task) => this.parseAssignees(task.assigneeIds))),
    );
    if (userIds.length) {
      await this.notifications
        .createMany({
          userIds,
          type: 'todo_assigned',
          title: `新增 ${created.length} 条待办`,
          message: created
            .slice(0, 3)
            .map((task) => task.title)
            .join('、') + (created.length > 3 ? ` 等 ${created.length} 条` : ''),
          createdById: user.id,
          data: { event: 'todo_assigned', route: '/todos' },
        })
        .catch((error) => {
          this.logger.warn(`待办通知发送失败：${error instanceof Error ? error.message : error}`);
        });
    }

    return {
      created: created.length,
      assigneeCount: userIds.length,
      tasks: created.map((task) => ({ id: task.id, title: task.title })),
    };
  }

  /** 我下发的待办（含今日完成进度） */
  async listTasks(user: AuthenticatedUser) {
    const tasks = await this.prisma.todoTask.findMany({
      where: { createdById: user.id },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    if (!tasks.length) return [];

    const today = parseDay();
    const ids = tasks.map((task) => task.id);
    const [total, todayRows] = await Promise.all([
      this.prisma.todoItem.groupBy({
        by: ['taskId', 'status'],
        where: { taskId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.todoItem.groupBy({
        by: ['taskId', 'status'],
        where: { taskId: { in: ids }, scheduledDate: today },
        _count: { _all: true },
      }),
    ]);

    const pack = (rows: Array<{ taskId: string; status: string; _count: { _all: number } }>) => {
      const map = new Map<string, { done: number; pending: number }>();
      for (const row of rows) {
        const entry = map.get(row.taskId) ?? { done: 0, pending: 0 };
        if (row.status === 'done') entry.done += row._count._all;
        else entry.pending += row._count._all;
        map.set(row.taskId, entry);
      }
      return map;
    };
    const totalMap = pack(total);
    const todayMap = pack(todayRows);

    return tasks.map((task) => {
      const all = totalMap.get(task.id) ?? { done: 0, pending: 0 };
      const day = todayMap.get(task.id) ?? { done: 0, pending: 0 };
      return {
        id: task.id,
        title: task.title,
        description: task.description,
        recurrence: task.recurrence,
        dailyRepeat: task.dailyRepeat,
        startDate: dayKey(task.startDate),
        endDate: task.endDate ? dayKey(task.endDate) : null,
        status: task.status,
        assigneeCount: this.parseAssignees(task.assigneeIds).length,
        todayDone: day.done,
        todayTotal: day.done + day.pending,
        doneTotal: all.done,
        itemTotal: all.done + all.pending,
        createdAt: task.createdAt,
      };
    });
  }

  /** 停止循环下发 */
  async stopTask(id: string, user: AuthenticatedUser) {
    const task = await this.prisma.todoTask.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('待办不存在');
    if (task.createdById !== user.id) throw new ForbiddenException('只能停止自己下发的待办');
    await this.prisma.todoTask.update({ where: { id }, data: { status: 'stopped' } });
    await this.writeLog({
      taskId: task.id,
      ownerId: task.createdById,
      action: 'stopped',
      detail: `停止循环下发「${task.title}」`,
      user,
    });
    return { success: true };
  }

  /** 删除待办（含已生成的待办项）；日志保留以便追溯 */
  async deleteTask(id: string, user: AuthenticatedUser) {
    const task = await this.prisma.todoTask.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('待办不存在');
    const isAdmin = user.roles?.includes('admin');
    if (task.createdById !== user.id && !isAdmin) {
      throw new ForbiddenException('只能删除自己下发的待办');
    }
    const removed = await this.prisma.todoItem.count({ where: { taskId: id } });
    await this.prisma.$transaction([
      this.prisma.todoItem.deleteMany({ where: { taskId: id } }),
      this.prisma.todoTask.delete({ where: { id } }),
    ]);
    await this.writeLog({
      taskId: task.id,
      ownerId: task.createdById,
      action: 'deleted',
      detail: `删除待办「${task.title}」及 ${removed} 条待办记录`,
      user,
    });
    return { success: true, removed };
  }

  /** 操作日志：管理员可看全部，普通用户只看自己下发的 */
  async listLogs(
    user: AuthenticatedUser,
    options?: { taskId?: string; page?: number; pageSize?: number },
  ) {
    const page = Math.max(1, Number(options?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(options?.pageSize) || 20));
    const isAdmin = user.roles?.includes('admin');

    const where: Record<string, unknown> = {};
    if (options?.taskId) where.taskId = options.taskId;
    if (!isAdmin) where.ownerId = user.id;

    const [items, total] = await Promise.all([
      this.prisma.todoLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.todoLog.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  /** 我的待办：按日期查询，返回已完成/未完成 */
  async myDay(user: AuthenticatedUser, dateInput?: string) {
    const date = parseDay(dateInput);
    await this.ensureDate(date);

    const items = await this.prisma.todoItem.findMany({
      where: { assigneeId: user.id, scheduledDate: date },
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    });
    const tasks = items.length
      ? await this.prisma.todoTask.findMany({
          where: { id: { in: items.map((item) => item.taskId) } },
          select: { id: true, recurrence: true, createdById: true },
        })
      : [];
    const taskMap = new Map(tasks.map((task) => [task.id, task]));

    const pending = items.filter((item) => item.status !== 'done');
    const done = items.filter((item) => item.status === 'done');

    return {
      date: dayKey(date),
      counts: { total: items.length, pending: pending.length, done: done.length },
      items: items.map((item) => ({
        id: item.id,
        taskId: item.taskId,
        title: item.title,
        description: item.description,
        status: item.status,
        scheduledDate: dayKey(item.scheduledDate),
        completedAt: item.completedAt,
        targetCount: item.targetCount,
        completedCount: item.completedCount,
        recurrence: taskMap.get(item.taskId)?.recurrence ?? 'once',
      })),
    };
  }

  /** 勾选完成 / 取消完成：当日循环 N 次的清单每点一次记 1 次 */
  async toggleItem(id: string, user: AuthenticatedUser, done: boolean) {
    const item = await this.prisma.todoItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('待办不存在');
    if (item.assigneeId !== user.id) throw new ForbiddenException('只能处理自己的待办');

    const target = Math.max(1, item.targetCount ?? 1);
    const current = Math.max(
      0,
      item.completedCount ?? (item.status === 'done' ? target : 0),
    );
    const nextCount = done ? Math.min(target, current + 1) : Math.max(0, current - 1);
    const status = nextCount >= target ? 'done' : 'pending';

    const updated = await this.prisma.todoItem.update({
      where: { id },
      data: {
        completedCount: nextCount,
        status,
        completedAt: status === 'done' ? item.completedAt ?? new Date() : null,
      },
    });
    const task = await this.prisma.todoTask.findUnique({
      where: { id: item.taskId },
      select: { title: true, createdById: true },
    });
    const times = target > 1 ? `（${nextCount}/${target} 次）` : '';
    await this.writeLog({
      taskId: item.taskId,
      itemId: item.id,
      ownerId: task?.createdById ?? null,
      action: updated.status === 'done' ? 'completed' : 'reopened',
      detail: `${updated.status === 'done' ? '完成' : '取消完成'}待办「${item.title}」${times}（${dayKey(item.scheduledDate)}）`,
      user,
    });

    return {
      id: updated.id,
      status: updated.status,
      completedAt: updated.completedAt,
      completedCount: updated.completedCount,
      targetCount: target,
    };
  }

  // ─────────────── 内部 ───────────────

  /** 写操作日志：失败不影响主流程 */
  private async writeLog(entry: {
    taskId: string;
    itemId?: string;
    ownerId?: string | null;
    action: string;
    detail: string;
    user: AuthenticatedUser;
  }) {
    const name =
      [entry.user.lastName, entry.user.firstName].filter(Boolean).join('') || entry.user.username;
    try {
      await this.prisma.todoLog.create({
        data: {
          taskId: entry.taskId,
          itemId: entry.itemId,
          ownerId: entry.ownerId ?? null,
          action: entry.action,
          detail: entry.detail,
          operatorId: entry.user.id,
          operatorName: name,
        },
      });
    } catch (error) {
      this.logger.warn(`待办日志写入失败：${error instanceof Error ? error.message : error}`);
    }
  }

  private parseAssignees(raw: string): string[] {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }

  private async withStats<T extends { id: string }>(task: T) {
    const counts = await this.prisma.todoItem.groupBy({
      by: ['status'],
      where: { taskId: task.id },
      _count: { _all: true },
    });
    const done = counts.find((row) => row.status === 'done')?._count._all ?? 0;
    const pending = counts.find((row) => row.status === 'pending')?._count._all ?? 0;
    return { ...task, doneTotal: done, itemTotal: done + pending };
  }

  private async ensureDate(date: Date) {
    const tasks = await this.prisma.todoTask.findMany({
      where: {
        status: 'active',
        startDate: { lte: date },
        OR: [{ endDate: null }, { endDate: { gte: date } }],
      },
    });
    for (const task of tasks) {
      await this.ensureTaskItems(task, date);
    }
  }

  private async ensureTaskItems(
    task: { id: string; title: string; description: string; recurrence: string; dailyRepeat: number; startDate: Date; endDate: Date | null; status: string; assigneeIds: string },
    date: Date,
  ) {
    if (task.status !== 'active') return;
    if (date < task.startDate) return;
    if (task.endDate && date > task.endDate) return;
    if (!matchesRecurrence(task.recurrence, task.startDate, date)) return;

    const assignees = this.parseAssignees(task.assigneeIds);
    if (!assignees.length) return;

    // 用 upsert 保证幂等（SQLite/PostgreSQL 都支持复合唯一键），
    // update 留空：已存在的记录不能被重置，否则会清掉用户已勾选的完成状态
    for (const assigneeId of assignees) {
      await this.prisma.todoItem.upsert({
        where: {
          taskId_assigneeId_scheduledDate: { taskId: task.id, assigneeId, scheduledDate: date },
        },
        create: {
          taskId: task.id,
          title: task.title,
          description: task.description,
          assigneeId,
          scheduledDate: date,
          targetCount: Math.max(1, task.dailyRepeat ?? 1),
        },
        update: {},
      });
    }
  }
}
