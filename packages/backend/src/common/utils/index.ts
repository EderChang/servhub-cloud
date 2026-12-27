
import { Prisma } from '@prisma/client';
export function toJsonString(value: unknown): string {
  if (value === null || value === undefined) {
    return JSON.stringify(null);
  }
  return JSON.stringify(value);
}
export function fromJsonString<T = unknown>(value: string | null | undefined, fallback: T): T {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    // 历史/异常数据可能与期望类型不符（例如数组字段被存成字符串），类型不匹配时回退默认值，
    // 避免下游直接调用 .map / 读取对象属性时渲染崩溃。
    if (Array.isArray(fallback)) {
      return (Array.isArray(parsed) ? parsed : fallback) as T;
    }
    if (fallback !== null && typeof fallback === 'object') {
      const isPlainObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
      return (isPlainObject ? parsed : fallback) as T;
    }
    if (typeof fallback === 'number' || typeof fallback === 'string' || typeof fallback === 'boolean') {
      return (typeof parsed === typeof fallback ? parsed : fallback) as T;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}
export type JsonValue = Prisma.InputJsonValue;

/**
 * 姓名展示：中文按「姓+名」（张 + 文超 = 张文超），
 * 英文/其他按「名 姓」（John Doe）。
 * 库里 firstName 是名、lastName 是姓，直接拼会导致中文显示成「名姓」。
 */
export function formatPersonName(
  user?: {
    firstName?: string | null;
    lastName?: string | null;
    username?: string | null;
  } | null,
  fallback = '',
): string {
  if (!user) return fallback;
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  if (!first && !last) return user.username || fallback;
  const hasCjk = /[\u4e00-\u9fa5]/.test(`${first}${last}`);
  return hasCjk ? `${last}${first}`.trim() : [first, last].filter(Boolean).join(' ');
}
export function buildWhereClause(
  filters: Array<{ field: string; operator: string; value?: unknown }> | undefined,
  searchFields?: string[],
  search?: string,
): Prisma.Sql | Record<string, unknown> {
  const where: Record<string, unknown> = { AND: [] as unknown[] };

  if (filters && filters.length > 0) {
    for (const filter of filters) {
      const condition = buildFilterCondition(filter);
      if (condition) {
        (where.AND as unknown[]).push(condition);
      }
    }
  }

  if (search && searchFields && searchFields.length > 0) {
    (where.AND as unknown[]).push({
      OR: searchFields.map((field) => ({
        [field]: { contains: search },
      })),
    });
  }
  if ((where.AND as unknown[]).length === 0) {
    delete where.AND;
  }

  return where;
}

function buildFilterCondition(filter: { field: string; operator: string; value?: unknown }): Record<string, unknown> | null {
  const { field, value } = filter;
  const operator = normalizeFilterOperator(filter.operator);
  const normalizedValue = normalizeFilterValue(field, value);

  switch (operator) {
    case 'equals':
      return { [field]: normalizedValue };
    case 'notEqual':
      return { NOT: { [field]: normalizedValue } };
    case 'contains':
      return { [field]: { contains: normalizedValue as string } };
    case 'notContains':
      return { NOT: { [field]: { contains: normalizedValue as string } } };
    case 'startsWith':
      return { [field]: { startsWith: normalizedValue as string } };
    case 'endsWith':
      return { [field]: { endsWith: normalizedValue as string } };
    case 'greaterThan':
      return { [field]: { gt: normalizedValue } };
    case 'lessThan':
      return { [field]: { lt: normalizedValue } };
    case 'greaterThanOrEqual':
      return { [field]: { gte: normalizedValue } };
    case 'lessThanOrEqual':
      return { [field]: { lte: normalizedValue } };
    case 'isEmpty':
      return { OR: [{ [field]: null }, { [field]: '' }] };
    case 'isNotEmpty':
      return { NOT: { OR: [{ [field]: null }, { [field]: '' }] } };
    case 'in':
      return { [field]: { in: normalizedValue as unknown[] } };
    case 'notIn':
      return { NOT: { [field]: { in: normalizedValue as unknown[] } } };
    case 'between': {
      const arr = normalizedValue as [unknown, unknown];
      if (Array.isArray(arr) && arr.length === 2) {
        return { [field]: { gte: arr[0], lte: arr[1] } };
      }
      return null;
    }
    default:
      return null;
  }
}

export function normalizeFilterOperator(operator: string): string {
  return operator === 'notEquals' ? 'notEqual' : operator;
}

function normalizeFilterValue(field: string, value: unknown): unknown {
  const dateFields = new Set(['createdAt', 'updatedAt', 'deletedAt']);
  if (!dateFields.has(field)) return value;

  const toDate = (item: unknown) => {
    if (item instanceof Date || item === null || item === undefined || item === '') return item;
    const date = new Date(String(item));
    return Number.isNaN(date.getTime()) ? item : date;
  };

  if (Array.isArray(value)) {
    const dates = value.map(toDate);
    // 日期范围的结束日按当天 23:59:59.999 处理，避免漏掉结束日的记录。
    if (
      dates.length === 2 &&
      typeof value[1] === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value[1])
    ) {
      dates[1] = new Date(`${value[1]}T23:59:59.999`);
    }
    return dates;
  }
  return toDate(value);
}

function isDateLike(value: unknown): boolean {
  return value instanceof Date || (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)
  );
}

function toComparableNumber(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (isDateLike(value)) {
    const parsed = new Date(String(value).replace(' ', 'T')).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function compareValues(left: unknown, right: unknown): number {
  const leftNumber = toComparableNumber(left);
  const rightNumber = toComparableNumber(right);
  if (leftNumber !== null && rightNumber !== null) return leftNumber - rightNumber;
  return String(left ?? '').localeCompare(String(right ?? ''));
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left)) return left.some((item) => valuesEqual(item, right));
  if (Array.isArray(right)) return right.some((item) => valuesEqual(left, item));
  if (typeof left === 'boolean' || typeof right === 'boolean') {
    return String(left) === String(right);
  }
  return compareValues(left, right) === 0;
}

export function evaluateCondition(
  fieldValue: unknown,
  operator: string,
  conditionValue: unknown,
): boolean {
  operator = normalizeFilterOperator(operator);
  switch (operator) {
    case 'equals':
      return valuesEqual(fieldValue, conditionValue);
    case 'notEqual':
      return !valuesEqual(fieldValue, conditionValue);
    case 'contains':
      if (Array.isArray(fieldValue)) {
        return fieldValue.some((item) => valuesEqual(item, conditionValue));
      }
      return typeof fieldValue === 'string' && typeof conditionValue === 'string'
        ? fieldValue.includes(conditionValue)
        : false;
    case 'notContains':
      if (Array.isArray(fieldValue)) {
        return !fieldValue.some((item) => valuesEqual(item, conditionValue));
      }
      return typeof fieldValue === 'string' && typeof conditionValue === 'string'
        ? !fieldValue.includes(conditionValue)
        : true;
    case 'startsWith':
      return fieldValue != null && conditionValue != null
        ? String(fieldValue).startsWith(String(conditionValue))
        : false;
    case 'endsWith':
      return fieldValue != null && conditionValue != null
        ? String(fieldValue).endsWith(String(conditionValue))
        : false;
    case 'greaterThan':
      return compareValues(fieldValue, conditionValue) > 0;
    case 'lessThan':
      return compareValues(fieldValue, conditionValue) < 0;
    case 'greaterThanOrEqual':
      return compareValues(fieldValue, conditionValue) >= 0;
    case 'lessThanOrEqual':
      return compareValues(fieldValue, conditionValue) <= 0;
    case 'isEmpty':
      return fieldValue == null || fieldValue === '' || (Array.isArray(fieldValue) && fieldValue.length === 0);
    case 'isNotEmpty':
      return fieldValue != null && fieldValue !== '' && (!Array.isArray(fieldValue) || fieldValue.length > 0);
    case 'in':
      return Array.isArray(conditionValue) && (
        Array.isArray(fieldValue)
          ? fieldValue.some((item) => conditionValue.some((candidate) => valuesEqual(item, candidate)))
          : conditionValue.some((candidate) => valuesEqual(fieldValue, candidate))
      );
    case 'notIn':
      return Array.isArray(conditionValue) && (
        Array.isArray(fieldValue)
          ? !fieldValue.some((item) => conditionValue.some((candidate) => valuesEqual(item, candidate)))
          : !conditionValue.some((candidate) => valuesEqual(fieldValue, candidate))
      );
    case 'between': {
      if (Array.isArray(conditionValue) && conditionValue.length === 2) {
        return compareValues(fieldValue, conditionValue[0]) >= 0
          && compareValues(fieldValue, conditionValue[1]) <= 0;
      }
      return false;
    }
    default:
      return false;
  }
}
export function generateToken(length: number = 32): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}
export function calculatePagination(total: number, page: number, pageSize: number) {
  const totalPages = Math.ceil(total / pageSize);
  return {
    total,
    page,
    pageSize,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}
export function safeJsonParse<T>(str: string | null | undefined, fallback: T): T {
  if (!str) return fallback;
  try {
    return JSON.parse(str) as T;
  } catch {
    return fallback;
  }
}
export function validateFieldValue(
  type: string,
  value: unknown,
  options?: {
    isRequired?: boolean;
    maxLength?: number | null;
    minLength?: number | null;
    validationPattern?: string | null;
    enumOptions?: Array<{ value: string; label: string }>;
  },
): string | null {
  if (value == null || value === '') {
    if (options?.isRequired) {
      return '此字段为必填项';
    }
    return null;
  }

  switch (type) {
    case 'varchar':
      if (typeof value !== 'string') return '必须是文本';
      if (options?.maxLength && value.length > options.maxLength)
        return `最大长度 ${options.maxLength}`;
      if (options?.minLength && value.length < options.minLength!)
        return `最小长度 ${options.minLength}`;
      if (options?.validationPattern) {
        const re = new RegExp(options.validationPattern);
        if (!re.test(value)) return '格式不正确';
      }
      break;
    case 'text':
      if (typeof value !== 'string') return '必须是文本';
      break;
    case 'int':
      if (!Number.isInteger(Number(value))) return '必须是整数';
      break;
    case 'float':
      if (typeof value !== 'number' && isNaN(Number(value))) return '必须是数字';
      break;
    case 'bool':
      if (typeof value !== 'boolean') return '必须是布尔值';
      break;
    case 'email':
      if (typeof value === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
        return '邮箱格式不正确';
      break;
    case 'url':
      if (typeof value === 'string') {
        try {
          new URL(value);
        } catch {
          return 'URL 格式不正确';
        }
      }
      break;
    case 'enum':
      if (options?.enumOptions && !options.enumOptions.find((o) => o.value === value))
        return '无效的选项';
      break;
    case 'multiEnum':
      if (!Array.isArray(value)) return '必须是数组';
      break;
  }

  return null;
}
