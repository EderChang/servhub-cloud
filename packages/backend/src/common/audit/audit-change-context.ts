import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 操作审计的「变更前后」上下文
 * ------------------------------------------------------------------
 * 拦截器为每个被审计的 HTTP 请求创建一份 AuditChangeContext，通过 AsyncLocalStorage
 * 透传到 Prisma 中间件；中间件在 update / delete / upsert 等写操作执行前后抓取
 * 标量字段快照并计算字段级差异，由拦截器统一写入审计记录的 metadata.changes。
 */

export interface AuditFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface AuditChangeEntry {
  model: string;
  action: string;
  count?: number;
  where?: string;
  changes?: AuditFieldChange[];
}

export interface AuditChangeContext {
  entries: AuditChangeEntry[];
}

export const auditChangeStore = new AsyncLocalStorage<AuditChangeContext>();

export function currentAuditChangeContext(): AuditChangeContext | undefined {
  return auditChangeStore.getStore();
}

/** 每个请求最多保留的变更条目数，避免批量任务把 metadata 撑爆 */
const MAX_ENTRIES_PER_REQUEST = 8;
/** 每条变更最多保留的字段数 */
const MAX_FIELDS_PER_CHANGE = 40;

export function recordAuditChange(entry: AuditChangeEntry): void {
  const ctx = auditChangeStore.getStore();
  if (!ctx || ctx.entries.length >= MAX_ENTRIES_PER_REQUEST) return;
  if (entry.changes && entry.changes.length > MAX_FIELDS_PER_CHANGE) {
    entry.changes = entry.changes.slice(0, MAX_FIELDS_PER_CHANGE);
  }
  ctx.entries.push(entry);
}

/** 敏感字段：密码 / 令牌 / 密钥 / 验证码等一律脱敏 */
const SENSITIVE_KEY =
  /(pass(word|wd)?|pwd|token|secret|authorization|cookie|otp|recovery|private.?key|api.?key|salt|hash|credential|session.?id)/i;

/** 大体积二进制字段：图片 / 头像 / base64 等只保留占位说明 */
const BINARY_KEY = /(image|photo|avatar|base64|screenshot|filedata|buffer|dataurl|contentbase64)/i;

export const AUDIT_MASK = '******';

/** 对单个值做脱敏 + 截断 + 深度限制，供请求体、查询参数与字段快照共用 */
export function scrubAuditValue(key: string, value: unknown, depth = 0): unknown {
  if (key && SENSITIVE_KEY.test(key)) {
    return value === undefined || value === null || value === '' ? value ?? null : AUDIT_MASK;
  }
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    if (key && BINARY_KEY.test(key) && value.length > 80) {
      return `[二进制/长文本已省略 ${value.length} 字符]`;
    }
    return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return `[二进制数据 ${value.byteLength} 字节]`;
  }
  if (depth >= 3) return '[…]';
  if (Array.isArray(value)) {
    const list = value.slice(0, 20).map((item) => scrubAuditValue(key, item, depth + 1));
    if (value.length > 20) list.push(`…共 ${value.length} 项`);
    return list;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      if (k === 'tenantId') continue;
      const scrubbed = scrubAuditValue(k, v, depth + 1);
      if (scrubbed !== undefined) out[k] = scrubbed;
    }
    return out;
  }
  return String(value);
}

/** 脱敏请求体 / 查询参数等任意载荷；空对象返回 undefined 以免污染 metadata */
export function sanitizeAuditPayload(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.length ? scrubAuditValue('', value) : undefined;
  if (typeof value !== 'object') return scrubAuditValue('', value);
  const scrubbed = scrubAuditValue('', value);
  if (scrubbed && typeof scrubbed === 'object' && !Array.isArray(scrubbed)) {
    return Object.keys(scrubbed as object).length ? scrubbed : undefined;
  }
  if (Array.isArray(scrubbed) && scrubbed.length === 0) return undefined;
  return scrubbed;
}

/** 只保留一行记录的标量字段（去掉关联对象 / 数组 / 二进制），作为变更前后快照 */
export function scalarSnapshot(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
    if (key === 'tenantId') continue;
    if (value !== null && typeof value === 'object' && !(value instanceof Date) && !(value instanceof Uint8Array)) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

/** 计算两个标量快照之间的字段级差异（只返回发生变化的字段） */
export function computeScalarChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): AuditFieldChange[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const changes: AuditFieldChange[] = [];
  for (const key of keys) {
    if (key === 'tenantId') continue;
    const beforeValue = scrubAuditValue(key, before?.[key] ?? null);
    const afterValue = scrubAuditValue(key, after?.[key] ?? null);
    if (JSON.stringify(beforeValue ?? null) === JSON.stringify(afterValue ?? null)) continue;
    changes.push({ field: key, before: beforeValue ?? null, after: afterValue ?? null });
    if (changes.length >= MAX_FIELDS_PER_CHANGE) break;
  }
  return changes;
}

/** 把 Prisma where 条件摘要成一小段可读文字（脱敏并截断） */
export function summarizeWhere(where: unknown): string | undefined {
  if (!where) return undefined;
  try {
    const scrubbed = scrubAuditValue('', where);
    const text = JSON.stringify(scrubbed);
    if (!text || text === '{}') return undefined;
    return text.length > 200 ? `${text.slice(0, 200)}…` : text;
  } catch {
    return undefined;
  }
}
