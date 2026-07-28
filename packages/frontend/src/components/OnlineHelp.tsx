import { useCallback, useEffect, useState } from 'react';
import {
  Avatar,
  Badge,
  Button,
  Empty,
  Input,
  List,
  Spin,
  Typography,
  message,
  theme,
} from 'antd';
import {
  CloseOutlined,
  CustomerServiceOutlined,
  LeftOutlined,
  SendOutlined,
} from '@ant-design/icons';
import { useLocation } from 'react-router-dom';
import {
  notificationsApi,
  type OnlineColleague,
} from '../api';
import { fullName, getAvatarColor, getAvatarText } from '../utils';

const { Text, Title } = Typography;

export default function OnlineHelp() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [colleagues, setColleagues] = useState<OnlineColleague[]>([]);
  const [selected, setSelected] = useState<OnlineColleague | null>(null);
  const [description, setDescription] = useState('');
  const [connected, setConnected] = useState(navigator.onLine);
  const location = useLocation();
  const { token } = theme.useToken();

  const currentPath = `${location.pathname}${location.search}`;

  const heartbeat = useCallback(async () => {
    if (!navigator.onLine) return;
    await notificationsApi.heartbeat(currentPath).catch(() => undefined);
  }, [currentPath]);

  const loadColleagues = useCallback(async () => {
    if (!navigator.onLine) return;
    setLoading(true);
    try {
      setColleagues(await notificationsApi.onlineColleagues());
    } catch {
      setColleagues([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void heartbeat();
    const timer = window.setInterval(heartbeat, 30_000);
    const onOnline = () => {
      setConnected(true);
      void heartbeat();
      if (open) void loadColleagues();
    };
    const onOffline = () => setConnected(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [heartbeat, loadColleagues, open]);

  useEffect(() => {
    if (!open) return;
    void loadColleagues();
    const timer = window.setInterval(loadColleagues, 15_000);
    return () => window.clearInterval(timer);
  }, [loadColleagues, open]);

  const send = async () => {
    if (!selected || !description.trim()) {
      message.warning('请填写问题描述');
      return;
    }
    setSending(true);
    try {
      await notificationsApi.sendHelp({
        recipientUserId: selected.id,
        description: description.trim(),
        sourcePage: currentPath,
      });
      message.success('求助已发送');
      setDescription('');
      setSelected(null);
      setOpen(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {open && (
        <section
          aria-label="在线求助"
          style={{
            position: 'fixed',
            right: 24,
            bottom: 84,
            zIndex: 1001,
            width: 360,
            maxWidth: 'calc(100vw - 32px)',
            height: 480,
            maxHeight: 'calc(100vh - 120px)',
            display: 'flex',
            flexDirection: 'column',
            background: token.colorBgElevated,
            color: token.colorText,
            border: `1px solid ${token.colorBorderSecondary}`,
            borderRadius: 8,
            boxShadow: token.boxShadowSecondary,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: 54,
              flex: '0 0 54px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 14px',
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <Title level={5} style={{ margin: 0, fontSize: 15 }}>
                {selected ? '描述问题' : '选择在线同事'}
              </Title>
              <Badge
                status={connected ? 'success' : 'error'}
                text={connected ? '连接正常' : '网络已断开'}
              />
            </div>
            <Button
              type="text"
              icon={<CloseOutlined />}
              aria-label="关闭在线求助"
              onClick={() => setOpen(false)}
            />
          </div>

          <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 12 }}>
            {selected ? (
              <div>
                <Button
                  type="text"
                  icon={<LeftOutlined />}
                  onClick={() => setSelected(null)}
                  style={{ marginLeft: -8, marginBottom: 8 }}
                >
                  返回同事列表
                </Button>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: 12,
                    background: token.colorFillAlter,
                    borderRadius: 6,
                    marginBottom: 12,
                  }}
                >
                  <Badge dot color="#52c41a">
                    <Avatar style={{ background: getAvatarColor(selected.id) }}>
                      {getAvatarText(fullName(selected))}
                    </Avatar>
                  </Badge>
                  <div>
                    <Text strong>{fullName(selected)}</Text>
                    <div><Text type="secondary">{selected.username}</Text></div>
                  </div>
                </div>
                <Input.TextArea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={7}
                  maxLength={500}
                  showCount
                  autoFocus
                  placeholder="请简要描述需要协助的问题"
                />
              </div>
            ) : (
              <Spin spinning={loading}>
                {colleagues.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={connected ? '暂无在线同事' : '网络断开，重连后自动恢复'}
                  />
                ) : (
                  <List
                    dataSource={colleagues}
                    renderItem={(item) => (
                      <List.Item
                        style={{ cursor: 'pointer', padding: '10px 8px' }}
                        onClick={() => setSelected(item)}
                      >
                        <List.Item.Meta
                          avatar={
                            <Badge dot color="#52c41a">
                              <Avatar style={{ background: getAvatarColor(item.id) }}>
                                {getAvatarText(fullName(item))}
                              </Avatar>
                            </Badge>
                          }
                          title={<Text strong>{fullName(item)}</Text>}
                          description="在线"
                        />
                      </List.Item>
                    )}
                  />
                )}
              </Spin>
            )}
          </div>

          {selected && (
            <div
              style={{
                padding: 12,
                borderTop: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              <Button
                type="primary"
                icon={<SendOutlined />}
                block
                loading={sending}
                disabled={!description.trim()}
                onClick={send}
              >
                发送求助
              </Button>
            </div>
          )}
        </section>
      )}

      <Button
        type="primary"
        shape="circle"
        size="large"
        icon={<CustomerServiceOutlined />}
        aria-label="在线求助"
        title="在线求助"
        onClick={() => setOpen((value) => !value)}
        style={{
          position: 'fixed',
          right: 24,
          bottom: 24,
          zIndex: 1002,
          width: 48,
          height: 48,
          boxShadow: token.boxShadowSecondary,
        }}
      />
    </>
  );
}
