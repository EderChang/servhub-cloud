import dayjs from 'dayjs';

function trimZeros(text: string): string {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

function toFinite(value: any): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function withThousands(num: number, digits = 2): string {
  return num.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** 数值展示：支持 percent / currency / integer / decimal1 / decimal2 及自动紧凑单位 */
export function formatValue(
  value: any,
  format?: string | null,
  options?: { compact?: boolean; empty?: string },
): string {
  const empty = options?.empty ?? '—';
  if (value === null || value === undefined || value === '') return empty;
  if (typeof value === 'boolean') return value ? '是' : '否';
  const num = toFinite(value);
  if (num === null) return String(value);

  switch (format) {
    case 'percent':
      return `${trimZeros((num * 100).toFixed(2))}%`;
    case 'currency':
      return `¥${withThousands(num, 2)}`;
    case 'integer':
      return withThousands(Math.round(num), 0);
    case 'decimal1':
      return withThousands(num, 1);
    case 'decimal2':
      return withThousands(num, 2);
    default:
      break;
  }

  if (options?.compact) {
    const abs = Math.abs(num);
    if (abs >= 1e8) return `${trimZeros((num / 1e8).toFixed(2))}亿`;
    if (abs >= 1e4) return `${trimZeros((num / 1e4).toFixed(1))}万`;
  }
  return withThousands(num, 2);
}

export function formatCellValue(value: any): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'number') return withThousands(value, 2);
  const text = String(value);
  if (/^-?\d+(\.\d+)?$/.test(text) && Math.abs(Number(text)) >= 1000) {
    return withThousands(Number(text), 2);
  }
  return text;
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0%';
  return `${trimZeros((ratio * 100).toFixed(1))}%`;
}

export function formatTime(value?: string | null): string {
  if (!value) return '—';
  const d = dayjs(value);
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm') : '—';
}

export function formatDateShort(value?: string | null): string {
  if (!value) return '—';
  const d = dayjs(value);
  return d.isValid() ? d.format('MM-DD HH:mm') : '—';
}

export function formatRelative(value?: string | null): string {
  if (!value) return '—';
  const d = dayjs(value);
  if (!d.isValid()) return '—';
  const diffMinutes = dayjs().diff(d, 'minute');
  if (diffMinutes < 1) return '刚刚';
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`;
  const diffHours = dayjs().diff(d, 'hour');
  if (diffHours < 24) return `${diffHours} 小时前`;
  const diffDays = dayjs().diff(d, 'day');
  if (diffDays < 30) return `${diffDays} 天前`;
  return d.format('YYYY-MM-DD');
}
