import { useCallback, useEffect, useRef, useState } from 'react';
import { BellOutlined, CloseOutlined, MessageOutlined } from '@ant-design/icons';
import { hrmsApi } from '../../api';
import { livechatApi } from '../../api/livechat';
import { useAuthStore } from '../../stores/auth';
import { withBase } from '../../utils/basePath';
import {
  alertNewIncoming,
  clearDocumentTitleFlag,
  flagDocumentTitle,
  installAlertAudioPrimer,
  notifyPermissionState,
  primeAlertAudio,
  requestNotifyPermission,
  testAlert,
  type AlertPermission,
} from './alertNotifier';
import './chat-alert-hint.css';
import './chat-alert-toast.css';

const SOUND_KEY = 'servhub.chat.sound';
const HINT_KEY = 'servhub.chat.alert-hint';
const HIDDEN_POLL_MS = 12_000;
const VISIBLE_POLL_MS = 7_000;
const DUTY_MS = 25_000;
const RECONNECT_STEPS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** 坐席自己主动接入会话时派发，避免全局提醒把自己的动作当成新咨询 */
export const SELF_ACCEPT_EVENT = 'servhub:livechat:self-accepted';
/** 提醒点击后请求主框架展开固定的接待浮窗 */
export const OPEN_CONSOLE_EVENT = 'servhub:livechat:open-console';

export function readAlertSound(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeAlertSound(on: boolean): void {
  try {
    window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* 存储不可用时忽略 */
  }
}

interface AlertToast {
  sessionId: string;
  name: string;
  subject: string;
  assigned: boolean;
  at: number;
}

export default function ChatAlertWatcher() {
  const hasRole = useAuthStore((state) => state.hasRole);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const myUserId = useAuthStore((state) => state.user?.id ?? '');
  const enabled = hasRole('admin') || hasPermission('LiveChat', 'read');

  const knownIdsRef = useRef<Set<string>>(new Set());
  const readyRef = useRef(false);
  const [permission, setPermission] = useState<AlertPermission>(() => notifyPermissionState());
  const [toast, setToast] = useState<AlertToast | null>(null);
  const [hintMuted, setHintMuted] = useState(() => {
    try {
      return window.localStorage.getItem(HINT_KEY) === 'off';
    } catch {
      return false;
    }
  });

  const showToast = useCallback((input: AlertToast) => {
    setToast(input);
    flagDocumentTitle();
    window.setTimeout(() => {
      setToast((current) => (current && current.at === input.at ? null : current));
    }, 8000);
  }, []);

  const openConsole = useCallback(() => {
    clearDocumentTitleFlag();
    setToast(null);
    window.dispatchEvent(new CustomEvent(OPEN_CONSOLE_EVENT));
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    return installAlertAudioPrimer();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => {
      setPermission(notifyPermissionState());
      if (!document.hidden) clearDocumentTitleFlag();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [enabled]);

  /** 服务端推送通道：后台标签页也能秒级收到新咨询，不依赖轮询定时器 */
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    let socket: WebSocket | null = null;
    let retryTimer = 0;
    let attempt = 0;

    const handleNotice = (notice: { type?: string; payload?: Record<string, unknown> }) => {
      const payload = (notice.payload ?? {}) as {
        sessionId?: string;
        status?: string;
        agentId?: string | null;
        subject?: string | null;
        visitorName?: string;
      };
      const sessionId = String(payload.sessionId ?? '');
      if (!sessionId) return;
      const assignedToMe = Boolean(payload.agentId) && payload.agentId === myUserId;
      const waiting = payload.status === 'waiting';
      if (!waiting && !assignedToMe) return;
      if (knownIdsRef.current.has(sessionId)) return;
      knownIdsRef.current.add(sessionId);
      if (!readAlertSound()) return;
      alertNewIncoming({
        sessionId,
        customerName: payload.visitorName || undefined,
        subject: payload.subject ?? undefined,
        assigned: assignedToMe && !waiting,
      });
      showToast({
        sessionId,
        name: payload.visitorName || '新访客',
        subject: payload.subject || '',
        assigned: assignedToMe && !waiting,
        at: Date.now(),
      });
    };

    const connect = () => {
      if (cancelled) return;
      const token = window.sessionStorage.getItem('accessToken') ?? '';
      if (!token) {
        retryTimer = window.setTimeout(connect, 5_000);
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}${withBase('/ws/livechat')}?token=${encodeURIComponent(token)}`;
      try {
        socket = new WebSocket(url);
      } catch {
        retryTimer = window.setTimeout(connect, RECONNECT_STEPS_MS[RECONNECT_STEPS_MS.length - 1]);
        return;
      }
      socket.onopen = () => {
        attempt = 0;
      };
      socket.onmessage = (event) => {
        try {
          const notice = JSON.parse(String(event.data)) as { type?: string; payload?: Record<string, unknown> };
          if (notice?.type === 'livechat:incoming') handleNotice(notice);
        } catch {
          /* 忽略非法帧 */
        }
      };
      socket.onclose = () => {
        if (cancelled) return;
        const delay = RECONNECT_STEPS_MS[Math.min(attempt, RECONNECT_STEPS_MS.length - 1)];
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
      socket.onerror = () => undefined;
    };

    connect();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      try {
        socket?.close();
      } catch {
        /* 忽略 */
      }
    };
  }, [enabled, myUserId, showToast]);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    let pollTimer = 0;
    let dutyTimer = 0;

    const scheduleDuty = () => {
      dutyTimer = window.setTimeout(syncDuty, DUTY_MS);
    };

    const syncDuty = async () => {
      try {
        const current = await hrmsApi.getAttendanceCurrent();
        if (cancelled) return;
        const duty = Boolean(current?.session) && current.session?.status === 'online';
        void livechatApi.heartbeat({ online: duty }).catch(() => undefined);
      } catch {
        /* 网络抖动时保留上一次状态，下一轮再试 */
      }
      if (!cancelled) scheduleDuty();
    };

    const schedulePoll = () => {
      pollTimer = window.setTimeout(poll, document.hidden ? HIDDEN_POLL_MS : VISIBLE_POLL_MS);
    };

    const poll = async () => {
      if (cancelled) return;
      try {
        const data = await livechatApi.overview();
        if (cancelled) return;
        const known = knownIdsRef.current;
        const queueIds: string[] = data.queueIds ?? [];
        const mineIds: string[] = data.myServingIds ?? [];
        const freshQueue = queueIds.filter((id: string) => !known.has(id));
        const freshMine = mineIds.filter((id: string) => !known.has(id));
        queueIds.forEach((id: string) => known.add(id));
        mineIds.forEach((id: string) => known.add(id));
        if (!readyRef.current) {
          readyRef.current = true;
        } else if (readAlertSound()) {
          if (freshQueue.length > 0) {
            alertNewIncoming({ sessionId: freshQueue[0] });
            showToast({ sessionId: freshQueue[0], name: '新访客', subject: '', assigned: false, at: Date.now() });
          } else if (freshMine.length > 0) {
            alertNewIncoming({ sessionId: freshMine[0], assigned: true });
            showToast({ sessionId: freshMine[0], name: '新访客', subject: '', assigned: true, at: Date.now() });
          }
        }
      } catch {
        /* 忽略 */
      }
      if (!cancelled) schedulePoll();
    };

    const onSelfAccepted = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id) knownIdsRef.current.add(id);
    };

    const onVisibility = () => {
      if (document.hidden) return;
      window.clearTimeout(pollTimer);
      void poll();
    };

    window.addEventListener(SELF_ACCEPT_EVENT, onSelfAccepted);
    document.addEventListener('visibilitychange', onVisibility);
    void syncDuty();
    void poll();

    return () => {
      cancelled = true;
      window.clearTimeout(pollTimer);
      window.clearTimeout(dutyTimer);
      window.removeEventListener(SELF_ACCEPT_EVENT, onSelfAccepted);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, showToast]);

  const enableAlerts = async () => {
    const result = await requestNotifyPermission();
    setPermission(result);
    primeAlertAudio();
    testAlert();
  };

  const dismissHint = () => {
    setHintMuted(true);
    try {
      window.localStorage.setItem(HINT_KEY, 'off');
    } catch {
      /* 忽略 */
    }
  };

  const showHint =
    enabled && !hintMuted && permission !== 'granted' && permission !== 'unsupported';

  return (
    <>
      {showHint && (
        <div className="chat-alert-hint">
          <BellOutlined className="chat-alert-hint-icon" />
          <div className="chat-alert-hint-text">
            <strong>开启新咨询提醒</strong>
            <span>切到其他页面或标签页也能收到提醒</span>
          </div>
          <button type="button" className="chat-alert-hint-action" onClick={() => void enableAlerts()}>
            开启
          </button>
          <button type="button" className="chat-alert-hint-close" onClick={dismissHint} aria-label="不再提示">
            <CloseOutlined />
          </button>
        </div>
      )}
      {toast && (
        <button type="button" className="chat-alert-toast" onClick={openConsole}>
          <MessageOutlined className="chat-alert-toast-icon" />
          <span className="chat-alert-toast-text">
            <strong>{toast.assigned ? '新咨询已分配给你' : '有新的客户咨询待接入'}</strong>
            <span>
              {toast.name}
              {toast.subject ? `（${toast.subject}）` : ''}
            </span>
          </span>
          <span className="chat-alert-toast-action">去接待</span>
        </button>
      )}
    </>
  );
}
