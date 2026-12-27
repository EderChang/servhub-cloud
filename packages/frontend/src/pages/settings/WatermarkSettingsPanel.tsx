import { useEffect, useState } from 'react';
import { Button, Card, Space, Spin, Switch, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { settingsApi } from '../../api';
import { useAuthStore } from '../../stores/auth';
import { fullName } from '../../utils';
import HelpTip from '../../components/HelpTip';

const { Text } = Typography;

export default function WatermarkSettingsPanel() {
  const user = useAuthStore((state) => state.user);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    settingsApi
      .getWatermark()
      .then((res) => {
        if (alive) setEnabled(res?.enabled !== false);
      })
      .catch(() => {
        // 读取失败保留默认开启
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const res = await settingsApi.updateWatermark(enabled);
      const next = res?.enabled !== false;
      setEnabled(next);
      window.dispatchEvent(new CustomEvent('servhub:watermark-changed', { detail: { enabled: next } }));
      message.success(next ? '页面水印已开启' : '页面水印已关闭');
    } catch {
      // 请求层统一提示
    } finally {
      setSaving(false);
    }
  };

  const previewText = user ? `${fullName(user) || user.username} · ${user.username}` : '张三 · zhangsan';

  return (
    <Spin spinning={loading}>
      <Card
        style={{ maxWidth: 860 }}
        title={
          <Space size={4}>
            页面水印
            <HelpTip title="标识当前操作人与账号，降低截屏外泄风险。开启后所有业务页面与弹层以低对比度斜向平铺「姓名 · 账号」，不影响点击与阅读；对当前租户全部账号生效，仅具备「系统设置-更新」权限的管理员可修改。" />
          </Space>
        }
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Space size={16} align="center">
            <Text strong>启用页面水印</Text>
            <Switch
              checked={enabled}
              checkedChildren="开启"
              unCheckedChildren="关闭"
              onChange={setEnabled}
            />
          </Space>

          <div
            style={{
              height: 140,
              borderRadius: 6,
              border: '1px solid var(--servhub-border, #e1e4e8)',
              background: '#ffffff',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            {enabled ? (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'rgba(15, 23, 42, 0.08)',
                  fontSize: 15,
                  fontWeight: 500,
                  transform: 'rotate(-12deg)',
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                }}
              >
                {previewText}　{previewText}　{previewText}
              </div>
            ) : null}
          </div>

          <div>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
              保存水印设置
            </Button>
          </div>
        </Space>
      </Card>
    </Spin>
  );
}
