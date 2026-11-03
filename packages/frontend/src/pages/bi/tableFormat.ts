import dayjs from 'dayjs';

/**
 * 百分比列的数值口径：
 * - ratio：存的是比例，1 → 100%
 * - raw：存的已是百分数，98.5 → 98.5%
 */
export type TablePercentMode = 'ratio' | 'raw';

export interface TableFormatOptions {
  /** 该列是百分比列时传入，数字会自动补 % */
  percent?: TablePercentMode;
}

function formatPercent(value: number, mode: TablePercentMode): string {
  const percent = mode === 'ratio' ? value * 100 : value;
  if (!Number.isFinite(percent)) return '-';
  return `${Number(percent.toFixed(2))}%`;
}

/**
 * BI 明细表格单元格格式化：经典看板与新版看板共用，保证同一份数据在两版里的显示口径一致。
 */
export function formatTableValue(value: unknown, options?: TableFormatOptions): string | number {
  const percentMode = options?.percent;
  if (value == null || value === '') return '-';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '-';
    if (percentMode) return formatPercent(value, percentMode);
    return Number.isInteger(value) ? value : Number(value.toFixed(4));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const isPercent = trimmed.endsWith('%');
    const normalized = trimmed.replace(/[,，\s]/g, '').replace(/%$/, '');
    if (/[.eE]/.test(normalized) && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(normalized)) {
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) {
        // 百分比列：源数据本身带 % 时按「已是百分数」处理，避免再乘 100
        if (percentMode) return formatPercent(parsed, isPercent ? 'raw' : percentMode);
        const rounded = Number(parsed.toFixed(4));
        return isPercent ? `${rounded}%` : rounded;
      }
      return '-';
    }
    if (percentMode && /^[-+]?\d+(?:\.\d+)?$/.test(normalized)) {
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) return formatPercent(parsed, isPercent ? 'raw' : percentMode);
    }
    return value;
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value instanceof Date) return dayjs(value).format('YYYY-MM-DD HH:mm:ss');

  if (typeof value === 'object') {
    const cellObject = value as Record<string, unknown>;
    if ('result' in cellObject) return formatTableValue(cellObject.result);
    if (Array.isArray(cellObject.richText)) {
      return cellObject.richText
        .map((part) => (
          part && typeof part === 'object' && 'text' in part
            ? String((part as Record<string, unknown>).text ?? '')
            : String(part ?? '')
        ))
        .join('');
    }
    if (typeof cellObject.text === 'string') return cellObject.text;
    try {
      return JSON.stringify(cellObject);
    } catch {
      return String(cellObject);
    }
  }

  return String(value);
}

export function isNumericTableValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'string') return false;
  const cleaned = value.replace(/[,，\s]/g, '').replace(/%$/, '');
  return cleaned !== '' && Number.isFinite(Number(cleaned));
}

const PERCENT_NAME_PATTERN = /(率|占比|百分比|percentage|percent|ratio|rate)/i;

/**
 * 判断某个数值列是否按百分比展示，以及它的数值口径。
 *
 * 依据优先级：
 * 1. 字段映射里配的 fieldType === 'percent'；
 * 2. 没有映射时，按字段名（率 / 占比 / rate …）加取值范围兜底；
 * 3. 口径看实际数值：绝对值都不超过 1.5 视为比例（1 → 100%），否则视为已是百分数。
 */
export function resolvePercentMode(params: {
  values?: unknown[];
  fieldType?: string | null;
  label?: string;
  numericStats?: { min: number; max: number } | null;
}): TablePercentMode | undefined {
  const { values = [], fieldType, label = '', numericStats } = params;
  const byMapping = fieldType === 'percent' || fieldType === 'percentage';
  const byName = !fieldType
    && PERCENT_NAME_PATTERN.test(label)
    && !!numericStats
    && numericStats.min >= 0
    && numericStats.max <= 1.5;
  if (!byMapping && !byName) return undefined;

  let sawPercentSign = false;
  const numbers: number[] = [];
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) numbers.push(value);
    else if (typeof value === 'string') {
      const text = value.trim();
      if (!text) continue;
      if (text.endsWith('%')) {
        sawPercentSign = true;
        const parsed = Number(text.replace(/[,，\s]/g, '').replace(/%$/, ''));
        if (Number.isFinite(parsed)) numbers.push(parsed);
        continue;
      }
      const parsed = Number(text.replace(/[,，\s]/g, ''));
      if (Number.isFinite(parsed)) numbers.push(parsed);
    }
  }
  if (sawPercentSign) return 'raw';

  const maxAbs = numbers.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  if (maxAbs > 1.5) return 'raw';
  if (maxAbs > 0) return 'ratio';
  // 全 0 / 全空：按字段配置口径判断，映射为百分比时默认是比例
  return numericStats && Math.abs(numericStats.max) > 1.5 ? 'raw' : 'ratio';
}

/** 把后端 detail records 拍平：把 record.data 里的字段展开到顶层，去掉 __bi_ 前缀的内部字段。
 * 画布视图的 DataTable widget 和分析视图的明细数据共用，保证两边列结构一致。 */
export function flattenDetailRecord(record: any): Record<string, unknown> {
  const data = record?.data ?? {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('__bi_')) continue;
    if (key === 'data') continue;
    result[key] = value;
  }
  if (record?.recordDate) result['日期'] = record.recordDate;
  if (record?.subjectName) result['主体名称'] = record.subjectName;
  if (record?.subjectKey) result['主体ID'] = record.subjectKey;
  if (record?.groupKey) result['分组'] = record.groupKey;
  return result;
}

/** 明细表里不应该展示的字段：
 * - `__bi_*`：后端注入的语义字段（项目/店铺/客服），只服务于筛选和分组；
 * - `data` / `原始ID`：内部结构字段；
 * - 关联记录一类技术字段，值是 `{"table_id":...,"type":"text"}` 这种 JSON 串。 */
const HIDDEN_DETAIL_KEYS = new Set(['data', '原始ID']);

function isTechnicalLinkValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text.startsWith('{') || !text.includes('table_id')) return false;
  try {
    const parsed = JSON.parse(text);
    return Boolean(parsed && typeof parsed === 'object' && 'table_id' in parsed);
  } catch {
    return false;
  }
}

export function isHiddenDetailField(
  key: string,
  values: unknown[],
  options: { explicitlySelected?: boolean } = {},
): boolean {
  if (!key) return true;
  // __bi_* 默认不展示（内部语义字段），只有用户在「显示字段」里显式勾选才显示
  if (key.startsWith('__')) return !options.explicitlySelected;
  if (HIDDEN_DETAIL_KEYS.has(key)) return true;
  const filled = values.filter((value) => value !== null && value !== undefined && value !== '');
  if (filled.length === 0) return false;
  // 全是关联记录 JSON 串的列，对业务没有意义
  return filled.every(isTechnicalLinkValue);
}

/** 判断某列是否与基础列（日期 / 主体 / 分组）逐行完全重复，例如明细里的「店铺」≈「店铺名称」。 */
export function isDuplicateOfBaseColumn(values: unknown[], baseValues: unknown[]): boolean {
  let compared = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value === null || value === undefined || value === '') continue;
    const left = String(value).trim();
    const right = String(baseValues[i] ?? '').trim();
    if (left !== right) return false;
    compared += 1;
  }
  return compared > 0;
}

/** 计算明细表要展示的列：过滤内部字段、技术字段和与基础列重复的字段。
 * 画布视图与分析视图共用，保证两边列结构一致。 */
export function pickDetailFieldKeys(
  rows: Array<Record<string, unknown>>,
  options: { baseKeys?: string[]; visibleFields?: string[] } = {},
): string[] {
  const { baseKeys = [], visibleFields } = options;
  const keys: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!keys.includes(key)) keys.push(key);
    }
  }

  const baseValueMap = new Map<string, unknown[]>();
  for (const baseKey of baseKeys) {
    baseValueMap.set(baseKey, rows.map((row) => row[baseKey]));
  }

  return keys.filter((key) => {
    if (baseKeys.includes(key)) return false;
    const explicitlySelected = Boolean(visibleFields?.includes(key));
    if (visibleFields && visibleFields.length > 0 && !explicitlySelected) return false;
    const values = rows.map((row) => row[key]);
    if (isHiddenDetailField(key, values, { explicitlySelected })) return false;
    for (const baseValues of baseValueMap.values()) {
      if (isDuplicateOfBaseColumn(values, baseValues)) return false;
    }
    return true;
  });
}
