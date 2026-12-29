/**
 * 同一浏览器多标签页共享一个登录会话。
 *
 * 背景：登录令牌存在 sessionStorage（每个标签页独立），新标签页打开时是「未登录」状态，
 * 用户再登录一次就会生成第二个 deviceId。当「同时在线设备数」=1 时，
 * 后登录的会话会以 device_limit_exceeded 把前一个标签页踢下线。
 *
 * 做法：新标签页在初始化时向同源的其他标签页「借用」当前会话（含 deviceId / tenantId），
 * 令牌刷新后广播给所有标签页，退出登录也同步给所有标签页。
 * 全程只用 localStorage + storage 事件，不引入依赖，也不把令牌落到持久存储里
 * （关闭浏览器后 sessionStorage 清空，令牌不会残留）。
 */

const BUS_KEY = 'servhub.session.bus';
const ALIVE_KEY = 'servhub.session.alive';
const REFRESH_LOCK = 'servhub.token.refresh';

const SESSION_KEYS = [
  'accessToken',
  'refreshToken',
  'user',
  'sessionPolicy',
  'sessionExpiresAt',
  'servhubDeviceId',
  'tenantId',
] as const;

type SessionKey = (typeof SESSION_KEYS)[number];

export type TabSessionSnapshot = Partial<Record<SessionKey, string>>;

interface BusMessage {
  type: 'request' | 'reply' | 'update' | 'logout';
  at: number;
  realm?: string;
  requestId?: string;
  session?: TabSessionSnapshot;
}

const realm = () => import.meta.env.BASE_URL || '/';
const inEmbedPage = () => /\/embed\//.test(window.location.pathname);

function publish(message: Omit<BusMessage, 'at' | 'realm'>): void {
  try {
    localStorage.setItem(BUS_KEY, JSON.stringify({ ...message, at: Date.now(), realm: realm() }));
  } catch {
    /* 存储被禁用或超配额时静默降级为单标签页模式 */
  }
}

function readMessage(event: StorageEvent): BusMessage | null {
  if (event.key !== BUS_KEY || !event.newValue) return null;
  try {
    const parsed = JSON.parse(event.newValue) as BusMessage;
    if (!parsed || parsed.realm !== realm()) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 读取当前标签页里的会话快照（没有 accessToken 视为未登录） */
export function readTabSession(): TabSessionSnapshot | null {
  if (!sessionStorage.getItem('accessToken')) return null;
  const snapshot: TabSessionSnapshot = {};
  SESSION_KEYS.forEach((key) => {
    const value = sessionStorage.getItem(key);
    if (value) snapshot[key] = value;
  });
  return snapshot;
}

function applyTabSession(snapshot: TabSessionSnapshot): void {
  SESSION_KEYS.forEach((key) => {
    const value = snapshot[key];
    if (typeof value === 'string' && value) sessionStorage.setItem(key, value);
  });
}

export function clearTabSession(): void {
  SESSION_KEYS.forEach((key) => sessionStorage.removeItem(key));
}

/** 登录成功 / 令牌刷新后调用：把最新会话同步给同源的其他标签页 */
export function broadcastSessionUpdate(): void {
  const session = readTabSession();
  if (!session) return;
  publish({ type: 'update', session });
}

/** 退出登录时调用：让其他标签页一起退出，避免残留半登录状态 */
export function broadcastLogout(): void {
  publish({ type: 'logout' });
}

function markTabAlive(): void {
  try {
    localStorage.setItem(ALIVE_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

function hasLiveSiblingTab(maxAgeMs = 20_000): boolean {
  try {
    const last = Number(localStorage.getItem(ALIVE_KEY) || 0);
    return Date.now() - last < maxAgeMs;
  } catch {
    return false;
  }
}

/**
 * 新标签页向其他标签页借用会话。
 * 只有检测到同源还有活跃标签页时才等待，避免给真正未登录的访客增加首屏延迟。
 */
export async function adoptSessionFromPeers(timeoutMs = 800): Promise<boolean> {
  if (typeof window === 'undefined' || inEmbedPage() || !hasLiveSiblingTab()) return false;

  const requestId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return new Promise<boolean>((resolve) => {
    let settled = false;

    const finish = (adopted: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('storage', onMessage);
      window.clearTimeout(timer);
      resolve(adopted);
    };

    const onMessage = (event: StorageEvent) => {
      const message = readMessage(event);
      if (!message || message.type !== 'reply' || message.requestId !== requestId) return;
      if (!message.session?.accessToken) return;
      applyTabSession(message.session);
      finish(true);
    };

    const timer = window.setTimeout(() => finish(false), timeoutMs);
    window.addEventListener('storage', onMessage);
    publish({ type: 'request', requestId });
  });
}

let installed = false;

/**
 * 在应用启动时安装一次：响应其他标签页的借用请求、接收令牌更新、同步退出登录。
 */
export function installTabSessionSync(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  markTabAlive();
  window.setInterval(markTabAlive, 10_000);

  window.addEventListener('storage', (event) => {
    const message = readMessage(event);
    if (!message) return;

    if (message.type === 'request' && message.requestId) {
      if (inEmbedPage()) return;
      const session = readTabSession();
      if (session) publish({ type: 'reply', requestId: message.requestId, session });
      return;
    }

    if (message.type === 'update' && message.session?.accessToken) {
      applyTabSession(message.session);
      return;
    }

    if (message.type === 'logout') {
      const hadSession = Boolean(sessionStorage.getItem('accessToken'));
      clearTabSession();
      if (!hadSession) return;
      const loginPath = `${import.meta.env.BASE_URL}login`.replace(/\/+/g, '/');
      if (!window.location.pathname.endsWith('/login')) {
        window.location.replace(loginPath);
      }
    }
  });
}

/** 跨标签页刷新锁：同一时刻只允许一个标签页刷新令牌，其余标签页复用结果 */
export async function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = (navigator as unknown as {
    locks?: { request: (name: string, cb: () => Promise<T>) => Promise<T> };
  }).locks;
  // 仅在浏览器不支持 Web Locks 时退化执行；task 自身失败必须原样抛出，不能重跑一次
  if (typeof locks?.request !== 'function') return task();
  return locks.request(REFRESH_LOCK, task);
}
