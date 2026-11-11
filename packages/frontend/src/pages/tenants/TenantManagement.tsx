import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ApartmentOutlined,
  CloudServerOutlined,
  CopyOutlined,
  DeploymentUnitOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SyncOutlined,
  TeamOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  platformApi,
  tenantsApi,
  tenantsApiDetail,
  type PlatformOverview,
  type PlatformRuntime,
  type TenantDetail,
  type TenantSummary,
  type TenantUserRow,
} from '../../api';
import { useAuthStore } from '../../stores/auth';

const { Title, Text, Paragraph, Link: TypographyLink } = Typography;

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

const USER_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: '启用', color: 'green' },
  inactive: { label: '停用', color: 'default' },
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

function formatNumber(value?: number): string {
  if (value === undefined || value === null) return '—';
  return value.toLocaleString('zh-CN');
}

/** 平台管理：运行模式、平台总览、租户与账号，全部可视化管理 */
export default function TenantManagement() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { user, hasRole } = useAuthStore();

  const [runtime, setRuntime] = useState<PlatformRuntime | null>(null);
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [rows, setRows] = useState<TenantSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [modeSaving, setModeSaving] = useState(false);
  const [restarting, setRestarting] = useState(false);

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

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TenantDetail | null>(null);
  const [detailUsers, setDetailUsers] = useState<TenantUserRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [userKeyword, setUserKeyword] = useState('');
  const [userStatusSaving, setUserStatusSaving] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('tenants');

  const [createForm] = Form.useForm<CreateFormValues>();
  const [subForm] = Form.useForm<SubFormValues>();

  const isPlatformAdmin = hasRole('admin') && user?.tenantId === '_default';
  const isMulti = runtime?.mode === 'multi';

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([platformApi.runtime(), platformApi.overview(), tenantsApi.list()])
      .then(([rt, ov, list]) => {
        setRuntime(rt);
        setOverview(ov);
        setRows(list);
      })
      .catch(() => message.error('平台数据加载失败'))
      .finally(() => setLoading(false));
  }, [message]);

  useEffect(() => {
    if (isPlatformAdmin) load();
  }, [isPlatformAdmin, load]);

  // 重启后端后自动轮询恢复状态：容器由编排拉起，通常 20-40 秒
  const pollTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!restarting) return undefined;
    pollTimer.current = window.setInterval(() => {
      platformApi
        .runtime()
        .then(() => {
          setRestarting(false);
          message.success('后端已重启，运行模式已生效');
          load();
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      if (pollTimer.current) window.clearInterval(pollTimer.current);
    };
  }, [restarting, load, message]);

  const copy = useCallback(
    (text: string) => {
      void navigator.clipboard?.writeText(text).then(
        () => message.success('已复制到剪贴板'),
        () => message.warning('复制失败，请手动选择复制'),
      );
    },
    [message],
  );

  const handleSwitchMode = useCallback(
    (target: 'single' | 'multi') => {
      const toMulti = target === 'multi';
      modal.confirm({
        title: toMulti ? '切换到多租户模式？' : '切换回单租户模式？',
        icon: <WarningOutlined style={{ color: '#d97706' }} />,
        width: 520,
        content: (
          <Space direction="vertical" size={8} style={{ marginTop: 8 }}>
            <Text>
              {toMulti
                ? '切换后本实例可承载多个客户，数据按租户隔离；已有数据归属默认租户。'
                : '切换后将忽略租户请求头，所有账号回到默认租户视角；已开通的租户数据会保留但不可访问。'}
            </Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              模式只在后端重启后生效，切换过程中不影响当前访问。
            </Text>
          </Space>
        ),
        okText: '确认切换',
        onOk: async () => {
          setModeSaving(true);
          try {
            const rt = await platformApi.setMode(target);
            setRuntime(rt);
            message.success('运行模式已保存，重启后端后生效');
          } catch {
            // 拦截器已提示
          } finally {
            setModeSaving(false);
          }
        },
      });
    },
    [message, modal],
  );

  const handleRestart = useCallback(() => {
    modal.confirm({
      title: '重启后端服务？',
      content: '重启期间约 20-40 秒不可用，前端会自动等待恢复。容器由编排自动拉起，无需登录服务器。',
      okText: '立即重启',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await platformApi.restart();
          setRestarting(true);
          message.info('后端重启中，请稍候…');
        } catch {
          // 拦截器已提示
        }
      },
    });
  }, [message, modal]);

  const loadDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true);
      try {
        const [d, users] = await Promise.all([
          tenantsApiDetail.detail(id),
          tenantsApiDetail.users(id, userKeyword || undefined),
        ]);
        setDetail(d);
        setDetailUsers(users);
      } catch {
        // 拦截器已提示
      } finally {
        setDetailLoading(false);
      }
    },
    [userKeyword],
  );

  const openDetail = useCallback(
    (id: string) => {
      setDetailId(id);
      setDetail(null);
      setDetailUsers([]);
      setUserKeyword('');
      void loadDetail(id);
    },
    [loadDetail],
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
        content: '将生成新的随机密码，并解除该管理员的动态口令（2FA）绑定。新密码仅展示一次。',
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
        if (detailId === subTarget.id) void loadDetail(detailId);
      } catch {
        // 拦截器已提示
      } finally {
        setSubSaving(false);
      }
    },
    [detailId, load, loadDetail, message, subTarget],
  );

  const handleUserStatus = useCallback(
    async (tenantId: string, row: TenantUserRow, next: string) => {
      setUserStatusSaving(row.id);
      try {
        await tenantsApiDetail.setUserStatus(tenantId, row.id, next);
        message.success(`账号 ${row.username} 已${next === 'active' ? '启用' : '停用'}`);
        const users = await tenantsApiDetail.users(tenantId, userKeyword || undefined);
        setDetailUsers(users);
      } catch {
        // 拦截器已提示
      } finally {
        setUserStatusSaving(null);
      }
    },
    [message, userKeyword],
  );

  const tenantColumns = useMemo(
    () => [
      {
        title: '租户',
        key: 'tenant',
        render: (_: unknown, row: TenantSummary) => (
          <Space direction="vertical" size={2}>
            <Space size={6}>
              <Text strong>{row.name}</Text>
              {row.code === '_default' && <Tag color="blue">平台</Tag>}
            </Space>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {row.code}
            </Text>
          </Space>
        ),
      },
      {
        title: '状态',
        key: 'status',
        width: 96,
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
        width: 150,
        render: (_: unknown, row: TenantSummary) => {
          const limit = row.subscription?.seatsLimit ?? 0;
          const used = row.activeUsers;
          const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
          return (
            <Tooltip title={limit > 0 ? `${used} / ${limit}` : `${used}（不限席位）`}>
              {limit > 0 ? (
                <Progress
                  percent={percent}
                  size="small"
                  status={used > limit ? 'exception' : percent >= 90 ? 'active' : 'normal'}
                  format={() => `${used}/${limit}`}
                />
              ) : (
                <Text>{used} / ∞</Text>
              )}
            </Tooltip>
          );
        },
      },
      {
        title: '订阅',
        key: 'sub',
        width: 96,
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
        title: '到期',
        key: 'expires',
        width: 120,
        render: (_: unknown, row: TenantSummary) => {
          if (!row.subscription?.expiresAt) return <Text type="secondary">长期</Text>;
          const expires = dayjs(row.subscription.expiresAt);
          const days = expires.diff(dayjs(), 'day');
          return (
            <Space direction="vertical" size={0}>
              <Text>{expires.format('YYYY-MM-DD')}</Text>
              {days <= 30 && (
                <Text type={days < 0 ? 'danger' : 'warning'} style={{ fontSize: 12 }}>
                  {days < 0 ? `已过期 ${-days} 天` : `剩 ${days} 天`}
                </Text>
              )}
            </Space>
          );
        },
      },
      {
        title: '操作',
        key: 'actions',
        width: 300,
        render: (_: unknown, row: TenantSummary) => (
          <Space size={4} wrap>
            <Button size="small" type="link" onClick={() => openDetail(row.id)}>
              详情
            </Button>
            <Button
              size="small"
              onClick={() => {
                setSubTarget(row);
                subForm.setFieldsValue({
                  plan: row.subscription?.plan,
                  seatsLimit: row.subscription?.seatsLimit,
                  status: row.subscription?.status,
                  expiresAt: row.subscription?.expiresAt
                    ? dayjs(row.subscription.expiresAt)
                    : null,
                });
              }}
            >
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
    [handleResetPassword, handleStatus, openDetail, subForm],
  );

  const userColumns = useMemo(
    () => [
      {
        title: '账号',
        key: 'user',
        render: (_: unknown, row: TenantUserRow) => (
          <Space direction="vertical" size={0}>
            <Text strong>{row.username}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {row.name || '—'} · {row.email}
            </Text>
          </Space>
        ),
      },
      {
        title: '角色',
        key: 'roles',
        width: 160,
        render: (_: unknown, row: TenantUserRow) =>
          row.roles.length ? (
            <Space size={4} wrap>
              {row.roles.map((r) => (
                <Tag key={r}>{r}</Tag>
              ))}
            </Space>
          ) : (
            <Text type="secondary">—</Text>
          ),
      },
      {
        title: '状态',
        key: 'status',
        width: 90,
        render: (_: unknown, row: TenantUserRow) => {
          const s = USER_STATUS[row.status] ?? { label: row.status, color: 'default' };
          return <Tag color={s.color}>{s.label}</Tag>;
        },
      },
      {
        title: '最近登录',
        key: 'lastLoginAt',
        width: 130,
        render: (_: unknown, row: TenantUserRow) =>
          row.lastLoginAt ? dayjs(row.lastLoginAt).format('MM-DD HH:mm') : '从未登录',
      },
      {
        title: '操作',
        key: 'action',
        width: 90,
        render: (_: unknown, row: TenantUserRow) =>
          row.status === 'active' ? (
            <Popconfirm
              title="停用该账号？"
              description="停用后该账号无法登录。"
              okText="停用"
              okButtonProps={{ danger: true }}
              onConfirm={() => detailId && handleUserStatus(detailId, row, 'inactive')}
            >
              <Button size="small" danger loading={userStatusSaving === row.id}>
                停用
              </Button>
            </Popconfirm>
          ) : (
            <Button
              size="small"
              loading={userStatusSaving === row.id}
              onClick={() => detailId && handleUserStatus(detailId, row, 'active')}
            >
              启用
            </Button>
          ),
      },
    ],
    [detailId, handleUserStatus, userStatusSaving],
  );

  if (!isPlatformAdmin) {
    return (
      <Alert
        type="warning"
        showIcon
        message="仅平台管理员可访问"
        description="平台管理面向平台运营账号（归属默认租户的管理员）。"
        action={<Button onClick={() => navigate('/')}>返回工作台</Button>}
      />
    );
  }

  const seatPercent =
    runtime && runtime.seats.limit > 0
      ? Math.min(100, Math.round((runtime.seats.used / runtime.seats.limit) * 100))
      : 0;

  return (
    <div style={{ padding: 24, maxWidth: 1320, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 20,
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <Space direction="vertical" size={2}>
          <Title level={4} style={{ margin: 0 }}>
            <ApartmentOutlined style={{ marginRight: 8 }} />
            平台管理
          </Title>
          <Text type="secondary">
            运行模式、租户开通、订阅席位与账号，全部在界面完成，无需改配置文件或登录服务器
          </Text>
        </Space>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          <Tooltip title={isMulti ? '' : '请先切换到多租户模式并重启'}>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!isMulti}
              onClick={() => setCreateOpen(true)}
            >
              开通租户
            </Button>
          </Tooltip>
        </Space>
      </div>

      {/* 运行模式 */}
      <Card
        style={{ marginBottom: 16 }}
        styles={{ body: { padding: '18px 20px' } }}
        loading={!runtime && loading}
      >
        <Row gutter={[20, 16]} align="middle">
          <Col xs={24} lg={9}>
            <Space size={12} align="center">
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: isMulti ? '#e8f2ff' : '#f2f4f7',
                  color: isMulti ? '#1677ff' : '#667085',
                  fontSize: 22,
                }}
              >
                {isMulti ? <DeploymentUnitOutlined /> : <CloudServerOutlined />}
              </div>
              <Space direction="vertical" size={2}>
                <Space size={8}>
                  <Text strong style={{ fontSize: 15 }}>
                    运行模式
                  </Text>
                  <Tag color={isMulti ? 'blue' : 'default'}>
                    {isMulti ? '多租户' : '单租户'}
                  </Tag>
                  {runtime?.restartRequired && (
                    <Badge status="processing" text="待重启生效" />
                  )}
                </Space>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {isMulti
                    ? '一套实例承载多个客户，数据按租户隔离'
                    : '一客户一套部署，所有数据归属默认租户'}
                </Text>
              </Space>
            </Space>
          </Col>
          <Col xs={24} lg={9}>
            <Space direction="vertical" size={4} style={{ fontSize: 12 }}>
              <Text type="secondary">
                环境变量：<Text code>{runtime?.envMode ?? 'single'}</Text>
                {runtime?.pendingMode && (
                  <>
                    {' '}· 平台配置：<Text code>{runtime.pendingMode}</Text>
                  </>
                )}
              </Text>
              <Text type="secondary">
                已运行 {runtime ? Math.max(1, Math.floor(runtime.uptimeSeconds / 60)) : 0} 分钟 ·
                版本 {runtime?.version ?? '—'}
              </Text>
              <Text type="secondary">
                切换模式只改平台配置，重启后端后生效；重启期间约 20-40 秒不可用
              </Text>
            </Space>
          </Col>
          <Col xs={24} lg={6} style={{ textAlign: 'right' }}>
            <Space wrap>
              <Button
                loading={modeSaving}
                onClick={() => handleSwitchMode(isMulti ? 'single' : 'multi')}
              >
                切换到{isMulti ? '单租户' : '多租户'}
              </Button>
              <Button
                type={runtime?.restartRequired ? 'primary' : 'default'}
                icon={<SyncOutlined spin={restarting} />}
                loading={restarting}
                onClick={handleRestart}
              >
                {restarting ? '重启中…' : '重启后端'}
              </Button>
            </Space>
          </Col>
        </Row>

        {runtime?.restartRequired && (
          <Alert
            style={{ marginTop: 14 }}
            type="warning"
            showIcon
            message={`运行模式已改为「${runtime.pendingMode === 'multi' ? '多租户' : '单租户'}」，点击「重启后端」后生效`}
          />
        )}
        {!isMulti && (
          <Alert
            style={{ marginTop: 14 }}
            type="info"
            showIcon
            message="当前为单租户模式，暂不能开通新租户"
            description="切换到多租户并重启后，即可在此开通多个客户、分配席位与管理订阅。"
          />
        )}
      </Card>

      {/* 平台概览 */}
      <Card style={{ marginBottom: 16 }} loading={!overview && loading}>
        <Row gutter={[16, 16]}>
          <Col xs={12} md={6}>
            <Statistic
              title="租户"
              value={overview?.tenants.total ?? 0}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  / 活跃 {overview?.tenants.active ?? 0}
                </Text>
              }
              prefix={<ApartmentOutlined />}
            />
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title="席位用量"
              value={runtime?.seats.used ?? 0}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  / {runtime?.seats.limit ? formatNumber(runtime.seats.limit) : '不限'}
                </Text>
              }
              prefix={<TeamOutlined />}
            />
            {runtime && runtime.seats.limit > 0 && (
              <Progress percent={seatPercent} size="small" showInfo={false} />
            )}
            {(runtime?.seats.platformAccounts ?? 0) > 0 && (
              <Text type="secondary" style={{ fontSize: 11, display: 'block' }}>
                仅统计租户席位，主租户 {runtime?.seats.platformAccounts} 个账号不占席位
              </Text>
            )}
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title="账号总数"
              value={overview?.users.total ?? 0}
              prefix={<TeamOutlined />}
            />
            {overview && (
              <Text type="secondary" style={{ fontSize: 11, display: 'block' }}>
                主租户 {overview.users.platform} · 租户 {overview.users.tenants}
              </Text>
            )}
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title="数据规模"
              value={overview?.data.biRecords ?? 0}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  条 BI 记录
                </Text>
              }
              prefix={<CloudServerOutlined />}
            />
          </Col>
        </Row>
      </Card>

      <Card>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'tenants',
              label: `租户（${rows.length}）`,
              children: (
                <Table
                  rowKey="id"
                  columns={tenantColumns}
                  dataSource={rows}
                  loading={loading}
                  pagination={false}
                  size="middle"
                  expandable={{
                    expandedRowRender: (row: TenantSummary) => (
                      <Space size={24} wrap style={{ paddingLeft: 8 }}>
                        <Text type="secondary">
                          开通时间：{dayjs(row.createdAt).format('YYYY-MM-DD HH:mm')}
                        </Text>
                        <Text type="secondary">
                          数据：{row.subscription ? PLAN_LABEL[row.subscription.plan] ?? row.subscription.plan : '未订阅'}
                        </Text>
                        <Text type="secondary">
                          模块：{row.subscription?.modules?.length ? row.subscription.modules.join('、') : '全部'}
                        </Text>
                      </Space>
                    ),
                  }}
                />
              ),
            },
            {
              key: 'seats',
              label: '席位与套餐',
              children: overview ? (
                <Table
                  rowKey="tenantId"
                  size="middle"
                  pagination={false}
                  dataSource={overview.seats.byTenant}
                  columns={[
                    {
                      title: '租户',
                      key: 'name',
                      render: (_: unknown, row) => (
                        <Space direction="vertical" size={0}>
                          <Text strong>{row.name}</Text>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {row.code}
                          </Text>
                        </Space>
                      ),
                    },
                    {
                      title: '套餐',
                      dataIndex: 'plan',
                      width: 100,
                      render: (v: string) => PLAN_LABEL[v] ?? v,
                    },
                    {
                      title: '席位使用',
                      key: 'seats',
                      render: (_: unknown, row) => {
                        const percent =
                          row.limit > 0 ? Math.min(100, Math.round((row.used / row.limit) * 100)) : 0;
                        return (
                          <Space style={{ width: '100%' }}>
                            <Progress
                              percent={percent}
                              size="small"
                              style={{ width: 220 }}
                              status={row.used > row.limit ? 'exception' : 'normal'}
                              format={() => `${row.used} / ${row.limit || '∞'}`}
                            />
                            {row.limit > 0 && row.used >= row.limit && (
                              <Tag color="red">已满</Tag>
                            )}
                          </Space>
                        );
                      },
                    },
                    {
                      title: '操作',
                      key: 'action',
                      width: 120,
                      render: (_: unknown, row) => (
                        <Button
                          size="small"
                          type="link"
                          onClick={() => {
                            const target = rows.find((r) => r.id === row.tenantId);
                            if (!target) return;
                            setSubTarget(target);
                            subForm.setFieldsValue({
                              plan: target.subscription?.plan,
                              seatsLimit: target.subscription?.seatsLimit,
                              status: target.subscription?.status,
                              expiresAt: target.subscription?.expiresAt
                                ? dayjs(target.subscription.expiresAt)
                                : null,
                            });
                          }}
                        >
                          调整席位
                        </Button>
                      ),
                    },
                  ]}
                />
              ) : (
                <Empty />
              ),
            },
            {
              key: 'expiring',
              label: `到期提醒${
                overview?.expiringSoon?.length ? `（${overview.expiringSoon.length}）` : ''
              }`,
              children: overview?.expiringSoon?.length ? (
                <List
                  dataSource={overview.expiringSoon}
                  renderItem={(item) => (
                    <List.Item
                      actions={[
                        <Button
                          key="detail"
                          size="small"
                          type="link"
                          onClick={() => openDetail(item.id)}
                        >
                          查看
                        </Button>,
                      ]}
                    >
                      <List.Item.Meta
                        avatar={
                          <Tag color={item.expired ? 'red' : 'orange'}>
                            {item.expired ? '已过期' : '即将到期'}
                          </Tag>
                        }
                        title={`${item.name}（${item.code}）`}
                        description={
                          item.expiresAt
                            ? `到期时间：${dayjs(item.expiresAt).format('YYYY-MM-DD')}`
                            : '—'
                        }
                      />
                    </List.Item>
                  )}
                />
              ) : (
                <Empty description="30 天内没有到期的订阅" />
              ),
            },
          ]}
        />
      </Card>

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
        <Form
          form={createForm}
          layout="vertical"
          onFinish={handleCreate}
          initialValues={{ plan: 'trial', seatsLimit: 10 }}
        >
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
          <Form.Item name="seatsLimit" label="席位上限" extra="有效坐席数（不含停用账号）；0 = 不限">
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

      {/* 租户详情 */}
      <Drawer
        title={`租户详情 · ${detail?.name ?? ''}`}
        open={!!detailId}
        onClose={() => setDetailId(null)}
        width={760}
        destroyOnClose
      >
        {detail ? (
          <Space direction="vertical" size={18} style={{ width: '100%' }}>
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="租户名称">{detail.name}</Descriptions.Item>
              <Descriptions.Item label="短码">
                <Space>
                  <Text code>{detail.code}</Text>
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copy(detail.code)}
                  />
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={(TENANT_STATUS[detail.status] ?? { color: 'default' }).color}>
                  {(TENANT_STATUS[detail.status] ?? { label: detail.status }).label}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="开通时间">
                {dayjs(detail.createdAt).format('YYYY-MM-DD HH:mm')}
              </Descriptions.Item>
              <Descriptions.Item label="套餐">
                {detail.subscription ? PLAN_LABEL[detail.subscription.plan] ?? detail.subscription.plan : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="席位">
                {detail.stats.activeUsers} / {detail.subscription?.seatsLimit || '∞'}
              </Descriptions.Item>
              <Descriptions.Item label="到期时间">
                {detail.subscription?.expiresAt
                  ? dayjs(detail.subscription.expiresAt).format('YYYY-MM-DD')
                  : '长期'}
              </Descriptions.Item>
              <Descriptions.Item label="模块">
                {detail.subscription?.modules?.length
                  ? detail.subscription.modules.join('、')
                  : '全部'}
              </Descriptions.Item>
            </Descriptions>

            <Row gutter={[12, 12]}>
              {[
                { label: '账号', value: detail.stats.users, suffix: `启用 ${detail.stats.activeUsers}` },
                { label: 'BI 记录', value: detail.stats.biRecords },
                { label: '业务记录', value: detail.stats.bizRecords },
                { label: '店铺', value: detail.stats.shops },
                { label: '角色', value: detail.stats.roles },
              ].map((item) => (
                <Col key={item.label} xs={12} sm={8} md={4}>
                  <Card size="small" styles={{ body: { padding: 12 } }}>
                    <Statistic
                      title={<span style={{ fontSize: 12 }}>{item.label}</span>}
                      value={item.value}
                      valueStyle={{ fontSize: 18 }}
                    />
                    {item.suffix && (
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        {item.suffix}
                      </Text>
                    )}
                  </Card>
                </Col>
              ))}
            </Row>

            <Space wrap>
              <Button
                onClick={() => {
                  const target = rows.find((r) => r.id === detail.id);
                  if (!target) return;
                  setSubTarget(target);
                  subForm.setFieldsValue({
                    plan: target.subscription?.plan,
                    seatsLimit: target.subscription?.seatsLimit,
                    status: target.subscription?.status,
                    expiresAt: target.subscription?.expiresAt
                      ? dayjs(target.subscription.expiresAt)
                      : null,
                  });
                }}
              >
                调整订阅与席位
              </Button>
              <Button icon={<KeyOutlined />} onClick={() => {
                const target = rows.find((r) => r.id === detail.id);
                if (target) handleResetPassword(target);
              }}>
                重置管理员密码
              </Button>
            </Space>

            <Divider style={{ margin: '4px 0' }} />

            <Space style={{ width: '100%', justifyContent: 'space-between' }}>
              <Text strong>租户账号</Text>
              <Input.Search
                allowClear
                placeholder="搜索用户名 / 邮箱 / 姓名"
                style={{ width: 240 }}
                value={userKeyword}
                onChange={(e) => setUserKeyword(e.target.value)}
                onSearch={(value) => {
                  setUserKeyword(value);
                  void loadDetail(detail.id);
                }}
                loading={detailLoading}
              />
            </Space>
            <Table
              rowKey="id"
              size="small"
              columns={userColumns}
              dataSource={detailUsers}
              loading={detailLoading}
              pagination={{ pageSize: 10, showSizeChanger: false }}
            />
          </Space>
        ) : (
          <Space direction="vertical" style={{ width: '100%' }} align="center">
            <SyncOutlined spin />
            <Text type="secondary">加载中…</Text>
          </Space>
        )}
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
              <Paragraph style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 600 }}>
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
              <TypographyLink onClick={() => copy(`${createdResult.code}`)} style={{ marginLeft: 6 }}>
                复制租户标识
              </TypographyLink>
            </Text>
          </Space>
        )}
      </Modal>
    </div>
  );
}
