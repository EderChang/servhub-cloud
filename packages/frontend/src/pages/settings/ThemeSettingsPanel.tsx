import { useEffect, useState } from 'react';
import { Alert, Button, Card, Radio, Space, Spin, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { settingsApi, type ThemeScheme } from '../../api';
import { useThemeStore } from '../../stores/theme';
import { useAuthStore } from '../../stores/auth';

const { Title, Text } = Typography;

const SCHEME_OPTIONS: { value: ThemeScheme; label: string; desc: string }[] = [
  {
    value: 'original',
    label: '原主题',
    desc: '经典 Ant Design 风格，蓝色主色 + 传统侧边栏',
  },
  {
    value: 'current',
    label: '现有主题',
    desc: 'Google 设计系统风格，现代仪表盘 + 轻量卡片',
  },
];

export default function ThemeSettingsPanel() {
  const scheme = useThemeStore((state) => state.scheme);
  const setScheme = useThemeStore((state) => state.setScheme);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canUpdate = hasPermission('Setting', 'update');

  const [current, setCurrent] = useState<ThemeScheme>(scheme);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    settingsApi
      .getTheme()
      .then((res) => {
        if (!active) return;
        const serverScheme = res?.scheme === 'current' ? 'current' : 'original';
        setCurrent(serverScheme);
        setScheme(serverScheme);
      })
      .catch(() => {
        message.error('加载主题设置失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setScheme]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await settingsApi.updateTheme({ scheme: current });
      setScheme(current);
      message.success('主题方案已保存，已对所有用户生效');
    } catch (err) {
      const error = err as { message?: string };
      message.error(error.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0 }}>主题方案</Title>
        <Text type="secondary">切换后自动对所有登录用户生效</Text>
      </div>

      <Alert
        type="info"
        showIcon
        message="全员生效"
        description="主题方案由管理员统一设置，保存后立即应用于所有用户（包括登录页）。普通用户无法修改。"
        style={{ marginBottom: 16 }}
      />

      <Spin spinning={loading}>
        <Card>
          <Radio.Group
            value={current}
            onChange={(e) => setCurrent(e.target.value as ThemeScheme)}
            style={{ width: '100%' }}
          >
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              {SCHEME_OPTIONS.map((option) => (
                <Radio
                  key={option.value}
                  value={option.value}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    padding: '12px 16px',
                    border: '1px solid var(--servhub-border)',
                    borderRadius: 'var(--servhub-radius)',
                    width: '100%',
                  }}
                >
                  <div>
                    <Text strong>{option.label}</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {option.desc}
                      </Text>
                    </div>
                  </div>
                </Radio>
              ))}
            </Space>
          </Radio.Group>

          <div style={{ marginTop: 24, display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!canUpdate || current === scheme}
              onClick={handleSave}
            >
              保存主题方案
            </Button>
          </div>
        </Card>
      </Spin>
    </div>
  );
}
