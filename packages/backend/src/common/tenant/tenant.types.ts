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

/**
 * 平台默认租户（_default）的登录标识别名。
 *
 * `_default` 是平台内置的主租户空间，平台超级管理员与历史数据都归属它，
 * 但它并不是 Tenant 表里的一条记录。multi 模式下若同名账号也存在于普通
 * 租户（例如各租户都有 admin），用户就无法用任何「租户短码」锁定主账号，
 * 只会被反复提示填写租户标识。因此提供一组保留别名，让登录页显式指定
 * 平台主租户；这些别名不可被普通租户占用为短码。
 */
export const PLATFORM_TENANT_REFS: ReadonlySet<string> = new Set([
  '_default',
  'default',
  'main',
  'platform',
  '主租户',
  '平台',
  '默认',
]);

/** 推荐给用户在登录页填写的主租户标识 */
export const PLATFORM_TENANT_PRIMARY_REF = 'main';

export function isPlatformTenantRef(ref: string): boolean {
  return PLATFORM_TENANT_REFS.has(ref.trim().toLocaleLowerCase('en-US'));
}

export type DeployMode = 'single' | 'multi';

export const TENANT_HEADER = 'x-tenant-id';

/** 平台级元数据表：不带隔离语义，中间件必须跳过 */
export const PLATFORM_MODELS: ReadonlySet<string> = new Set([
  'Tenant',
  'TenantSubscription',
  // 平台级配置（部署模式等）：与租户无关，两种模式下都要能读写
  'PlatformSetting',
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
  cachedMode = getEnvDeployMode();
  return cachedMode;
}

/** 环境变量给出的模式（未设置时按 single） */
export function getEnvDeployMode(): DeployMode {
  return normalizeDeployMode(process.env.DEPLOY_MODE, 'DEPLOY_MODE');
}

export function isMultiTenant(): boolean {
  return getDeployMode() === 'multi';
}

/**
 * 按账号唯一属性（用户名 / 邮箱）查询用户时的租户范围。
 *
 * single 模式下数据库中间件不注入租户过滤；从 multi 切回 single 后，库里可能残留
 * 其他租户的同名 / 同邮箱账号（例如每个租户各有一个 admin），直接 findFirst 可能
 * 命中其他租户的账号。single 模式语义是所有数据归属内置租户 _default，因此这类
 * 查询必须限定 _default（兼容改造前 tenantId 为 null 的历史行）。
 * multi 模式下返回空对象，保持原有的租户过滤行为。
 */
export function tenantUserScope(): { AND?: Array<Record<string, unknown>> } {
  if (isMultiTenant()) return {};
  return {
    AND: [{ OR: [{ tenantId: DEFAULT_TENANT_ID }, { tenantId: null }] }],
  };
}

/** 平台配置里保存的模式键；运行期不可变，改动后需重启进程生效 */
export const DEPLOY_MODE_SETTING_KEY = 'platform.deploy_mode';

/**
 * 启动期用数据库里的平台配置覆盖环境变量。
 *
 * 只应在 bootstrap 阶段调用一次（PrismaService 实例化之前），
 * 这样「界面上切换模式」就不需要改 .env、也不需要进服务器操作。
 * 运行期不提供热切换：隔离语义中途变化会让同一进程里的请求处于半隔离状态。
 */
export function setDeployModeFromDb(raw: string | null | undefined): void {
  if (!raw || !raw.trim()) return;
  cachedMode = normalizeDeployMode(raw, DEPLOY_MODE_SETTING_KEY);
}

export function normalizeDeployMode(
  raw: string | null | undefined,
  source = 'DEPLOY_MODE',
): DeployMode {
  const value = (raw ?? 'single').trim().toLowerCase();
  if (value !== 'single' && value !== 'multi') {
    throw new Error(`[tenant] 无效的 ${source}="${value}"，只允许 single 或 multi`);
  }
  return value;
}

/** 仅供测试与启动期自检使用，生产运行期不要调用 */
export function resetDeployModeCache(): void {
  cachedMode = null;
}
