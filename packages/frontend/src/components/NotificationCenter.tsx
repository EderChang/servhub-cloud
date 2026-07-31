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
  theme,
} from 'antd';
import {
  BellOutlined,
  CheckOutlined,
  CustomerServiceOutlined,
  CloseOutlined,
  RightOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import {
  attachmentsApi,
  notificationsApi,
  type NotificationItem,
} from '../api';

const { Text } = Typography;

export default function NotificationCenter() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const seen = useRef(new Set<string>());
  const navigate = useNavigate();
  const { token } = theme.useToken();

  const acknowledge = useCallback(
    async (item: NotificationItem, shouldNavigate = true) => {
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
    [navigate],
  );

  const playBeep = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.frequency.setValueAtTime(880, ctx.currentTime);
      oscillator.frequency.setValueAtTime(1100, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      oscillator.start(ctx.currentTime);
      oscillator.stop(ctx.currentTime + 0.3);
      oscillator.addEventListener('ended', () => ctx.close(), { once: true });
    } catch {
      // Browsers may block audio until the user has interacted with the page.
    }
  }, []);

  const playSound = useCallback(async (attachmentId?: string | null) => {
    if (!attachmentId) {
      playBeep();
      return;
    }
    try {
      const blob = await attachmentsApi.previewBlob(attachmentId);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true });
      await audio.play();
    } catch {
      // Fallback to beep if attachment playback fails.
      playBeep();
    }
  }, [playBeep]);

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
      if (
        isRecent
        && !item.isRead
        && ['ticket_reminder', 'help_request'].includes(item.type)
      ) {
        void playSound(item.data?.soundAttachmentId);
      }
    });
  }, [items, loaded, playSound]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(refresh, 5_000);
    window.addEventListener('online', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', refresh);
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
            await notificationsApi.markAllRead();
            setItems((current) => current.map((item) => ({ ...item, isRead: true })));
            setUnread(0);
          }}
        >
          全部已读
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
        onClick={() => navigate('/notifications')}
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
