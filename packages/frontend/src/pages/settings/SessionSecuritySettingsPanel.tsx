import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Form, InputNumber, Space, Spin, Switch, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import {
  licenseApi,
  settingsApi,
  type SessionSecuritySettings,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

const DEFAULTS: SessionSecuritySettings = {
  accessTokenMinutes: 15,
  sessionValidityDays: 7,
  autoRefreshEnabled: true,
  idleLogoutEnabled: true,
  idleTimeoutMinutes: 30,
  allowExternalPasswordLogin: false,
  maxDevicesPerUser: 1,
};

export default function SessionSecuritySettingsPanel() {
  const navigate = useNavigate();
  const [form] = Form.useForm<SessionSecuritySettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deviceLimitLocked, setDeviceLimitLocked] = useState(false);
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
    void licenseApi
      .getStatus()
      .then((status) => {
        const locked = status.oemAllowed === false || status.edition === 'free';
        setDeviceLimitLocked(locked);
        if (locked) {
          form.setFieldValue('maxDevicesPerUser', 1);
        }
      })
      .catch(() => setDeviceLimitLocked(false));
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
        <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
          账号与会话安全
          <HelpTip title="以下策略统一应用于所有普通登录账号，不影响 API Token。" />
        </Title>
      </div>

      <Spin spinning={loading}>
        {deviceLimitLocked && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 14 }}
            message="开源免费版：每个账号同时在线设备数固定为 1"
            description="同一账号在新设备登录后，原设备会被自动下线；免费版不支持调整该上限。激活商业授权后可按需设置 0-50 台（0 表示不限制）。"
            action={
              <Button type="link" size="small" onClick={() => navigate('/activate')}>
                去激活
              </Button>
            }
          />
        )}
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
              name="maxDevicesPerUser"
              label="同时在线设备数上限"
              extra={
                deviceLimitLocked
                  ? '开源免费版固定为 1 台；激活商业授权后可修改（0 表示不限制）。超出上限时最早登录的设备会被自动下线，当前登录设备保留。'
                  : '0 表示不限制。超出上限时，最早登录的设备会被自动下线，当前登录设备保留。'
              }
            >
              <InputNumber
                min={deviceLimitLocked ? 1 : 0}
                max={deviceLimitLocked ? 1 : 50}
                disabled={deviceLimitLocked}
                addonAfter="台"
                style={{ width: 220 }}
              />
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
