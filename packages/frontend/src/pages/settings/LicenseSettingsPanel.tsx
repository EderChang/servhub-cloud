import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import { CloudSyncOutlined, ReloadOutlined } from '@ant-design/icons';
import { licenseApi, type LicenseStatus } from '../../api';

const { Text } = Typography;

const STATUS_TAG_MAP: Record<string, { color: string; label: string }> = {
  active: { color: 'green', label: '已激活' },
  expired: { color: 'orange', label: '已过期' },
  revoked: { color: 'red', label: '已撤销' },
  none: { color: 'default', label: '未激活' },
  config_invalid: { color: 'red', label: '配置异常' },
};

export default function LicenseSettingsPanel() {
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = await licenseApi.getStatus();
      setStatus(s);
    } catch {
      setStatus(null);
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

  const tag = status ? (STATUS_TAG_MAP[status.status] || STATUS_TAG_MAP.none) : STATUS_TAG_MAP.none;

  return (
    <div style={{ maxWidth: 720 }}>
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
            授权状态
          </Typography.Title>
          <Text type="secondary">同步云端授权信息，确认激活状态是否一致</Text>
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

      <Spin spinning={loading}>
        {status ? (
          <Descriptions bordered column={1} size="small">
            <Descriptions.Item label="激活状态">
              <Tag color={tag.color}>{tag.label}</Tag>
            </Descriptions.Item>
            {status.codeType && (
              <Descriptions.Item label="授权类型">{status.codeType}</Descriptions.Item>
            )}
            {status.seatsLimit != null && (
              <Descriptions.Item label="账号配额">
                {status.usedSeats ?? 0} / {status.seatsLimit}
                {status.remainingSeats != null ? `（剩余 ${status.remainingSeats}）` : ''}
              </Descriptions.Item>
            )}
            {status.expiresAt && (
              <Descriptions.Item label="到期时间">
                {new Date(status.expiresAt).toLocaleString('zh-CN')}
              </Descriptions.Item>
            )}
            {status.expiresInDays != null && status.activated && (
              <Descriptions.Item label="剩余天数">
                {status.expiresInDays > 0 ? `${status.expiresInDays} 天` : '已到期'}
              </Descriptions.Item>
            )}
          </Descriptions>
        ) : (
          <Alert
            type="info"
            showIcon
            message="暂无授权信息"
            description="系统尚未激活，请先在激活页面输入激活码。"
          />
        )}
      </Spin>
    </div>
  );
}
