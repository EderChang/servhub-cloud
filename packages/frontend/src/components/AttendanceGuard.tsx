import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { Avatar, Button, Spin, Typography, message, theme } from 'antd';
import { ClockCircleOutlined, LoginOutlined, UserOutlined } from '@ant-design/icons';
import { useLocation } from 'react-router-dom';
import dayjs from 'dayjs';
import { hrmsApi, type HrmsAttendanceCurrent } from '../api';
import { useAuthStore } from '../stores/auth';
import { resolveAvatar } from '../utils/defaultAvatar';

const { Text, Title } = Typography;
const ACTIVITY_THROTTLE_MS = 12_000;
const STATUS_POLL_MS = 15_000;

function describeTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return undefined;
  const interactive = target.closest<HTMLElement>(
    'button, a, [role="button"], input, textarea, select, [aria-label]',
  );
  if (!interactive) return target.tagName.toLowerCase();

  const tag = interactive.tagName.toLowerCase();
  const label =
    interactive.getAttribute('aria-label') ||
    interactive.getAttribute('title') ||
    interactive.getAttribute('name') ||
    (tag === 'input' || tag === 'textarea'
      ? interactive.getAttribute('placeholder')
      : interactive.textContent?.trim());
  return `${tag}${label ? `:${label.slice(0, 120)}` : ''}`;
}

export default function AttendanceGuard() {
  const { t } = useI18n();
  const location = useLocation();
  const { token } = theme.useToken();
  const user = useAuthStore((state) => state.user);
  const [current, setCurrent] = useState<HrmsAttendanceCurrent | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const lastActivitySentAt = useRef(0);
  const sending = useRef(false);
  // 服务端已明确拒绝（改密/授权/权限等）时不要按“网络故障”锁屏，
  // 否则改密弹窗会被考勤遮罩挡住，用户无法完成首次改密。
  const [serverRejected, setServerRejected] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!navigator.onLine) {
      setLoadError(true);
      setServerRejected(false);
      setLoading(false);
      return;
    }
    try {
      setCurrent(await hrmsApi.getAttendanceCurrent());
      setLoadError(false);
      setServerRejected(false);
    } catch (error) {
      // 只要拿到服务端响应（401/403/5xx 等），就不是网络不可达：
      // 401 由全局拦截跳登录，403 由全局拦截跳到改密/激活页，此处不锁屏。
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (typeof status === 'number') {
        setServerRejected(true);
        setLoadError(false);
      } else {
        setServerRejected(false);
        setLoadError(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const sendActivity = useCallback(
    async (actionType: 'page_view' | 'interaction', target?: string) => {
      if (
        !navigator.onLine ||
        sending.current ||
        !current?.session
      ) {
        return;
      }
      sending.current = true;
      lastActivitySentAt.current = Date.now();
      try {
        const next = await hrmsApi.reportActivity({
          actionType,
          route: `${location.pathname}${location.search}`,
          target,
        });
        setCurrent(next);
      } catch {
        // Activity reporting is retried by the next interaction/status poll.
      } finally {
        sending.current = false;
      }
    },
    [
      current?.session?.id,
      location.pathname,
      location.search,
    ],
  );

  useEffect(() => {
    void loadStatus();
    const timer = window.setInterval(() => void loadStatus(), STATUS_POLL_MS);
    const onOnline = () => void loadStatus();
    const onAttendanceChanged = () => void loadStatus();
    window.addEventListener('online', onOnline);
    window.addEventListener('hrms-attendance-changed', onAttendanceChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('hrms-attendance-changed', onAttendanceChanged);
    };
  }, [loadStatus]);

  useEffect(() => {
    if (!current?.session) return;
    void sendActivity('page_view', document.title);
  }, [current?.session?.id, location.key, sendActivity]);

  useEffect(() => {
    const onActivity = (event: Event) => {
      if (Date.now() - lastActivitySentAt.current < ACTIVITY_THROTTLE_MS) return;
      void sendActivity('interaction', describeTarget(event.target));
    };
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    events.forEach((eventName) =>
      window.addEventListener(eventName, onActivity, { passive: true, capture: true }),
    );
    return () =>
      events.forEach((eventName) =>
        window.removeEventListener(eventName, onActivity, { capture: true }),
      );
  }, [sendActivity]);

  const handleCheckIn = async () => {
    setCheckingIn(true);
    try {
      const next = await hrmsApi.checkIn();
      setCurrent(next);
      setLoadError(false);
      lastActivitySentAt.current = Date.now();
      window.dispatchEvent(new CustomEvent('hrms-attendance-changed'));
      message.success(t('签到成功，可以继续使用系统'));
    } finally {
      setCheckingIn(false);
    }
  };

  if (serverRejected) return null;
  if (current?.session) return null;

  const lastReason = current?.lastCheckoutReason;
  const isAutomaticCheckout =
    lastReason === 'inactivity_timeout' || lastReason === 'heartbeat_timeout';
  const title = loading
    ? t('正在验证签到状态')
    : loadError
      ? t('无法验证签到状态')
      : isAutomaticCheckout
        ? t('已自动签退')
        : lastReason === 'manual'
          ? t('当前已签退')
          : t('请先签到');
  const description = loadError
    ? t('暂时无法连接考勤服务。请检查网络后重试，验证成功前系统将保持锁定。')
    : lastReason === 'inactivity_timeout'
      ? t('页面连续 {minutes} 分钟没有操作，系统已自动签退。', { minutes: current?.inactivityMinutes ?? 0 })
      : lastReason === 'heartbeat_timeout'
        ? t('考勤心跳超时，系统已自动签退。')
        : t('当前账号尚未签到，签到后才可以继续使用系统功能。');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-lock-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 5000,
        display: 'grid',
        placeItems: 'center',
        padding: 20,
        background: token.colorBgMask,
        backdropFilter: 'blur(7px)',
      }}
    >
      <div
        style={{
          width: 'min(420px, 100%)',
          padding: '32px 30px',
          textAlign: 'center',
          background: token.colorBgElevated,
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: 8,
          boxShadow: token.boxShadowSecondary,
        }}
      >
        {/* 锁定页顶部展示当前员工头像；未上传时用中性人形占位，不用姓名首字 */}
        <div
          style={{
            display: 'grid',
            width: 52,
            height: 52,
            margin: '0 auto 18px',
            placeItems: 'center',
          }}
        >
          <Avatar
            size={52}
            src={resolveAvatar(user) ?? undefined}
            icon={<UserOutlined />}
            alt={user?.username ? `${user.username} ${t('的头像')}` : t('员工头像')}
            style={{
              color: token.colorTextSecondary,
              background: token.colorFillSecondary,
              borderRadius: 4,
              fontSize: 22,
              flexShrink: 0,
            }}
          />
        </div>
        <Title id="attendance-lock-title" level={4} style={{ marginBottom: 8 }}>
          {title}
        </Title>
        <Text type="secondary">
          {description}
        </Text>
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 7,
            margin: '18px 0 22px',
            color: token.colorTextSecondary,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <ClockCircleOutlined />
          <span>{dayjs().format('YYYY-MM-DD HH:mm')}</span>
        </div>
        {loading ? (
          <Spin tip={t('正在检查考勤状态...')}><span /></Spin>
        ) : loadError ? (
          <Button
            type="primary"
            size="large"
            block
            onClick={() => {
              setLoading(true);
              void loadStatus();
            }}
          >
            {t('重新验证')}
          </Button>
        ) : (
          <Button
            type="primary"
            size="large"
            block
            icon={checkingIn ? <Spin size="small" /> : <LoginOutlined />}
            loading={checkingIn}
            onClick={() => void handleCheckIn()}
          >
            {isAutomaticCheckout || lastReason === 'manual' ? t('重新签入') : t('签到进入系统')}
          </Button>
        )}
      </div>
    </div>
  );
}
