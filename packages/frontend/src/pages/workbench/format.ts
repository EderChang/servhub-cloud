/** 工作台通用格式化工具 */

export function formatMinutes(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '0 分钟';
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  if (!hours) return `${rest} 分钟`;
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

export function formatHours(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '0h';
  return `${(minutes / 60).toFixed(1)}h`;
}

export function formatClock(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${date.getMonth() + 1}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 今天 / 明天 / 周几 / 日期 */
export function formatDayLabel(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const startOf = (input: Date) => new Date(input.getFullYear(), input.getMonth(), input.getDate()).getTime();
  const diffDays = Math.round((startOf(date) - startOf(today)) / 86_400_000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '明天';
  if (diffDays === -1) return '昨天';
  if (diffDays > 1 && diffDays < 7) {
    return `周${'日一二三四五六'[date.getDay()]}`;
  }
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function initials(name: string | null | undefined): string {
  const text = String(name ?? '').trim();
  if (!text) return '?';
  return text.slice(0, 1).toUpperCase();
}

/** 分钟 → 进度百分比（上限 100） */
export function rateOf(actual: number, expected: number): number | null {
  if (!expected || expected <= 0) return null;
  return Math.min(100, Math.round((actual / expected) * 100));
}
