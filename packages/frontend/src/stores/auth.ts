// 认证状态 store (zustand)
// 管理: 用户信息 / token / 登录登出 / 权限查询
import { create } from 'zustand';
import type { AuthUser } from '@shared/types';
import { request } from '../api/client';

interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  loading: boolean;

  // 初始化: 从 localStorage 读取并校验 token
  init: () => Promise<void>;
  // 登录
  login: (username: string, password: string) => Promise<AuthUser>;
  // 登出
  logout: () => Promise<void>;
  // 当前用户是否有权限
  hasPermission: (entity: string, action: string) => boolean;
  // 当前用户是否为某角色
  hasRole: (roleName: string) => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isAuthenticated: false,
  loading: true,

  init: async () => {
    const token = localStorage.getItem('accessToken');
    const userStr = localStorage.getItem('user');
    if (!token) {
      set({ loading: false, isAuthenticated: false, user: null });
      return;
    }
    // 优先用 localStorage 缓存
    if (userStr) {
      try {
        const u = JSON.parse(userStr) as AuthUser;
        set({ user: u, isAuthenticated: true, loading: false });
      } catch {
        // 缓存损坏, 忽略
      }
    }
    // 后台校验当前用户
    try {
      const user = await request<AuthUser>({
        method: 'GET',
        url: '/auth/me',
      });
      localStorage.setItem('user', JSON.stringify(user));
      set({ user, isAuthenticated: true, loading: false });
    } catch {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      localStorage.removeItem('user');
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
      localStorage.setItem('accessToken', data.accessToken);
      localStorage.setItem('refreshToken', data.refreshToken);
      localStorage.setItem('user', JSON.stringify(data.user));
      set({ user: data.user, isAuthenticated: true, loading: false });
      return data.user;
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  logout: async () => {
    try {
      await request({ method: 'POST', url: '/auth/logout' });
    } catch {
      // ignore
    }
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user');
    set({ user: null, isAuthenticated: false });
  },

  hasPermission: (entity, action) => {
    const { user } = get();
    if (!user) return false;
    // 管理员放行
    if (user.roles?.includes('admin')) return true;
    if (!user.permissions) return false;
    return user.permissions.some(
      (p) =>
        (p.entity === entity || p.entity === '*') &&
        (p.action === action || p.action === ('*' as never)),
    );
  },

  hasRole: (roleName) => {
    const { user } = get();
    if (!user) return false;
    return user.roles?.includes(roleName) ?? false;
  },
}));
