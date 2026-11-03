import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_TENANT_ID } from './tenant.types';

export interface TenantStore {
  /** 当前请求所属租户；single 模式恒为 _default */
  tenantId: string;
  /** 平台运维/迁移脚本绕过隔离时使用 */
  bypass: boolean;
  /** 便于审计：租户来源 */
  source: 'root' | 'single' | 'header' | 'subdomain' | 'token' | 'platform' | 'explicit';
}

const storage = new AsyncLocalStorage<TenantStore>();

/** 后台定时任务、启动钩子不在请求链路里，回落到内置租户 */
const ROOT_STORE: TenantStore = {
  tenantId: DEFAULT_TENANT_ID,
  bypass: false,
  source: 'root',
};

export function runWithTenant<T>(
  tenantId: string,
  fn: () => T,
  options?: { bypass?: boolean; source?: TenantStore['source'] },
): T {
  const store: TenantStore = {
    tenantId: tenantId?.trim() || DEFAULT_TENANT_ID,
    bypass: options?.bypass ?? false,
    source: options?.source ?? 'explicit',
  };

  return storage.run(store, () => {
    const result = fn();
    // Prisma 的 PrismaPromise 是惰性 thenable：只有调用 .then() 时才真正发出请求。
    // 若把 thenable 原样返回到 run() 之外再 await，请求会在 ROOT 上下文执行，
    // Prisma 中间件读到的租户就是 _default，隔离静默失效。
    // 这里在 store 内立即启动它，保证中间件在整个请求期间都能看到正确的租户。
    if (result && typeof (result as unknown as { then?: unknown }).then === 'function') {
      return Promise.resolve(result) as unknown as T;
    }
    return result;
  });
}

export function currentTenantStore(): TenantStore {
  return storage.getStore() ?? ROOT_STORE;
}

export function currentTenantId(): string {
  return currentTenantStore().tenantId;
}

export function isTenantBypass(): boolean {
  return currentTenantStore().bypass;
}

/**
 * 认证通过后，用数据库里的真实归属覆盖请求里的租户标识。
 * 这是防伪造 header 的关键：客户端声明的租户永远不能覆盖服务端认定的归属。
 */
export function setCurrentTenantId(tenantId: string, source: TenantStore['source'] = 'token'): void {
  const store = storage.getStore();
  if (!store) return;
  store.tenantId = tenantId?.trim() || DEFAULT_TENANT_ID;
  store.source = source;
}

/** 平台运维、数据回填、跨租户统计使用；调用方需自行保证不返回其它租户数据 */
export function runAsPlatform<T>(fn: () => T): T {
  return runWithTenant(DEFAULT_TENANT_ID, fn, { bypass: true, source: 'platform' });
}
