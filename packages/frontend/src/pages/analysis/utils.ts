// 格式化分钟为可读时长
export function formatMinutes(mins: number | undefined | null): string {
  if (mins == null || !Number.isFinite(mins) || mins < 0) return '-';
  if (mins < 60) return `${Math.round(mins)}分钟`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m > 0 ? `${h}小时${m}分钟` : `${h}小时`;
}

// 优先级 / 状态 / 类型 的中文标签映射
export const PRIORITY_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

export const STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  inProgress: '处理中',
  pending: '挂起',
  resolved: '已解决',
  closed: '已关闭',
  reopened: '已重开',
};

export const TYPE_LABELS: Record<string, string> = {
  question: '咨询',
  incident: '故障',
  problem: '问题',
  change: '变更',
  complaint: '投诉',
};

export function priorityLabel(key: string): string {
  return PRIORITY_LABELS[key] ?? key;
}

export function statusLabel(key: string): string {
  return STATUS_LABELS[key] ?? key;
}

export function typeLabel(key: string): string {
  return TYPE_LABELS[key] ?? key;
}

// 将 Record<string, T> 转换为 [key, value][] 数组，用于 ECharts 数据源
export function toEntries<T>(record: Record<string, T>): Array<[string, T]> {
  return Object.entries(record);
}

// 百分比格式化
export function percent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '-';
  return `${value.toFixed(digits)}%`;
}

/**
 * 安全文本渲染：
 * - 保证 JSX 渲染不会触发 React #310（Objects are not valid as a React child / 空节点）
 * - null/undefined → '-'
 * - 对象/数组（哪怕是后端误返回的 Map 结构）→ JSON.stringify
 * - 原始类型（string/number/boolean/bigint/symbol）→ String() 转换
 */
export function safeText(value: unknown): string {
  if (value == null) return '-';
  const t = typeof value;
  if (t === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '[Complex Object]';
    }
  }
  return String(value);
}
