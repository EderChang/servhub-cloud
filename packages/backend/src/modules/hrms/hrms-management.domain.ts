export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const netSalary = (value: { baseSalary: number; overtime: number; bonus: number; deduction: number; leaveDeduction?: number; insurance: number; tax: number }) => Math.max(0, roundMoney(value.baseSalary + value.overtime + value.bonus - value.deduction - (value.leaveDeduction ?? 0) - value.insurance - value.tax));
export const ratingFor = (score: number) => score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : 'D';
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const a = Math.sin(radians(lat2 - lat1) / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lon2 - lon1) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

type Worker = { id: string; offset: number; preferences: string[] };
type Shift = { id: string; startTime: string; endTime: string; isRest: boolean };
export interface ScheduleInput {
  workers: Worker[]; shifts: Shift[]; days: number; workDays: number; dailyHours: number; budgetHours: number;
  minimum: number; noLateToEarly: boolean; fixed: Record<string, Record<number, string>>;
  /** 固定休息的星期（0=周日 … 6=周六）；由项目的覆盖模式推导，为空表示按工作天数轮休 */
  restWeekdays?: number[];
  /** 排班区间第 1 天对应的星期（0=周日 … 6=周六），用于把 restWeekdays 映射到 day 索引 */
  startWeekday?: number;
}

// ---------- 每日覆盖服务时间 ----------
export type CoverageRequirement = {
  startTime: string | null; // HH:mm
  endTime: string | null; // HH:mm，小于开始时间表示跨天
  days: number[]; // 0=周日 … 6=周六
};

export function parseCoverageDays(value: string | null | undefined): number[] {
  if (!value) return [];
  const days = value.split(',').map((item) => Number(item.trim())).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  return Array.from(new Set(days)).sort((a, b) => a - b);
}

// ---------- 覆盖模式（自定义星期 / 全覆盖 / 六休一 / 五休二） ----------
export const COVERAGE_MODES = ['custom', 'all', 'rest1', 'rest2'] as const;
export type CoverageMode = (typeof COVERAGE_MODES)[number];
export const COVERAGE_MODE_LABELS: Record<string, string> = {
  custom: '自定义星期',
  all: '全覆盖（无休）',
  rest1: '六休一',
  rest2: '五休二',
};
export const ALL_WEEK_DAYS = [0, 1, 2, 3, 4, 5, 6];

/**
 * 按模式解析出「需要覆盖服务时间」的星期（0=周日 … 6=周六）。
 * - 全覆盖 / 六休一 / 五休二：一周 7 天都要有服务，休息由人员轮休实现，不固定到星期；
 * - 自定义星期：只覆盖所选星期。
 */
export function resolveCoverageDays(project: {
  coverageMode?: string | null;
  coverageDays?: string | null;
}): number[] {
  const mode = project.coverageMode && COVERAGE_MODES.includes(project.coverageMode as CoverageMode)
    ? project.coverageMode
    : 'custom';
  if (mode === 'all' || mode === 'rest1' || mode === 'rest2') return [...ALL_WEEK_DAYS];
  return parseCoverageDays(project.coverageDays);
}

/**
 * 按模式解析出「固定休息」的星期。
 * 六休一/五休二不固定星期（由排班轮休，每人每周休 1/2 天），因此返回空；
 * 只有自定义星期模式下，未选中的星期才是固定休息日。
 */
export function resolveRestDays(project: {
  coverageMode?: string | null;
  coverageDays?: string | null;
}): number[] {
  const mode = project.coverageMode ?? 'custom';
  if (mode !== 'custom') return [];
  const coverage = parseCoverageDays(project.coverageDays);
  if (!coverage.length || coverage.length >= 7) return [];
  return ALL_WEEK_DAYS.filter((day) => !coverage.includes(day));
}

/** 六休一/五休二对应的每周工作天数；其他模式返回 null */
export function coverageWorkDays(project: { coverageMode?: string | null }): number | null {
  if (project.coverageMode === 'rest1') return 6;
  if (project.coverageMode === 'rest2') return 5;
  return null;
}

export function hasCoverageRequirement(project: { coverageStartTime?: string | null; coverageEndTime?: string | null }): boolean {
  return Boolean(project.coverageStartTime && project.coverageEndTime);
}

export function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

// 单个班次是否完整覆盖服务窗口（支持班次跨天与窗口跨天；窗口整体平移一天以兼容“晚班覆盖次日凌晨”）
export function shiftCoversWindow(shift: { startTime: string; endTime: string }, window: { start: number; end: number }): boolean {
  const start = timeToMinutes(shift.startTime);
  let end = timeToMinutes(shift.endTime);
  if (end <= start) end += 1440;
  return start <= window.start && end >= window.end;
}

// 当天在班班次的并集是否完整覆盖服务窗口
export function dayCoverageSatisfied(shifts: Array<{ startTime: string; endTime: string }>, requirement: { startTime: string; endTime: string }): boolean {
  let winStart = timeToMinutes(requirement.startTime);
  let winEnd = timeToMinutes(requirement.endTime);
  if (winEnd <= winStart) winEnd += 1440;
  const window = { start: winStart, end: winEnd };
  // 直接覆盖，或窗口平移一天后覆盖（晚班跨天情形）
  const candidates = [window, { start: window.start + 1440, end: window.end + 1440 }];
  return candidates.some((target) => {
    const intervals = shifts
      .map((shift) => {
        const start = timeToMinutes(shift.startTime);
        let end = timeToMinutes(shift.endTime);
        if (end <= start) end += 1440;
        return { start, end };
      })
      .filter((interval) => interval.end > target.start && interval.start < target.end)
      .sort((a, b) => a.start - b.start);
    let cursor = target.start;
    for (const interval of intervals) {
      if (interval.start > cursor) return false;
      cursor = Math.max(cursor, interval.end);
      if (cursor >= target.end) return true;
    }
    return cursor >= target.end;
  });
}

// 汇总某天的覆盖违规：返回未满足覆盖的班次/人数说明
export function describeDayShifts(shifts: Array<{ name: string; startTime: string; endTime: string; headcount: number }>): string {
  if (!shifts.length) return '当天没有任何排班';
  return shifts.map((shift) => `${shift.name} ${shift.startTime}-${shift.endTime}（${shift.headcount}人）`).join('、');
}
// Greedy allocation with hard validation: infeasible output is never persisted.
export function allocateMonth(input: ScheduleInput) {
  const { workers, days, fixed } = input;
  const workShifts = input.shifts.filter(s => !s.isRest).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const rest = input.shifts.find(s => s.isRest);
  if (!workShifts.length) throw new Error('请先配置工作班次');
  if (input.workDays < 7 && !rest) throw new Error('请先配置休息班次');
  // 自定义星期模式下休息日固定在未选中的星期上；全覆盖/六休一/五休二则按工作天数轮休，
  // 休息日不固定到星期，由排班在 7 天内轮转，保证每天都有在班人员。
  const restWeekdays = new Set(input.restWeekdays ?? []);
  const startWeekday = input.startWeekday ?? 0;
  const isFixedRestDay = (day: number) =>
    restWeekdays.size > 0 && restWeekdays.has((startWeekday + day) % 7);
  const restIdFor = () => rest?.id ?? '';
  const grid: Record<string, string[]> = {};
  const warnings: string[] = [];
  // 被「覆盖修复」调整过的排班格：这些格子允许破例晚接早，避免同一天既缺班次又报冲突
  const repaired = new Set<string>();
  let assignedHours = 0;
  const budget = input.budgetHours || Infinity;
  for (const worker of workers) {
    grid[worker.id] = Array(days).fill('');
    for (const [day, shift] of Object.entries(fixed[worker.id] ?? {})) {
      const index = Number(day);
      if (index < worker.offset || index >= days || !input.shifts.some(s => s.id === shift)) throw new Error('固定排班日期或班次无效');
      grid[worker.id][index] = shift;
      if (shift !== rest?.id) assignedHours += input.dailyHours;
    }
  }
  if (assignedHours > budget) throw new Error('固定排班已超过月工时预算');
  for (let day = 0; day < days; day++) {
    const counts = new Map(workShifts.map(s => [s.id, workers.filter(w => grid[w.id][day] === s.id).length]));
    const ordered = [...workers].sort((a, b) => (day % Math.max(1, workers.length) + workers.indexOf(a)) % workers.length - (day % Math.max(1, workers.length) + workers.indexOf(b)) % workers.length);
    for (const worker of ordered) {
      if (day < worker.offset || grid[worker.id][day]) continue;
      // 自定义星期模式的固定休息日优先，不参与轮休分配
      if (isFixedRestDay(day)) { grid[worker.id][day] = restIdFor(); continue; }
      const history = grid[worker.id].slice(Math.max(worker.offset, day - 6), day);
      const worked = history.filter(s => s && s !== rest?.id).length;
      const eligible = workShifts.filter(s => !input.noLateToEarly || day === 0 || grid[worker.id][day - 1] !== workShifts.at(-1)!.id || s.id !== workShifts[0].id)
        .filter(s => !input.noLateToEarly || day + 1 >= days || grid[worker.id][day + 1] !== workShifts[0].id || s.id !== workShifts.at(-1)!.id);
      // 轮休：按人数把休息窗口摊开，避免多人同一天休息导致当天无人值班；
      // 休息日不落在固定星期上，随排班在 7 天内轮转。
      const restSpread = Math.max(1, Math.floor(7 / Math.max(1, workers.length)));
      const staggerIndex = workers.indexOf(worker) * restSpread;
      const staggeredRest = restWeekdays.size === 0
        && (day - worker.offset + staggerIndex) % 7 >= input.workDays;
      // 固定休息日模式下每周工作日已由星期决定，不能再叠加「近 6 天工作天数」判断，
      // 否则五休二项目会在周中出现多休一天。
      const mustRest = (restWeekdays.size === 0 && worked >= input.workDays)
        || assignedHours + input.dailyHours > budget
        || !eligible.length;
      if (mustRest || staggeredRest) { grid[worker.id][day] = restIdFor(); continue; }
      const selected = [...eligible].sort((a, b) => {
        const score = (s: Shift) => Math.max(0, input.minimum - (counts.get(s.id) ?? 0)) * 100 + (worker.preferences.includes(s.id) ? 10 : 0) - (counts.get(s.id) ?? 0);
        return score(b) - score(a);
      })[0];
      grid[worker.id][day] = selected.id;
      counts.set(selected.id, (counts.get(selected.id) ?? 0) + 1);
      assignedHours += input.dailyHours;
    }
    // 覆盖修复：某工作班次当天 0 人时，从「同班次有 2 人及以上」的在班人员里调一人补位。
    // 不移动休息日（挪休息日会打乱轮休节奏，后续容易整段无人值班），必要时才放宽「晚接早不排」。
    for (const shift of workShifts) {
      if ((counts.get(shift.id) ?? 0) > 0) continue;
      const candidates = workers
        .filter(worker => grid[worker.id][day] && grid[worker.id][day] !== rest?.id && (counts.get(grid[worker.id][day]) ?? 0) > 1)
        .sort((a, b) => (counts.get(grid[b.id][day]) ?? 0) - (counts.get(grid[a.id][day]) ?? 0));
      const pick = candidates[0];
      if (!pick) continue;
      const from = grid[pick.id][day];
      counts.set(from, (counts.get(from) ?? 0) - 1);
      counts.set(shift.id, (counts.get(shift.id) ?? 0) + 1);
      grid[pick.id][day] = shift.id;
      repaired.add(`${pick.id}:${day}`);
    }
    for (const shift of workShifts) if ((counts.get(shift.id) ?? 0) < input.minimum) warnings.push(`${day + 1}日 ${shift.startTime} 班人数低于最低要求`);
  }
  for (const worker of workers) {
    for (let day = worker.offset; day < days; day++) {
      if (input.noLateToEarly && !repaired.has(`${worker.id}:${day}`) && day > 0 && grid[worker.id][day - 1] === workShifts.at(-1)!.id && grid[worker.id][day] === workShifts[0].id) throw new Error('固定班次存在晚接早冲突');
      const week = grid[worker.id].slice(Math.max(worker.offset, day - 6), day + 1);
      if (week.filter(s => s && s !== rest?.id).length > input.workDays) throw new Error('固定班次与休息规则冲突');
    }
  }
  if (warnings.length) throw new Error(`排班不可行：${warnings.slice(0, 5).join('；')}。请增加人员或调整最低人数/预算`);
  return { grid, assignedHours };
}
