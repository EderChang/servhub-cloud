import { currentTenantId, tenantSingletonId } from '../../common/tenant';
import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils/index';

// ====== 通用工具函数 ======

function extractField(data: unknown, field: string): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  return (data as Record<string, unknown>)[field];
}

function toStr(value: unknown, def = ''): string {
  return value == null || value === '' ? def : String(value);
}

function toNum(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function formatDate(date: Date): string {
  const y = date.getFullYear().toString();
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const d = date.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function bucketMins(m: number): string {
  if (m <= 15) return '0-15min';
  if (m <= 30) return '15-30min';
  if (m <= 60) return '30-60min';
  return '60min+';
}

const RESOLVED_STATUSES = ['resolved', 'closed'];
const DURATION_BUCKETS = ['0-15min', '15-30min', '30-60min', '60min+'];

// 内置枚举回退标签（当 FieldDef 中未配置时使用）
const FALLBACK_PRIORITY_LABELS: Record<string, string> = {
  low: '低', medium: '中', high: '高', urgent: '紧急',
};
const FALLBACK_STATUS_LABELS: Record<string, string> = {
  open: '待处理', inProgress: '处理中', pending: '挂起',
  resolved: '已解决', closed: '已关闭', reopened: '已重开',
};

interface EnumLabelResolver {
  priority: (key: string) => string;
  status: (key: string) => string;
  type: (key: string) => string;
}

// ====== 类型定义 ======

interface TicketRow {
  id: string;
  name: string;
  data: Record<string, unknown>;
  assignedTeamId: string | null;
  assignedToId: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ActivityRow {
  id: string;
  entityId: string;
  type: string;
  data: string | null;
  createdAt: Date;
}

interface LifecycleTimestamps {
  firstResponseAt?: Date;
  resolvedAt?: Date;
  closedAt?: Date;
  assignedAt?: Date;
}

interface EnrichedTicket {
  row: TicketRow;
  lifecycle: LifecycleTimestamps;
  responseMins?: number;
  processingMins?: number;
  resolveMins?: number;
  closureMins?: number;
  status: string;
  priority: string;
  type: string;
}

interface WorkInterval {
  start: Date;
  end: Date;
}

interface WorkHoursConfig {
  workdays: number[]; // 0=周日..6=周六
  dailyStartTime: string; // HH:mm
  dailyEndTime: string; // HH:mm
  breakMinutes: number;
  holidays: string[]; // YYYY-MM-DD
  extraWorkdays: string[]; // YYYY-MM-DD
  timezone: string;
}

const DEFAULT_WORK_HOURS: WorkHoursConfig = {
  workdays: [1, 2, 3, 4, 5],
  dailyStartTime: '09:00',
  dailyEndTime: '18:00',
  breakMinutes: 0,
  holidays: [],
  extraWorkdays: [],
  timezone: 'Asia/Shanghai',
};

function parseJsonArray<T>(raw: string | null | undefined, def: T[]): T[] {
  if (!raw) return def;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : def;
  } catch {
    return def;
  }
}

function parseTimeParts(time: string): [number, number] {
  const [h, m] = (time || '00:00')
    .split(':')
    .map((n) => Number(n) || 0);
  return [h, m];
}

// 获取指定时区在某时刻的 UTC 偏移量（分钟）
// 例如 Asia/Shanghai 在任意时刻返回 480（UTC+8）
function getTzOffsetMinutes(timezone: string, date: Date): number {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const parts = dtf.formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const tzAsUTC = Date.UTC(
      parseInt(map.year),
      parseInt(map.month) - 1,
      parseInt(map.day),
      parseInt(map.hour === '24' ? '0' : map.hour),
      parseInt(map.minute),
    );
    return Math.round((tzAsUTC - date.getTime()) / 60000);
  } catch {
    // 时区无效时回退到服务器本地偏移
    return -date.getTimezoneOffset();
  }
}

// 在指定时区中，获取 date 对应的日期 key (YYYY-MM-DD)
function getTzDateKey(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return formatDate(date);
  }
}

// 在指定时区中，获取 date 对应的星期几 (0=周日..6=周六)
function getTzDayOfWeek(date: Date, timezone: string): number {
  try {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
    }).format(date);
    const map: Record<string, number> = {
      Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
    };
    return map[weekday] ?? 0;
  } catch {
    return date.getDay();
  }
}

// 在指定时区中，构造 "某天 HH:mm" 对应的 UTC Date
function createTzDateTime(
  date: Date,
  timezone: string,
  hours: number,
  minutes: number,
): Date {
  // 先获取该 date 在目标时区中的年月日
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const year = parseInt(map.year);
  const month = parseInt(map.month) - 1;
  const day = parseInt(map.day);
  // 构造一个"假装是 UTC"的时间戳来探测偏移量
  const tentative = new Date(Date.UTC(year, month, day, hours, minutes, 0));
  const offset = getTzOffsetMinutes(timezone, tentative);
  // 实际 UTC 时间 = 假装 UTC - 偏移量
  return new Date(tentative.getTime() - offset * 60000);
}

type SlaPolicyRow = {
  id: string;
  ticketType: string | null;
  priority: string | null;
  teamId: string | null;
  responseTargetMins: number;
  resolveTargetMins: number;
  useWorkHours: boolean;
};

@Injectable()
export class AnalysisService {
  private readonly logger = new Logger(AnalysisService.name);

  // ====== 分析数据缓存 ======
  // 看板多个分析接口并发时各自全量查询工单+活动，内存峰值可超 500MB
  // 触发 cgroup OOM（SIGKILL 137，nginx 502）。这里按日期范围
  // 缓存原始数据（TTL 5 分钟），并发请求复用同一份数据，内存与 DB 压力数倍下降。
  private static readonly ANALYSIS_CACHE_TTL_MS = 5 * 60 * 1000;
  private readonly analysisCache = new Map<string, { value: unknown; expiresAt: number }>();

  private async cachedAnalysis<T>(key: string, producer: () => Promise<T>): Promise<T> {
    // 缓存 key 必须带租户前缀：这些都是全量统计结果，一旦跨租户复用，
    // A 租户的工单量/质检分会被原样返回给 B 租户，属于最严重的数据泄露。
    const scopedKey = `${currentTenantId()}::${key}`;
    const now = Date.now();
    const hit = this.analysisCache.get(scopedKey);
    if (hit && hit.expiresAt > now) return hit.value as T;
    const value = await producer();
    this.analysisCache.set(scopedKey, { value, expiresAt: now + AnalysisService.ANALYSIS_CACHE_TTL_MS });
    // 条目过多时顺手清掉已过期条目，防止缓存无限增长
    if (this.analysisCache.size > 64) {
      for (const [k, entry] of this.analysisCache) {
        if (entry.expiresAt <= now) this.analysisCache.delete(k);
      }
    }
    return value;
  }

  constructor(private readonly prisma: PrismaService) {}

  // ====== 基础数据加载 ======

  /**
   * 从 FieldDef 动态读取 Ticket 实体 status/priority/type 的 enumOptions 作为标签映射
   * 回退到内置常量，避免硬编码与业务配置不一致（如 type 为拼音值时无法显示中文）
   */
  private async loadEnumLabelResolver(): Promise<EnumLabelResolver> {
    const entityId = await this.getTicketEntityId();
    const empty = (k: string) => k;
    if (!entityId) {
      return {
        priority: (k) => FALLBACK_PRIORITY_LABELS[k] ?? k,
        status: (k) => FALLBACK_STATUS_LABELS[k] ?? k,
        type: empty,
      };
    }
    const fields = await this.prisma.fieldDef.findMany({
      where: { entityId, name: { in: ['status', 'priority', 'type'] } },
      select: { name: true, options: true },
    });
    const build = (name: string, fallback: Record<string, string>): ((k: string) => string) => {
      const field = fields.find((f) => f.name === name);
      if (!field?.options) return (k: string) => fallback[k] ?? k;
      try {
        const parsed = fromJsonString<{ enumOptions?: Array<{ value: string; label: string }> }>(
          field.options as string | null,
          {},
        );
        const opts = parsed?.enumOptions;
        if (!Array.isArray(opts)) return (k: string) => fallback[k] ?? k;
        const map = new Map<string, string>();
        for (const opt of opts) {
          if (opt?.value != null) map.set(String(opt.value), opt.label ?? String(opt.value));
        }
        return (k: string) => {
          if (map.has(k)) return map.get(k)!;
          if (fallback[k]) return fallback[k];
          return k;
        };
      } catch {
        return (k: string) => fallback[k] ?? k;
      }
    };
    return {
      priority: build('priority', FALLBACK_PRIORITY_LABELS),
      status: build('status', FALLBACK_STATUS_LABELS),
      type: build('type', {}),
    };
  }

  private async getTicketEntityId(): Promise<string | null> {
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      select: { id: true },
    });
    return entity?.id ?? null;
  }

  private async getTicketRecords(
    startDate?: Date,
    endDate?: Date,
    teamId?: string,
  ): Promise<TicketRow[]> {
    const key = `records:${startDate?.toISOString() ?? 'all'}:${endDate?.toISOString() ?? 'all'}:${teamId ?? 'all'}`;
    return this.cachedAnalysis(key, async () => {
      const entityId = await this.getTicketEntityId();
      if (!entityId) return [];

      const where: Prisma.RecordWhereInput = { entityId, deletedAt: null };
      if (startDate || endDate) {
        where.createdAt = {};
        if (startDate) where.createdAt.gte = startDate;
        if (endDate) where.createdAt.lte = endDate;
      }
      if (teamId) where.assignedTeamId = teamId;

      const records = await this.prisma.record.findMany({
        where,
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
        id: r.id,
        name: r.name,
        data: fromJsonString<Record<string, unknown>>(r.data as string | null, {}),
        assignedTeamId: r.assignedTeamId,
        assignedToId: r.assignedToId,
        createdById: r.createdById,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
    });
  }

  private async getTicketActivities(
    ticketIds: string[],
  ): Promise<Map<string, ActivityRow[]>> {
    const key = `activities:${ticketIds.length}:${ticketIds.slice().sort((a, b) => a.localeCompare(b)).join(',')}`;
    return this.cachedAnalysis(key, async () => {
      const map = new Map<string, ActivityRow[]>();
      if (ticketIds.length === 0) return map;
      const acts = await this.prisma.activity.findMany({
        where: { entityType: 'Ticket', entityId: { in: ticketIds } },
        select: { id: true, entityId: true, type: true, data: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const a of acts) {
        const arr = map.get(a.entityId) ?? [];
        arr.push({
          id: a.id,
          entityId: a.entityId,
          type: a.type,
          data: a.data,
          createdAt: a.createdAt,
        });
        map.set(a.entityId, arr);
      }
      return map;
    });
  }

  private deriveLifecycleTimestamps(
    activities: ActivityRow[],
  ): LifecycleTimestamps {
    const sorted = activities
      .filter((a) => a.createdAt)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let firstResponseAt: Date | undefined;
    let resolvedAt: Date | undefined;
    let closedAt: Date | undefined;
    let assignedAt: Date | undefined;

    for (const act of sorted) {
      if (act.type === 'assign' && !assignedAt) {
        assignedAt = act.createdAt;
      }
      if (act.type === 'update' && act.data) {
        const changes = fromJsonString<{ changes?: Record<string, { from: unknown; to: unknown }> }>(
          act.data,
          {},
        ).changes;
        if (changes?.status) {
          const to = String(changes.status.to);
          if (to === 'inProgress' && !firstResponseAt) firstResponseAt = act.createdAt;
          if (to === 'resolved' && !resolvedAt) resolvedAt = act.createdAt;
          if (to === 'closed' && !closedAt) closedAt = act.createdAt;
          // closed 也视为已解决（问题已处理完毕）
          if (to === 'closed' && !resolvedAt) resolvedAt = act.createdAt;
        }
      }
    }
    return { firstResponseAt, resolvedAt, closedAt, assignedAt };
  }

  private enrichOne(
    row: TicketRow,
    activities: ActivityRow[],
    workCtx?: {
      intervals: Map<string, WorkInterval[]>;
      breakMinutes: number;
      timezone: string;
    },
  ): EnrichedTicket {
    const lifecycle = this.deriveLifecycleTimestamps(activities);
    const status = toStr(extractField(row.data, 'status'), 'open');
    const priority = toStr(extractField(row.data, 'priority'), 'medium');
    const type = toStr(extractField(row.data, 'type'), 'question');

    // 提供工作时段上下文时按配置的工作时间计算时长（与 SLA 口径一致），
    // 未提供时回退为自然时间（保持旧行为）
    const minutesBetween = (from: Date, to: Date): number => {
      if (!workCtx) {
        return Math.round((to.getTime() - from.getTime()) / 60000);
      }
      return this.workMinutesWithIntervals(
        from,
        to,
        workCtx.intervals,
        workCtx.breakMinutes,
        workCtx.timezone,
      );
    };

    const responseMins = lifecycle.firstResponseAt
      ? minutesBetween(row.createdAt, lifecycle.firstResponseAt)
      : undefined;
    const resolveMins = lifecycle.resolvedAt
      ? minutesBetween(row.createdAt, lifecycle.resolvedAt)
      : undefined;
    const processingMins =
      lifecycle.firstResponseAt && lifecycle.resolvedAt
        ? minutesBetween(lifecycle.firstResponseAt, lifecycle.resolvedAt)
        : undefined;
    const closureMins = lifecycle.closedAt
      ? minutesBetween(row.createdAt, lifecycle.closedAt)
      : undefined;

    return {
      row,
      lifecycle,
      responseMins,
      processingMins,
      resolveMins,
      closureMins,
      status,
      priority,
      type,
    };
  }

  private async loadContext(rows: TicketRow[]): Promise<{
    actMap: Map<string, ActivityRow[]>;
    enriched: EnrichedTicket[];
  }> {
    const actMap = await this.getTicketActivities(rows.map((r) => r.id));
    // 预加载工作时间区间：让全链路时长、切片、流转效率、时序负载等指标
    // 统一按配置的工作时间计算（与 SLA 口径一致），避免逐单查询。
    // 范围必须覆盖最早工单创建时间，否则早于查询起点创建的工单
    // 在计算工作时间时找不到对应日期的工作时段。
    let workCtx:
      | {
          intervals: Map<string, WorkInterval[]>;
          breakMinutes: number;
          timezone: string;
        }
      | undefined;
    if (rows.length > 0) {
      const earliest = new Date(Math.min(...rows.map((r) => r.createdAt.getTime())));
      const built = await this.buildWorkIntervals(earliest, new Date());
      workCtx = {
        intervals: built.intervals,
        breakMinutes: built.breakMinutes,
        timezone: built.timezone,
      };
    }
    const enriched = rows.map((r) => this.enrichOne(r, actMap.get(r.id) ?? [], workCtx));
    return { actMap, enriched };
  }

  // ====== 工作时间设置与计算 (基于配置，不再依赖班表) ======

  async getWorkHoursSetting(): Promise<WorkHoursConfig> {
    try {
      const row = await this.prisma.workHoursSetting.findUnique({
        where: { id: tenantSingletonId() },
      });
      if (row) {
        return {
          workdays: parseJsonArray<number>(row.workdays, DEFAULT_WORK_HOURS.workdays),
          dailyStartTime: row.dailyStartTime,
          dailyEndTime: row.dailyEndTime,
          breakMinutes: row.breakMinutes,
          holidays: parseJsonArray<string>(row.holidays, []),
          extraWorkdays: parseJsonArray<string>(row.extraWorkdays, []),
          timezone: row.timezone,
        };
      }
    } catch {
      // 表尚未迁移时回退到默认配置
    }
    return { ...DEFAULT_WORK_HOURS };
  }

  async saveWorkHoursSetting(config: Partial<WorkHoursConfig>): Promise<WorkHoursConfig> {
    const current = await this.getWorkHoursSetting();
    const merged: WorkHoursConfig = { ...current, ...config };
    const data = {
      workdays: JSON.stringify(merged.workdays),
      dailyStartTime: merged.dailyStartTime,
      dailyEndTime: merged.dailyEndTime,
      breakMinutes: merged.breakMinutes,
      holidays: JSON.stringify(merged.holidays),
      extraWorkdays: JSON.stringify(merged.extraWorkdays),
      timezone: merged.timezone,
    };
    await this.prisma.workHoursSetting.upsert({
      where: { id: tenantSingletonId() },
      create: { id: tenantSingletonId(), ...data },
      update: data,
    });
    return merged;
  }

  // 根据工作时间配置生成 [start, end] 区间内每天的工作时段
  // 使用配置时区（如 Asia/Shanghai）计算工作日和工作时段，避免服务器本地时区偏差
  private async buildWorkIntervals(
    start: Date,
    end: Date,
  ): Promise<{
    intervals: Map<string, WorkInterval[]>;
    breakMinutes: number;
    timezone: string;
  }> {
    const config = await this.getWorkHoursSetting();
    const tz = config.timezone || 'Asia/Shanghai';
    const intervals = new Map<string, WorkInterval[]>();
    const holidays = new Set(config.holidays);
    const extraWorkdays = new Set(config.extraWorkdays);
    const workdays = new Set(config.workdays);
    const [sh, sm] = parseTimeParts(config.dailyStartTime);
    const [eh, em] = parseTimeParts(config.dailyEndTime);

    // 以目标时区日期为基准逐天推进（用日期 key 字符串比较，防止 UTC 跨天正负偏移漏最后一天）
    const startKey = getTzDateKey(start, tz);
    const endKey = getTzDateKey(end, tz);
    // 从 startKey 当天 00:00 UTC 开始，保证 cursor 推进时能完整覆盖目标时区的日期范围
    const cursor = new Date(Date.parse(startKey + 'T00:00:00Z'));
    // 最多迭代 400 天，防止极端区间导致死循环
    let guard = 0;
    while (guard < 400) {
      guard++;
      const key = getTzDateKey(cursor, tz);
      if (key > endKey) break;
      const isHoliday = holidays.has(key);
      const isExtra = extraWorkdays.has(key);
      const dow = getTzDayOfWeek(cursor, tz);
      const isWorkday = isExtra || (!isHoliday && workdays.has(dow));
      if (isWorkday) {
        // 在目标时区构造当天 sh:sm ~ eh:em 对应的 UTC 时间
        const ds = createTzDateTime(cursor, tz, sh, sm);
        const de = createTzDateTime(cursor, tz, eh, em);
        if (de.getTime() > ds.getTime()) {
          intervals.set(key, [{ start: ds, end: de }]);
        }
      }
      // 推进到下一天（UTC +24h）
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return { intervals, breakMinutes: config.breakMinutes, timezone: tz };
  }

  // 计算两个时间点之间的有效工作分钟数
  // 使用与 buildWorkIntervals 相同的时区日期 key 来查找工作时段
  private workMinutesWithIntervals(
    start: Date,
    end: Date,
    intervals: Map<string, WorkInterval[]>,
    breakMinutes = 0,
    timezone = 'Asia/Shanghai',
  ): number {
    if (start.getTime() >= end.getTime()) return 0;
    const startMs = start.getTime();
    const endMs = end.getTime();
    let total = 0;
    // 同样使用目标时区日期迭代，保证不跨天漏算
    const startKey = getTzDateKey(start, timezone);
    const endKey = getTzDateKey(end, timezone);
    const cursor = new Date(Date.parse(startKey + 'T00:00:00Z'));
    let guard = 0;
    while (guard < 400) {
      guard++;
      const key = getTzDateKey(cursor, timezone);
      if (key > endKey) break;
      const dayIntervals = intervals.get(key) ?? [];
      for (const iv of dayIntervals) {
        const lo = Math.max(iv.start.getTime(), startMs);
        const hi = Math.min(iv.end.getTime(), endMs);
        if (lo < hi) {
          const overlap = (hi - lo) / 60000;
          // 工单覆盖完整工作日时扣减当日休息时长
          const fullDay = lo <= iv.start.getTime() && hi >= iv.end.getTime();
          total += fullDay && breakMinutes > 0
            ? Math.max(0, overlap - breakMinutes)
            : overlap;
        }
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return Math.round(total);
  }

  private async calculateWorkMinutes(
    start: Date,
    end: Date,
  ): Promise<number> {
    const { intervals, breakMinutes, timezone } = await this.buildWorkIntervals(start, end);
    return this.workMinutesWithIntervals(start, end, intervals, breakMinutes, timezone);
  }

  // ====== SLA 达标分析 ======

  private matchSlaPolicy(
    policies: SlaPolicyRow[],
    ticketType: string,
    priority: string,
    teamId?: string,
  ): SlaPolicyRow | null {
    let best: SlaPolicyRow | null = null;
    let bestScore = -1;
    for (const p of policies) {
      if (p.ticketType !== null && p.ticketType !== ticketType) continue;
      if (p.priority !== null && p.priority !== priority) continue;
      if (p.teamId !== null && p.teamId !== (teamId ?? null)) continue;
      let score = 0;
      if (p.ticketType === ticketType) score += 4;
      if (p.priority === priority) score += 2;
      if (p.teamId !== null && p.teamId === teamId) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  async getSlaAnalysis(params: {
    startDate?: string;
    endDate?: string;
    teamId?: string;
  }): Promise<{
    total: number;
    compliant: number;
    overdue: number;
    complianceRate: number;
    avgResponseMins: number;
    avgResolveMins: number;
    overdueTickets: Array<{
      ticketId: string;
      ticketName: string;
      priority: string;
      priorityLabel: string;
      type: string;
      typeLabel: string;
      createdAt: string;
      dueDate?: string;
      responseMins?: number;
      resolveMins?: number;
      responseTarget: number;
      resolveTarget: number;
      status: string;
      statusLabel: string;
    }>;
    byPriority: Array<{ priority: string; priorityLabel: string; total: number; compliant: number; rate: number }>;
    byType: Array<{ type: string; typeLabel: string; total: number; compliant: number; rate: number }>;
  }> {
    const startDate = params.startDate ? new Date(params.startDate) : undefined;
    const endDate = params.endDate ? new Date(params.endDate) : undefined;
    const teamId = params.teamId;
    const resolver = await this.loadEnumLabelResolver();
    const rows = await this.getTicketRecords(startDate, endDate, teamId);
    const actMap = await this.getTicketActivities(rows.map((r) => r.id));
    const policies = (await this.prisma.slaPolicy.findMany({
      where: { isActive: true },
    })) as SlaPolicyRow[];
    const now = new Date();

    // 预加载工作时间区间 (基于工作时间配置，避免逐单查询)
    // 注意：rangeStart 必须覆盖所有工单的创建日期，否则早于 startDate 创建的工单
    //       在计算工作时间时找不到对应日期的工作时段，导致计时为 0
    let workIntervals: Map<string, WorkInterval[]> | undefined;
    let workBreakMinutes = 0;
    let workTimezone = 'Asia/Shanghai';
    const ensureIntervals = async (): Promise<Map<string, WorkInterval[]>> => {
      if (!workIntervals) {
        const earliestTicket = rows.length > 0
          ? new Date(Math.min(...rows.map((r) => r.createdAt.getTime())))
          : undefined;
        // 取 startDate 和最早工单创建时间的较小值，确保覆盖所有工单
        const rangeStart = earliestTicket
          ? (startDate
            ? new Date(Math.min(startDate.getTime(), earliestTicket.getTime()))
            : earliestTicket)
          : (startDate ?? new Date(now.getTime() - 30 * 86400000));
        const rangeEnd = endDate ?? now;
        const built = await this.buildWorkIntervals(rangeStart, rangeEnd);
        workIntervals = built.intervals;
        workBreakMinutes = built.breakMinutes;
        workTimezone = built.timezone;
      }
      return workIntervals;
    };

    let total = 0;
    let compliant = 0;
    let overdue = 0;
    const responseMinsList: number[] = [];
    const resolveMinsList: number[] = [];
    const overdueTickets: Array<{
      ticketId: string;
      ticketName: string;
      priority: string;
      priorityLabel: string;
      type: string;
      typeLabel: string;
      createdAt: string;
      dueDate?: string;
      responseMins?: number;
      resolveMins?: number;
      responseTarget: number;
      resolveTarget: number;
      status: string;
      statusLabel: string;
    }> = [];
    const byPriorityMap = new Map<string, { total: number; compliant: number }>();
    const byTypeMap = new Map<string, { total: number; compliant: number }>();

    for (const row of rows) {
      total++;
      const status = toStr(extractField(row.data, 'status'), 'open');
      const priority = toStr(extractField(row.data, 'priority'), 'medium');
      const type = toStr(extractField(row.data, 'type'), 'question');
      const acts = actMap.get(row.id) ?? [];
      const lc = this.deriveLifecycleTimestamps(acts);
      const effectiveTeamId = teamId ?? row.assignedTeamId ?? undefined;
      const policy = this.matchSlaPolicy(policies, type, priority, effectiveTeamId);
      const responseTarget = policy?.responseTargetMins ?? 60;
      const resolveTarget = policy?.resolveTargetMins ?? 1440;
      const useWorkHours = policy?.useWorkHours ?? true;
      const intervals = await ensureIntervals();

      // 无首次响应记录时用解决时间兜底：已解决的工单最迟在解决时已响应，
      // 避免「创建→现在」把快速解决的工单误判为响应超时；仍未解决的才回退到当前时间
      const respEnd = lc.firstResponseAt ?? lc.resolvedAt ?? now;
      const responseMins = useWorkHours
        ? this.workMinutesWithIntervals(row.createdAt, respEnd, intervals, workBreakMinutes, workTimezone)
        : Math.round((respEnd.getTime() - row.createdAt.getTime()) / 60000);

      const resolveEnd = lc.resolvedAt ?? now;
      const resolveMins = useWorkHours
        ? this.workMinutesWithIntervals(row.createdAt, resolveEnd, intervals, workBreakMinutes, workTimezone)
        : Math.round((resolveEnd.getTime() - row.createdAt.getTime()) / 60000);

      if (lc.firstResponseAt) responseMinsList.push(responseMins);
      if (lc.resolvedAt) resolveMinsList.push(resolveMins);

      const responseOk = responseMins <= responseTarget;
      const resolveOk = resolveMins <= resolveTarget;
      const isOverdue = !responseOk || !resolveOk;
      if (isOverdue) overdue++;
      else compliant++;

      const pp = byPriorityMap.get(priority) ?? { total: 0, compliant: 0 };
      pp.total++;
      if (!isOverdue) pp.compliant++;
      byPriorityMap.set(priority, pp);

      const tp = byTypeMap.get(type) ?? { total: 0, compliant: 0 };
      tp.total++;
      if (!isOverdue) tp.compliant++;
      byTypeMap.set(type, tp);

      if (isOverdue) {
        overdueTickets.push({
          ticketId: row.name,
          ticketName: row.name,
          priority,
          priorityLabel: resolver.priority(priority),
          type,
          typeLabel: resolver.type(type),
          createdAt: row.createdAt.toISOString(),
          dueDate: lc.resolvedAt
            ? undefined
            : new Date(row.createdAt.getTime() + resolveTarget * 60000).toISOString(),
          responseMins: lc.firstResponseAt ? responseMins : undefined,
          resolveMins: lc.resolvedAt ? resolveMins : undefined,
          responseTarget,
          resolveTarget,
          status,
          statusLabel: resolver.status(status),
        });
      }
    }

    return {
      total,
      compliant,
      overdue,
      complianceRate: total > 0 ? round1((compliant / total) * 100) : 0,
      avgResponseMins: Math.round(avg(responseMinsList)),
      avgResolveMins: Math.round(avg(resolveMinsList)),
      overdueTickets,
      byPriority: Array.from(byPriorityMap.entries()).map(([priority, v]) => ({
        priority,
        priorityLabel: resolver.priority(priority),
        total: v.total,
        compliant: v.compliant,
        rate: v.total > 0 ? round1((v.compliant / v.total) * 100) : 0,
      })),
      byType: Array.from(byTypeMap.entries()).map(([type, v]) => ({
        type,
        typeLabel: resolver.type(type),
        total: v.total,
        compliant: v.compliant,
        rate: v.total > 0 ? round1((v.compliant / v.total) * 100) : 0,
      })),
    };
  }

  // ====== 全链路时长指标 ======

  async getDurationAnalysis(params: {
    startDate?: string;
    endDate?: string;
    teamId?: string;
  }): Promise<{
    avgResponseMins: number;
    avgProcessingMins: number;
    avgClosureMins: number;
    medianResponseMins: number;
    medianProcessingMins: number;
    medianClosureMins: number;
    byPriority: Array<{
      priority: string;
      priorityLabel: string;
      avgResponseMins: number;
      avgProcessingMins: number;
      avgClosureMins: number;
    }>;
    distribution: Array<{
      range: string;
      responseCount: number;
      resolveCount: number;
    }>;
  }> {
    const startDate = params.startDate ? new Date(params.startDate) : undefined;
    const endDate = params.endDate ? new Date(params.endDate) : undefined;
    const resolver = await this.loadEnumLabelResolver();
    const rows = await this.getTicketRecords(startDate, endDate, params.teamId);
    const { enriched } = await this.loadContext(rows);

    const responseMins = enriched
      .filter((e) => e.responseMins != null)
      .map((e) => e.responseMins as number);
    const processingMins = enriched
      .filter((e) => e.processingMins != null)
      .map((e) => e.processingMins as number);
    const closureMins = enriched
      .filter((e) => e.closureMins != null)
      .map((e) => e.closureMins as number);
    const resolveMins = enriched
      .filter((e) => e.resolveMins != null)
      .map((e) => e.resolveMins as number);

    const byPriorityMap = new Map<
      string,
      { response: number[]; processing: number[]; closure: number[] }
    >();
    for (const e of enriched) {
      const m =
        byPriorityMap.get(e.priority) ?? { response: [], processing: [], closure: [] };
      if (e.responseMins != null) m.response.push(e.responseMins);
      if (e.processingMins != null) m.processing.push(e.processingMins);
      if (e.closureMins != null) m.closure.push(e.closureMins);
      byPriorityMap.set(e.priority, m);
    }

    const distribution = DURATION_BUCKETS.map((range) => ({
      range,
      responseCount: responseMins.filter((m) => bucketMins(m) === range).length,
      resolveCount: resolveMins.filter((m) => bucketMins(m) === range).length,
    }));

    return {
      avgResponseMins: Math.round(avg(responseMins)),
      avgProcessingMins: Math.round(avg(processingMins)),
      avgClosureMins: Math.round(avg(closureMins)),
      medianResponseMins: Math.round(median(responseMins)),
      medianProcessingMins: Math.round(median(processingMins)),
      medianClosureMins: Math.round(median(closureMins)),
      byPriority: Array.from(byPriorityMap.entries()).map(([priority, m]) => ({
        priority,
        priorityLabel: resolver.priority(priority),
        avgResponseMins: Math.round(avg(m.response)),
        avgProcessingMins: Math.round(avg(m.processing)),
        avgClosureMins: Math.round(avg(m.closure)),
      })),
      distribution,
    };
  }

  // ====== 工单分层切片 ======

  async getSliceAnalysis(params: {
    groupBy?: string;
    metricField?: string;
    metricCalcType?: 'sum' | 'count' | 'avg' | 'max' | 'min';
    startDate?: string;
    endDate?: string;
    teamId?: string;
    customFieldId?: string;
  }): Promise<{
    groups: Array<{ key: string; label: string; value: number; count: number }>;
    total: number;
  }> {
    const startDate = params.startDate ? new Date(params.startDate) : undefined;
    const endDate = params.endDate ? new Date(params.endDate) : undefined;
    const resolver = await this.loadEnumLabelResolver();
    const rows = await this.getTicketRecords(startDate, endDate, params.teamId);
    const { enriched } = await this.loadContext(rows);

    const groupBy = params.groupBy ?? 'status';
    const metricField = params.metricField ?? 'count';
    const calcType = params.metricCalcType ?? 'count';

    // 自定义计算字段表达式
    let customExpr: { expression: string } | null = null;
    if (params.customFieldId) {
      const cf = await this.prisma.analysisCustomField.findUnique({
        where: { id: params.customFieldId },
        select: { expression: true },
      });
      customExpr = cf ?? null;
    }

    const groupValue = (e: EnrichedTicket): string => {
      switch (groupBy) {
        case 'status':
          return e.status;
        case 'priority':
          return e.priority;
        case 'type':
          return e.type;
        case 'assignedTeamId':
          return e.row.assignedTeamId ?? '';
        case 'assignedToId':
          return e.row.assignedToId ?? '';
        default:
          return toStr(extractField(e.row.data, groupBy), '');
      }
    };

    const metricValue = (e: EnrichedTicket): number => {
      if (metricField === 'count') return 1;
      if (metricField === 'responseMins') return e.responseMins ?? 0;
      if (metricField === 'resolveMins') return e.resolveMins ?? 0;
      if (customExpr) {
        const ctx: Record<string, number> = {
          responseMins: e.responseMins ?? 0,
          resolveMins: e.resolveMins ?? 0,
          processingMins: e.processingMins ?? 0,
          closureMins: e.closureMins ?? 0,
        };
        return this.evaluateExpression(customExpr.expression, ctx);
      }
      return toNum(extractField(e.row.data, metricField)) ?? 0;
    };

    const groupsMap = new Map<string, number[]>();
    for (const e of enriched) {
      const k = groupValue(e) || '未设置';
      const arr = groupsMap.get(k) ?? [];
      arr.push(metricValue(e));
      groupsMap.set(k, arr);
    }

    // 标签解析: 状态/优先级/类型 中文化; 团队/用户名解析
    const labelMap = new Map<string, string>();
    if (groupBy === 'status') {
      for (const k of groupsMap.keys()) labelMap.set(k, resolver.status(k));
    } else if (groupBy === 'priority') {
      for (const k of groupsMap.keys()) labelMap.set(k, resolver.priority(k));
    } else if (groupBy === 'type') {
      for (const k of groupsMap.keys()) labelMap.set(k, resolver.type(k));
    } else if (groupBy === 'assignedTeamId') {
      const teamIds = Array.from(groupsMap.keys()).filter(Boolean);
      if (teamIds.length > 0) {
        const teams = await this.prisma.team.findMany({
          where: { id: { in: teamIds } },
          select: { id: true, name: true },
        });
        for (const t of teams) labelMap.set(t.id, t.name);
      }
    } else if (groupBy === 'assignedToId') {
      const userIds = Array.from(groupsMap.keys()).filter(Boolean);
      if (userIds.length > 0) {
        const users = await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, username: true, firstName: true, lastName: true },
        });
        for (const u of users) {
          const name = [u.firstName, u.lastName].filter(Boolean).join('') || u.username;
          labelMap.set(u.id, name);
        }
      }
    }

    const groups = Array.from(groupsMap.entries()).map(([key, vals]) => {
      let value: number;
      switch (calcType) {
        case 'sum':
          value = vals.reduce((s, n) => s + n, 0);
          break;
        case 'avg':
          value = avg(vals);
          break;
        case 'max':
          value = vals.length > 0 ? Math.max(...vals) : 0;
          break;
        case 'min':
          value = vals.length > 0 ? Math.min(...vals) : 0;
          break;
        case 'count':
        default:
          value = vals.length;
          break;
      }
      const label =
        key === '未设置'
          ? '未设置'
          : labelMap.get(key) ?? key;
      return {
        key,
        label,
        value: Math.round(value * 100) / 100,
        count: vals.length,
      };
    });

    return { groups, total: enriched.length };
  }

  // ====== 组织与流转效率 ======

  async getFlowAnalysis(params: {
    startDate?: string;
    endDate?: string;
    teamId?: string;
  }): Promise<{
    agentEfficiency: Array<{
      userId: string;
      userName: string;
      assigned: number;
      resolved: number;
      avgResponseMins: number;
      avgResolveMins: number;
      utilization: number;
    }>;
    crossTeamTransfers: Array<{
      fromTeam: string;
      toTeam: string;
      count: number;
      avgStayMins: number;
    }>;
    stageDwell: Array<{
      stage: string;
      stageLabel: string;
      avgMins: number;
      maxMins: number;
      count: number;
    }>;
  }> {
    const startDate = params.startDate ? new Date(params.startDate) : undefined;
    const endDate = params.endDate ? new Date(params.endDate) : undefined;
    const resolver = await this.loadEnumLabelResolver();
    const rows = await this.getTicketRecords(startDate, endDate, params.teamId);
    const { actMap, enriched } = await this.loadContext(rows);
    const now = new Date();

    // 人员效率
    const agentMap = new Map<
      string,
      {
        assigned: number;
        resolved: number;
        response: number[];
        resolve: number[];
      }
    >();
    for (const e of enriched) {
      const uid = e.row.assignedToId;
      if (!uid) continue;
      const m = agentMap.get(uid) ?? { assigned: 0, resolved: 0, response: [], resolve: [] };
      m.assigned++;
      if (RESOLVED_STATUSES.includes(e.status)) m.resolved++;
      if (e.responseMins != null) m.response.push(e.responseMins);
      if (e.resolveMins != null) m.resolve.push(e.resolveMins);
      agentMap.set(uid, m);
    }
    const userIds = Array.from(agentMap.keys());
    const users =
      userIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, username: true, firstName: true, lastName: true },
          })
        : [];
    const userNameMap = new Map<string, string>();
    for (const u of users) {
      userNameMap.set(
        u.id,
        [u.firstName, u.lastName].filter(Boolean).join('') || u.username,
      );
    }
    const agentEfficiency = Array.from(agentMap.entries()).map(([userId, m]) => ({
      userId,
      userName: userNameMap.get(userId) ?? userId,
      assigned: m.assigned,
      resolved: m.resolved,
      avgResponseMins: Math.round(avg(m.response)),
      avgResolveMins: Math.round(avg(m.resolve)),
      utilization: m.assigned > 0 ? round1((m.resolved / m.assigned) * 100) / 100 : 0,
    }));

    // 跨部门流转
    const transferMap = new Map<
      string,
      { from: string; to: string; stays: number[] }
    >();
    for (const [, acts] of actMap) {
      const assigns = acts
        .filter((a) => a.type === 'assign')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      for (let i = 0; i < assigns.length; i++) {
        const a = assigns[i];
        const data = fromJsonString<{
          team?: { from?: string | null; to?: string | null };
        }>(a.data, {});
        const from = data?.team?.from ?? null;
        const to = data?.team?.to ?? null;
        if (from && to && from !== to) {
          const key = `${from}->${to}`;
          const entry = transferMap.get(key) ?? { from, to, stays: [] };
          const next = assigns[i + 1];
          const stayEnd = next ? next.createdAt : now;
          entry.stays.push(
            Math.max(0, (stayEnd.getTime() - a.createdAt.getTime()) / 60000),
          );
          transferMap.set(key, entry);
        }
      }
    }
    const teamIds = new Set<string>();
    for (const t of transferMap.values()) {
      teamIds.add(t.from);
      teamIds.add(t.to);
    }
    const teamNameMap = new Map<string, string>();
    if (teamIds.size > 0) {
      const teams = await this.prisma.team.findMany({
        where: { id: { in: Array.from(teamIds) } },
        select: { id: true, name: true },
      });
      for (const t of teams) teamNameMap.set(t.id, t.name);
    }
    const crossTeamTransfers = Array.from(transferMap.values()).map((t) => ({
      fromTeam: teamNameMap.get(t.from) ?? t.from,
      toTeam: teamNameMap.get(t.to) ?? t.to,
      count: t.stays.length,
      avgStayMins: Math.round(avg(t.stays)),
    }));

    // 环节停留
    const rowMap = new Map<string, TicketRow>(rows.map((r) => [r.id, r]));
    const stageMap = new Map<string, number[]>();
    for (const [ticketId, acts] of actMap) {
      const row = rowMap.get(ticketId);
      if (!row) continue;
      const statusActs = acts
        .filter((a) => a.type === 'update' && a.data)
        .map((a) => ({
          createdAt: a.createdAt,
          changes: fromJsonString<{
            changes?: Record<string, { from?: unknown; to?: unknown }>;
          }>(a.data, {}).changes,
        }))
        .filter((x) => x.changes && x.changes.status)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      let prevTime = row.createdAt;
      for (const s of statusActs) {
        const from = toStr(s.changes!.status!.from, 'open');
        const to = toStr(s.changes!.status!.to, '');
        if (!to) continue;
        const stage = `${from}->${to}`;
        const dwell = (s.createdAt.getTime() - prevTime.getTime()) / 60000;
        const arr = stageMap.get(stage) ?? [];
        arr.push(Math.max(0, dwell));
        stageMap.set(stage, arr);
        prevTime = s.createdAt;
      }
    }
    const stageDwell = Array.from(stageMap.entries()).map(([stage, arr]) => {
      const [from, to] = stage.split("->");
      const stageLabel = `${resolver.status(from)} → ${resolver.status(to)}`;
      return {
        stage,
        stageLabel,
        avgMins: Math.round(avg(arr)),
        maxMins: Math.round(arr.length > 0 ? Math.max(...arr) : 0),
        count: arr.length,
      };
    });

    return { agentEfficiency, crossTeamTransfers, stageDwell };
  }

  // ====== 时序与负载分析 ======

  async getTimeSeriesAnalysis(params: {
    granularity: 'hourly' | 'daily' | 'weekly' | 'monthly';
    startDate?: string;
    endDate?: string;
    teamId?: string;
  }): Promise<{
    series: Array<{
      timestamp: string;
      created: number;
      resolved: number;
      backlog: number;
      avgResponseMins: number;
    }>;
    peakHours: Array<{ hour: number; count: number }>;
    congestionTrend: Array<{
      date: string;
      incoming: number;
      throughput: number;
      ratio: number;
    }>;
  }> {
    const granularity = params.granularity;
    const start = params.startDate ? new Date(params.startDate) : new Date(Date.now() - 30 * 86400000);
    const end = params.endDate ? new Date(params.endDate) : new Date();
    const rows = await this.getTicketRecords(start, end, params.teamId);
    const { enriched } = await this.loadContext(rows);

    const bucketKey = (d: Date): string => {
      switch (granularity) {
        case 'hourly':
          return `${formatDate(d)} ${String(d.getHours()).padStart(2, '0')}:00`;
        case 'daily':
          return formatDate(d);
        case 'weekly': {
          const x = new Date(d);
          const day = x.getDay() || 7;
          x.setDate(x.getDate() - day + 1);
          x.setHours(0, 0, 0, 0);
          return formatDate(x);
        }
        case 'monthly':
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        default:
          return formatDate(d);
      }
    };

    // 生成有序 bucket 序列
    const buckets: string[] = [];
    if (granularity === 'hourly') {
      const c = new Date(start);
      c.setMinutes(0, 0, 0);
      while (c.getTime() <= end.getTime()) {
        buckets.push(bucketKey(c));
        c.setHours(c.getHours() + 1);
      }
    } else if (granularity === 'daily') {
      const c = new Date(start);
      c.setHours(0, 0, 0, 0);
      while (c.getTime() <= end.getTime()) {
        buckets.push(bucketKey(c));
        c.setDate(c.getDate() + 1);
      }
    } else if (granularity === 'weekly') {
      const c = new Date(start);
      c.setHours(0, 0, 0, 0);
      while (c.getTime() <= end.getTime()) {
        buckets.push(bucketKey(c));
        c.setDate(c.getDate() + 7);
      }
    } else {
      const c = new Date(start.getFullYear(), start.getMonth(), 1);
      while (c.getTime() <= end.getTime()) {
        buckets.push(bucketKey(c));
        c.setMonth(c.getMonth() + 1);
      }
    }

    const createdMap = new Map<string, number>();
    const resolvedMap = new Map<string, number>();
    const responseMap = new Map<string, number[]>();
    for (const b of buckets) {
      createdMap.set(b, 0);
      resolvedMap.set(b, 0);
      responseMap.set(b, []);
    }
    for (const e of enriched) {
      const cb = bucketKey(e.row.createdAt);
      if (createdMap.has(cb)) createdMap.set(cb, (createdMap.get(cb) ?? 0) + 1);
      if (e.lifecycle.resolvedAt) {
        const rb = bucketKey(e.lifecycle.resolvedAt);
        if (resolvedMap.has(rb)) resolvedMap.set(rb, (resolvedMap.get(rb) ?? 0) + 1);
      }
      if (e.lifecycle.firstResponseAt && e.responseMins != null) {
        const fb = bucketKey(e.lifecycle.firstResponseAt);
        if (responseMap.has(fb)) responseMap.get(fb)!.push(e.responseMins);
      }
    }

    let cumCreated = 0;
    let cumResolved = 0;
    const series = buckets.map((b) => {
      cumCreated += createdMap.get(b) ?? 0;
      cumResolved += resolvedMap.get(b) ?? 0;
      const respArr = responseMap.get(b) ?? [];
      return {
        timestamp: b,
        created: createdMap.get(b) ?? 0,
        resolved: resolvedMap.get(b) ?? 0,
        backlog: Math.max(0, cumCreated - cumResolved),
        avgResponseMins: Math.round(avg(respArr)),
      };
    });

    // 高峰时段 (按小时聚合)
    const hourArr = new Array(24).fill(0);
    for (const e of enriched) {
      hourArr[e.row.createdAt.getHours()]++;
    }
    const peakHours = hourArr
      .map((count, hour) => ({ hour, count }))
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 10)
      .sort((a, b) => a.hour - b.hour);

    // 拥堵趋势 (按日)
    const days: string[] = [];
    const dc = new Date(start);
    dc.setHours(0, 0, 0, 0);
    const ec = new Date(end);
    ec.setHours(23, 59, 59, 999);
    while (dc.getTime() <= ec.getTime()) {
      days.push(formatDate(dc));
      dc.setDate(dc.getDate() + 1);
    }
    const dayCreated = new Map<string, number>(days.map((d) => [d, 0]));
    const dayResolved = new Map<string, number>(days.map((d) => [d, 0]));
    for (const e of enriched) {
      const cd = formatDate(e.row.createdAt);
      if (dayCreated.has(cd)) dayCreated.set(cd, (dayCreated.get(cd) ?? 0) + 1);
      if (e.lifecycle.resolvedAt) {
        const rd = formatDate(e.lifecycle.resolvedAt);
        if (dayResolved.has(rd)) dayResolved.set(rd, (dayResolved.get(rd) ?? 0) + 1);
      }
    }
    const congestionTrend = days.map((d) => {
      const incoming = dayCreated.get(d) ?? 0;
      const throughput = dayResolved.get(d) ?? 0;
      const ratio =
        throughput > 0
          ? Math.round((incoming / throughput) * 100) / 100
          : incoming > 0
            ? 999
            : 0;
      return { date: d, incoming, throughput, ratio };
    });

    return { series, peakHours, congestionTrend };
  }

  // ====== 自定义计算字段 CRUD ======

  async listCustomFields() {
    return this.prisma.analysisCustomField.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createCustomField(data: {
    name: string;
    label: string;
    expression: string;
    returnType?: string;
  }) {
    return this.prisma.analysisCustomField.create({
      data: {
        name: data.name,
        label: data.label,
        expression: data.expression,
        returnType: data.returnType ?? 'number',
      },
    });
  }

  async updateCustomField(
    id: string,
    data: Partial<{
      name: string;
      label: string;
      expression: string;
      returnType: string;
      isActive: boolean;
    }>,
  ) {
    const exists = await this.prisma.analysisCustomField.findUnique({
      where: { id },
    });
    if (!exists) {
      throw new NotFoundException('自定义计算字段不存在');
    }
    const updateData: Record<string, unknown> = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.label !== undefined) updateData.label = data.label;
    if (data.expression !== undefined) updateData.expression = data.expression;
    if (data.returnType !== undefined) updateData.returnType = data.returnType;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    return this.prisma.analysisCustomField.update({
      where: { id },
      data: updateData,
    });
  }

  async deleteCustomField(id: string): Promise<void> {
    const exists = await this.prisma.analysisCustomField.findUnique({
      where: { id },
    });
    if (!exists) {
      throw new NotFoundException('自定义计算字段不存在');
    }
    await this.prisma.analysisCustomField.delete({ where: { id } });
  }

  // 表达式求值: 支持 [fieldName] 变量引用 + 四则运算 + 比较 + 三元表达式
  // 使用递归下降解析，不执行任何动态代码（替代 new Function）
  private evaluateExpression(
    expression: string,
    context: Record<string, number>,
  ): number {
    let expr = expression;
    for (const [key, value] of Object.entries(context)) {
      expr = expr.split(`[${key}]`).join(String(value));
    }
    if (!/^[-+*/%().\d\s<>?:,=!]+$/.test(expr)) return 0;
    try {
      const tokens = expr.match(/\d+(?:\.\d+)?|<=|>=|==|!=|[+\-*/%()<>?:,]/g) ?? [];
      let pos = 0;
      const peek = (): string | undefined => tokens[pos];
      const consume = (expected?: string): string => {
        const token = tokens[pos];
        if (token === undefined || (expected !== undefined && token !== expected)) {
          throw new Error('Unexpected token');
        }
        pos += 1;
        return token;
      };
      const parsePrimary = (): number => {
        const token = peek();
        if (token === undefined) throw new Error('Unexpected end');
        if (token === '(') {
          consume('(');
          const value = parseTernary();
          consume(')');
          return value;
        }
        if (token === '-' || token === '+') {
          consume();
          const value = parseUnary();
          return token === '-' ? -value : value;
        }
        const numeric = Number(consume());
        if (!Number.isFinite(numeric)) throw new Error('Invalid number');
        return numeric;
      };
      const parseUnary = (): number => parsePrimary();
      const parseMultiplicative = (): number => {
        let value = parseUnary();
        while (peek() === '*' || peek() === '/' || peek() === '%') {
          const op = consume();
          const right = parseUnary();
          value = op === '*' ? value * right : op === '/' ? value / right : value % right;
        }
        return value;
      };
      const parseAdditive = (): number => {
        let value = parseMultiplicative();
        while (peek() === '+' || peek() === '-') {
          const op = consume();
          const right = parseMultiplicative();
          value = op === '+' ? value + right : value - right;
        }
        return value;
      };
      const parseComparison = (): number => {
        let value = parseAdditive();
        while (['<', '>', '<=', '>=', '==', '!='].includes(peek() ?? '')) {
          const op = consume();
          const right = parseAdditive();
          const result = op === '<' ? value < right
            : op === '>' ? value > right
              : op === '<=' ? value <= right
                : op === '>=' ? value >= right
                  : op === '==' ? value === right
                    : value !== right;
          value = result ? 1 : 0;
        }
        return value;
      };
      const parseTernary = (): number => {
        const condition = parseComparison();
        if (peek() !== '?') return condition;
        consume('?');
        const whenTrue = parseTernary();
        consume(':');
        const whenFalse = parseTernary();
        return condition !== 0 ? whenTrue : whenFalse;
      };
      const parseSequence = (): number => {
        let value = parseTernary();
        while (peek() === ',') {
          consume(',');
          value = parseTernary();
        }
        return value;
      };
      const result = parseSequence();
      if (pos !== tokens.length) return 0;
      return Number.isFinite(result) ? result : 0;
    } catch {
      return 0;
    }
  }

  // ====== 看板布局 CRUD ======

  async getDashboardLayout(
    userId: string,
    viewKey: string,
  ): Promise<string | null> {
    const layout = await this.prisma.analysisDashboardLayout.findUnique({
      where: { userId_viewKey: { userId, viewKey } },
    });
    return layout?.widgets ?? null;
  }

  async saveDashboardLayout(
    userId: string,
    viewKey: string,
    widgets: string,
  ): Promise<void> {
    await this.prisma.analysisDashboardLayout.upsert({
      where: { userId_viewKey: { userId, viewKey } },
      create: { userId, viewKey, widgets },
      update: { widgets },
    });
  }

  // ====== 关键指标自定义设置 (KPI) ======

  async getKpiSettings(
    userId: string,
    viewKey: string,
  ): Promise<{
    viewKey: string;
    selectedKpis: string[];
    kpiOrder: string[];
    thresholds: Record<string, { good?: number; warn?: number; goodColor?: string; warnColor?: string; badColor?: string }>;
  }> {
    try {
      const row = await this.prisma.analysisKpiSetting.findUnique({
        where: { userId_viewKey: { userId, viewKey } },
      });
      if (row) {
        return {
          viewKey,
          selectedKpis: parseJsonArray<string>(row.selectedKpis, []),
          kpiOrder: parseJsonArray<string>(row.kpiOrder, []),
          thresholds: fromJsonString<Record<string, { good?: number; warn?: number; goodColor?: string; warnColor?: string; badColor?: string }>>(
            row.thresholds,
            {},
          ),
        };
      }
    } catch (error) {
      this.logger.warn(`getKpiSettings failed, fallback to defaults: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { viewKey, selectedKpis: [], kpiOrder: [], thresholds: {} };
  }

  async saveKpiSettings(
    userId: string,
    dto: {
      viewKey: string;
      selectedKpis?: string[];
      kpiOrder?: string[];
      thresholds?: Record<string, unknown>;
    },
  ): Promise<{
    viewKey: string;
    selectedKpis: string[];
    kpiOrder: string[];
    thresholds: Record<string, unknown>;
  }> {
    const current = await this.getKpiSettings(userId, dto.viewKey);
    const nextSelected = Array.isArray(dto.selectedKpis) ? dto.selectedKpis : current.selectedKpis;
    const nextOrder = Array.isArray(dto.kpiOrder) ? dto.kpiOrder : current.kpiOrder;
    const nextThresholds =
      dto.thresholds && typeof dto.thresholds === 'object' ? dto.thresholds : current.thresholds;
    const payload = {
      userId,
      viewKey: dto.viewKey,
      selectedKpis: JSON.stringify(nextSelected),
      kpiOrder: JSON.stringify(nextOrder),
      thresholds: toJsonString(nextThresholds),
    };
    await this.prisma.analysisKpiSetting.upsert({
      where: { userId_viewKey: { userId, viewKey: dto.viewKey } },
      create: payload,
      update: payload,
    });
    return {
      viewKey: dto.viewKey,
      selectedKpis: nextSelected,
      kpiOrder: nextOrder,
      thresholds: nextThresholds,
    };
  }

  // ====== SLA 策略 CRUD ======

  async listSlaPolicies(): Promise<SlaPolicyRow[]> {
    return (await this.prisma.slaPolicy.findMany({
      orderBy: { createdAt: 'asc' },
    })) as SlaPolicyRow[];
  }

  async createSlaPolicy(dto: {
    name: string;
    ticketType?: string;
    priority?: string;
    teamId?: string;
    responseTargetMins: number;
    resolveTargetMins: number;
    useWorkHours?: boolean;
    isActive?: boolean;
  }): Promise<SlaPolicyRow> {
    return (await this.prisma.slaPolicy.create({
      data: {
        name: dto.name,
        ticketType: dto.ticketType ?? null,
        priority: dto.priority ?? null,
        teamId: dto.teamId ?? null,
        responseTargetMins: dto.responseTargetMins,
        resolveTargetMins: dto.resolveTargetMins,
        useWorkHours: dto.useWorkHours ?? true,
        isActive: dto.isActive ?? true,
      },
    })) as SlaPolicyRow;
  }

  async updateSlaPolicy(
    id: string,
    dto: {
      name?: string;
      ticketType?: string;
      priority?: string;
      teamId?: string;
      responseTargetMins?: number;
      resolveTargetMins?: number;
      useWorkHours?: boolean;
      isActive?: boolean;
    },
  ): Promise<SlaPolicyRow> {
    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.ticketType !== undefined) data.ticketType = dto.ticketType || null;
    if (dto.priority !== undefined) data.priority = dto.priority || null;
    if (dto.teamId !== undefined) data.teamId = dto.teamId || null;
    if (dto.responseTargetMins !== undefined) data.responseTargetMins = dto.responseTargetMins;
    if (dto.resolveTargetMins !== undefined) data.resolveTargetMins = dto.resolveTargetMins;
    if (dto.useWorkHours !== undefined) data.useWorkHours = dto.useWorkHours;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    return (await this.prisma.slaPolicy.update({
      where: { id },
      data,
    })) as SlaPolicyRow;
  }

  async deleteSlaPolicy(id: string): Promise<void> {
    await this.prisma.slaPolicy.delete({ where: { id } });
  }

  /**
   * 从 FieldDef 动态读取 Ticket 实体 type/priority 枚举选项
   * 供前端 SLA 策略表单使用，避免硬编码 value 与实际工单数据不一致导致匹配失败
   */
  async getSlaEnumOptions(): Promise<{
    typeOptions: Array<{ value: string; label: string }>;
    priorityOptions: Array<{ value: string; label: string }>;
  }> {
    const entityId = await this.getTicketEntityId();
    const empty: Array<{ value: string; label: string }> = [];
    if (!entityId) return { typeOptions: empty, priorityOptions: empty };
    const fields = await this.prisma.fieldDef.findMany({
      where: { entityId, name: { in: ['type', 'priority'] } },
      select: { name: true, options: true },
    });
    const parse = (name: string): Array<{ value: string; label: string }> => {
      const field = fields.find((f) => f.name === name);
      if (!field?.options) return empty;
      try {
        const parsed = fromJsonString<{ enumOptions?: Array<{ value?: string; label?: string }> }>(
          field.options as string | null,
          {},
        );
        const opts = parsed?.enumOptions;
        if (!Array.isArray(opts)) return empty;
        return opts
          .filter((o) => o?.value != null)
          .map((o) => ({ value: String(o.value), label: o.label ?? String(o.value) }));
      } catch {
        return empty;
      }
    };
    return {
      typeOptions: parse('type'),
      priorityOptions: parse('priority'),
    };
  }
}
