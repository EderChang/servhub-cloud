// 工具函数

import { Prisma } from '@prisma/client';

// ============ JSON 序列化助手 ============
// SQLite 不支持原生 Json 类型, 用 String 存储 JSON 文本
// PostgreSQL 可直接使用 Json 类型, 此处工具仍兼容

// 将对象序列化为 JSON 字符串 (用于存储到 String 字段)
export function toJsonString(value: unknown): string {
  if (value === null || value === undefined) {
    return JSON.stringify(null);
  }
  return JSON.stringify(value);
}

// 从 JSON 字符串解析为对象 (从 String 字段读取)
export function fromJsonString<T = unknown>(value: string | null | undefined, fallback: T): T {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

// 类型别名: 兼容 PostgreSQL Json 类型的 InputJsonValue
export type JsonValue = Prisma.InputJsonValue;

// 构造 Prisma where 条件
// 接受任何形状的 filter (FilterRule / FilterRuleDto / { field, operator, value })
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

  // 删除空的 AND 数组
  if ((where.AND as unknown[]).length === 0) {
    delete where.AND;
  }

  return where;
}

function buildFilterCondition(filter: { field: string; operator: string; value?: unknown }): Record<string, unknown> | null {
  const { field, operator, value } = filter;

  switch (operator) {
    case 'equals':
      return { [field]: value };
    case 'notEqual':
      return { NOT: { [field]: value } };
    case 'contains':
      return { [field]: { contains: value as string } };
    case 'notContains':
      return { NOT: { [field]: { contains: value as string } } };
    case 'startsWith':
      return { [field]: { startsWith: value as string } };
    case 'endsWith':
      return { [field]: { endsWith: value as string } };
    case 'greaterThan':
      return { [field]: { gt: value } };
    case 'lessThan':
      return { [field]: { lt: value } };
    case 'greaterThanOrEqual':
      return { [field]: { gte: value } };
    case 'lessThanOrEqual':
      return { [field]: { lte: value } };
    case 'isEmpty':
      return { OR: [{ [field]: null }, { [field]: '' }] };
    case 'isNotEmpty':
      return { NOT: { OR: [{ [field]: null }, { [field]: '' }] } };
    case 'in':
      return { [field]: { in: value as unknown[] } };
    case 'notIn':
      return { NOT: { [field]: { in: value as unknown[] } } };
    case 'between': {
      const arr = value as [unknown, unknown];
      if (Array.isArray(arr) && arr.length === 2) {
        return { [field]: { gte: arr[0], lte: arr[1] } };
      }
      return null;
    }
    default:
      return null;
  }
}

// 工作流条件评估
export function evaluateCondition(
  fieldValue: unknown,
  operator: string,
  conditionValue: unknown,
): boolean {
  switch (operator) {
    case 'equals':
      return fieldValue === conditionValue;
    case 'notEqual':
      return fieldValue !== conditionValue;
    case 'contains':
      return typeof fieldValue === 'string' && typeof conditionValue === 'string'
        ? fieldValue.includes(conditionValue)
        : false;
    case 'notContains':
      return typeof fieldValue === 'string' && typeof conditionValue === 'string'
        ? !fieldValue.includes(conditionValue)
        : true;
    case 'startsWith':
      return typeof fieldValue === 'string' && typeof conditionValue === 'string'
        ? fieldValue.startsWith(conditionValue)
        : false;
    case 'endsWith':
      return typeof fieldValue === 'string' && typeof conditionValue === 'string'
        ? fieldValue.endsWith(conditionValue)
        : false;
    case 'greaterThan':
      return Number(fieldValue) > Number(conditionValue);
    case 'lessThan':
      return Number(fieldValue) < Number(conditionValue);
    case 'greaterThanOrEqual':
      return Number(fieldValue) >= Number(conditionValue);
    case 'lessThanOrEqual':
      return Number(fieldValue) <= Number(conditionValue);
    case 'isEmpty':
      return fieldValue == null || fieldValue === '';
    case 'isNotEmpty':
      return fieldValue != null && fieldValue !== '';
    case 'in':
      return Array.isArray(conditionValue) && conditionValue.includes(fieldValue);
    case 'notIn':
      return Array.isArray(conditionValue) && !conditionValue.includes(fieldValue);
    case 'between': {
      if (Array.isArray(conditionValue) && conditionValue.length === 2) {
        const num = Number(fieldValue);
        return num >= Number(conditionValue[0]) && num <= Number(conditionValue[1]);
      }
      return false;
    }
    default:
      return false;
  }
}

// 生成 token (随机字符串)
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

// 计算分页信息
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

// 安全的 JSON 解析
export function safeJsonParse<T>(str: string | null | undefined, fallback: T): T {
  if (!str) return fallback;
  try {
    return JSON.parse(str) as T;
  } catch {
    return fallback;
  }
}

// 验证字段值是否符合字段定义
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
