import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SupportContact from '../../components/SupportContact';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Divider,
  Input,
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
  free: { color: 'blue', label: '开源免费版' },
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
  free: '开源免费版',
};

function formatTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN');
}

export default function LicenseSettingsPanel() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [runtime, setRuntime] = useState<LicenseRuntime | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [revealCode, setRevealCode] = useState(false);
  const [clientKeyInput, setClientKeyInput] = useState('');
  const [licenseCodeInput, setLicenseCodeInput] = useState('');
  const [activating, setActivating] = useState(false);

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

  const handleActivateCommercial = async () => {
    const code = licenseCodeInput.trim();
    const clientKey = clientKeyInput.trim();
    if (!clientKeyConfigured && !clientKey) {
      message.warning('请输入厂商提供的 Client Key');
      return;
    }
    if (!code) {
      message.warning('请输入商业授权激活码');
      return;
    }
    setActivating(true);
    try {
      if (clientKey) {
        await licenseApi.saveClientKey(clientKey);
      }
      await licenseApi.activate(code);
      message.success('商业授权激活成功：席位上限与 OEM 贴牌已解锁');
      setLicenseCodeInput('');
      setClientKeyInput('');
      setRevealCode(false);
      await load();
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message || '激活失败，请检查 Client Key 与激活码');
      await load();
    } finally {
      setActivating(false);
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
  const edition = runtime?.edition ?? status?.edition ?? (status?.activated ? 'commercial' : 'free');
  const isFreeEdition = edition === 'free';
  const oemAllowed = runtime?.oemAllowed ?? status?.oemAllowed ?? !isFreeEdition;
  const freeSeatLimit = runtime?.freeSeatLimit ?? status?.freeSeatLimit ?? 10;
  const seatLimit = isFreeEdition ? freeSeatLimit : (runtime?.seats.limit ?? status?.seatsLimit ?? 0);
  const usedSeats = runtime?.seats.used ?? status?.usedSeats ?? 0;
  const activeAccounts = runtime?.activeAccounts ?? usedSeats;
  const clientKeyConfigured = runtime?.clientKeyConfigured ?? status?.clientKeyConfigured ?? false;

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
            开源免费版（{freeSeatLimit} 个有效账号以内永久免费）与商业授权的激活、席位与 OEM 贴牌状态
          </Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          {!isFreeEdition && (
            <Button
              type="primary"
              icon={<CloudSyncOutlined />}
              onClick={handleSync}
              loading={syncing}
            >
              同步云端激活状态
            </Button>
          )}
        </Space>
      </div>

      <SupportContact style={{ marginBottom: 16 }} />

      {isFreeEdition && (
        <Alert
          showIcon
          type="info"
          style={{ marginBottom: 16 }}
          message={`当前为开源免费版：${freeSeatLimit} 个有效账号以内永久免费`}
          description="免费版已包含项目管理、交付工单、人事、人力测算、成本测算、培训与 BI 等全部业务功能，但最多创建 10 个有效账号，且不支持 OEM 贴牌（品牌标题、登录页主副标题、浏览器标签页名称、页脚版权、Logo 等固定为系统默认）。免费版与商业授权版都会定期采集实例、设备与使用者基础信息回传授权服务器，用于授权统计与安全审计；激活商业授权后可提升席位上限并解锁 OEM 贴牌。"
        />
      )}

      {isFreeEdition && (
        <Card
          size="small"
          title="激活商业授权"
          style={{ marginBottom: 16 }}
          extra={
            <Text type="secondary" style={{ fontSize: 12 }}>
              需要厂商提供的 Client Key 与激活码
            </Text>
          }
        >
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <Text style={{ display: 'block', marginBottom: 4 }}>Client Key</Text>
              <Input.Password
                value={clientKeyInput}
                onChange={(event) => setClientKeyInput(event.target.value)}
                placeholder={
                  clientKeyConfigured
                    ? '已配置 Client Key，如需更换可重新填写'
                    : '请粘贴厂商提供的 Client Key'
                }
                autoComplete="off"
                maxLength={512}
              />
              <Text type="secondary" style={{ fontSize: 12 }}>
                {clientKeyConfigured
                  ? '当前实例已配置可用的 Client Key，可直接填写激活码完成激活。'
                  : 'Client Key 仅用于向授权服务器证明实例身份，校验指纹通过后加密保存于实例数据目录，不会在界面回显。'}
              </Text>
            </div>
            <div>
              <Text style={{ display: 'block', marginBottom: 4 }}>激活码</Text>
              <Input
                value={licenseCodeInput}
                onChange={(event) => setLicenseCodeInput(event.target.value)}
                placeholder="例如：SH-XXXX-XXXX-XXXX-XXXX"
                style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}
                maxLength={100}
                autoComplete="off"
                onPressEnter={() => void handleActivateCommercial()}
              />
              <Text type="secondary" style={{ fontSize: 12 }}>
                激活成功后立即生效，无需重启；席位上限与 OEM 贴牌以授权服务器签发结果为准。
              </Text>
            </div>
            <div>
              <Space>
                <Button
                  type="primary"
                  onClick={() => void handleActivateCommercial()}
                  loading={activating}
                >
                  激活商业授权
                </Button>
                <Button
                  onClick={() => navigate('/activate')}
                  disabled={activating}
                >
                  前往独立激活页
                </Button>
              </Space>
            </div>
          </div>
        </Card>
      )}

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
            <Descriptions.Item label="当前版本">
              <Space size={8}>
                <Tag color={isFreeEdition ? 'blue' : 'green'}>{isFreeEdition ? '开源免费版' : '商业授权'}</Tag>
                {isFreeEdition && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    有效账号上限 {freeSeatLimit} 个，不支持 OEM 贴牌
                  </Text>
                )}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="激活状态">
              <Space size={8}>
                <Tag color={tag.color}>{tag.label}</Tag>
                {runtime && !runtime.activated && !isFreeEdition && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    系统当前未激活，新建账号会受席位限制
                  </Text>
                )}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="授权类型">
              {codeType ? CODE_TYPE_LABEL[codeType] ?? codeType : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="OEM 贴牌">
              <Space size={8}>
                <Tag color={oemAllowed ? 'green' : 'default'}>{oemAllowed ? '已解锁' : '未解锁'}</Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {oemAllowed
                    ? '可自定义品牌标题、登录页主副标题、浏览器标签页名称、页脚版权与 Logo'
                    : '免费版不支持 OEM 贴牌，界面与版权信息固定为系统默认'}
                </Text>
              </Space>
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
