// 认证状态 store (zustand)
import { create } from 'zustand';
import type { AuthUser } from '@shared/types';
import { request } from '../api/client';

interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  loading: boolean;
  init: () => Promise<void>;
  // 登录
  login: (username: string, password: string) => Promise<AuthUser>;
  // 刷新权限
  refreshPermissions: () => Promise<void>;
  // 登出
  logout: () => Promise<void>;
  // 当前用户是否有权限
  hasPermission: (entity: string, action: string) => boolean;
  // 后台静默刷新权限 (管理员修改角色权限后, 无需重新登录即可生效)
  refreshPermissions: () => Promise<void>;
  // 当前用户是否为某角色
  hasRole: (roleName: string) => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isAuthenticated: false,
  loading: true,

  init: async () => {
    const token = sessionStorage.getItem('accessToken');
    const userStr = sessionStorage.getItem('user');
    if (!token) {
      set({ loading: false, isAuthenticated: false, user: null });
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
      set({ user, isAuthenticated: true, loading: false });
    } catch {
      sessionStorage.removeItem('accessToken');
      sessionStorage.removeItem('refreshToken');
      sessionStorage.removeItem('user');
      set({ user: null, isAuthenticated: false, loading: false });
    }
  },

  login: async (username, password) => {
    set({ loading: true });
    try {
      const data = await request<{
        accessToken: string;
        refreshToken: string;
        expiresIn: number;
        user: AuthUser;
      }>({
        method: 'POST',
        url: '/auth/login',
        data: { username, password },
      });
      sessionStorage.setItem('accessToken', data.accessToken);
      sessionStorage.setItem('refreshToken', data.refreshToken);
      sessionStorage.setItem('user', JSON.stringify(data.user));
      set({ user: data.user, isAuthenticated: true, loading: false });
      return data.user;
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  refreshPermissions: async () => {
    const accessToken = sessionStorage.getItem('accessToken');
    if (!accessToken) return;
    try {
      const user = await request<AuthUser>({
        method: 'GET',
        url: '/auth/me',
      });
      sessionStorage.setItem('user', JSON.stringify(user));
      set({ user, isAuthenticated: true });
    } catch {
      // 静默失败，保留当前权限
    }
  },

  logout: async () => {
    try {
      await request({ method: 'POST', url: '/auth/logout' });
    } catch {
      // ignore
    }
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    sessionStorage.removeItem('user');
    set({ user: null, isAuthenticated: false });
  },

  hasPermission: (entity, action) => {
    const { user } = get();
    if (!user) return false;
    // 管理员、数据管理员 拥有所有权限 (与后端 permission.guard.ts 保持一致)
    if (user.roles?.includes('admin') || user.roles?.includes('data_admin')) return true;
    if (!user.permissions) return false;
    return user.permissions.some(
      (p) =>
        (p.entity === entity || p.entity === '*') &&
        (p.action === action || p.action === ('*' as never)),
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

  hasRole: (roleName) => {
    const { user } = get();
    if (!user) return false;
    // hasRole('admin') 同时匹配 data_admin 角色，保证 MainLayout 菜单过滤与后端一致
    if (roleName === 'admin' && user.roles?.includes('data_admin')) return true;
    return user.roles?.includes(roleName) ?? false;
  },
}));
