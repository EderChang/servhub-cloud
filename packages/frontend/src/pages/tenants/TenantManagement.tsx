import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  App,
  Badge,
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  ApartmentOutlined,
  CopyOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { tenantsApi, type TenantSummary } from '../../api';
import { useAuthStore } from '../../stores/auth';

const { Title, Text, Paragraph } = Typography;

const PLAN_OPTIONS = [
  { value: 'trial', label: '试用' },
  { value: 'standard', label: '标准版' },
  { value: 'enterprise', label: '企业版' },
];

const PLAN_LABEL: Record<string, string> = Object.fromEntries(
  PLAN_OPTIONS.map((o) => [o.value, o.label]),
);

const TENANT_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: '运行中', color: 'green' },
  suspended: { label: '已暂停', color: 'orange' },
  archived: { label: '已归档', color: 'default' },
};

const SUB_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: '生效中', color: 'blue' },
  expired: { label: '已到期', color: 'red' },
  suspended: { label: '已暂停', color: 'orange' },
};

interface CreateFormValues {
  code: string;
  name: string;
  plan?: string;
  seatsLimit?: number;
  expiresAt?: Dayjs | null;
  adminUsername?: string;
  adminPassword?: string;
  adminEmail?: string;
}

interface SubFormValues {
  plan?: string;
  seatsLimit?: number;
  status?: string;
  expiresAt?: Dayjs | null;
}

/** 平台租户管理：multi 模式下归属 _default 租户的平台管理员可见 */
export default function TenantManagement() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { user, hasRole } = useAuthStore();

  const [rows, setRows] = useState<TenantSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdResult, setCreatedResult] = useState<{
    code: string;
    name: string;
    username: string;
    password: string;
    generated: boolean;
  } | null>(null);
  const [subTarget, setSubTarget] = useState<TenantSummary | null>(null);
  const [subSaving, setSubSaving] = useState(false);

  const [createForm] = Form.useForm<CreateFormValues>();
  const [subForm] = Form.useForm<SubFormValues>();

  const isPlatformAdmin = hasRole('admin') && user?.tenantId === '_default';

  const load = useCallback(() => {
    setLoading(true);
    tenantsApi
      .list()
      .then((list) => setRows(list))
      .catch(() => message.error('租户列表加载失败'))
      .finally(() => setLoading(false));
  }, [message]);

  useEffect(() => {
    load();
  }, [load]);

  const copy = useCallback(
    (text: string) => {
      void navigator.clipboard?.writeText(text).then(
        () => message.success('已复制到剪贴板'),
        () => message.warning('复制失败，请手动选择复制'),
      );
    },
    [message],
  );

  const handleCreate = useCallback(
    async (values: CreateFormValues) => {
      setCreating(true);
      try {
        const result = await tenantsApi.create({
          code: values.code.trim().toLowerCase(),
          name: values.name.trim(),
          plan: values.plan,
          seatsLimit: values.seatsLimit,
          expiresAt: values.expiresAt ? values.expiresAt.toISOString() : undefined,
          adminUsername: values.adminUsername?.trim() || undefined,
          adminPassword: values.adminPassword || undefined,
          adminEmail: values.adminEmail?.trim() || undefined,
        });
        setCreateOpen(false);
        createForm.resetFields();
        setCreatedResult({
          code: result.code,
          name: result.name,
          username: result.admin.username,
          password: result.admin.password,
          generated: result.admin.generated,
        });
        load();
      } catch {
        // 错误提示由请求拦截器统一弹出
      } finally {
        setCreating(false);
      }
    },
    [createForm, load],
  );

  const handleStatus = useCallback(
    async (row: TenantSummary, status: string) => {
      try {
        await tenantsApi.update(row.id, { status });
        message.success(status === 'active' ? '租户已恢复' : '租户已暂停，其用户将无法访问');
        load();
      } catch {
        // 拦截器已提示
      }
    },
    [load, message],
  );

  const handleResetPassword = useCallback(
    (row: TenantSummary) => {
      modal.confirm({
        title: `重置「${row.name}」的管理员密码？`,
        content:
          '将生成新的随机密码，并解除该管理员的动态口令（2FA）绑定。新密码仅展示一次。',
        okText: '重置',
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            const result = await tenantsApi.resetAdminPassword(row.id);
            setCreatedResult({
              code: row.code,
              name: row.name,
              username: result.username,
              password: result.password,
              generated: result.generated,
            });
          } catch {
            // 拦截器已提示
          }
        },
      });
    },
    [modal],
  );

  const handleSaveSubscription = useCallback(
    async (values: SubFormValues) => {
      if (!subTarget) return;
      setSubSaving(true);
      try {
        await tenantsApi.updateSubscription(subTarget.id, {
          plan: values.plan,
          seatsLimit: values.seatsLimit,
          status: values.status,
          expiresAt: values.expiresAt
            ? values.expiresAt.toISOString()
            : values.expiresAt === null
              ? ''
              : undefined,
        });
        message.success('订阅已更新');
        setSubTarget(null);
        load();
      } catch {
        // 拦截器已提示
      } finally {
        setSubSaving(false);
      }
    },
    [load, message, subTarget],
  );

  const columns = useMemo(
    () => [
      {
        title: '租户',
        key: 'tenant',
        render: (_: unknown, row: TenantSummary) => (
          <Space direction="vertical" size={2}>
            <Text strong>{row.name}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {row.code}
            </Text>
          </Space>
        ),
      },
      {
        title: '状态',
        key: 'status',
        width: 100,
        render: (_: unknown, row: TenantSummary) => {
          const s = TENANT_STATUS[row.status] ?? { label: row.status, color: 'default' };
          return <Tag color={s.color}>{s.label}</Tag>;
        },
      },
      {
        title: '套餐',
        key: 'plan',
        width: 90,
        render: (_: unknown, row: TenantSummary) =>
          row.subscription ? PLAN_LABEL[row.subscription.plan] ?? row.subscription.plan : '—',
      },
      {
        title: '席位用量',
        key: 'seats',
        width: 130,
        render: (_: unknown, row: TenantSummary) => {
          const limit = row.subscription?.seatsLimit ?? 0;
          const used = row.activeUsers;
          const over = limit > 0 && used > limit;
          return (
            <span>
              <Text strong={over} type={over ? 'danger' : undefined}>
                {used}
              </Text>
              <Text type="secondary"> / {limit || '∞'}</Text>
            </span>
          );
        },
      },
      {
        title: '订阅状态',
        key: 'sub',
        width: 100,
        render: (_: unknown, row: TenantSummary) => {
          if (!row.subscription) return <Tag>未开通</Tag>;
          const s = SUB_STATUS[row.subscription.status] ?? {
            label: row.subscription.status,
            color: 'default',
          };
          return <Tag color={s.color}>{s.label}</Tag>;
        },
      },
      {
        title: '到期时间',
        key: 'expires',
        width: 130,
        render: (_: unknown, row: TenantSummary) =>
          row.subscription?.expiresAt
            ? dayjs(row.subscription.expiresAt).format('YYYY-MM-DD')
            : '长期',
      },
      {
        title: '开通时间',
        dataIndex: 'createdAt',
        key: 'createdAt',
        width: 120,
        render: (v: string) => dayjs(v).format('YYYY-MM-DD'),
      },
      {
        title: '操作',
        key: 'actions',
        width: 240,
        render: (_: unknown, row: TenantSummary) => (
          <Space size={4} wrap>
            <Button size="small" onClick={() => {
              setSubTarget(row);
              subForm.setFieldsValue({
                plan: row.subscription?.plan,
                seatsLimit: row.subscription?.seatsLimit,
                status: row.subscription?.status,
                expiresAt: row.subscription?.expiresAt ? dayjs(row.subscription.expiresAt) : null,
              });
            }}>
              订阅
            </Button>
            <Button
              size="small"
              icon={<KeyOutlined />}
              onClick={() => handleResetPassword(row)}
              disabled={row.code === '_default'}
            >
              重置密码
            </Button>
            {row.status === 'active' ? (
              <Popconfirm
                title="暂停该租户？"
                description="其所有用户将立即无法访问系统。"
                okText="暂停"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleStatus(row, 'suspended')}
                disabled={row.code === '_default'}
              >
                <Button size="small" danger disabled={row.code === '_default'}>
                  暂停
                </Button>
              </Popconfirm>
            ) : (
              <Button size="small" onClick={() => handleStatus(row, 'active')}>
                恢复
              </Button>
            )}
          </Space>
        ),
      },
    ],
    [handleResetPassword, handleStatus, subForm],
  );

  if (!isPlatformAdmin) {
    return (
      <Alert
        type="warning"
        showIcon
        message="仅平台管理员可访问"
        description="租户管理面向平台运营账号（归属默认租户的管理员）。"
        action={<Button onClick={() => navigate('/')}>返回工作台</Button>}
      />
    );
  }

  return (
    <div style={{ padding: 24, maxWidth: 1280, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <Space direction="vertical" size={2}>
          <Title level={4} style={{ margin: 0 }}>
            <ApartmentOutlined style={{ marginRight: 8 }} />
            租户管理
          </Title>
          <Text type="secondary">开通、暂停租户并管理订阅与席位</Text>
        </Space>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            开通租户
          </Button>
        </Space>
      </div>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={false}
        size="middle"
      />

      {/* 开通租户 */}
      <Modal
        title="开通新租户"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
        confirmLoading={creating}
        okText="开通"
        width={520}
        destroyOnClose
      >
        <Paragraph type="secondary" style={{ marginBottom: 16 }}>
          开通后系统自动创建角色、权限与管理员账号；管理员密码仅在开通完成时展示一次。
        </Paragraph>
        <Form form={createForm} layout="vertical" onFinish={handleCreate} initialValues={{ plan: 'trial', seatsLimit: 10 }}>
          <Form.Item
            name="code"
            label="租户短码"
            rules={[
              { required: true, message: '请输入租户短码' },
              {
                pattern: /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/,
                message: '小写字母、数字、中划线，3-32 位',
              },
            ]}
            extra="用于登录标识与子域名，创建后不可修改"
          >
            <Input placeholder="例如 acme" allowClear />
          </Form.Item>
          <Form.Item
            name="name"
            label="租户名称"
            rules={[{ required: true, message: '请输入租户名称' }]}
          >
            <Input placeholder="例如 某某客服外包公司" allowClear />
          </Form.Item>
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item name="plan" label="套餐" style={{ minWidth: 140 }}>
              <Select options={PLAN_OPTIONS} />
            </Form.Item>
            <Form.Item name="seatsLimit" label="席位上限" style={{ minWidth: 120 }}>
              <InputNumber min={0} precision={0} style={{ width: '100%' }} placeholder="0 = 不限" />
            </Form.Item>
            <Form.Item name="expiresAt" label="到期时间" style={{ flex: 1 }}>
              <DatePicker style={{ width: '100%' }} placeholder="留空 = 长期" />
            </Form.Item>
          </Space>
          <Form.Item
            name="adminUsername"
            label="管理员用户名"
            initialValue="admin"
            rules={[{ pattern: /^[a-zA-Z0-9_.-]{2,50}$/, message: '字母、数字、下划线、点、中划线' }]}
          >
            <Input placeholder="admin" allowClear />
          </Form.Item>
          <Form.Item
            name="adminPassword"
            label="初始密码"
            extra="留空则由系统生成随机密码（开通后展示一次）"
            rules={[{ min: 8, message: '至少 8 位' }]}
          >
            <Input.Password placeholder="留空自动生成" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 订阅编辑 */}
      <Drawer
        title={`订阅设置 · ${subTarget?.name ?? ''}`}
        open={!!subTarget}
        onClose={() => setSubTarget(null)}
        width={420}
        destroyOnClose
        extra={
          <Button type="primary" loading={subSaving} onClick={() => subForm.submit()}>
            保存
          </Button>
        }
      >
        <Form form={subForm} layout="vertical" onFinish={handleSaveSubscription}>
          <Form.Item name="plan" label="套餐">
            <Select options={PLAN_OPTIONS} />
          </Form.Item>
          <Form.Item name="seatsLimit" label="席位上限" extra="有效坐席数（不含离职/禁用账号）">
            <InputNumber min={0} precision={0} style={{ width: '100%' }} placeholder="0 = 不限" />
          </Form.Item>
          <Form.Item name="status" label="订阅状态">
            <Select
              options={[
                { value: 'active', label: '生效中' },
                { value: 'suspended', label: '已暂停' },
                { value: 'expired', label: '已到期' },
              ]}
            />
          </Form.Item>
          <Form.Item name="expiresAt" label="到期时间" extra="清空并保存 = 改为长期有效">
            <DatePicker style={{ width: '100%' }} placeholder="长期" />
          </Form.Item>
        </Form>
      </Drawer>

      {/* 管理员凭据一次性展示 */}
      <Modal
        title="管理员凭据（仅展示一次）"
        open={!!createdResult}
        onCancel={() => setCreatedResult(null)}
        footer={[
          <Button key="close" type="primary" onClick={() => setCreatedResult(null)}>
            我已保存
          </Button>,
        ]}
        width={460}
      >
        {createdResult && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={createdResult.generated ? 'info' : 'warning'}
              showIcon
              message={
                createdResult.generated
                  ? '系统已生成随机密码，请立即复制并安全交付给客户'
                  : '密码为开通时指定，请确认已安全交付给客户'
              }
            />
            <div
              style={{
                background: 'var(--ant-color-fill-quaternary, #f5f5f5)',
                borderRadius: 8,
                padding: '14px 16px',
                fontFamily: 'ui-monospace, monospace',
              }}
            >
              <Paragraph style={{ margin: 0, fontSize: 13 }}>
                租户：{createdResult.name}（{createdResult.code}）
              </Paragraph>
              <Paragraph style={{ margin: '4px 0 0', fontSize: 13 }}>
                管理员：{createdResult.username}
              </Paragraph>
              <Paragraph
                style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 600 }}
                copyable={false}
              >
                密　码：{createdResult.password}
                <Button
                  type="text"
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => copy(createdResult.password)}
                  style={{ marginLeft: 8 }}
                />
              </Paragraph>
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              该客户登录时可在「租户标识」中填写 {createdResult.code}；账号归属唯一时也可留空自动匹配。
            </Text>
          </Space>
        )}
      </Modal>
    </div>
  );
}
