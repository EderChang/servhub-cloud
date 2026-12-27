import { useEffect, useRef } from 'react';
import { message } from 'antd';
import { useAuthStore } from '../stores/auth';
import { request } from '../api/client';
import { withBase } from '../utils/basePath';

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  'pointerdown',
  'keydown',
  'wheel',
  'touchstart',
];

function readAccessTokenExpiry(): number | null {
  const token = sessionStorage.getItem('accessToken');
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1])) as { exp?: number };
    return payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export default function SessionSecurityGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, sessionPolicy, logout } = useAuthStore();
  const idleTimer = useRef<number | null>(null);
  const tokenTimer = useRef<number | null>(null);
  const sessionTimer = useRef<number | null>(null);
  const loggingOut = useRef(false);
  const lastActivitySyncAt = useRef(0);

  useEffect(() => {
    if (!isAuthenticated || !sessionPolicy) return undefined;

    const clearTimers = () => {
      if (idleTimer.current != null) window.clearTimeout(idleTimer.current);
      if (tokenTimer.current != null) window.clearTimeout(tokenTimer.current);
      if (sessionTimer.current != null) window.clearTimeout(sessionTimer.current);
    };
    const forceLogout = async (reason: 'idle' | 'token' | 'session') => {
      if (loggingOut.current) return;
      loggingOut.current = true;
      clearTimers();
      const text = reason === 'idle'
        ? '长时间未操作，系统已自动退出'
        : reason === 'session'
          ? '登录会话已达到最长有效时间，请重新登录'
          : '登录令牌已到期，请重新登录';
      message.warning(text);
      await logout();
      window.location.href = withBase('/login');
    };

    const scheduleIdleLogout = () => {
      if (idleTimer.current != null) window.clearTimeout(idleTimer.current);
      if (!sessionPolicy.idleLogoutEnabled) return;
      idleTimer.current = window.setTimeout(
        () => void forceLogout('idle'),
        sessionPolicy.idleTimeoutMinutes * 60_000,
      );
    };

    const handleActivity = () => {
      scheduleIdleLogout();
      if (Date.now() - lastActivitySyncAt.current >= 60_000) {
        lastActivitySyncAt.current = Date.now();
        void request({
          method: 'POST',
          url: '/auth/activity',
          headers: { 'X-Silent-Error': '1' },
        }).catch(() => undefined);
      }
    };
    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, handleActivity, { passive: true });
    }
    scheduleIdleLogout();

    if (!sessionPolicy.autoRefreshEnabled) {
      const tokenExpiry = readAccessTokenExpiry();
      if (tokenExpiry) {
        tokenTimer.current = window.setTimeout(
          () => void forceLogout('token'),
          Math.max(0, tokenExpiry - Date.now()),
        );
      }
    }

    const sessionExpiry = Date.parse(sessionStorage.getItem('sessionExpiresAt') || '');
    if (Number.isFinite(sessionExpiry)) {
      sessionTimer.current = window.setTimeout(
        () => void forceLogout('session'),
        Math.max(0, sessionExpiry - Date.now()),
      );
    }

    return () => {
      clearTimers();
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, handleActivity);
      }
    };
  }, [isAuthenticated, logout, sessionPolicy]);

  return <>{children}</>;
}
