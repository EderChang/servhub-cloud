import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, InputNumber, Radio, Select, Space, Spin, Switch, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { rolesApi, settingsApi, type TwoFactorPolicy } from '../../api';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

const DEFAULTS: TwoFactorPolicy = {
  mode: 'optional',
  enforcedRoles: [],
  emailCodeTtlMinutes: 10,
  maxAttempts: 5,
  emailEnabled: true,
};

/**
 * 两步验证策略：全局开关 + 按角色强制。
 * disabled=整体关闭（登录页不出现第二步，个人设置也不能开启）
 * optional=允许员工自行开启
 * required=命中 enforcedRoles 的角色必须绑定后才能登录
 */
export default function TwoFactorPolicyPanel() {
  const [form] = Form.useForm<TwoFactorPolicy>();
  const [roles, setRoles] = useState<Array<{ name: string; label: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const mode = Form.useWatch('mode', form);
  const emailEnabled = Form.useWatch('emailEnabled', form);

  useEffect(() => {
    void rolesApi.list({ page: 1, pageSize: 200 })
      .then((result) => setRoles(result.items.map((role) => ({ name: role.name, label: role.label }))))
      .catch(() => setRoles([]));
  }, []);

  useEffect(() => {
    void settingsApi.getTwoFactorPolicy()
      .then((policy) => form.setFieldsValue(policy))
      .catch(() => {
        form.setFieldsValue(DEFAULTS);
        message.error('两步验证策略加载失败');
      })
      .finally(() => setLoading(false));
  }, [form]);

  const handleSave = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const saved = await settingsApi.updateTwoFactorPolicy(values);
      form.setFieldsValue(saved);
      message.success('两步验证策略已保存');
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
          两步验证（2FA）
          <HelpTip title="支持微软 Authenticator、Google Authenticator 等 TOTP 应用，以及邮箱验证码；恢复码用于换手机时应急登录。" />
        </Title>
      </div>

      <Spin spinning={loading}>
        <Form form={form} layout="vertical" initialValues={DEFAULTS}>
          <Card size="small" title="启用策略" style={{ marginBottom: 16 }}>
            <Form.Item name="mode" label="全局策略">
              <Radio.Group>
                <Space direction="vertical" size={6}>
                  <Radio value="disabled">关闭 —— 全站不使用两步验证，个人设置也无法开启</Radio>
                  <Radio value="optional">可选 —— 员工可在个人设置里自行开启</Radio>
                  <Radio value="required">按角色强制 —— 指定角色必须绑定后才能登录</Radio>
                </Space>
              </Radio.Group>
            </Form.Item>

            <Form.Item
              name="enforcedRoles"
              label="强制开启的角色"
              extra="仅在「按角色强制」下生效；未绑定两步验证的账号登录时会先引导扫码绑定。"
            >
              <Select
                mode="multiple"
                allowClear
                disabled={mode !== 'required'}
                placeholder="选择角色，例如 admin / 财务 / 项目经理"
                options={roles.map((role) => ({ value: role.name, label: role.label || role.name }))}
              />
            </Form.Item>

            {mode === 'required' && (
              <Alert
                type="warning"
                showIcon
                message="强制生效后，未绑定的账号将无法直接登录"
                description="建议先在「可选」模式下让管理员账号完成绑定，再切换到强制，避免把自己锁在门外。"
              />
            )}
          </Card>

          <Card size="small" title="验证方式与安全参数" style={{ marginBottom: 16 }}>
            <Form.Item
              name="emailEnabled"
              label="允许使用邮箱验证码"
              valuePropName="checked"
              extra="需要先在「邮件服务」中启用 SMTP；关闭后只能使用验证器动态码和恢复码。"
            >
              <Switch checkedChildren="允许" unCheckedChildren="关闭" />
            </Form.Item>

            <Form.Item
              name="emailCodeTtlMinutes"
              label="邮箱验证码有效期"
              rules={[{ required: true, message: '请设置验证码有效期' }]}
            >
              <InputNumber min={1} max={30} addonAfter="分钟" disabled={!emailEnabled} style={{ width: 220 }} />
            </Form.Item>

            <Form.Item
              name="maxAttempts"
              label="单次验证允许的错误次数"
              extra="超过后本次登录挑战作废，必须重新输入密码。"
              rules={[{ required: true, message: '请设置错误次数上限' }]}
            >
              <InputNumber min={3} max={10} addonAfter="次" style={{ width: 220 }} />
            </Form.Item>
          </Card>

          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
            保存设置
          </Button>
        </Form>
      </Spin>
    </div>
  );
}
