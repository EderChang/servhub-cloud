// 我的登录设备：展示当前账号所有有效会话，支持单个下线与一键下线其他设备。
// 会话由后端 RefreshToken 记录，current 标记当前浏览器标签页。
import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Empty,
  List,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import { DesktopOutlined, MobileOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { sessionsApi, type LoginSession } from '../api';
import HelpTip from './HelpTip';

const { Text } = Typography;

/** 从 UA 里读出可读的设备名，读不出就显示「未知设备」 */
export function describeDevice(userAgent?: string | null): string {
  if (!userAgent) return '未知设备';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\/|Opera/.test(userAgent)
      ? 'Opera'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : /MicroMessenger/.test(userAgent)
              ? '微信内置浏览器'
              : '浏览器';
  const os = /Windows/.test(userAgent)
    ? 'Windows'
    : /Macintosh|Mac OS X/.test(userAgent)
      ? 'macOS'
      : /Android/.test(userAgent)
        ? 'Android'
        : /iPhone|iPad|iPod/.test(userAgent)
          ? 'iOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : '未知系统';
  return `${browser} · ${os}`;
}

function isMobile(userAgent?: string | null) {
  return Boolean(userAgent && /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent));
}

export default function LoginDevicesCard() {
  const [sessions, setSessions] = useState<LoginSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSessions(await sessionsApi.list());
    } catch {
      // 错误提示由请求层统一处理
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async (session: LoginSession) => {
    setRevoking(session.id);
    try {
      await sessionsApi.revoke(session.id);
      message.success('该设备已下线');
      await load();
    } finally {
      setRevoking(null);
    }
  };

  const revokeOthers = async () => {
    setRevokingOthers(true);
    try {
      const result = await sessionsApi.revokeOthers();
      message.success(result.revoked > 0 ? `已下线 ${result.revoked} 个其他设备` : '没有其他在线设备');
      await load();
    } finally {
      setRevokingOthers(false);
    }
  };

  const others = sessions.filter((item) => !item.current).length;

  return (
    <Card
      title={<Space size={4}>登录设备<HelpTip title="同一账号可同时在线的设备数受系统设置限制（开源免费版固定 1 台；商业授权可由管理员调整）。发现不认识的设备时，直接下线并修改密码。" /></Space>}
      style={{ marginTop: 16 }}
      extra={
        <Space>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
          <Popconfirm
            title="下线其他所有设备？"
            description="其他设备的登录会立即失效，需要重新登录。"
            okText="确认下线"
            cancelText="取消"
            onConfirm={() => void revokeOthers()}
            disabled={others === 0}
          >
            <Button size="small" danger disabled={others === 0} loading={revokingOthers}>
              下线其他设备{others > 0 ? `（${others}）` : ''}
            </Button>
          </Popconfirm>
        </Space>
      }
    >
      <Spin spinning={loading} style={{ display: 'block', marginTop: 12 }}>
        {sessions.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无在线设备" />
        ) : (
          <List
            dataSource={sessions}
            renderItem={(item) => (
              <List.Item
                actions={[
                  item.current ? (
                    <Tag key="current" color="blue">
                      当前设备
                    </Tag>
                  ) : (
                    <Popconfirm
                      key="revoke"
                      title="下线该设备？"
                      okText="下线"
                      cancelText="取消"
                      onConfirm={() => void revoke(item)}
                    >
                      <Button size="small" danger type="link" loading={revoking === item.id}>
                        下线
                      </Button>
                    </Popconfirm>
                  ),
                ]}
              >
                <List.Item.Meta
                  avatar={isMobile(item.userAgent) ? <MobileOutlined /> : <DesktopOutlined />}
                  title={
                    <Space size={8} wrap>
                      <Text strong>{describeDevice(item.userAgent)}</Text>
                      {item.current && <Tag color="blue">本机</Tag>}
                    </Space>
                  }
                  description={
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      IP {item.ip || '未知'} · 登录于 {dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')}
                      {' · '}最近活动 {dayjs(item.lastActivityAt).format('MM-DD HH:mm')}
                      {' · '}有效期至 {dayjs(item.expiresAt).format('YYYY-MM-DD')}
                    </Text>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </Spin>
    </Card>
  );
}
