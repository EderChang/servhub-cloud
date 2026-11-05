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

export interface CreateTodoInput {
  title: string;
  description?: string;
  assigneeIds: string[];
  recurrence?: 'once' | 'daily';
  startDate?: string;
  endDate?: string | null;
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

  /** 下发待办（单次 / 每日循环） */
  async createTask(input: CreateTodoInput, user: AuthenticatedUser) {
    const title = String(input.title ?? '').trim();
    if (!title) throw new BadRequestException('请填写待办标题');
    if (title.length > 200) throw new BadRequestException('标题不能超过 200 字');

    const assigneeIds = Array.from(
      new Set((input.assigneeIds ?? []).map((id) => String(id)).filter(Boolean)),
    );
    if (!assigneeIds.length) throw new BadRequestException('请选择接收人');

    const recurrence = input.recurrence === 'daily' ? 'daily' : 'once';
    const startDate = parseDay(input.startDate);
    const endDate = input.endDate ? parseDay(input.endDate) : null;
    if (endDate && endDate < startDate) throw new BadRequestException('结束日期不能早于开始日期');

    const task = await this.prisma.todoTask.create({
      data: {
        title,
        description: String(input.description ?? ''),
        recurrence,
        startDate,
        endDate,
        assigneeIds: JSON.stringify(assigneeIds),
        createdById: user.id,
      },
    });

    // 今天的（含今天开始的单次）立即生成，未来的交给定时任务
    await this.ensureTaskItems(task, parseDay());

    await this.notifications
      .createMany({
        userIds: assigneeIds,
        type: 'todo_assigned',
        title: `新待办：${title}`,
        message: recurrence === 'daily' ? '每日循环待办，请在「我的待办」中处理' : '请在「我的待办」中处理',
        createdById: user.id,
        data: { event: 'todo_assigned', taskId: task.id, route: '/todos' },
      })
      .catch((error) => {
        this.logger.warn(`待办通知发送失败：${error instanceof Error ? error.message : error}`);
      });

    return this.withStats(task);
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
    return { success: true };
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
        recurrence: taskMap.get(item.taskId)?.recurrence ?? 'once',
      })),
    };
  }

  /** 勾选完成 / 取消完成 */
  async toggleItem(id: string, user: AuthenticatedUser, done: boolean) {
    const item = await this.prisma.todoItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('待办不存在');
    if (item.assigneeId !== user.id) throw new ForbiddenException('只能处理自己的待办');
    const updated = await this.prisma.todoItem.update({
      where: { id },
      data: { status: done ? 'done' : 'pending', completedAt: done ? new Date() : null },
    });
    return { id: updated.id, status: updated.status, completedAt: updated.completedAt };
  }

  // ─────────────── 内部 ───────────────

  private parseAssignees(raw: string): string[] {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }

  private async withStats(task: { id: string; [key: string]: unknown }) {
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
    task: { id: string; title: string; description: string; recurrence: string; startDate: Date; endDate: Date | null; status: string; assigneeIds: string },
    date: Date,
  ) {
    if (task.status !== 'active') return;
    if (date < task.startDate) return;
    if (task.endDate && date > task.endDate) return;
    if (task.recurrence !== 'daily' && dayKey(date) !== dayKey(task.startDate)) return;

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
        },
        update: {},
      });
    }
  }
}
