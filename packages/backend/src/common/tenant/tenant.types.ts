/**
 * 双模式运行开关与租户常量。
 *
 * DEPLOY_MODE=single（默认）：一客户一套实例。所有请求固定归属 _default，
 *   数据库中间件不注入查询过滤，行为与改造前完全一致。
 * DEPLOY_MODE=multi：一套实例承载多租户。按 tenantId 逻辑隔离。
 *
 * 模式在启动期读取一次并缓存，运行期不可变：避免请求中途切换导致半隔离状态。
 */

export const DEFAULT_TENANT_ID = '_default';

export type DeployMode = 'single' | 'multi';

export const TENANT_HEADER = 'x-tenant-id';

/** 平台级元数据表：不带隔离语义，中间件必须跳过 */
export const PLATFORM_MODELS: ReadonlySet<string> = new Set([
  'Tenant',
  'TenantSubscription',
  // 实例级授权：一套部署一份授权，与租户无关。
  // 若参与租户过滤，multi 模式下会因授权行 tenantId=null 而查不到，直接判定未授权。
  'SystemLicense',
  'EmergencyLicenseRedemption',
  'EmergencyLicenseAudit',
  // 两步验证挑战：登录时租户尚未确定就先创建挑战，验证时才补齐归属；
  // 记录以随机 id 为键、只关联 userId，不含业务数据，跨租户按 id 查找是安全的。
  'TwoFactorChallenge',
]);

let cachedMode: DeployMode | null = null;

export function getDeployMode(): DeployMode {
  if (cachedMode) return cachedMode;
  const raw = (process.env.DEPLOY_MODE ?? 'single').trim().toLowerCase();
  if (raw !== 'single' && raw !== 'multi') {
    throw new Error(
      `[tenant] 无效的 DEPLOY_MODE="${raw}"，只允许 single 或 multi`,
    );
  }
  cachedMode = raw;
  return cachedMode;
}

export function isMultiTenant(): boolean {
  return getDeployMode() === 'multi';
}

/** 仅供测试与启动期自检使用，生产运行期不要调用 */
export function resetDeployModeCache(): void {
  cachedMode = null;
}
