// 认证状态 store (zustand)
import { create } from 'zustand';
import type { AuthUser } from '@shared/types';
import { request } from '../api/client';
import type { SessionSecuritySettings, TwoFactorChallengePayload } from '../api';
import { clearTenantScopedCaches, setCurrentTenantId } from '../utils/tenantStorage';
import { adoptSessionFromPeers, broadcastLogout, broadcastSessionUpdate } from '../utils/tabSession';

interface SessionPayload {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionExpiresAt: string;
  sessionPolicy: SessionSecuritySettings;
  user: AuthUser;
  passwordChangeRequired?: boolean;
}

/** 登录成功后的落地动作：写 session 并更新 store */
function persistSession(
  data: SessionPayload,
  set: (partial: Partial<AuthState>) => void,
): void {
  sessionStorage.setItem('accessToken', data.accessToken);
  sessionStorage.setItem('refreshToken', data.refreshToken);
  sessionStorage.setItem('user', JSON.stringify(data.user));
  sessionStorage.setItem('sessionPolicy', JSON.stringify(data.sessionPolicy));
  sessionStorage.setItem('sessionExpiresAt', data.sessionExpiresAt);
  if (data.passwordChangeRequired) {
    sessionStorage.setItem('passwordChangeRequired', '1');
  } else {
    sessionStorage.removeItem('passwordChangeRequired');
  }
  // 租户归属由服务端登录响应下发，前端只做透传，不自行推断
  setCurrentTenantId(data.user?.tenantId ?? '_default');
  set({
    user: data.user,
    isAuthenticated: true,
    loading: false,
    sessionPolicy: data.sessionPolicy,
  });
  // 让同浏览器其他已打开的标签页复用这次登录，避免重复登录被当成新设备
  broadcastSessionUpdate();
}

interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  loading: boolean;
  sessionPolicy: SessionSecuritySettings | null;
  init: () => Promise<void>;
  // 登录：可能直接拿到会话，也可能返回两步验证挑战；tenantCode 用于多租户精确定位
  login: (username: string, password: string, tenantCode?: string) => Promise<AuthUser | TwoFactorChallengePayload>;
  /** 两步验证第二步 */
  completeTwoFactor: (
    challengeId: string,
    code: string,
    method: 'totp' | 'email' | 'recovery',
  ) => Promise<AuthUser | TwoFactorChallengePayload>;
  /** 强制策略下首次登录绑定验证器 */
  confirmTwoFactorBind: (
    challengeId: string,
    code: string,
  ) => Promise<{ user: AuthUser; recoveryCodes: string[] }>;
  // 登出
  logout: () => Promise<void>;
  /** 头像更新后同步会话缓存：刷新首帧与顶栏都能立刻拿到新头像 */
  setAvatar: (avatar: string | null) => void;
  /** 切换租户：清掉所有视图偏好缓存，避免把上个租户的看板状态带过去 */
  switchTenant: (tenantId: string) => void;
  // 当前用户是否有权限
  hasPermission: (entity: string, action: string) => boolean;
  /**
   * 当前用户是否有权限，且数据范围至少达到 minScope。
   * 权限项 scope 未设置(null)时按「仅本人」处理，与后端 jwt-auth.guard 的口径一致。
   * 部分管理端接口（如 HRMS 管理后台）要求 团队/全部 范围，仅用 hasPermission 判断
   * 会出现「菜单可见但接口全部 403」的假授权。
   */
  hasScopedPermission: (
    entity: string,
    action: string,
    minScope: 'team' | 'all',
  ) => boolean;
  // 后台静默刷新权限 (管理员修改角色权限后, 无需重新登录即可生效)
  refreshPermissions: () => Promise<void>;
  applySessionPolicy: (policy: SessionSecuritySettings) => void;
  // 当前用户是否为某角色
  hasRole: (roleName: string) => boolean;
}

let deviceFallbackSeq = 0;
function createDeviceFallbackToken(): string {
  try {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      const bytes = new Uint8Array(6);
      globalThis.crypto.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* 回退 */ }
  deviceFallbackSeq = (deviceFallbackSeq + 1) % 65535;
  return `${Date.now().toString(36)}${deviceFallbackSeq.toString(36)}`;
}

function getOrCreateDeviceId(): string {
  // 改为 sessionStorage：每个浏览器 tab 独立，避免同浏览器不同站点登录时互踢。
  // 如果 localStorage 有旧值（跨站点共享的老 id），立即迁移为当前 tab 的 sessionStorage id。
  const LEGACY_KEY = 'servhubDeviceId';
  const SESSION_KEY = 'servhubDeviceId';
  const existing = sessionStorage.getItem(SESSION_KEY);
  if (existing) return existing;
  const legacy = localStorage.getItem(LEGACY_KEY);
  // 旧值迁移：原封不动挪到 sessionStorage（这样现有登录不会因为 id 变了而立即被清）
  // 但在下一次发生登录时会覆盖为新值。
  const value = legacy
    || globalThis.crypto?.randomUUID?.()
    || `device-${Date.now()}-${createDeviceFallbackToken()}`;
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  sessionStorage.setItem(SESSION_KEY, value);
  return value;
}

function readSessionPolicy(): SessionSecuritySettings | null {
  const raw = sessionStorage.getItem('sessionPolicy');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionSecuritySettings;
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isAuthenticated: false,
  loading: true,
  sessionPolicy: readSessionPolicy(),

  setAvatar: (avatar) => {
    const current = get().user;
    if (!current) return;
    const next = { ...current, avatar };
    sessionStorage.setItem('user', JSON.stringify(next));
    set({ user: next });
  },

  init: async () => {
    let token = sessionStorage.getItem('accessToken');
    // 新标签页：先向同源的其他标签页借会话，借到就直接登录，不再走一次登录（否则会被当成新设备）
    if (!token) {
      const adopted = await adoptSessionFromPeers();
      token = adopted ? sessionStorage.getItem('accessToken') : null;
    }
    const userStr = sessionStorage.getItem('user');
    if (!token) {
      set({ loading: false, isAuthenticated: false, user: null, sessionPolicy: null });
      return;
    }
    // 优先用 sessionStorage 缓存
    if (userStr) {
      try {
        const u = JSON.parse(userStr) as AuthUser;
        set({ user: u, isAuthenticated: true, loading: false });
      } catch {
      }
    }
    // 后台校验当前用户
    try {
      const user = await request<AuthUser>({
        method: 'GET',
        url: '/auth/me',
      });
      sessionStorage.setItem('user', JSON.stringify(user));
      let sessionPolicy = readSessionPolicy();
      try {
        sessionPolicy = await request<SessionSecuritySettings>({
          method: 'GET',
          url: '/auth/session-policy',
        });
        sessionStorage.setItem('sessionPolicy', JSON.stringify(sessionPolicy));
      } catch {
        // 会话本身已通过 /auth/me 校验，策略加载失败时沿用缓存。
      }
      set({ user, isAuthenticated: true, loading: false, sessionPolicy });
    } catch {
      sessionStorage.removeItem('accessToken');
      sessionStorage.removeItem('refreshToken');
      sessionStorage.removeItem('user');
      sessionStorage.removeItem('sessionPolicy');
      set({ user: null, isAuthenticated: false, loading: false, sessionPolicy: null });
    }
  },

  login: async (username, password, tenantCode) => {
    set({ loading: true });
    try {
      const data = await request<SessionPayload | TwoFactorChallengePayload>({
        method: 'POST',
        url: '/auth/login',
        data: {
          username: username.trim(),
          password,
          deviceId: getOrCreateDeviceId(),
          // 显式随请求体提交，不再只依赖可能被反向代理丢弃的 X-Tenant-Id
          ...(tenantCode?.trim() ? { tenantCode: tenantCode.trim() } : {}),
        },
      });
      if ('twoFactorRequired' in data) {
        set({ loading: false });
        return data;
      }
      persistSession(data, set);
      return data.user;
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  /** 两步验证：校验动态码 / 邮箱验证码 / 恢复码 */
  completeTwoFactor: async (challengeId, code, method) => {
    set({ loading: true });
    try {
      const data = await request<SessionPayload | TwoFactorChallengePayload>({
        method: 'POST',
        url: '/auth/2fa/verify',
        data: { challengeId, code, method, deviceId: getOrCreateDeviceId() },
      });
      if ('twoFactorRequired' in data) {
        // 强制绑定阶段：本次校验只是通过，还需要完成绑定
        set({ loading: false });
        return data;
      }
      persistSession(data, set);
      return data.user;
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  /** 强制绑定：确认验证器动态码后直接登录 */
  confirmTwoFactorBind: async (challengeId, code) => {
    set({ loading: true });
    try {
      const data = await request<SessionPayload & { recoveryCodes: string[] }>({
        method: 'POST',
        url: '/auth/2fa/bind/confirm',
        data: { challengeId, code, deviceId: getOrCreateDeviceId() },
      });
      persistSession(data, set);
      return { user: data.user, recoveryCodes: data.recoveryCodes };
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  logout: async () => {
    const refreshToken = sessionStorage.getItem('refreshToken');
    try {
      await request({
        method: 'POST',
        url: '/auth/logout',
        data: refreshToken ? { refreshToken } : undefined,
      });
    } catch {
      // ignore
    }
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('sessionPolicy');
    sessionStorage.removeItem('sessionExpiresAt');
    sessionStorage.removeItem('tenantId');
    set({ user: null, isAuthenticated: false, sessionPolicy: null });
    // 同一浏览器的其他标签页一起退出
    broadcastLogout();
  },

  switchTenant: (tenantId: string) => {
    clearTenantScopedCaches();
    setCurrentTenantId(tenantId);
  },

  hasPermission: (entity, action) => {
    const { user } = get();
    if (!user) return false;
    // 只有超级管理员拥有全局权限；其他角色必须显式分配权限。
    if (user.roles?.includes('admin')) return true;
    if (!user.permissions) return false;
    return user.permissions.some(
      (p) =>
        (p.entity === entity || p.entity === '*') &&
        (p.action === action || p.action === ('*' as never)),
    );
  },
  hasScopedPermission: (entity, action, minScope) => {
    const { user } = get();
    if (!user) return false;
    if (user.roles?.includes('admin')) return true;
    if (!user.permissions) return false;
    // 与后端一致的口径：all=2 > team=1 > self/未设置=0
    const rank = (scope: string | null | undefined) =>
      scope === 'all' ? 2 : scope === 'team' ? 1 : 0;
    const needed = minScope === 'all' ? 2 : 1;
    return user.permissions.some(
      (p) =>
        (p.entity === entity || p.entity === '*') &&
        (p.action === action || p.action === ('*' as never)) &&
        rank(p.scope) >= needed,
    );
  },
  // 后台静默刷新权限 (用于角色权限变更后, 无需重新登录即可生效)
  refreshPermissions: async () => {
    const { isAuthenticated } = get();
    if (!isAuthenticated) return;
    try {
      const user = await request<AuthUser>({
        method: 'GET',
        url: '/auth/me',
      });
      sessionStorage.setItem('user', JSON.stringify(user));
      set({ user });
    } catch {
      // ignore
    }
  },

  applySessionPolicy: (policy) => {
    sessionStorage.setItem('sessionPolicy', JSON.stringify(policy));
    set({ sessionPolicy: policy });
  },

  hasRole: (roleName) => {
    const { user } = get();
    if (!user) return false;
    return user.roles?.includes(roleName) ?? false;
  },
}));
