import { useEffect, useRef } from 'react';
import { hrmsApi } from '../../api';
import { livechatApi } from '../../api/livechat';
import { useAuthStore } from '../../stores/auth';
import { withBase } from '../../utils/basePath';
import { clearDocumentTitleFlag, flagDocumentTitle } from './alertNotifier';
import { NOTIFICATIONS_REFRESH_EVENT } from '../../utils/livechatEvents';

const SOUND_KEY = 'servhub.chat.sound';
const HIDDEN_POLL_MS = 12_000;
const VISIBLE_POLL_MS = 7_000;
const DUTY_MS = 25_000;
const RECONNECT_STEPS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** 坐席自己主动接入会话时派发，避免把自己的动作当成新咨询 */
export const SELF_ACCEPT_EVENT = 'servhub:livechat:self-accepted';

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

/**
 * 在线咨询全局提醒：只负责「新咨询到达」这个信号，
 * 提示走系统通知中心（铃铛未读 + 站内弹窗 + 浏览器推送），这里不再单独弹窗或响铃。
 */
export default function ChatAlertWatcher() {
  const hasRole = useAuthStore((state) => state.hasRole);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const myUserId = useAuthStore((state) => state.user?.id ?? '');
  const enabled = hasRole('admin') || hasPermission('LiveChat', 'read');

  const knownIdsRef = useRef<Set<string>>(new Set());
  const readyRef = useRef(false);

  const raiseRefresh = () => {
    flagDocumentTitle();
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_REFRESH_EVENT));
  };

  useEffect(() => {
    if (!enabled) return undefined;
    const onVisible = () => {
      if (!document.hidden) clearDocumentTitleFlag();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [enabled]);

  /** 服务端推送通道：后台标签页也能秒级拿到新咨询信号 */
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
        kind?: string;
      };
      const sessionId = String(payload.sessionId ?? '');
      if (!sessionId) return;
      // 接入后访客追发消息：后端已写入通知中心，这里只负责即时刷新信号（铃铛/标题/响铃），
      // 不做会话级去重 —— 同一会话的每条新消息提醒都要送达
      if (payload.kind === 'message') {
        raiseRefresh();
        return;
      }
      const assignedToMe = Boolean(payload.agentId) && payload.agentId === myUserId;
      const waiting = payload.status === 'waiting';
      if (!waiting && !assignedToMe) return;
      if (knownIdsRef.current.has(sessionId)) return;
      knownIdsRef.current.add(sessionId);
      raiseRefresh();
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
  }, [enabled, myUserId]);

  /** 兜底：推送断线时仍用轮询发现新会话，并刷新通知中心 */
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
        const fresh = [...queueIds, ...mineIds].filter((id: string) => !known.has(id));
        queueIds.forEach((id: string) => known.add(id));
        mineIds.forEach((id: string) => known.add(id));
        if (!readyRef.current) {
          readyRef.current = true;
        } else if (fresh.length > 0) {
          raiseRefresh();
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
  }, [enabled]);

  return null;
}
