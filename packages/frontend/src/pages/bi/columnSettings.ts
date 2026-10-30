/**
 * 明细表格的列配置：每一列是否展示、展示顺序、默认排序。
 *
 * 设计约定：
 * - 列配置以「字段 key」为准，没配置过的新字段自动追加在末尾并默认展示，
 *   这样数据集新增字段时不会从表格里消失。
 * - 同时兼容旧的 `visibleFields: string[]`（只控制显隐、不管顺序），
 *   老看板不改配置也能保持原样。
 */

export type ColumnSortOrder = 'ascend' | 'descend';

export interface ColumnSetting {
  key: string;
  visible: boolean;
}

export interface ColumnSettingsState {
  /** 有序的列配置；顺序即展示顺序 */
  columns?: ColumnSetting[];
  /** 默认排序列（点击表头排序时不写回这里） */
  sortKey?: string;
  sortOrder?: ColumnSortOrder | null;
}

function uniqueKeys(keys: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const key of keys) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

/**
 * 把「全部可用列」和「已保存配置」合并成一份完整、去重的列配置。
 * 已保存但当前数据里不存在的列会被保留在末尾（缺省隐藏），
 * 避免切换数据集后配置被悄悄丢掉。
 */
export function normalizeColumnSettings(
  allKeys: string[],
  settings?: ColumnSetting[] | null,
  legacyVisible?: string[] | null,
): ColumnSetting[] {
  const available = uniqueKeys(allKeys);
  const saved = Array.isArray(settings) ? settings.filter((item) => item && item.key) : [];
  const legacy = Array.isArray(legacyVisible) ? legacyVisible.filter(Boolean) : [];

  if (saved.length === 0 && legacy.length > 0) {
    return available.map((key) => ({ key, visible: legacy.includes(key) }));
  }
  if (saved.length === 0) {
    return available.map((key) => ({ key, visible: true }));
  }

  const result: ColumnSetting[] = [];
  const seen = new Set<string>();
  for (const item of saved) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    result.push({ key: item.key, visible: item.visible !== false });
  }
  for (const key of available) {
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ key, visible: true });
  }
  return result;
}

/** 按配置顺序返回要展示的列 key */
export function resolveVisibleColumnKeys(
  allKeys: string[],
  settings?: ColumnSetting[] | null,
  legacyVisible?: string[] | null,
): string[] {
  const normalized = normalizeColumnSettings(allKeys, settings, legacyVisible);
  return normalized.filter((item) => item.visible).map((item) => item.key);
}

/** 允许被排序的列 key（隐藏列不参与） */
export function resolveSortableKeys(settings?: ColumnSetting[] | null): string[] {
  return (settings ?? []).filter((item) => item.visible).map((item) => item.key);
}

function toComparable(value: unknown): number | string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '' || text === '-') return null;
    // 允许带千分位/百分号/单位的数值参与数值比较
    const numeric = Number(text.replace(/[,，\s]/g, '').replace(/%$/, ''));
    if (Number.isFinite(numeric) && /[-+]?\d/.test(text)) return numeric;
    return text;
  }
  return String(value);
}

/** 单元格比较：数字按数值比、文本按中文拼音顺序比、空值永远排最后 */
export function compareCellValues(a: unknown, b: unknown): number {
  const left = toComparable(a);
  const right = toComparable(b);
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left).localeCompare(String(right), 'zh-Hans-CN');
}

/** 把配置包成 antd Table 的 sorter 函数 */
export function buildColumnSorter<T>(getValue: (record: T) => unknown) {
  return (left: T, right: T) => compareCellValues(getValue(left), getValue(right));
}
