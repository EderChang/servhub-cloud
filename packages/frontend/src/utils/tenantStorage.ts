/**
 * 租户感知的本地存储工具。
 *
 * single 模式下 currentTenantId() 恒为 _default，前缀固定，行为与改造前一致。
 * 存量视图偏好 key（bi:* / servhub:* / themeMode 等）没有租户前缀，
 * 因此在切换租户时统一清理，避免把上一个租户的看板状态带过去。
 */

export const TENANT_SESSION_KEY = 'tenantId';
export const DEFAULT_TENANT_ID = '_default';

export function currentTenantId(): string {
  return sessionStorage.getItem(TENANT_SESSION_KEY) || DEFAULT_TENANT_ID;
}

export function setCurrentTenantId(tenantId: string): void {
  sessionStorage.setItem(TENANT_SESSION_KEY, tenantId || DEFAULT_TENANT_ID);
}

/** 给新增的视图偏好 key 加租户前缀，天然隔离 */
export function tenantKey(key: string): string {
  return `t:${currentTenantId()}:${key}`;
}

export const tenantLocal = {
  get(key: string): string | null {
    return localStorage.getItem(tenantKey(key));
  },
  set(key: string, value: string): void {
    localStorage.setItem(tenantKey(key), value);
  },
  remove(key: string): void {
    localStorage.removeItem(tenantKey(key));
  },
};

const VIEW_PREFERENCE_PREFIXES = [
  'bi:',
  'servhub:',
  'themeMode',
  'themeScheme',
  'training:',
  't:',
];

/** 切换租户时调用：清掉所有视图偏好，防止跨租户串看板状态 */
export function clearTenantScopedCaches(): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key && VIEW_PREFERENCE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      keys.push(key);
    }
  }
  keys.forEach((key) => localStorage.removeItem(key));
}
