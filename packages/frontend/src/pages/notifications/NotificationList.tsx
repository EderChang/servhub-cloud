import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Empty,
  List,
  Popconfirm,
  Space,
  Spin,
  Typography,
  message,
  theme,
} from 'antd';
import {
  CheckOutlined,
  DeleteOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import {
  notificationsApi,
  type NotificationItem,
} from '../../api';

const { Title, Text } = Typography;

export default function NotificationList() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { token } = theme.useToken();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await notificationsApi.list({ page: 1, pageSize: 100 });
      setItems(result.items);
    } catch {
      message.error('通知加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openItem = async (item: NotificationItem) => {
    window.dispatchEvent(new Event('notification-viewed'));
    if (!item.isRead) await notificationsApi.markRead(item.id);
    setItems((current) =>
      current.map((value) => value.id === item.id ? { ...value, isRead: true } : value),
    );
    if (item.data?.route) navigate(item.data.route);
  };

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Title level={4} style={{ margin: 0 }}>通知中心</Title>
          <Text type="secondary">工单提醒与在线求助记录</Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load}>刷新</Button>
          <Button
            icon={<CheckOutlined />}
            onClick={async () => {
              await notificationsApi.markAllRead();
              setItems((current) => current.map((item) => ({ ...item, isRead: true })));
            }}
          >
            全部已读
          </Button>
        </Space>
      </div>

      <Spin spinning={loading}>
        {items.length === 0 ? (
          <Empty description="暂无通知" />
        ) : (
          <List
            bordered
            dataSource={items}
            style={{ background: token.colorBgContainer }}
            renderItem={(item) => (
              <List.Item
                style={{
                  cursor: 'pointer',
                  background: item.isRead ? undefined : token.colorPrimaryBg,
                }}
                onClick={() => void openItem(item)}
                actions={[
                  <Popconfirm
                    key="delete"
                    title="删除这条通知？"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={async (event) => {
                      event?.stopPropagation();
                      await notificationsApi.remove(item.id);
                      setItems((current) => current.filter((value) => value.id !== item.id));
                    }}
                  >
                    <Button
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      aria-label="删除通知"
                      onClick={(event) => event.stopPropagation()}
                    />
                  </Popconfirm>,
                ]}
              >
                <List.Item.Meta
                  title={
                    <Space>
                      {!item.isRead && <Badge status="processing" />}
                      <Text strong={!item.isRead}>{item.title}</Text>
                    </Space>
                  }
                  description={
                    <div>
                      <Text>{item.message}</Text>
                      {item.type === 'help_request' && item.data?.sourcePage && (
                        <Text type="secondary"> · 来源：{item.data.sourcePage}</Text>
                      )}
                      <div>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {dayjs(item.createdAt).format('YYYY-MM-DD HH:mm:ss')}
                        </Text>
                      </div>
                    </div>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </Spin>
    </div>
  );
}
