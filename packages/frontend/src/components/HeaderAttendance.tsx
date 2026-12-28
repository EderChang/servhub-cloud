import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { Badge, Button, Dropdown, Tooltip, Typography, message, theme, type MenuProps } from 'antd';
import {
  ClockCircleOutlined,
  DownOutlined,
  LoginOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { hrmsApi, type HrmsAttendanceCurrent, type HrmsAttendanceStatus } from '../api';

const { Text } = Typography;

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const statusText: Record<HrmsAttendanceStatus, string> = {
  online: '在线',
  away: '离开',
  break: '小休',
  lunch: '饭点',
  meeting: '会议',
  coaching: '辅导',
  training: '培训',
  offline: '离线',
};

const statusBadge: Record<HrmsAttendanceStatus, 'success' | 'warning' | 'processing' | 'default'> = {
  online: 'success',
  away: 'warning',
  break: 'processing',
  lunch: 'processing',
  meeting: 'processing',
  coaching: 'processing',
  training: 'processing',
  offline: 'default',
};

const statusOptions: Array<{ status: Exclude<HrmsAttendanceStatus, 'offline'>; label: string }> = [
  { status: 'online', label: '恢复签入' },
  { status: 'away', label: '离开' },
  { status: 'break', label: '小休' },
  { status: 'lunch', label: '饭点' },
  { status: 'meeting', label: '会议' },
  { status: 'coaching', label: '辅导' },
  { status: 'training', label: '培训' },
];

export default function HeaderAttendance({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState<HrmsAttendanceCurrent | null>(null);
  const [clock, setClock] = useState(() => dayjs());
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const { token } = theme.useToken();

  const load = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      setCurrent(await hrmsApi.getAttendanceCurrent());
    } catch {
      // Header status retries automatically and must not interrupt other work.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refreshTimer = window.setInterval(load, 30_000);
    const clockTimer = window.setInterval(() => setClock(dayjs()), 1_000);
    const onOnline = () => void load();
    const onAttendanceChanged = () => void load();
    window.addEventListener('online', onOnline);
    window.addEventListener('hrms-attendance-changed', onAttendanceChanged);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('hrms-attendance-changed', onAttendanceChanged);
    };
  }, [load]);

  useEffect(() => {
    if (!current?.session) return undefined;
    const timer = window.setInterval(() => {
      if (!navigator.onLine) return;
      void hrmsApi.heartbeat().then(setCurrent).catch(() => undefined);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [Boolean(current?.session)]);

  const handleAction = async () => {
    const wasOnline = Boolean(current?.session);
    setActionLoading(true);
    try {
      const next = wasOnline ? await hrmsApi.checkOut() : await hrmsApi.checkIn();
      setCurrent(next);
      message.success(wasOnline ? t('已签退，今日累计工时已更新') : t('签到成功'));
      window.dispatchEvent(new CustomEvent('hrms-attendance-changed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleStatusChange = async (nextStatus: Exclude<HrmsAttendanceStatus, 'offline'>) => {
    if (!current?.session) {
      message.warning(t('请先签到，再切换工作状态'));
      return;
    }
    setActionLoading(true);
    try {
      await hrmsApi.updateAttendanceStatus(nextStatus);
      await load();
      message.success(t('状态已切换为{status}', { status: t(statusText[nextStatus]) }));
      window.dispatchEvent(new CustomEvent('hrms-attendance-changed'));
    } finally {
      setActionLoading(false);
    }
  };

  const offset = current?.session
    ? Math.max(0, clock.diff(dayjs(current.serverTime), 'second'))
    : 0;
  const liveSeconds = (current?.session?.liveSeconds ?? 0) + offset;
  const todaySeconds = (current?.todaySeconds ?? 0) + offset;
  const status = current?.status ?? 'offline';
  const tooltip = (
    <div>
      <div>{t('今日累计：')}{formatDuration(todaySeconds)}</div>
      {current?.nextSchedule && (
        <div>
          {t('今日班次：')}{current.nextSchedule.shiftTemplate?.name ?? t('已排班')}{' '}
          {dayjs(current.nextSchedule.startAt).format('HH:mm')}-
          {dayjs(current.nextSchedule.endAt).format('HH:mm')}
        </div>
      )}
    </div>
  );

  return (
    <Tooltip title={tooltip} placement="bottom">
      <div
        aria-label={t('页眉考勤')}
        style={{
          height: 34,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: compact ? 0 : '0 4px 0 10px',
          border: compact ? undefined : `1px solid ${token.colorBorderSecondary}`,
          borderRadius: 6,
          background: compact ? undefined : token.colorFillAlter,
          whiteSpace: 'nowrap',
        }}
      >
        {!compact && (
          <div
            aria-live="polite"
            style={{
              minWidth: 128,
              display: 'flex',
              alignItems: 'center',
              gap: 7,
            }}
          >
            <Dropdown
              trigger={['click']}
              disabled={!current?.session || actionLoading}
              menu={{
                items: statusOptions.map((item) => ({
                  key: item.status,
                  label: t(item.label),
                  disabled: item.status === status,
                })),
                onClick: ({ key }) => void handleStatusChange(key as Exclude<HrmsAttendanceStatus, 'offline'>),
              } satisfies MenuProps}
            >
              <Button type="text" size="small" style={{ padding: 0, height: 24 }} aria-label={t('切换考勤状态')}>
                <Badge status={statusBadge[status]} />
                <Text type="secondary" style={{ fontSize: 12 }}>{t(statusText[status])}</Text>
                {current?.session && <DownOutlined style={{ fontSize: 12, marginLeft: 3 }} />}
              </Button>
            </Dropdown>
            <Text
              strong
              style={{
                fontSize: 12,
                fontVariantNumeric: 'tabular-nums',
                color: token.colorText,
              }}
            >
              {current?.session ? formatDuration(liveSeconds) : formatDuration(todaySeconds)}
            </Text>
          </div>
        )}
        <Button
          type={current?.session ? 'default' : 'primary'}
          danger={Boolean(current?.session)}
          size="small"
          icon={current?.session ? <LogoutOutlined /> : compact ? <ClockCircleOutlined /> : <LoginOutlined />}
          loading={loading || actionLoading}
          aria-label={current?.session ? t('签退') : t('签到')}
          onClick={() => void handleAction()}
        >
          {compact ? null : current?.session ? t('签退') : t('签到')}
        </Button>
      </div>
    </Tooltip>
  );
}
