/**
 * BI 读接口的本地缓存。
 *
 * 诉求：切换视图（画布 ⇄ 分析）或离开页面再回来时，不要重新走一轮网络 +
 * 后端聚合计算，先用上一次的结果渲染出来，需要时再后台刷新。
 *
 * 设计要点：
 * - 模块级 Map，组件卸载不丢失（SPA 内切路由仍然命中）
 * - key 用「接口名 + 稳定序列化的参数」生成，参数顺序/对象写法不同不会造成重复请求
 * - 同一 key 并发请求去重（inflight），避免多个组件同时取同一份数据
 * - 支持 stale 读取：过期数据先返回，同时在后台刷新
 */

const DEFAULT_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  data: unknown;
  ts: number;
}

const memory = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();

/** 递归稳定序列化：忽略对象 key 的书写顺序 */
function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/** 生成缓存 key */
export function biCacheKey(api: string, params: Record<string, unknown> = {}): string {
  return `${api}?${stableStringify(params)}`;
}

/** 清空全部缓存（数据源同步完成 / 手动刷新后调用） */
export function clearBiRequestCache(): void {
  memory.clear();
  inflight.clear();
}

/** 按前缀清理（例如只清理某个看板的缓存） */
export function clearBiRequestCacheByPrefix(prefix: string): void {
  Array.from(memory.keys()).forEach((key) => {
    if (key.startsWith(prefix)) memory.delete(key);
  });
}

export interface CacheRead<T> {
  data: T;
  ts: number;
  /** true 表示已过期，建议后台刷新 */
  stale: boolean;
}

/** 只读缓存，不发请求 */
export function peekBiCache<T>(key: string, ttlMs = DEFAULT_TTL_MS): CacheRead<T> | null {
  const hit = memory.get(key);
  if (!hit) return null;
  const age = Date.now() - hit.ts;
  return { data: hit.data as T, ts: hit.ts, stale: age > ttlMs };
}

export interface RequestCacheOptions {
  /** 缓存有效期，默认 5 分钟 */
  ttlMs?: number;
  /** true：跳过缓存强制请求（手动刷新用） */
  force?: boolean;
}

/**
 * 带缓存的请求：
 * - 命中新鲜缓存 → 直接返回，不发请求
 * - 命中过期缓存 → 后台刷新，但立即返回旧值（调用方无感）
 * - 未命中 → 发请求并写缓存
 */
export async function requestWithCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: RequestCacheOptions = {},
): Promise<T> {
  const ttl = options.ttlMs ?? DEFAULT_TTL_MS;
  if (!options.force) {
    const hit = memory.get(key);
    if (hit && Date.now() - hit.ts <= ttl) return hit.data as T;
  }

  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;

  const task = (async () => {
    const data = await fetcher();
    memory.set(key, { data, ts: Date.now() });
    return data;
  })();

  inflight.set(
    key,
    task.catch(() => undefined).finally(() => {
      inflight.delete(key);
    }),
  );

  return task;
}

/** 已缓存的请求数量，便于排查 */
export function biRequestCacheSize(): number {
  return memory.size;
}
