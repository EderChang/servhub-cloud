export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const netSalary = (value: { baseSalary: number; overtime: number; bonus: number; deduction: number; insurance: number; tax: number }) => roundMoney(value.baseSalary + value.overtime + value.bonus - value.deduction - value.insurance - value.tax);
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
}
// Greedy allocation with hard validation: infeasible output is never persisted.
export function allocateMonth(input: ScheduleInput) {
  const { workers, days, fixed } = input;
  const workShifts = input.shifts.filter(s => !s.isRest).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const rest = input.shifts.find(s => s.isRest);
  if (!rest || !workShifts.length) throw new Error('请先配置工作班次和休息班次');
  const grid: Record<string, string[]> = {};
  const warnings: string[] = [];
  let assignedHours = 0;
  const budget = input.budgetHours || Infinity;
  for (const worker of workers) {
    grid[worker.id] = Array(days).fill('');
    for (const [day, shift] of Object.entries(fixed[worker.id] ?? {})) {
      const index = Number(day);
      if (index < worker.offset || index >= days || !input.shifts.some(s => s.id === shift)) throw new Error('固定排班日期或班次无效');
      grid[worker.id][index] = shift;
      if (shift !== rest.id) assignedHours += input.dailyHours;
    }
  }
  if (assignedHours > budget) throw new Error('固定排班已超过月工时预算');
  for (let day = 0; day < days; day++) {
    const counts = new Map(workShifts.map(s => [s.id, workers.filter(w => grid[w.id][day] === s.id).length]));
    const ordered = [...workers].sort((a, b) => (day % Math.max(1, workers.length) + workers.indexOf(a)) % workers.length - (day % Math.max(1, workers.length) + workers.indexOf(b)) % workers.length);
    for (const worker of ordered) {
      if (day < worker.offset || grid[worker.id][day]) continue;
      const history = grid[worker.id].slice(Math.max(worker.offset, day - 6), day);
      const worked = history.filter(s => s && s !== rest.id).length;
      const eligible = workShifts.filter(s => !input.noLateToEarly || day === 0 || grid[worker.id][day - 1] !== workShifts.at(-1)!.id || s.id !== workShifts[0].id)
        .filter(s => !input.noLateToEarly || day + 1 >= days || grid[worker.id][day + 1] !== workShifts[0].id || s.id !== workShifts.at(-1)!.id);
      const staggeredRest = (day - worker.offset + workers.indexOf(worker)) % 7 >= input.workDays;
      const mustRest = worked >= input.workDays || assignedHours + input.dailyHours > budget || !eligible.length;
      if (mustRest || staggeredRest) { grid[worker.id][day] = rest.id; continue; }
      const selected = [...eligible].sort((a, b) => {
        const score = (s: Shift) => Math.max(0, input.minimum - (counts.get(s.id) ?? 0)) * 100 + (worker.preferences.includes(s.id) ? 10 : 0) - (counts.get(s.id) ?? 0);
        return score(b) - score(a);
      })[0];
      grid[worker.id][day] = selected.id;
      counts.set(selected.id, (counts.get(selected.id) ?? 0) + 1);
      assignedHours += input.dailyHours;
    }
    for (const shift of workShifts) if ((counts.get(shift.id) ?? 0) < input.minimum) warnings.push(`${day + 1}日 ${shift.startTime} 班人数低于最低要求`);
  }
  for (const worker of workers) {
    for (let day = worker.offset; day < days; day++) {
      if (input.noLateToEarly && day > 0 && grid[worker.id][day - 1] === workShifts.at(-1)!.id && grid[worker.id][day] === workShifts[0].id) throw new Error('固定班次存在晚接早冲突');
      const week = grid[worker.id].slice(Math.max(worker.offset, day - 6), day + 1);
      if (week.filter(s => s && s !== rest.id).length > input.workDays) throw new Error('固定班次与休息规则冲突');
    }
  }
  if (warnings.length) throw new Error(`排班不可行：${warnings.slice(0, 5).join('；')}。请增加人员或调整最低人数/预算`);
  return { grid, assignedHours };
}
