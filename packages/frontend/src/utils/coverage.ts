// 项目「每日覆盖服务时间」的覆盖模式：自定义星期 / 全覆盖 / 六休一 / 五休二

export const COVERAGE_MODE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'custom', label: '自定义星期' },
  { value: 'all', label: '全覆盖（无休）' },
  { value: 'rest1', label: '六休一' },
  { value: 'rest2', label: '五休二' },
];

// 0=周日 … 6=周六
export const WEEKDAY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '1', label: '周一' },
  { value: '2', label: '周二' },
  { value: '3', label: '周三' },
  { value: '4', label: '周四' },
  { value: '5', label: '周五' },
  { value: '6', label: '周六' },
  { value: '0', label: '周日' },
];

export const WEEKDAY_TEXT: Record<string, string> = {
  '0': '周日',
  '1': '周一',
  '2': '周二',
  '3': '周三',
  '4': '周四',
  '5': '周五',
  '6': '周六',
};

export const ALL_WEEK_DAYS = ['0', '1', '2', '3', '4', '5', '6'];

/** 各休息模式的默认休息日：六休一默认休周日，五休二默认休周六、周日 */
export const DEFAULT_REST_DAYS: Record<string, string[]> = {
  rest1: ['0'],
  rest2: ['6', '0'],
};

export const REST_DAY_LIMIT: Record<string, number> = { rest1: 1, rest2: 2 };

export interface CoverageProject {
  coverageStartTime?: string | null;
  coverageEndTime?: string | null;
  coverageDays?: string | null;
  coverageMode?: string | null;
  coverageRestDays?: string | null;
}

function splitDays(value?: string | null): string[] {
  return (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
}

/** 按模式解析出需要覆盖服务时间的星期（字符串数组，'0'-'6'） */
export function resolveCoverageDays(project: CoverageProject): string[] {
  const mode = project.coverageMode || 'custom';
  if (mode === 'all') return [...ALL_WEEK_DAYS];
  if (mode === 'rest1' || mode === 'rest2') {
    const parsed = splitDays(project.coverageRestDays);
    const restDays = parsed.length ? parsed : DEFAULT_REST_DAYS[mode];
    const effective = restDays.slice(0, REST_DAY_LIMIT[mode] ?? restDays.length);
    return ALL_WEEK_DAYS.filter((day) => !effective.includes(day));
  }
  return splitDays(project.coverageDays);
}

/** 按模式解析出休息的星期（仅六休一/五休二有休息日） */
export function resolveRestDays(project: CoverageProject): string[] {
  const mode = project.coverageMode || 'custom';
  if (mode !== 'rest1' && mode !== 'rest2') return [];
  const parsed = splitDays(project.coverageRestDays);
  return (parsed.length ? parsed : DEFAULT_REST_DAYS[mode]).slice(0, REST_DAY_LIMIT[mode] ?? parsed.length);
}

/** 覆盖模式的展示文案，如「六休一（休周日）」「全覆盖」「周一、周二」 */
export function coverageModeText(project: CoverageProject): string {
  const mode = project.coverageMode || 'custom';
  if (mode === 'all') return '全覆盖（每天）';
  if (mode === 'rest1' || mode === 'rest2') {
    const rest = resolveRestDays(project).map((day) => WEEKDAY_TEXT[day] ?? day);
    return `${mode === 'rest1' ? '六休一' : '五休二'}${rest.length ? `（休${rest.join('、')}）` : ''}`;
  }
  const days = resolveCoverageDays(project).map((day) => WEEKDAY_TEXT[day] ?? day);
  return days.length ? days.join('、') : '未设置';
}
