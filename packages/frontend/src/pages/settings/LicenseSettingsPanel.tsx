import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Divider,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CloudSyncOutlined,
  CopyOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  GlobalOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  licenseApi,
  licenseRuntimeApi,
  type LicenseRuntime,
  type LicenseStatus,
} from '../../api';

const { Text, Paragraph } = Typography;

const STATUS_TAG_MAP: Record<string, { color: string; label: string }> = {
  active: { color: 'green', label: '已激活' },
  expired: { color: 'orange', label: '已过期' },
  revoked: { color: 'red', label: '已撤销' },
  none: { color: 'default', label: '未激活' },
  config_invalid: { color: 'red', label: '配置异常' },
  config_locked: { color: 'red', label: '配置已锁定' },
  unknown: { color: 'default', label: '未知' },
};

const CODE_TYPE_LABEL: Record<string, string> = {
  subscription: '订阅授权',
  perpetual: '永久授权',
  trial: '试用授权',
  emergency: '应急离线码',
};

function formatTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN');
}

export default function LicenseSettingsPanel() {
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [runtime, setRuntime] = useState<LicenseRuntime | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [revealCode, setRevealCode] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 公开状态与管理员运行时信息并行取：前者失败不影响后者
      const [publicStatus, runtimeInfo] = await Promise.all([
        licenseApi.getStatus().catch(() => null),
        licenseRuntimeApi
          .get()
          .then((value) => {
            setRuntimeError(null);
            return value;
          })
          .catch((error) => {
            setRuntimeError(error instanceof Error ? error.message : '授权信息读取失败');
            return null;
          }),
      ]);
      setStatus(publicStatus);
      setRuntime(runtimeInfo);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const result = await licenseApi.sync();
      if (result.valid) {
        const days = Math.floor(result.remainingSeconds / 86400);
        message.success(`云端同步成功，授权有效，剩余 ${days} 天`);
        setSyncMsg(`同步成功：授权状态有效，剩余 ${days} 天`);
      } else if (result.needReactivate) {
        message.warning('云端验证失败，需要重新激活');
        setSyncMsg('同步失败：授权已被云端拒绝，需要重新激活');
      } else {
        message.warning('云端验证失败，请检查网络后重试');
        setSyncMsg('同步失败：无法连接到授权服务器，请稍后重试');
      }
      await load();
    } catch {
      message.error('同步请求失败');
      setSyncMsg('同步失败：请求异常，请检查网络连接');
    } finally {
      setSyncing(false);
    }
  };

  const copy = useCallback(
    (text: string, label = '内容') => {
      if (!text) return;
      void navigator.clipboard?.writeText(text).then(
        () => message.success(`${label}已复制`),
        () => message.warning('复制失败，请手动选择'),
      );
    },
    [],
  );

  const statusKey = runtime?.status ?? status?.status ?? 'none';
  const tag = STATUS_TAG_MAP[statusKey] ?? STATUS_TAG_MAP.unknown;
  const codeType = runtime?.codeType ?? status?.codeType;
  const seatLimit = runtime?.seats.limit ?? status?.seatsLimit ?? 0;
  const usedSeats = runtime?.seats.used ?? status?.usedSeats ?? 0;
  const activeAccounts = runtime?.activeAccounts ?? usedSeats;

  return (
    <div style={{ maxWidth: 860 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <Typography.Title level={5} style={{ margin: 0 }}>
            授权与激活
          </Typography.Title>
          <Text type="secondary">
            查看当前实例使用的激活码、席位占用与授权服务器运行状态
          </Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<CloudSyncOutlined />}
            onClick={handleSync}
            loading={syncing}
          >
            同步云端激活状态
          </Button>
        </Space>
      </div>

      {syncMsg && (
        <Alert
          showIcon
          style={{ marginBottom: 16 }}
          type={syncMsg.startsWith('同步成功') ? 'success' : 'warning'}
          message={syncMsg}
          closable
          onClose={() => setSyncMsg(null)}
        />
      )}

      {runtimeError && (
        <Alert
          showIcon
          type="error"
          style={{ marginBottom: 16 }}
          message="授权运行时信息读取失败"
          description={runtimeError}
        />
      )}

      <Spin spinning={loading}>
        <Card size="small" title="授权概况" style={{ marginBottom: 16 }}>
          <Descriptions bordered column={1} size="small">
            <Descriptions.Item label="激活状态">
              <Space size={8}>
                <Tag color={tag.color}>{tag.label}</Tag>
                {runtime && !runtime.activated && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    系统当前未激活，新建账号会受席位限制
                  </Text>
                )}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="授权类型">
              {codeType ? CODE_TYPE_LABEL[codeType] ?? codeType : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="激活码">
              {runtime?.licenseCode ? (
                <Space size={6} wrap>
                  <Text code style={{ wordBreak: 'break-all' }}>
                    {revealCode ? runtime.licenseCode : runtime.licenseCodeMasked}
                  </Text>
                  <Tooltip title={revealCode ? '隐藏激活码' : '显示完整激活码'}>
                    <Button
                      type="text"
                      size="small"
                      icon={revealCode ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                      onClick={() => setRevealCode((value) => !value)}
                    />
                  </Tooltip>
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copy(runtime.licenseCode, '激活码')}
                  />
                </Space>
              ) : (
                <Text type="secondary">未绑定激活码</Text>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="席位占用">
              <Space size={12} wrap>
                <Text>
                  {usedSeats} / {seatLimit || '不限'}
                </Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  有效账号 {activeAccounts} 个（停用账号不占席位）
                </Text>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="到期时间">
              {formatTime(runtime?.expiresAt ?? status?.expiresAt)}
              {runtime?.expiresInDays != null && runtime.activated && (
                <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                  （剩余 {runtime.expiresInDays} 天）
                </Text>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="激活时间">
              {formatTime(runtime?.activatedAt)}
            </Descriptions.Item>
            <Descriptions.Item label="最近心跳">
              {formatTime(runtime?.lastHeartbeatAt)}
            </Descriptions.Item>
          </Descriptions>
        </Card>

        <Card size="small" title="授权服务器">
          <Descriptions bordered column={1} size="small">
            <Descriptions.Item label="服务器地址">
              {runtime?.server.licenseBaseUrl ? (
                <Text code>{runtime.server.licenseBaseUrl}</Text>
              ) : (
                <Text type="secondary">未配置 LICENSE_BASE_URL</Text>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="运行 IP">
              <Space size={8} wrap>
                <GlobalOutlined style={{ color: '#0085d0' }} />
                <Text strong>{runtime?.server.outboundIp ?? '未获取到公网 IP'}</Text>
                {runtime?.server.outboundIp && (
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copy(runtime.server.outboundIp!, 'IP')}
                  />
                )}
                {runtime?.server.localIps?.length ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    内网：{runtime.server.localIps.join('、')}
                  </Text>
                ) : null}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="服务器时间">
              {formatTime(runtime?.server.serverTime)}
              <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                {runtime?.server.nodeEnv ? `运行环境 ${runtime.server.nodeEnv}` : ''}
              </Text>
            </Descriptions.Item>
            <Descriptions.Item label="实例标识">
              <Space direction="vertical" size={2}>
                <Text copyable={Boolean(runtime?.instanceId)} style={{ fontSize: 12 }}>
                  实例：{runtime?.instanceId || '—'}
                </Text>
                <Text copyable={Boolean(runtime?.deviceId)} style={{ fontSize: 12 }}>
                  设备：{runtime?.deviceId || '—'}
                </Text>
              </Space>
            </Descriptions.Item>
          </Descriptions>
          <Divider style={{ margin: '12px 0' }} />
          <Paragraph type="secondary" style={{ fontSize: 12, margin: 0 }}>
            运行 IP 为服务器出口地址（优先取 LICENSE_PUBLIC_IP 环境变量，未配置时通过公共接口探测并缓存 10 分钟）。
            更换服务器或公网 IP 后，如激活码绑定了设备指纹，需要联系厂商重新签发。
          </Paragraph>
        </Card>
      </Spin>
    </div>
  );
}
