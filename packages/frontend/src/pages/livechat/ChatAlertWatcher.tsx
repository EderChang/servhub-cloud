import { useEffect, useRef, useState } from 'react';
import { BellOutlined, CloseOutlined } from '@ant-design/icons';
import { hrmsApi } from '../../api';
import { livechatApi } from '../../api/livechat';
import { useAuthStore } from '../../stores/auth';
import {
  alertNewIncoming,
  installAlertAudioPrimer,
  notifyPermissionState,
  primeAlertAudio,
  requestNotifyPermission,
  testAlert,
  type AlertPermission,
} from './alertNotifier';
import './chat-alert-hint.css';

const SOUND_KEY = 'servhub.chat.sound';
const HINT_KEY = 'servhub.chat.alert-hint';
const HIDDEN_POLL_MS = 12_000;
const VISIBLE_POLL_MS = 7_000;
const DUTY_MS = 25_000;

/** 坐席自己主动接入会话时派发，避免全局提醒把自己的动作当成新咨询 */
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

export default function ChatAlertWatcher() {
  const hasRole = useAuthStore((state) => state.hasRole);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const enabled = hasRole('admin') || hasPermission('LiveChat', 'read');

  const knownIdsRef = useRef<Set<string>>(new Set());
  const readyRef = useRef(false);
  const [permission, setPermission] = useState<AlertPermission>(() => notifyPermissionState());
  const [hintMuted, setHintMuted] = useState(() => {
    try {
      return window.localStorage.getItem(HINT_KEY) === 'off';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!enabled) return undefined;
    return installAlertAudioPrimer();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => setPermission(notifyPermissionState());
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [enabled]);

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
          } else if (freshMine.length > 0) {
            alertNewIncoming({ sessionId: freshMine[0], assigned: true });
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
  }, [enabled]);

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

  return showHint ? (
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
  ) : null;
}
