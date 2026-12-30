import { INCOMING_CHIME_WAV } from './chime';

export type AlertPermission = 'unsupported' | 'default' | 'granted' | 'denied';

let audioContext: AudioContext | null = null;
let chimeAudio: HTMLAudioElement | null = null;

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
  } catch {
    audioContext = null;
  }
  return audioContext;
}

export function primeAlertAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state !== 'running') {
    void ctx.resume().catch(() => undefined);
  }
  if (!chimeAudio) {
    chimeAudio = new Audio(INCOMING_CHIME_WAV);
    chimeAudio.preload = 'auto';
    chimeAudio.volume = 1;
  }
}

export function installAlertAudioPrimer(): () => void {
  // 不 once：用户每次交互都尝试 resume，避免首次交互后刷新页面又回到未解锁状态
  const handler = () => primeAlertAudio();
  const options: AddEventListenerOptions = { capture: true, passive: true };
  document.addEventListener('pointerdown', handler, options);
  document.addEventListener('keydown', handler, options);
  document.addEventListener('touchstart', handler, options);
  return () => {
    document.removeEventListener('pointerdown', handler, options);
    document.removeEventListener('keydown', handler, options);
    document.removeEventListener('touchstart', handler, options);
  };
}

function playViaAudioElement(): void {
  if (!chimeAudio) {
    chimeAudio = new Audio(INCOMING_CHIME_WAV);
    chimeAudio.preload = 'auto';
  }
  try {
    chimeAudio.currentTime = 0;
    void chimeAudio.play().catch(() => undefined);
  } catch {
    /* 自动播放被拦截时静默 */
  }
}

/** resume 在等待用户手势时可能长期挂起，最多等 300ms 后放弃，避免提醒被卡住 */
function resumeWithTimeout(ctx: AudioContext): Promise<void> {
  return Promise.race([
    ctx.resume().catch(() => undefined),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, 300);
    }),
  ]);
}

export async function playIncomingChime(): Promise<void> {
  let ctx = getAudioContext();
  if (ctx && ctx.state !== 'running') {
    await resumeWithTimeout(ctx);
  }
  if (!ctx || ctx.state !== 'running') {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        /* 忽略 */
      }
    }
    audioContext = null;
    ctx = getAudioContext();
    if (ctx && ctx.state !== 'running') {
      await resumeWithTimeout(ctx);
    }
  }
  if (ctx) {
    try {
      if (ctx.state === 'running') {
        const start = ctx.currentTime;
        const master = ctx.createGain();
        master.gain.value = 0.26;
        master.connect(ctx.destination);
        [
          { freq: 880, at: 0, length: 0.16 },
          { freq: 1318, at: 0.14, length: 0.26 },
        ].forEach((note) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = note.freq;
          const begin = start + note.at;
          gain.gain.setValueAtTime(0.0001, begin);
          gain.gain.exponentialRampToValueAtTime(0.9, begin + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, begin + note.length);
          osc.connect(gain);
          gain.connect(master);
          osc.start(begin);
          osc.stop(begin + note.length + 0.02);
        });
        return;
      }
    } catch {
      /* 失败时回退到音频元素 */
    }
  }
  playViaAudioElement();
}

export function notifyPermissionState(): AlertPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (!window.isSecureContext) return 'unsupported';
  return Notification.permission as AlertPermission;
}

export async function requestNotifyPermission(): Promise<AlertPermission> {
  if (notifyPermissionState() === 'unsupported') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result as AlertPermission;
  } catch {
    return 'denied';
  }
}

function alertMarkerKey(tag: string): string {
  return `servhub:livechat:alert:${tag}`;
}

/** 多标签页去重：同一会话 4 秒内只提醒一次（多个标签都会轮询到新会话） */
function claimAlert(tag: string): boolean {
  try {
    const key = alertMarkerKey(tag);
    const last = Number(window.localStorage.getItem(key) ?? 0);
    const now = Date.now();
    if (now - last < 4000) return false;
    window.localStorage.setItem(key, String(now));
    return true;
  } catch {
    return true;
  }
}

export interface IncomingNotice {
  tag: string;
  title: string;
  body: string;
}

function iconUrl(): string {
  return `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, '')}favicon.ico`;
}

export function notifyIncomingSession(notice: IncomingNotice): void {
  if (!claimAlert(notice.tag)) return;
  const permission = notifyPermissionState();
  window.dispatchEvent(
    new CustomEvent('servhub:livechat:incoming-alert', {
      detail: { ...notice, permission },
    }),
  );
  if (permission !== 'granted') return;
  try {
    const instance = new Notification(notice.title, {
      body: notice.body,
      tag: notice.tag,
      icon: iconUrl(),
      silent: true,
      requireInteraction: false,
    });
    instance.onclick = () => {
      window.focus();
      instance.close();
    };
  } catch {
    /* 部分浏览器（如 iOS Safari）不支持构造式通知时静默 */
  }
}

export function alertNewIncoming(input: {
  sessionId?: string;
  customerName?: string;
  subject?: string;
  assigned?: boolean;
}): void {
  const tag = input.sessionId
    ? `session-${input.sessionId}`
    : `session-generic-${Math.floor(Date.now() / 5000)}`;
  void playIncomingChime();
  const who = input.customerName || '新访客';
  const topic = input.subject ? `（${input.subject}）` : '';
  notifyIncomingSession({
    tag,
    title: input.assigned ? '有新咨询已分配给你' : '有新的客户咨询待接入',
    body: input.assigned
      ? `${who} 发起了在线咨询${topic}，已进入你的接待列表。`
      : `${who} 发起了在线咨询${topic}，请及时接待。`,
  });
}

export function testAlert(): void {
  void playIncomingChime();
  notifyIncomingSession({
    tag: 'selftest',
    title: '提醒测试',
    body: '看到这条通知、听到提示音，说明新咨询提醒已生效。',
  });
}

const TITLE_FLAG = '【新咨询】';

/** 标签标题打标：不依赖通知权限，切到其他标签页也能在标签栏看到 */
export function flagDocumentTitle(): void {
  if (document.title.startsWith(TITLE_FLAG)) return;
  document.title = `${TITLE_FLAG}${document.title}`;
}

export function clearDocumentTitleFlag(): void {
  if (!document.title.startsWith(TITLE_FLAG)) return;
  document.title = document.title.slice(TITLE_FLAG.length);
}
