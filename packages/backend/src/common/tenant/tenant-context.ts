import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_TENANT_ID, isMultiTenant } from './tenant.types';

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

/**
 * 业务单例配置表（BiSetting / WorkHoursSetting / AnalysisKpiSetting 等）的主键。
 *
 * 这些表原本用固定主键 'default' 表示"全库只有一行配置"。多租户下必须每租户一行，
 * 但主键是 String @id，无法用 @@unique 表达，只能把租户编进主键。
 *
 * single 模式返回 'default'：与改造前完全一致，历史行无需回填即可命中。
 * multi 模式返回 't_<tenantId>'：各租户各占一行，互不覆盖。
 */
export function tenantSingletonId(): string {
  return isMultiTenant() ? `t_${currentTenantId()}` : 'default';
}

/**
 * 后台定时任务的租户编排。
 *
 * 定时器不在请求链路里，AsyncLocalStorage 回溯到 ROOT（_default）。
 * multi 模式下若直接执行，只会处理 _default 租户的数据，其它租户的
 * 考勤超时扫描、数据源同步、清理任务永远不跑。
 *
 * single 模式只执行一次，行为与改造前一致。
 * 单个租户失败不影响其余租户，失败信息原样返回给调用方打日志。
 */
export async function runForEachTenant<T>(
  loadTenantIds: () => Promise<string[]>,
  fn: (tenantId: string) => Promise<T>,
): Promise<Array<{ tenantId: string; ok: boolean; error?: unknown }>> {
  if (!isMultiTenant()) {
    await runWithTenant(DEFAULT_TENANT_ID, () => fn(DEFAULT_TENANT_ID), { source: 'single' });
    return [{ tenantId: DEFAULT_TENANT_ID, ok: true }];
  }
  const ids = await loadTenantIds();
  return Promise.all(
    ids.map(async (tenantId) => {
      try {
        await runWithTenant(tenantId, () => fn(tenantId), { source: 'explicit' });
        return { tenantId, ok: true };
      } catch (error) {
        return { tenantId, ok: false, error };
      }
    }),
  );
}
