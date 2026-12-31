import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ApiOutlined,
  DeleteOutlined,
  ImportOutlined,
  KeyOutlined,
  ReloadOutlined,
  SaveOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import {
  settingsApi,
  type BuiltinDirectoryUser,
  type BuiltinImportCandidate,
  type DomainLoginProvider,
  type DomainLoginSettings,
  type DomainLoginSettingsPayload,
  type DomainLoginTestResult,
} from '../../api';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

const DEFAULT_FILTER_AD = '(sAMAccountName={{username}})';
const DEFAULT_FILTER_BUILTIN = '(uid={{username}})';

interface FormValues {
  provider: DomainLoginProvider;
  enabled: boolean;
  host: string;
  security: 'none' | 'starttls' | 'ldaps';
  port?: number | null;
  baseDn: string;
  bindDn: string;
  bindPassword?: string;
  tlsInsecure: boolean;
  defaultDomain: string;
  userFilter: string;
  autoProvision: boolean;
  allowLocal: boolean;
  timeoutMs?: number | null;
}

const DEFAULTS: FormValues = {
  provider: 'external',
  enabled: false,
  host: '',
  security: 'none',
  port: undefined,
  baseDn: '',
  bindDn: '',
  bindPassword: '',
  tlsInsecure: false,
  defaultDomain: '',
  userFilter: '',
  autoProvision: false,
  allowLocal: true,
  timeoutMs: 8000,
};

function isDefaultFilter(value?: string): boolean {
  const f = String(value ?? '').trim();
  return !f || f === DEFAULT_FILTER_AD || f === DEFAULT_FILTER_BUILTIN;
}

function toFormValues(s: DomainLoginSettings): FormValues {
  const external = s.external;
  return {
    provider: s.provider || 'external',
    enabled: !!s.enabled,
    host: external?.host || '',
    security: external?.security || 'none',
    port: external?.port || undefined,
    baseDn: external?.baseDn || '',
    bindDn: external?.bindDn || '',
    bindPassword: '',
    tlsInsecure: !!external?.tlsInsecure,
    defaultDomain: s.defaultDomain || '',
    userFilter: isDefaultFilter(s.userFilter) ? '' : s.userFilter,
    autoProvision: !!s.autoProvision,
    allowLocal: s.allowLocal !== false,
    timeoutMs: s.timeoutMs || 8000,
  };
}

function toPayload(v: FormValues): DomainLoginSettingsPayload {
  const common: DomainLoginSettingsPayload = {
    provider: v.provider,
    enabled: !!v.enabled,
    userFilter: (v.userFilter || '').trim(),
    domain: (v.defaultDomain || '').trim(),
    autoProvision: !!v.autoProvision,
    allowLocal: v.allowLocal !== false,
    timeoutMs: v.timeoutMs || undefined,
  };
  if (v.provider === 'builtin') return common;
  return {
    ...common,
    host: (v.host || '').trim(),
    security: v.security || 'none',
    port: v.port || undefined,
    baseDn: (v.baseDn || '').trim(),
    bindDn: (v.bindDn || '').trim(),
    bindPassword: v.bindPassword || undefined,
    tlsInsecure: !!v.tlsInsecure,
  };
}

/* ────────────────────────── 内置目录用户管理 ────────────────────────── */

function BuiltinDirectoryUsersCard() {
  const [users, setUsers] = useState<BuiltinDirectoryUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [resetTarget, setResetTarget] = useState<BuiltinDirectoryUser | null>(null);
  const [resetting, setResetting] = useState(false);
  const [togglingUid, setTogglingUid] = useState<string | null>(null);
  const [createForm] = Form.useForm<{
    uid: string;
    displayName?: string;
    email?: string;
    mobile: string;
    enabled: boolean;
    password: string;
  }>();
  const [resetForm] = Form.useForm<{ password: string }>();
  const [importOpen, setImportOpen] = useState(false);
  const [importCandidates, setImportCandidates] = useState<BuiltinImportCandidate[]>([]);
  const [importLoading, setImportLoading] = useState(false);
  const [importKeyword, setImportKeyword] = useState('');
  const [importOnlyImportable, setImportOnlyImportable] = useState(true);
  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [importForm] = Form.useForm<{ password: string }>();

  const load = useCallback(async (kw?: string) => {
    setLoading(true);
    try {
      const list = await settingsApi.listDomainBuiltinUsers(kw);
      setUsers(Array.isArray(list) ? list : []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '内置目录用户加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const loadImportCandidates = useCallback(async (kw?: string) => {
    setImportLoading(true);
    try {
      const list = await settingsApi.listDomainBuiltinImportCandidates(kw);
      const rows = Array.isArray(list) ? list : [];
      setImportCandidates(rows);
      setSelectedUsernames((prev) =>
        prev.filter((name) => rows.some((row) => row.username === name && row.importable)),
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : '系统用户加载失败');
    } finally {
      setImportLoading(false);
    }
  }, []);

  const openImport = () => {
    setImportKeyword('');
    setSelectedUsernames([]);
    importForm.resetFields();
    setImportOpen(true);
    void loadImportCandidates('');
  };

  const handleImport = async () => {
    if (selectedUsernames.length === 0) {
      message.warning('请先勾选要导入的系统用户');
      return;
    }
    const values = await importForm.validateFields();
    setImporting(true);
    try {
      const res = await settingsApi.importDomainBuiltinUsers({
        usernames: selectedUsernames,
        password: values.password,
      });
      const summary = [`成功导入 ${res.created} 个`];
      if (res.exists) summary.push(`已在目录中跳过 ${res.exists} 个`);
      if (res.failed) summary.push(`失败 ${res.failed} 个`);
      message.success(`导入完成：${summary.join('，')}`);
      setImportOpen(false);
      setSelectedUsernames([]);
      importForm.resetFields();
      await Promise.all([load(keyword), loadImportCandidates(importKeyword)]);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const handleCreate = async () => {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      await settingsApi.createDomainBuiltinUser({
        uid: values.uid.trim(),
        displayName: values.displayName?.trim() || undefined,
        email: values.email?.trim() || undefined,
        mobile: values.mobile.trim(),
        enabled: values.enabled !== false,
        password: values.password,
      });
      message.success(`已在内部目录中创建用户 ${values.uid.trim()}`);
      setCreateOpen(false);
      createForm.resetFields();
      await load(keyword);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '创建用户失败');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleEnabled = async (record: BuiltinDirectoryUser, enabled: boolean) => {
    setTogglingUid(record.uid);
    try {
      await settingsApi.setDomainBuiltinUserEnabled(record.uid, enabled);
      message.success(enabled ? `已开启账号 ${record.uid}` : `已停用账号 ${record.uid}，该账号将无法通过域登录`);
      await load(keyword);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '更新账号状态失败');
    } finally {
      setTogglingUid(null);
    }
  };

  const handleReset = async () => {
    if (!resetTarget) return;
    const values = await resetForm.validateFields();
    setResetting(true);
    try {
      await settingsApi.resetDomainBuiltinUserPassword(resetTarget.uid, values.password);
      message.success(`已重置 ${resetTarget.uid} 的密码`);
      setResetTarget(null);
      resetForm.resetFields();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '重置密码失败');
    } finally {
      setResetting(false);
    }
  };

  const handleDelete = async (uid: string) => {
    try {
      await settingsApi.deleteDomainBuiltinUser(uid);
      message.success(`已删除用户 ${uid}`);
      await load(keyword);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除用户失败');
    }
  };

  return (
    <Card
      size="small"
      title="内置目录用户（OpenLDAP）"
      style={{ marginBottom: 16 }}
      extra={
        <Space size={8}>
          <Button size="small" icon={<ImportOutlined />} onClick={openImport}>
            从系统用户导入
          </Button>
          <Button type="primary" size="small" icon={<UserAddOutlined />} onClick={() => setCreateOpen(true)}>
            新建用户
          </Button>
        </Space>
      }
    >
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search
          placeholder="按账号 / 姓名 / 邮箱搜索"
          allowClear
          style={{ width: 280 }}
          onSearch={(value) => {
            setKeyword(value);
            void load(value);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => void load(keyword)} loading={loading}>
          刷新
        </Button>
      </Space>
      <Table<BuiltinDirectoryUser>
        size="small"
        rowKey="uid"
        loading={loading}
        dataSource={users}
        pagination={{ pageSize: 8, hideOnSinglePage: true }}
        locale={{ emptyText: '暂无目录用户，点击右上角「从系统用户导入」或「新建用户」添加' }}
        columns={[
          { title: '账号', dataIndex: 'uid', width: 120 },
          { title: '姓名', dataIndex: 'displayName', width: 110, render: (v) => v || '—' },
          { title: '手机号码', dataIndex: 'mobile', width: 130, render: (v) => v || '—' },
          { title: '邮箱', dataIndex: 'email', ellipsis: true, render: (v) => v || '—' },
          {
            title: '状态',
            width: 130,
            render: (_, record) => (
              <Space size={6}>
                <Switch
                  size="small"
                  checked={record.enabled !== false}
                  loading={togglingUid === record.uid}
                  onChange={(checked) => void handleToggleEnabled(record, checked)}
                />
                <Tag color={record.enabled !== false ? 'green' : 'default'}>
                  {record.enabled !== false ? '已开启' : '已停用'}
                </Tag>
              </Space>
            ),
          },
          {
            title: '操作',
            width: 180,
            render: (_, record) => (
              <Space size={4}>
                <Button
                  type="link"
                  size="small"
                  icon={<KeyOutlined />}
                  onClick={() => {
                    resetForm.resetFields();
                    setResetTarget(record);
                  }}
                >
                  重置密码
                </Button>
                <Popconfirm
                  title={`删除目录用户 ${record.uid}？`}
                  description="删除后该账号将无法再用域登录方式登录 App；ServHub 中对应的账号不会被自动删除。"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={() => handleDelete(record.uid)}
                >
                  <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      <Text type="secondary">
        这里维护的是内置 OpenLDAP 目录里的账号，用户用这些账号在 App 登录页（服务器地址指向本服务器）登录。已有 ServHub 账号可直接点「从系统用户导入」写入目录，导入后沿用原账号和角色、无需另建；首次登录时若开启「自动创建本地账号」会自动开通 ServHub 账号。
      </Text>

      <Modal
        title="从系统用户导入到内置目录"
        open={importOpen}
        width={820}
        onCancel={() => setImportOpen(false)}
        onOk={() => void handleImport()}
        confirmLoading={importing}
        okText={selectedUsernames.length ? `导入所选（${selectedUsernames.length}）` : '导入所选'}
        cancelText="取消"
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="已有用户可直接导入，无需另建账号"
          description="导入会沿用系统已有账号的账号名、姓名、邮箱，登录后仍对应原来的 ServHub 账号与角色权限。系统原密码为加密存储无法还原，导入后统一使用下方设置的初始密码登录 App（至少 8 位）；已在目录中的账号会自动跳过，已停用或账号名不符合目录规则的不可导入。"
        />
        <Space style={{ marginBottom: 12 }} wrap>
          <Input.Search
            placeholder="按账号 / 姓名 / 邮箱搜索系统用户"
            allowClear
            style={{ width: 260 }}
            onSearch={(value) => {
              setImportKeyword(value);
              void loadImportCandidates(value);
            }}
          />
          <Space size={6}>
            <Switch size="small" checked={importOnlyImportable} onChange={setImportOnlyImportable} />
            <Text>只看可导入</Text>
          </Space>
          <Button
            icon={<ReloadOutlined />}
            size="small"
            onClick={() => void loadImportCandidates(importKeyword)}
            loading={importLoading}
          >
            刷新
          </Button>
        </Space>
        <Table<BuiltinImportCandidate>
          size="small"
          rowKey="username"
          loading={importLoading}
          dataSource={importCandidates.filter((item) => !importOnlyImportable || item.importable)}
          pagination={{ pageSize: 6, hideOnSinglePage: true }}
          locale={{ emptyText: '没有符合条件的系统用户' }}
          rowSelection={{
            selectedRowKeys: selectedUsernames,
            onChange: (keys) => setSelectedUsernames(keys.map(String)),
            getCheckboxProps: (record) => ({ disabled: !record.importable }),
          }}
          columns={[
            { title: '账号', dataIndex: 'username', width: 130 },
            { title: '姓名', dataIndex: 'displayName', width: 110, render: (v) => v || '—' },
            { title: '邮箱', dataIndex: 'email', ellipsis: true, render: (v) => v || '—' },
            {
              title: '角色',
              dataIndex: 'roles',
              width: 150,
              ellipsis: true,
              render: (roles: string[]) => (roles?.length ? roles.join('、') : '—'),
            },
            {
              title: '导入状态',
              width: 190,
              render: (_, record) =>
                record.importable ? (
                  <Tag color="green">可导入</Tag>
                ) : (
                  <Tag color={record.inDirectory ? 'blue' : 'default'}>{record.reason || '不可导入'}</Tag>
                ),
            },
          ]}
        />
        <Form form={importForm} layout="vertical" preserve={false} style={{ marginTop: 12 }}>
          <Form.Item
            name="password"
            label="统一初始密码"
            rules={[
              { required: true, message: '请输入初始密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password placeholder="至少 8 位，导入后用户用「账号 + 该密码」登录 App" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="新建目录用户"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
        confirmLoading={creating}
        okText="创建"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={createForm} layout="vertical" preserve={false} initialValues={{ enabled: true }}>
          <Form.Item
            name="uid"
            label="登录账号"
            rules={[
              { required: true, message: '请输入登录账号' },
              {
                pattern: /^[A-Za-z][A-Za-z0-9._-]{1,63}$/,
                message: '2-64 位，字母开头，可含字母、数字、点、下划线、短横线',
              },
            ]}
          >
            <Input placeholder="如 zhangsan" autoComplete="off" />
          </Form.Item>
          <Form.Item name="displayName" label="姓名">
            <Input placeholder="如 张三" autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="mobile"
            label="手机号码"
            rules={[
              { required: true, message: '请输入手机号码' },
              { pattern: /^1[3-9]\d{9}$/, message: '请输入正确的 11 位手机号码' },
            ]}
          >
            <Input placeholder="如 13800138000" maxLength={11} autoComplete="off" />
          </Form.Item>
          <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
            <Input placeholder="如 zhangsan@example.com" autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="enabled"
            label="是否开启"
            valuePropName="checked"
            extra="关闭后该账号仍会创建，但无法在 App 登录，可稍后在列表中随时开启"
          >
            <Switch checkedChildren="开启" unCheckedChildren="停用" />
          </Form.Item>
          <Form.Item
            name="password"
            label="初始密码"
            rules={[
              { required: true, message: '请输入初始密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password placeholder="至少 8 位" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={resetTarget ? `重置 ${resetTarget.uid} 的密码` : '重置密码'}
        open={!!resetTarget}
        onCancel={() => setResetTarget(null)}
        onOk={() => void handleReset()}
        confirmLoading={resetting}
        okText="重置"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={resetForm} layout="vertical" preserve={false}>
          <Form.Item
            name="password"
            label="新密码"
            rules={[
              { required: true, message: '请输入新密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password placeholder="至少 8 位" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

/* ────────────────────────── 域登录设置主面板 ────────────────────────── */

export default function DomainLoginSettingsPanel() {
  const [form] = Form.useForm<FormValues>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [source, setSource] = useState<'database' | 'environment'>('environment');
  const [builtinConfigured, setBuiltinConfigured] = useState(false);
  const [builtinInfo, setBuiltinInfo] = useState<DomainLoginSettings['builtin'] | null>(null);
  const [externalPasswordConfigured, setExternalPasswordConfigured] = useState(false);
  const [activePasswordConfigured, setActivePasswordConfigured] = useState(false);
  const [testResult, setTestResult] = useState<DomainLoginTestResult | null>(null);
  const provider = Form.useWatch('provider', form) || 'external';
  const enabled = Form.useWatch('enabled', form);

  const applySettings = (s: DomainLoginSettings) => {
    form.setFieldsValue(toFormValues(s));
    setSource(s.source);
    setBuiltinConfigured(!!s.builtin?.configured);
    setBuiltinInfo(s.builtin || null);
    setExternalPasswordConfigured(!!s.external?.bindPasswordConfigured);
    setActivePasswordConfigured(!!s.bindPasswordConfigured);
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
      if (payload.provider === 'builtin') {
        if (!builtinConfigured) {
          message.error('当前服务器未安装内置 OpenLDAP 目录服务（安装时未选择内置目录），请改用外部 AD/LDAP 域控制器');
          return null;
        }
      } else {
        if (!payload.host) {
          message.error('启用域登录时必须填写域控制器地址');
          return null;
        }
        if (!payload.baseDn) {
          message.error('启用域登录时必须填写 Base DN（如 dc=corp,dc=example,dc=com）');
          return null;
        }
        if (payload.bindDn && !payload.bindPassword && !externalPasswordConfigured) {
          message.error('填写了检索账号 DN 时必须填写检索密码；匿名检索请清空检索账号 DN');
          return null;
        }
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

  const isBuiltin = provider === 'builtin';
  const passwordConfigured = isBuiltin ? activePasswordConfigured : externalPasswordConfigured;

  return (
    <div style={{ maxWidth: 820 }}>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
          域登录（AD / LDAP）
          <HelpTip title="可选「内置 OpenLDAP 目录服务」（随服务器安装，开箱即用）或「外部 AD/LDAP 域控制器」（客户自有域控）。保存后立即生效，并优先于安装向导 / .env.production 中的 DOMAIN_* 配置。" />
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
          <Card size="small" title="目录来源与启用状态" style={{ marginBottom: 16 }}>
            <Form.Item
              name="provider"
              label="目录来源"
              extra="内置 OpenLDAP 由安装包随服务器一起部署（仅内部容器网络 389）；客户已有 AD/LDAP 域控制器时选择外部域控制器。保存后立即生效，可随时切换。"
            >
              <Select
                options={[
                  { value: 'external', label: '外部 AD / LDAP 域控制器（客户自有域控）' },
                  {
                    value: 'builtin',
                    label: builtinConfigured
                      ? '内置 OpenLDAP 目录服务（随服务器安装，推荐）'
                      : '内置 OpenLDAP 目录服务（当前服务器未安装，安装时需选择内置目录）',
                    disabled: !builtinConfigured,
                  },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="enabled"
              label="启用域登录"
              valuePropName="checked"
              extra="关闭时 App 只能使用本地账号登录（若服务器保留了本地登录）；启用后 App 可用目录账号登录。"
              style={{ marginBottom: 0 }}
            >
              <Switch checkedChildren="启用" unCheckedChildren="关闭" />
            </Form.Item>
          </Card>

          {isBuiltin && builtinInfo && (
            <Card size="small" title="内置 OpenLDAP 目录服务" style={{ marginBottom: 16 }}>
              <Alert
                type="success"
                showIcon
                style={{ marginBottom: 12 }}
                message="内置目录已就绪"
                description={`容器内网地址 ${builtinInfo.host}:${builtinInfo.port}，Base DN：${builtinInfo.baseDn}，绑定账号：${builtinInfo.bindDn}，用户 OU：${builtinInfo.usersOu}。连接参数由部署配置提供，无需手工填写。`}
              />
              <Form.Item
                name="userFilter"
                label="用户过滤器"
                extra="内置目录默认 (uid={{username}})；留空使用默认值，一般无需修改"
                style={{ marginBottom: 0 }}
              >
                <Input placeholder={`默认 ${DEFAULT_FILTER_BUILTIN}`} autoComplete="off" />
              </Form.Item>
            </Card>
          )}

          {isBuiltin && builtinConfigured && <BuiltinDirectoryUsersCard />}

          {!isBuiltin && (
            <Card size="small" title="外部域控制器连接" style={{ marginBottom: 16 }}>
              <Form.Item
                name="host"
                label="域控制器地址"
                rules={enabled && !isBuiltin ? [{ required: true, message: '启用域登录时必须填写域控制器地址' }] : undefined}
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
                <Form.Item name="timeoutMs" label="连接超时" extra="默认 8000 毫秒">
                  <InputNumber min={1000} max={60000} step={500} addonAfter="毫秒" style={{ width: 200 }} />
                </Form.Item>
              </Space>
              <Form.Item
                name="baseDn"
                label="Base DN"
                extra="域目录的根节点；AD 通常为 dc=公司,dc=域名 形式"
                rules={enabled && !isBuiltin ? [{ required: true, message: '启用域登录时必须填写 Base DN' }] : undefined}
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
                extra="支持 {{username}} 与 {{domain}} 占位符；留空使用外部目录默认值 (sAMAccountName={{username}})，OpenLDAP 可改为 (uid={{username}})"
              >
                <Input placeholder={`默认 ${DEFAULT_FILTER_AD}`} autoComplete="off" />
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
          )}

          <Card size="small" title="登录行为" style={{ marginBottom: 16 }}>
            <Space size={16} wrap style={{ display: 'flex' }}>
              <Form.Item name="defaultDomain" label="默认登录域" extra="App 端可不填域名；内置目录可留空" style={{ minWidth: 220 }}>
                <Input placeholder="如 CORP" autoComplete="off" />
              </Form.Item>
              {isBuiltin && (
                <Form.Item name="timeoutMs" label="连接超时" extra="默认 8000 毫秒">
                  <InputNumber min={1000} max={60000} step={500} addonAfter="毫秒" style={{ width: 200 }} />
                </Form.Item>
              )}
            </Space>
            <Form.Item
              name="autoProvision"
              label="自动创建本地账号"
              valuePropName="checked"
              extra="目录账号首次登录时自动创建 ServHub 本地账号（默认「成员」角色）；关闭时需管理员预先开通账号。"
            >
              <Switch checkedChildren="自动创建" unCheckedChildren="关闭" />
            </Form.Item>
            <Form.Item
              name="allowLocal"
              label="保留本地账号密码登录"
              valuePropName="checked"
              extra="关闭后 /api/auth/login 将拒绝本地账号密码登录，只允许域登录（管理员后台登录也会受影响，请先确认域账号权限）。"
              style={{ marginBottom: 0 }}
            >
              <Switch checkedChildren="保留" unCheckedChildren="仅域登录" />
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
              {isBuiltin
                ? '测试连接只校验内置 OpenLDAP 是否可达；保存并启用后，可在 App 登录页用「内置目录用户」中维护的账号登录验证。'
                : '测试连接只校验域控制器连通性与检索账号，不会校验普通用户密码；保存后可在 App 登录页用域账号登录验证。'}
            </Text>
          </div>
        </Form>
      </Spin>
    </div>
  );
}
