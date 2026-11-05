import { useCallback, useEffect, useRef, useState } from 'react';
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
} from '../api';
import {
  disableBrowserPush,
  enableBrowserPush,
  getBrowserPushState,
  type BrowserPushState,
} from '../utils/browserPush';

const { Text } = Typography;

export default function NotificationCenter() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [pushState, setPushState] = useState<BrowserPushState>('checking');
  const [pushBusy, setPushBusy] = useState(false);
  const seen = useRef(new Set<string>());
  // 通知/待办的铃声来自系统设置；通知里若已带 soundAttachmentId 则优先使用
  const [soundConfig, setSoundConfig] = useState<Partial<NavigationSettings>>({});
  const activeAudio = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrl = useRef<string | null>(null);
  const activeAudioContext = useRef<AudioContext | null>(null);
  const activeOscillator = useRef<OscillatorNode | null>(null);
  const soundRequest = useRef(0);
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = theme.useToken();
  // 站内信主动弹出（与工单提醒一致的右下角提醒条）
  const [notify, notifyHolder] = notification.useNotification();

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
      notify.open({
        key: `notification-popup-${item.id}`,
        placement: 'bottomRight',
        duration: 8,
        icon: <BellOutlined style={{ color: token.colorPrimary }} />,
        message: (
          <span style={{ fontWeight: 600, color: token.colorText }}>
            {item.title || '新通知'}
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
            <div style={{ marginTop: 8, textAlign: 'right' }}>
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                onClick={(event) => {
                  event.stopPropagation();
                  notify.destroy(`notification-popup-${item.id}`);
                  void acknowledge(item);
                }}
              >
                查看详情
              </Button>
            </div>
          </div>
        ),
        onClick: () => {
          notify.destroy(`notification-popup-${item.id}`);
          void acknowledge(item);
        },
        style: { cursor: 'pointer' },
      });
    },
    [acknowledge, notify, token.colorPrimary, token.colorText, token.colorTextSecondary],
  );

  const playBeep = useCallback(() => {
    stopSound();
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      activeAudioContext.current = ctx;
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
        if (activeAudioContext.current === ctx) activeAudioContext.current = null;
        void ctx.close().catch(() => undefined);
      }, { once: true });
    } catch {
      // Browsers may block audio until the user has interacted with the page.
    }
  }, [stopSound]);

  const playSound = useCallback(async (attachmentId?: string | null) => {
    stopSound();
    const requestId = soundRequest.current;
    if (!attachmentId) {
      playBeep();
      return;
    }
    try {
      const blob = await attachmentsApi.previewBlob(attachmentId);
      if (requestId !== soundRequest.current) return;
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      activeAudio.current = audio;
      activeAudioUrl.current = url;
      audio.addEventListener('ended', () => {
        if (activeAudio.current === audio) activeAudio.current = null;
        if (activeAudioUrl.current === url) {
          URL.revokeObjectURL(url);
          activeAudioUrl.current = null;
        }
      }, { once: true });
      await audio.play();
    } catch {
      // Fallback to beep if attachment playback fails.
      if (requestId === soundRequest.current) playBeep();
    }
  }, [playBeep, stopSound]);

  useEffect(() => {
    // Navigating to the notification detail/list is an implicit “查看” action.
    stopSound();
  }, [location.pathname, stopSound]);

  useEffect(() => {
    const handleViewed = () => stopSound();
    window.addEventListener('notification-viewed', handleViewed);
    return () => window.removeEventListener('notification-viewed', handleViewed);
  }, [stopSound]);

  useEffect(() => () => stopSound(), [stopSound]);

  useEffect(() => {
    void settingsApi
      .getNavigation()
      .then((config) => setSoundConfig(config))
      .catch(() => undefined);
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
    if (!loaded) return;
    [...items].reverse().forEach((item) => {
      if (seen.current.has(item.id)) return;
      seen.current.add(item.id);
      const createdAt = new Date(item.createdAt).getTime();
      const isRecent = Number.isFinite(createdAt) && Date.now() - createdAt < 30_000;
      if (!isRecent || item.isRead) return;

      // 所有站内信统一使用「通知公告铃声」（未配置时回落到内置提示音）
      const configured = soundConfig.announcementNotificationSoundAttachmentId;
      void playSound(typeof configured === 'string' ? configured : '');
      // 主动弹出提醒，不再只在铃铛图标里累积红点
      showNotificationPopup(item);
    });
  }, [items, loaded, playSound, showNotificationPopup, soundConfig]);

  useEffect(() => {
    void refresh();
    // 原为 5 秒全量轮询，与考勤心跳、实体刷新叠加后请求过密；
    // 放宽到 15 秒，并在页面隐藏时暂停，回到前台立即补一次。
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15_000);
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
                onClick={() => void acknowledge(item)}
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
    </>
  );
}
