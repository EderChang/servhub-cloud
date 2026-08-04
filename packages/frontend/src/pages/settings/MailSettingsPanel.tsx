import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Col, Form, Input, InputNumber, Row, Space, Spin, Switch, Tabs, Typography, message } from 'antd';
import { CheckCircleOutlined, SaveOutlined } from '@ant-design/icons';
import { mailApi, type MailServerSettings, type SharedMailSettings } from '../../api';

const { Text, Title } = Typography;

const DEFAULTS: SharedMailSettings = {
  enabled: false,
  fromName: '',
  fromAddress: '',
  smtp: { host: '', port: 465, secure: true, rejectUnauthorized: true, username: '', password: '' },
  imap: { host: '', port: 993, secure: true, rejectUnauthorized: true, username: '', password: '' },
  pop3: { host: '', port: 995, secure: true, rejectUnauthorized: true, username: '', password: '' },
};

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (error && typeof error === 'object') {
    const value = (error as { message?: unknown }).message;
    if (typeof value === 'string' && value.trim()) return value;
  }
  return fallback;
}

function ServerForm({ name, passwordConfigured }: { name: 'smtp' | 'imap' | 'pop3'; passwordConfigured?: boolean }) {
  return (
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item name={[name, 'host']} label="服务器地址">
          <Input placeholder={`${name}.example.com`} />
        </Form.Item>
      </Col>
      <Col xs={12} md={6}>
        <Form.Item name={[name, 'port']} label="端口">
          <InputNumber min={1} max={65535} style={{ width: '100%' }} />
        </Form.Item>
      </Col>
      <Col xs={12} md={6}>
        <Form.Item name={[name, 'secure']} label="SSL/TLS" valuePropName="checked">
          <Switch />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name={[name, 'username']} label="账号">
          <Input autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item
          name={[name, 'password']}
          label="密码/授权码"
          extra={passwordConfigured ? '已保存密码；留空表示保持不变。' : '请输入邮箱密码或客户端授权码。'}
        >
          <Input.Password autoComplete="new-password" placeholder={passwordConfigured ? '留空保持不变' : '请输入密码或授权码'} />
        </Form.Item>
      </Col>
      <Col xs={24}>
        <Form.Item name={[name, 'rejectUnauthorized']} label="校验证书" valuePropName="checked" extra="建议保持开启；仅自签名证书环境才关闭。">
          <Switch />
        </Form.Item>
      </Col>
    </Row>
  );
}

export default function MailSettingsPanel() {
  const [form] = Form.useForm<SharedMailSettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string>();
  const [configured, setConfigured] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const settings = await mailApi.getSettings();
      if (!settings?.smtp || !settings.imap || !settings.pop3) {
        throw new Error('邮件设置接口返回数据不完整，请刷新页面后重试');
      }
      form.setFieldsValue({ ...DEFAULTS, ...settings });
      setConfigured({
        smtp: Boolean(settings.smtp.passwordConfigured),
        imap: Boolean(settings.imap.passwordConfigured),
        pop3: Boolean(settings.pop3.passwordConfigured),
      });
    } catch (error) {
      message.error(errorMessage(error, '邮件设置加载失败'));
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => { void load(); }, [load]);

  const save = async (): Promise<boolean> => {
    let values: SharedMailSettings;
    try { values = await form.validateFields(); } catch { return false; }
    setSaving(true);
    try {
      const saved = await mailApi.updateSettings(values);
      if (!saved?.smtp || !saved.imap || !saved.pop3) {
        throw new Error('邮件设置保存成功，但服务端返回数据不完整，请刷新页面确认');
      }
      form.setFieldsValue(saved);
      setConfigured({ smtp: Boolean(saved.smtp.passwordConfigured), imap: Boolean(saved.imap.passwordConfigured), pop3: Boolean(saved.pop3.passwordConfigured) });
      message.success('共享邮件服务设置已保存');
      return true;
    } catch (error) {
      message.error(errorMessage(error, '保存失败'));
      return false;
    } finally { setSaving(false); }
  };

  const test = async (protocol: 'smtp' | 'imap' | 'pop3') => {
    setTesting(protocol);
    try {
      if (!(await save())) return;
      const result = await mailApi.test(protocol);
      if (!result || typeof result !== 'object') throw new Error('邮件测试接口未返回有效结果');
      message.success(
        `${result.message || `${protocol.toUpperCase()} 连接测试成功`}（${result.elapsedMs ?? 0}ms）`,
      );
    } catch (error) {
      message.error(errorMessage(error, `${protocol.toUpperCase()} 测试失败`));
    } finally { setTesting(undefined); }
  };

  const protocolTab = (protocol: 'smtp' | 'imap' | 'pop3', description: string) => ({
    key: protocol,
    label: protocol.toUpperCase(),
    children: (
      <Card size="small">
        <Text type="secondary">{description}</Text>
        <div style={{ marginTop: 16 }}><ServerForm name={protocol} passwordConfigured={configured[protocol]} /></div>
        <Button icon={<CheckCircleOutlined />} loading={testing === protocol} onClick={() => void test(protocol)}>
          保存并测试 {protocol.toUpperCase()}
        </Button>
      </Card>
    ),
  });

  return (
    <Spin spinning={loading}>
      <Form form={form} layout="vertical" initialValues={DEFAULTS}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <div>
            <Title level={5} style={{ margin: 0 }}>共享邮箱</Title>
            <Text type="secondary">管理员配置一次，所有已登录用户和工作流统一使用该发件箱。</Text>
          </div>
          <Space>
            <Form.Item name="enabled" valuePropName="checked" noStyle><Switch checkedChildren="已启用" unCheckedChildren="未启用" /></Form.Item>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>保存</Button>
          </Space>
        </div>
        <Alert type="info" showIcon message="SMTP 用于发信；IMAP 与 POP3 用于验证共享邮箱的收件服务配置。邮箱密码会加密保存，页面不会回显明文。" style={{ marginBottom: 16 }} />
        <Row gutter={16}>
          <Col xs={24} md={12}><Form.Item name="fromName" label="发件人名称"><Input placeholder="例如：客户服务中心" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="fromAddress" label="发件邮箱" rules={[{ type: 'email', message: '请输入有效邮箱地址' }]}><Input placeholder="service@example.com" /></Form.Item></Col>
        </Row>
        <Tabs items={[
          protocolTab('smtp', '负责发送实体邮件和工作流邮件。'),
          protocolTab('imap', '验证 IMAP 收件服务地址和账号。'),
          protocolTab('pop3', '验证 POP3 收件服务地址和账号。'),
        ]} />
      </Form>
    </Spin>
  );
}
