import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import {
  Badge,
  Button,
  Divider,
  Dropdown,
  Empty,
  List,
  Space,
  Typography,
  notification,
  theme,
} from 'antd';
import {
  BellOutlined,
  CheckOutlined,
  CustomerServiceOutlined,
  CloseOutlined,
  DesktopOutlined,
  RightOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  attachmentsApi,
  notificationsApi,
  settingsApi,
  type NavigationSettings,
  type NotificationItem,
  type NotificationPopupSettings,
} from '../api';
import {
  disableBrowserPush,
  enableBrowserPush,
  getBrowserPushState,
  type BrowserPushState,
} from '../utils/browserPush';
import { NOTIFICATIONS_REFRESH_EVENT } from '../utils/livechatEvents';

const { Text } = Typography;

export default function NotificationCenter() {
  const { t } = useI18n();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [pushState, setPushState] = useState<BrowserPushState>('checking');
  const [pushBusy, setPushBusy] = useState(false);
  const seen = useRef(new Set<string>());
  // 首屏加载不弹旧通知
  const initialized = useRef(false);
  // 通知/待办的铃声来自系统设置；通知里若已带 soundAttachmentId 则优先使用
  const [soundConfig, setSoundConfig] = useState<Partial<NavigationSettings>>({});
  const activeAudio = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrl = useRef<string | null>(null);
  const activeAudioContext = useRef<AudioContext | null>(null);
  const activeOscillator = useRef<OscillatorNode | null>(null);
  const soundRequest = useRef(0);
  // 复用一个 AudioContext：浏览器要求先有用户手势才允许播放，
  // 每次新建都处于 suspended，这就是"从来没响过"的原因。
  const audioCtxRef = useRef<AudioContext | null>(null);
  // 铃声缓存：attachmentId → objectURL，预加载后后续通知零等待
  const ringtoneCache = useRef(new Map<string, string>());
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = theme.useToken();
  // 站内信主动弹出（与工单提醒一致的右下角提醒条）
  const [notify, notifyHolder] = notification.useNotification();
  // 通用通知一律持久显示；工单提醒按设置决定持久还是浮动 N 秒
  const [popupSettings, setPopupSettings] = useState<NotificationPopupSettings>({
    ticketReminderMode: 'persistent',
    ticketReminderSeconds: 10,
  });

  useEffect(() => {
    let cancelled = false;
    void notificationsApi
      .popupSettings()
      .then((value) => {
        if (!cancelled && value) setPopupSettings(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // 首次点击/按键时解锁音频，之后通知来了才能真的响
  useEffect(() => {
    const unlock = () => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AudioCtx();
        }
        void audioCtxRef.current.resume().catch(() => undefined);
      } catch {
        // 忽略：仍然可能被策略拦住
      }
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const stopSound = useCallback(() => {
    soundRequest.current += 1;

    if (activeAudio.current) {
      activeAudio.current.pause();
      activeAudio.current.currentTime = 0;
      activeAudio.current = null;
    }
    if (activeAudioUrl.current) {
      URL.revokeObjectURL(activeAudioUrl.current);
      activeAudioUrl.current = null;
    }
    if (activeOscillator.current) {
      try {
        activeOscillator.current.stop();
      } catch {
        // The oscillator may already have finished.
      }
      activeOscillator.current.disconnect();
      activeOscillator.current = null;
    }
    if (activeAudioContext.current) {
      void activeAudioContext.current.close().catch(() => undefined);
      activeAudioContext.current = null;
    }
  }, []);

  const acknowledge = useCallback(
    async (item: NotificationItem, shouldNavigate = true) => {
      // Acknowledge/viewing a notification is also the explicit stop action for
      // any active help or reminder sound.
      stopSound();
      if (!item.isRead) {
        await notificationsApi.markRead(item.id).catch(() => undefined);
        setItems((current) =>
          current.map((value) =>
            value.id === item.id ? { ...value, isRead: true } : value,
          ),
        );
        setUnread((count) => Math.max(0, count - 1));
      }
      if (shouldNavigate && item.data?.route) navigate(item.data.route);
    },
    [navigate, stopSound],
  );

  /** 站内信主动弹出：任意类型的新通知都在右下角提醒，点击直达详情并标记已读 */
  const showNotificationPopup = useCallback(
    (item: NotificationItem) => {
      const description = item.data?.description || item.message || '';
      const popupKey = `notification-popup-${item.id}`;
      // duration = 0 表示不自动关闭，必须人工点「{t('知道了')} / {t('查看详情')} / 关闭」。
      // 只有工单提醒允许在设置里改成浮动 N 秒（提醒量大时避免糊满屏）。
      const duration =
        item.type === 'ticket_reminder' && popupSettings.ticketReminderMode === 'timed'
          ? popupSettings.ticketReminderSeconds
          : 0;
      notify.open({
        key: popupKey,
        placement: 'bottomRight',
        duration,
        icon: <BellOutlined style={{ color: token.colorPrimary }} />,
        message: (
          <span style={{ fontWeight: 600, color: token.colorText }}>
            {item.title || t('新通知')}
          </span>
        ),
        description: (
          <div style={{ maxWidth: 320 }}>
            <div
              style={{
                color: token.colorTextSecondary,
                fontSize: 13,
                display: '-webkit-box',
                WebkitLineClamp: 3,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {description}
            </div>
            <div
              style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end', gap: 6 }}
            >
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                onClick={(event) => {
                  event.stopPropagation();
                  notify.destroy(popupKey);
                  void acknowledge(item);
                }}
              >
                {t('查看详情')}
              </Button>
              <Button
                size="small"
                onClick={(event) => {
                  event.stopPropagation();
                  // 人工确认：关闭弹窗并标记已读，不跳转
                  notify.destroy(popupKey);
                  void acknowledge(item, false);
                }}
              >
                {t('知道了')}
              </Button>
            </div>
          </div>
        ),
        onClick: () => {
          notify.destroy(popupKey);
          void acknowledge(item);
        },
        // 关闭（含浮动到时）就停铃，避免没人管的铃声一直响
        onClose: () => stopSound(),
        style: { cursor: 'pointer' },
      });
    },
    [
      acknowledge,
      notify,
      popupSettings,
      stopSound,
      token.colorPrimary,
      token.colorText,
      token.colorTextSecondary,
    ],
  );

  const playBeep = useCallback(() => {
    stopSound();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      // 被自动播放策略挂起时先尝试恢复（用户之前点过页面就能成功）
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      activeOscillator.current = oscillator;
      oscillator.frequency.setValueAtTime(880, ctx.currentTime);
      oscillator.frequency.setValueAtTime(1100, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      oscillator.start(ctx.currentTime);
      oscillator.stop(ctx.currentTime + 0.3);
      oscillator.addEventListener('ended', () => {
        if (activeOscillator.current === oscillator) activeOscillator.current = null;
      }, { once: true });
    } catch {
      // Browsers may block audio until the user has interacted with the page.
    }
  }, [stopSound]);

  /** 播放已缓存的铃声 URL（不 revoke，缓存要复用） */
  const playFromUrl = useCallback(
    (url: string) => {
      try {
        const audio = new Audio(url);
        activeAudio.current = audio;
        audio.addEventListener(
          'ended',
          () => {
            if (activeAudio.current === audio) activeAudio.current = null;
          },
          { once: true },
        );
        void audio.play().catch(() => playBeep());
      } catch {
        playBeep();
      }
    },
    [playBeep],
  );

  /** 预加载铃声：设置加载完就取回来，别等通知到了才开始下载 */
  const primeRingtone = useCallback(async (attachmentId: string) => {
    const cached = ringtoneCache.current.get(attachmentId);
    if (cached) return cached;
    // 用转码后的 mp3（96kbps 单声道），比原文件小一个数量级
    const blob = await attachmentsApi.ringtoneBlob(attachmentId);
    const url = URL.createObjectURL(blob);
    ringtoneCache.current.set(attachmentId, url);
    return url;
  }, []);

  const playSound = useCallback(
    async (attachmentId?: string | null) => {
      stopSound();
      const requestId = soundRequest.current;
      if (!attachmentId) {
        playBeep();
        return;
      }

      // 已预加载：直接播，零等待
      const cached = ringtoneCache.current.get(attachmentId);
      if (cached) {
        playFromUrl(cached);
        return;
      }

      // 未预加载：最多等 1.2 秒；超时先响内置提示音，
      // 下载继续在后台完成，下一次通知就能直接播。
      const timeout = new Promise<'timeout'>((resolve) =>
        window.setTimeout(() => resolve('timeout'), 1200),
      );
      const result = await Promise.race([
        primeRingtone(attachmentId).catch(() => null),
        timeout,
      ]);
      if (requestId !== soundRequest.current) return;
      if (result === 'timeout' || !result) {
        playBeep();
        return;
      }
      playFromUrl(String(result));
    },
    [playBeep, playFromUrl, primeRingtone, stopSound],
  );

  useEffect(() => {
    // Navigating to the notification detail/list is an implicit “查看” action.
    stopSound();
  }, [location.pathname, stopSound]);

  useEffect(() => {
    const handleViewed = () => stopSound();
    window.addEventListener('notification-viewed', handleViewed);
    return () => window.removeEventListener('notification-viewed', handleViewed);
  }, [stopSound]);

  useEffect(
    () => () => {
      stopSound();
      ringtoneCache.current.forEach((url) => URL.revokeObjectURL(url));
      ringtoneCache.current.clear();
    },
    [stopSound],
  );

  useEffect(() => {
    void settingsApi
      .getNavigation()
      .then((config) => {
        setSoundConfig(config);
        // 拿到配置就预加载铃声，避免通知到了才开始下载
        const id = config.announcementNotificationSoundAttachmentId;
        if (typeof id === 'string' && id) {
          void primeRingtone(id).catch(() => undefined);
        }
      })
      .catch(() => undefined);
    // primeRingtone 是稳定的 useCallback，无需重复执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void getBrowserPushState()
      .then(setPushState)
      .catch(() => setPushState('default'));
  }, []);

  const toggleBrowserPush = useCallback(async () => {
    setPushBusy(true);
    try {
      const nextState = pushState === 'enabled'
        ? await disableBrowserPush()
        : await enableBrowserPush();
      setPushState(nextState);
    } finally {
      setPushBusy(false);
    }
  }, [pushState]);

  const refresh = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const [list, count] = await Promise.all([
        notificationsApi.list({ page: 1, pageSize: 20 }),
        notificationsApi.unreadCount(),
      ]);
      setItems(list.items);
      setUnread(count.count);
      setLoaded(true);
    } catch {
      // The online event triggers an immediate retry after reconnecting.
    }
  }, []);

  useEffect(() => {
    const onRefresh = () => {
      void refresh();
    };
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, onRefresh);
  }, [refresh]);

  useEffect(() => {
    if (!loaded) return;
    const fresh = items.filter((item) => !seen.current.has(item.id));
    fresh.forEach((item) => seen.current.add(item.id));

    // 首屏只记录不弹，避免一进系统就把历史通知全弹一遍
    if (!initialized.current) {
      initialized.current = true;
      return;
    }

    fresh
      .filter((item) => !item.isRead)
      .reverse()
      .forEach((item) => {
        // 所有站内信统一使用「通知公告铃声」（未配置时回落到内置提示音）；
        // 在线咨询可在接待台单独关掉铃声，其余类型不受影响
        let muted = false;
        if (item.type === 'livechat') {
          try {
            muted = window.localStorage.getItem('servhub.chat.sound') === 'off';
          } catch {
            muted = false;
          }
        }
        if (!muted) {
          const configured = soundConfig.announcementNotificationSoundAttachmentId;
          void playSound(typeof configured === 'string' ? configured : '');
        }
        showNotificationPopup(item);
      });
  }, [items, loaded, playSound, showNotificationPopup, soundConfig]);

  useEffect(() => {
    void refresh();
    // 15 秒太慢，站内信要等半分钟才冒出来；即时性比请求频率更重要。
    // 6 秒一轮；标签页在后台时降到约 18 秒一轮而不是完全停掉，
    // 否则切走再切回来之前收到的通知会一直不弹。
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      const hidden = document.visibilityState !== 'visible';
      if (hidden && ticks % 3 !== 0) return;
      void refresh();
    }, 6_000);
    const onVisibility = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  const panel = (
    <div
      style={{
        width: 360,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 480,
        overflow: 'auto',
        background: token.colorBgElevated,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 16px 8px',
        }}
      >
        <Text strong>通知</Text>
        <Button
          type="text"
          size="small"
          icon={<CheckOutlined />}
          disabled={unread === 0}
          onClick={async () => {
            stopSound();
            await notificationsApi.markAllRead();
            setItems((current) => current.map((item) => ({ ...item, isRead: true })));
            setUnread(0);
          }}
        >
          全部已读
        </Button>
      </div>
      <Divider style={{ margin: 0 }} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '10px 16px',
          background: token.colorFillAlter,
        }}
      >
        <Space size={8}>
          <DesktopOutlined style={{ color: token.colorPrimary }} />
          <div>
            <Text strong style={{ display: 'block', fontSize: 13 }}>Windows 桌面提醒</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {pushState === 'enabled'
                ? '已订阅浏览器推送'
                : pushState === 'denied'
                  ? '浏览器已阻止通知，请在网站权限中开启'
                  : pushState === 'unsupported'
                    ? '需要 HTTPS 及支持推送的浏览器'
                    : '订阅后可在桌面接收工单与求助消息'}
            </Text>
          </div>
        </Space>
        <Button
          size="small"
          type={pushState === 'enabled' ? 'default' : 'primary'}
          loading={pushBusy || pushState === 'checking'}
          disabled={pushState === 'denied' || pushState === 'unsupported'}
          onClick={() => void toggleBrowserPush()}
        >
          {pushState === 'enabled' ? '关闭' : '订阅'}
        </Button>
      </div>
      <Divider style={{ margin: 0 }} />
      {items.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无通知" />
      ) : (
        <List
          dataSource={items.slice(0, 8)}
          renderItem={(item) => (
            <List.Item
              style={{
                padding: '10px 16px',
                cursor: 'pointer',
                background: item.isRead ? undefined : token.colorPrimaryBg,
              }}
              onClick={() => void acknowledge(item)}
            >
              <List.Item.Meta
                title={
                  <Space size={6}>
                    {!item.isRead && <Badge status="processing" />}
                    <Text strong={!item.isRead} ellipsis>{item.title}</Text>
                  </Space>
                }
                description={
                  <div>
                    <Text type="secondary" ellipsis>{item.message}</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {dayjs(item.createdAt).format('MM-DD HH:mm')}
                      </Text>
                    </div>
                  </div>
                }
              />
            </List.Item>
          )}
        />
      )}
      <Divider style={{ margin: 0 }} />
      <Button
        type="link"
        block
        style={{ height: 42 }}
        onClick={() => {
          stopSound();
          navigate('/notifications');
        }}
      >
        查看全部 <RightOutlined />
      </Button>
    </div>
  );

  const visibleToasts = items
    .filter((item) => {
      const createdAt = new Date(item.createdAt).getTime();
      return (
        !item.isRead
        && ['ticket_reminder', 'help_request'].includes(item.type)
        && Number.isFinite(createdAt)
        && Date.now() - createdAt < 30_000
      );
    })
    .slice(0, 4);

  return (
    <>
      {visibleToasts.length > 0 && (
        <div
          aria-label="新通知"
          style={{
            position: 'fixed',
            top: 68,
            right: 24,
            zIndex: 2000,
            width: 360,
            maxWidth: 'calc(100vw - 32px)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            pointerEvents: 'none',
          }}
        >
          {visibleToasts.map((item) => {
            const isHelp = item.type === 'help_request';
            return (
              <div
                key={item.id}
                role="alert"
                style={{
                  position: 'relative',
                  padding: '14px 42px 10px 44px',
                  color: token.colorText,
                  background: token.colorBgElevated,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: 8,
                  boxShadow: token.boxShadowSecondary,
                  cursor: 'pointer',
                  pointerEvents: 'auto',
                }}
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                onClick={() => acknowledge(item)}
              >
                <div
                  style={{
                    position: 'absolute',
                    top: 16,
                    left: 16,
                    color: token.colorPrimary,
                    fontSize: 18,
                  }}
                >
                  {isHelp ? <CustomerServiceOutlined /> : <BellOutlined />}
                </div>
                <Button
                  type="text"
                  size="small"
                  icon={<CloseOutlined />}
                  aria-label="确认并关闭通知"
                  style={{ position: 'absolute', top: 8, right: 8 }}
                  onClick={(event) => {
                    event.stopPropagation();
                    void acknowledge(item, false);
                  }}
                />
                <Text strong style={{ display: 'block', marginBottom: 4 }}>
                  {item.title}
                </Text>
                <Text style={{ display: 'block' }}>{item.message}</Text>
                {isHelp && item.data?.sourcePage && (
                  <Text type="secondary" style={{ display: 'block', marginTop: 4, fontSize: 12 }}>
                    来源：{item.data.sourcePage}
                  </Text>
                )}
                <Divider style={{ margin: '10px 0 4px' }} />
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0 }}
                  onClick={(event) => {
                    event.stopPropagation();
                    void acknowledge(item, false);
                    navigate('/notifications');
                  }}
                >
                  查看全部 <RightOutlined />
                </Button>
              </div>
            );
          })}
        </div>
      )}
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        popupRender={() => panel}
      >
        <Badge count={unread} size="small" overflowCount={99}>
          <Button type="text" icon={<BellOutlined />} aria-label="通知" />
        </Badge>
      </Dropdown>
      {/* 右下角提醒条必须挂载，否则 notify.open() 只是入队、页面什么都不显示 */}
      {notifyHolder}
    </>
  );
}
