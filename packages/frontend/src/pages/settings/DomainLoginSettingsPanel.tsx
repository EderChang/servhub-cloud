import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Typography,
  message,
} from 'antd';
import { ApiOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import {
  settingsApi,
  type DomainLoginSettings,
  type DomainLoginSettingsPayload,
  type DomainLoginTestResult,
} from '../../api';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

interface FormValues {
  enabled: boolean;
  host: string;
  security: 'none' | 'starttls' | 'ldaps';
  port?: number | null;
  baseDn: string;
  bindDn: string;
  bindPassword?: string;
  userFilter: string;
  defaultDomain: string;
  autoProvision: boolean;
  allowLocal: boolean;
  tlsInsecure: boolean;
  timeoutMs?: number | null;
}

const DEFAULT_FILTER = '(sAMAccountName={{username}})';

const DEFAULTS: FormValues = {
  enabled: false,
  host: '',
  security: 'none',
  port: undefined,
  baseDn: '',
  bindDn: '',
  bindPassword: '',
  userFilter: '',
  defaultDomain: '',
  autoProvision: false,
  allowLocal: true,
  tlsInsecure: false,
  timeoutMs: 8000,
};

function toFormValues(s: DomainLoginSettings): FormValues {
  return {
    enabled: !!s.enabled,
    host: s.host || '',
    security: s.security || 'none',
    port: s.port || undefined,
    baseDn: s.baseDn || '',
    bindDn: s.bindDn || '',
    bindPassword: '',
    // 默认过滤器留空，由输入框 placeholder 提示；自定义过滤器才回填
    userFilter: !s.userFilter || s.userFilter === DEFAULT_FILTER ? '' : s.userFilter,
    defaultDomain: s.defaultDomain || '',
    autoProvision: !!s.autoProvision,
    allowLocal: s.allowLocal !== false,
    tlsInsecure: !!s.tlsInsecure,
    timeoutMs: s.timeoutMs || 8000,
  };
}

function toPayload(v: FormValues): DomainLoginSettingsPayload {
  return {
    enabled: !!v.enabled,
    host: (v.host || '').trim(),
    security: v.security || 'none',
    port: v.port || undefined,
    baseDn: (v.baseDn || '').trim(),
    bindDn: (v.bindDn || '').trim(),
    bindPassword: v.bindPassword || undefined,
    userFilter: (v.userFilter || '').trim(),
    domain: (v.defaultDomain || '').trim(),
    autoProvision: !!v.autoProvision,
    allowLocal: v.allowLocal !== false,
    tlsInsecure: !!v.tlsInsecure,
    timeoutMs: v.timeoutMs || undefined,
  };
}

export default function DomainLoginSettingsPanel() {
  const [form] = Form.useForm<FormValues>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [source, setSource] = useState<'database' | 'environment'>('environment');
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [testResult, setTestResult] = useState<DomainLoginTestResult | null>(null);
  const enabled = Form.useWatch('enabled', form);

  const applySettings = (s: DomainLoginSettings) => {
    form.setFieldsValue(toFormValues(s));
    setSource(s.source);
    setPasswordConfigured(!!s.bindPasswordConfigured);
  };

  useEffect(() => {
    void settingsApi
      .getDomainLogin()
      .then((s) => applySettings(s))
      .catch((error) => {
        form.setFieldsValue(DEFAULTS);
        message.error(error instanceof Error ? error.message : '域登录设置加载失败');
      })
      .finally(() => setLoading(false));
  }, [form]);

  const collectPayload = async (): Promise<DomainLoginSettingsPayload | null> => {
    const values = await form.validateFields();
    const payload = toPayload(values);
    if (payload.enabled) {
      if (!payload.host) {
        message.error('启用域登录时必须填写域控制器地址');
        return null;
      }
      if (!payload.baseDn) {
        message.error('启用域登录时必须填写 Base DN（如 dc=corp,dc=example,dc=com）');
        return null;
      }
      if (payload.bindDn && !payload.bindPassword && !passwordConfigured) {
        message.error('填写了检索账号 DN 时必须填写检索密码；匿名检索请清空检索账号 DN');
        return null;
      }
    }
    return payload;
  };

  const handleSave = async () => {
    const payload = await collectPayload();
    if (!payload) return;
    setSaving(true);
    setTestResult(null);
    try {
      const saved = await settingsApi.updateDomainLogin(payload);
      applySettings(saved);
      message.success(saved.enabled ? '域登录设置已保存并生效' : '域登录设置已保存（当前为关闭状态）');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    const payload = await collectPayload();
    if (!payload) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await settingsApi.testDomainLogin(payload);
      setTestResult(result);
      if (result.ok) message.success(result.message);
    } catch (error) {
      const text = error instanceof Error ? error.message : '测试连接失败';
      setTestResult({ ok: false, message: text });
      message.error(text);
    } finally {
      setTesting(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const restored = await settingsApi.resetDomainLogin();
      applySettings(restored);
      setTestResult(null);
      message.success('已恢复为安装向导 / 环境变量中的域登录配置');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '恢复失败');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div style={{ maxWidth: 760 }}>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
          域登录（AD / LDAP）
          <HelpTip title="安装时未开启域登录也可以在这里开启。保存后立即生效，并优先于安装向导 / .env.production 中的 DOMAIN_* 配置；App 登录页使用域账号登录时由本服务器校验。" />
        </Title>
      </div>

      <Spin spinning={loading}>
        <Alert
          type={source === 'database' ? 'success' : 'info'}
          showIcon
          style={{ marginBottom: 14 }}
          message={
            source === 'database'
              ? '当前生效的是本页保存的配置（优先于安装向导 / 环境变量中的配置）。'
              : '当前生效的是安装向导 / .env.production 中的环境变量配置；保存本页设置后将以此处为准。'
          }
          description={
            source === 'database'
              ? '如需回退到安装时写入的环境变量配置，可点击右侧按钮清除本页保存的设置。'
              : undefined
          }
          action={
            source === 'database' ? (
              <Popconfirm
                title="恢复为环境变量配置"
                description="将清除本页保存的域登录配置，改用安装向导 / .env.production 中的 DOMAIN_* 配置。确定继续？"
                okText="确定恢复"
                cancelText="取消"
                onConfirm={handleReset}
              >
                <Button size="small" icon={<ReloadOutlined />} loading={resetting}>
                  恢复环境变量配置
                </Button>
              </Popconfirm>
            ) : undefined
          }
        />

        <Form form={form} layout="vertical" initialValues={DEFAULTS}>
          <Card size="small" title="启用状态" style={{ marginBottom: 16 }}>
            <Form.Item
              name="enabled"
              label="启用域登录"
              valuePropName="checked"
              extra="关闭时 App 只能使用本地账号登录（若服务器保留了本地登录）；启用后 App 可用企业域账号登录。"
              style={{ marginBottom: 0 }}
            >
              <Switch checkedChildren="启用" unCheckedChildren="关闭" />
            </Form.Item>
          </Card>

          <Card size="small" title="域控制器连接" style={{ marginBottom: 16 }}>
            <Form.Item
              name="host"
              label="域控制器地址"
              rules={enabled ? [{ required: true, message: '启用域登录时必须填写域控制器地址' }] : undefined}
            >
              <Input placeholder="如 dc01.corp.example.com" autoComplete="off" />
            </Form.Item>
            <Space size={16} wrap style={{ display: 'flex' }}>
              <Form.Item name="security" label="连接方式" style={{ minWidth: 240 }}>
                <Select
                  options={[
                    { value: 'none', label: 'none（明文，默认 389）' },
                    { value: 'starttls', label: 'starttls（389 升级 TLS）' },
                    { value: 'ldaps', label: 'ldaps（636 直接 TLS）' },
                  ]}
                  onChange={(value: 'none' | 'starttls' | 'ldaps') => {
                    // 切换连接方式时，如果端口还是默认值（389/636）则自动跟着切换；自定义端口保持不动
                    const port = form.getFieldValue('port');
                    if (value === 'ldaps' && (port === 389 || port === undefined || port === null)) {
                      form.setFieldValue('port', 636);
                    } else if (value !== 'ldaps' && port === 636) {
                      form.setFieldValue('port', 389);
                    }
                  }}
                />
              </Form.Item>
              <Form.Item name="port" label="域控制器端口" extra="留空按连接方式自动取 389 / 636">
                <InputNumber min={1} max={65535} placeholder="自动" style={{ width: 180 }} />
              </Form.Item>
              <Form.Item name="defaultDomain" label="默认登录域" extra="App 端可不填域名">
                <Input placeholder="如 CORP" autoComplete="off" style={{ width: 200 }} />
              </Form.Item>
            </Space>
            <Form.Item name="timeoutMs" label="连接超时" extra="连接域控制器的超时时间，默认 8000 毫秒" style={{ marginBottom: 0 }}>
              <InputNumber min={1000} max={60000} step={500} addonAfter="毫秒" style={{ width: 200 }} />
            </Form.Item>
          </Card>

          <Card size="small" title="目录检索" style={{ marginBottom: 16 }}>
            <Form.Item
              name="baseDn"
              label="Base DN"
              extra="域目录的根节点；AD 通常为 dc=公司,dc=域名 形式"
              rules={enabled ? [{ required: true, message: '启用域登录时必须填写 Base DN' }] : undefined}
            >
              <Input placeholder="如 dc=corp,dc=example,dc=com" autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="bindDn"
              label="检索账号 DN"
              extra="只读权限即可；留空则匿名检索（部分域控不允许匿名检索，需填写服务账号）"
            >
              <Input
                placeholder="如 cn=svc_servhub,ou=Services,dc=corp,dc=example,dc=com"
                autoComplete="off"
              />
            </Form.Item>
            <Form.Item
              name="bindPassword"
              label="检索密码"
              extra={
                passwordConfigured
                  ? '已保存检索密码；留空表示不修改。填写新值将覆盖原密码。'
                  : '尚未保存检索密码；填写检索账号 DN 时需同时填写密码。'
              }
            >
              <Input.Password
                placeholder={passwordConfigured ? '已保存，留空不修改' : '检索账号的密码'}
                autoComplete="new-password"
              />
            </Form.Item>
            <Form.Item
              name="userFilter"
              label="用户过滤器"
              extra="支持 {{username}} 与 {{domain}} 占位符；留空使用默认值"
              style={{ marginBottom: 0 }}
            >
              <Input placeholder={`默认 ${DEFAULT_FILTER}`} autoComplete="off" />
            </Form.Item>
          </Card>

          <Card size="small" title="登录行为" style={{ marginBottom: 16 }}>
            <Form.Item
              name="autoProvision"
              label="自动创建本地账号"
              valuePropName="checked"
              extra="域账号首次登录时自动创建本地账号（默认「成员」角色）；关闭时需管理员预先开通账号。"
            >
              <Switch checkedChildren="自动创建" unCheckedChildren="关闭" />
            </Form.Item>
            <Form.Item
              name="allowLocal"
              label="保留本地账号密码登录"
              valuePropName="checked"
              extra="关闭后 /api/auth/login 将拒绝本地账号密码登录，只允许域登录（管理员后台登录也会受影响，请先确认域账号权限）。"
            >
              <Switch checkedChildren="保留" unCheckedChildren="仅域登录" />
            </Form.Item>
            <Form.Item
              name="tlsInsecure"
              label="信任自签 / 过期证书"
              valuePropName="checked"
              extra="域控制器使用自签或过期证书时开启；存在中间人风险，仅建议内网使用。"
              style={{ marginBottom: 0 }}
            >
              <Switch checkedChildren="信任" unCheckedChildren="校验" />
            </Form.Item>
          </Card>

          {testResult && (
            <Alert
              type={testResult.ok ? 'success' : 'error'}
              showIcon
              style={{ marginBottom: 14 }}
              message={testResult.ok ? '测试连接成功' : '测试连接失败'}
              description={testResult.message}
            />
          )}

          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
              保存设置
            </Button>
            <Button icon={<ApiOutlined />} loading={testing} onClick={handleTest}>
              测试连接
            </Button>
          </Space>
          <div style={{ marginTop: 10 }}>
            <Text type="secondary">
              测试连接只校验域控制器连通性与检索账号，不会校验普通用户密码；保存后可在 App 登录页用域账号登录验证。
            </Text>
          </div>
        </Form>
      </Spin>
    </div>
  );
}
