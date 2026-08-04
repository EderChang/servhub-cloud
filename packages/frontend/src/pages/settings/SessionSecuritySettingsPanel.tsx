import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, InputNumber, Space, Spin, Switch, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import {
  settingsApi,
  type SessionSecuritySettings,
} from '../../api';
import { useAuthStore } from '../../stores/auth';

const { Text, Title } = Typography;

const DEFAULTS: SessionSecuritySettings = {
  accessTokenMinutes: 15,
  sessionValidityDays: 7,
  autoRefreshEnabled: true,
  idleLogoutEnabled: true,
  idleTimeoutMinutes: 30,
  singleDeviceLogin: true,
  allowExternalPasswordLogin: false,
};

export default function SessionSecuritySettingsPanel() {
  const [form] = Form.useForm<SessionSecuritySettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const applySessionPolicy = useAuthStore((state) => state.applySessionPolicy);
  const idleEnabled = Form.useWatch('idleLogoutEnabled', form);

  useEffect(() => {
    void settingsApi.getSessionSecurity()
      .then((settings) => form.setFieldsValue(settings))
      .catch(() => {
        form.setFieldsValue(DEFAULTS);
        message.error('会话安全设置加载失败');
      })
      .finally(() => setLoading(false));
  }, [form]);

  const handleSave = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const saved = await settingsApi.updateSessionSecurity(values);
      form.setFieldsValue(saved);
      applySessionPolicy(saved);
      message.success('会话安全设置已保存');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: 760 }}>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0 }}>账号与会话安全</Title>
        <Text type="secondary">以下策略统一应用于所有普通登录账号，不影响 API Token。</Text>
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="单设备登录启用后，同一账号在新设备登录会立即使旧设备会话失效。"
      />

      <Spin spinning={loading}>
        <Form form={form} layout="vertical" initialValues={DEFAULTS}>
          <Card size="small" title="Token 与会话有效期" style={{ marginBottom: 16 }}>
            <Form.Item
              name="accessTokenMinutes"
              label="访问 Token 有效时间"
              extra="到期后可按下方策略自动续签；关闭自动续签后将退出到登录页。"
              rules={[{ required: true, message: '请设置访问 Token 有效时间' }]}
            >
              <InputNumber min={5} max={1440} addonAfter="分钟" style={{ width: 220 }} />
            </Form.Item>

            <Form.Item
              name="sessionValidityDays"
              label="登录会话最长有效时间"
              extra="即使持续操作，达到该时间后也必须重新登录。"
              rules={[{ required: true, message: '请设置会话有效时间' }]}
            >
              <InputNumber min={1} max={30} addonAfter="天" style={{ width: 220 }} />
            </Form.Item>

            <Form.Item
              name="autoRefreshEnabled"
              label="Token 到期自动续签"
              valuePropName="checked"
            >
              <Switch checkedChildren="自动续签" unCheckedChildren="到期退出" />
            </Form.Item>
          </Card>

          <Card size="small" title="超时退出与登录设备" style={{ marginBottom: 16 }}>
            <Form.Item
              name="idleLogoutEnabled"
              label="无操作超时退出"
              valuePropName="checked"
            >
              <Switch checkedChildren="启用" unCheckedChildren="关闭" />
            </Form.Item>

            <Form.Item
              name="idleTimeoutMinutes"
              label="无操作超时时间"
              rules={[{ required: true, message: '请设置无操作超时时间' }]}
            >
              <InputNumber
                min={5}
                max={1440}
                addonAfter="分钟"
                disabled={!idleEnabled}
                style={{ width: 220 }}
              />
            </Form.Item>

            <Form.Item
              name="singleDeviceLogin"
              label="每个账号仅允许一台设备登录"
              valuePropName="checked"
              extra="新设备登录成功后，旧设备在下一次请求时立即下线。"
            >
              <Switch checkedChildren="单设备" unCheckedChildren="允许多设备" />
            </Form.Item>

            <Form.Item
              name="allowExternalPasswordLogin"
              label="允许第三方调用账号密码登录接口"
              valuePropName="checked"
              extra="关闭后仅接受受信任前端来源的登录请求；第三方系统请使用 API Token。"
            >
              <Switch checkedChildren="允许" unCheckedChildren="拒绝" />
            </Form.Item>
          </Card>

          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
              保存设置
            </Button>
          </Space>
        </Form>
      </Spin>
    </div>
  );
}
