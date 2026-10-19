// 项目「每日覆盖服务时间」的覆盖模式：自定义星期 / 全覆盖 / 六休一 / 五休二
// 六休一、五休二只描述每人每周工作 6/5 天，休息日由排班轮休决定，不需要在项目里指定星期。

export const COVERAGE_MODE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'custom', label: '自定义星期' },
  { value: 'all', label: '全覆盖（每天）' },
  { value: 'rest1', label: '六休一（轮休）' },
  { value: 'rest2', label: '五休二（轮休）' },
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

/**
 * 需要覆盖服务时间的星期：
 * 全覆盖 / 六休一 / 五休二都是一周 7 天，休息靠人员轮休实现；
 * 自定义星期只覆盖所选星期。
 */
export function resolveCoverageDays(project: CoverageProject): string[] {
  const mode = project.coverageMode || 'custom';
  if (mode === 'all' || mode === 'rest1' || mode === 'rest2') return [...ALL_WEEK_DAYS];
  return splitDays(project.coverageDays);
}

/** 固定休息的星期：只有自定义星期模式下未选中的星期才算固定休息，轮休模式返回空 */
export function resolveRestDays(project: CoverageProject): string[] {
  const mode = project.coverageMode || 'custom';
  if (mode !== 'custom') return [];
  const coverage = splitDays(project.coverageDays);
  if (!coverage.length || coverage.length >= 7) return [];
  return ALL_WEEK_DAYS.filter((day) => !coverage.includes(day));
}

/** 覆盖模式的展示文案 */
export function coverageModeText(project: CoverageProject): string {
  const mode = project.coverageMode || 'custom';
  if (mode === 'all') return '全覆盖（每天）';
  if (mode === 'rest1') return '六休一（轮休）';
  if (mode === 'rest2') return '五休二（轮休）';
  const days = resolveCoverageDays(project).map((day) => WEEKDAY_TEXT[day] ?? day);
  return days.length ? days.join('、') : '未设置';
}
