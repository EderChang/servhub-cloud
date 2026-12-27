import type { FieldDataType, FieldRole } from './bi-center.types';

export interface InferredField {
  name: string;
  displayName: string;
  dataType: FieldDataType;
  role: FieldRole;
  sortOrder: number;
}

function pad(num: number) {
  return String(num).padStart(2, '0');
}

function formatDateValue(date: Date): string {
  const datePart = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  if (date.getHours() || date.getMinutes() || date.getSeconds()) {
    return `${datePart} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
  return datePart;
}

/** 单元格值标准化：日期转字符串、对象转 JSON、空串转 null */
export function normalizeCell(value: any): any {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : formatDateValue(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'bigint') return Number(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const DATE_PATTERN = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?)?$/;
const NUMBER_PATTERN = /^-?(0|[1-9]\d*)(\.\d+)?$/;

function isDateLike(value: any): boolean {
  return (value instanceof Date && !Number.isNaN(value.getTime()))
    || (typeof value === 'string' && DATE_PATTERN.test(value.trim()));
}

function isNumberLike(value: any): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return false;
  if (typeof value === 'string') {
    const text = value.trim();
    return NUMBER_PATTERN.test(text) && Number.isFinite(Number(text));
  }
  return false;
}

function isBooleanLike(value: any): boolean {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    return lower === 'true' || lower === 'false';
  }
  return false;
}

export function inferDataType(values: any[]): FieldDataType {
  const sample = values.filter((v) => v !== null && v !== undefined && v !== '');
  if (sample.length === 0) return 'string';
  let boolCount = 0;
  let numberCount = 0;
  let dateCount = 0;
  for (const value of sample) {
    if (isBooleanLike(value)) boolCount += 1;
    if (isNumberLike(value)) numberCount += 1;
    if (isDateLike(value)) dateCount += 1;
  }
  const total = sample.length;
  if (boolCount / total >= 0.95) return 'boolean';
  if (numberCount / total >= 0.8) return 'number';
  if (dateCount / total >= 0.8) return 'date';
  return 'string';
}

export function coerceValue(value: any, type: FieldDataType): any {
  if (value === null || value === undefined || value === '') return null;
  if (type === 'number') {
    const num = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(num) ? num : null;
  }
  if (type === 'boolean') {
    if (typeof value === 'boolean') return value;
    const lower = String(value).trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
    return null;
  }
  if (type === 'date') {
    if (value instanceof Date) return formatDateValue(value);
    const text = String(value).trim().replace(/\//g, '-');
    const match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!match) return null;
    const datePart = `${match[1]}-${pad(Number(match[2]))}-${pad(Number(match[3]))}`;
    if (match[4] !== undefined) {
      return `${datePart} ${pad(Number(match[4]))}:${match[5]}:${match[6] ?? '00'}`;
    }
    return datePart;
  }
  if (value instanceof Date) return formatDateValue(value);
  return String(value).trim();
}

export function roleFor(dataType: FieldDataType): FieldRole {
  return dataType === 'number' ? 'measure' : 'dimension';
}

/** 根据对象数组推断字段并归一化所有数据 */
export function normalizeRecords(input: Record<string, any>[]): {
  fields: InferredField[];
  records: Array<Record<string, any>>;
} {
  const keys: string[] = [];
  const seen = new Set<string>();
  const scanLimit = Math.min(input.length, 400);
  for (let i = 0; i < scanLimit; i += 1) {
    const row = input[i];
    if (!row || typeof row !== 'object') continue;
    for (const key of Object.keys(row)) {
      const name = String(key).trim() || `列${keys.length + 1}`;
      if (!seen.has(name)) {
        seen.add(name);
        keys.push(name);
      }
    }
  }
  const fields: InferredField[] = keys.map((name, index) => {
    const values: any[] = [];
    for (let i = 0; i < scanLimit; i += 1) {
      const row = input[i];
      if (row && Object.prototype.hasOwnProperty.call(row, name)) values.push(row[name]);
      if (values.length >= 400) break;
    }
    const dataType = inferDataType(values);
    return {
      name,
      displayName: name,
      dataType,
      role: roleFor(dataType),
      sortOrder: index,
    };
  });
  const records = input.map((raw) => {
    const row: Record<string, any> = {};
    if (!raw || typeof raw !== 'object') return row;
    for (const field of fields) {
      const rawValue = raw[field.name];
      row[field.name] = coerceValue(normalizeCell(rawValue), field.dataType);
    }
    return row;
  });
  return { fields, records };
}

/** 二维表（首行表头）→ 对象数组 */
export function recordsFromMatrix(matrix: any[][]): {
  headers: string[];
  records: Array<Record<string, any>>;
} {
  const rows = Array.isArray(matrix) ? matrix : [];
  const nonEmptyCount = (row: any[]) => (Array.isArray(row) ? row.filter((cell) => normalizeCell(cell) !== null).length : 0);
  let headerIndex = rows.findIndex((row) => nonEmptyCount(row) > 0);
  if (headerIndex < 0) return { headers: [], records: [] };
  // 标题行只有 1 个单元格且下一行更宽时，把下一行当表头
  if (nonEmptyCount(rows[headerIndex]) === 1 && headerIndex + 1 < rows.length && nonEmptyCount(rows[headerIndex + 1]) > 1) {
    headerIndex += 1;
  }
  const headerRow = rows[headerIndex] || [];
  const width = Math.max(
    headerRow.length,
    ...rows.slice(headerIndex + 1, headerIndex + 20).map((row) => (Array.isArray(row) ? row.length : 0)),
  );
  const used = new Map<string, number>();
  const headers: string[] = [];
  for (let i = 0; i < width; i += 1) {
    const raw = normalizeCell(headerRow[i]);
    let base = raw === null ? `列${i + 1}` : String(raw);
    base = base.replace(/\s+/g, ' ').trim();
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    headers.push(count === 0 ? base : `${base}_${count + 1}`);
  }
  const records: Array<Record<string, any>> = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row) || nonEmptyCount(row) === 0) continue;
    const record: Record<string, any> = {};
    for (let c = 0; c < headers.length; c += 1) {
      record[headers[c]] = normalizeCell(row[c]);
    }
    records.push(record);
  }
  return { headers, records };
}
