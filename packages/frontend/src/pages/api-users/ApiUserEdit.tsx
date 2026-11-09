import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Form,
  Input,
  Modal,
  Result,
  Row,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { CloseOutlined, CopyOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  apiUsersApi,
  type ApiUser,
  type ApiCapabilities,
  type ApiCapability,
  type ApiCapabilityRoute,
} from '../../api';
import { ACTION_LABELS, DATA_SCOPE_LABELS, copyToClipboard } from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

const { Text } = Typography;

const DATA_SCOPE_OPTIONS = Object.entries(DATA_SCOPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));
const METHOD_COLORS: Record<string, string> = {
  GET: 'blue',
  POST: 'green',
  PUT: 'orange',
  PATCH: 'gold',
  DELETE: 'red',
};

interface ScopeRow {
  entity: string;
  label: string;
  actions: string[];
  /** 该实体在平台里实际支持的操作（由后端自动发现，新增操作会自动出现） */
  availableActions: string[];
  scope: string;
  routeCount: number;
  routes: ApiCapabilityRoute[];
  custom?: boolean;
}

/** 用运行时发现的能力清单 + 已保存的授权，构造可编辑表格数据 */
function buildRows(caps: ApiCapabilities, existing: ApiUser['scopes']): ScopeRow[] {
  const rows: ScopeRow[] = caps.capabilities.map((cap) => {
    const saved = existing.find((s) => s.entity === cap.entity);
    return {
      entity: cap.entity,
      label: cap.label,
      actions: saved?.actions ?? [],
      availableActions: cap.actions.length > 0 ? cap.actions : caps.actions,
      scope: saved?.scope ?? 'all',
      routeCount: cap.routeCount,
      routes: cap.routes,
    };
  });
  // 历史上手工添加、或平台已下线的实体也要保留，避免编辑时把授权弄丢
  for (const saved of existing) {
    if (saved.entity === '*' || rows.some((r) => r.entity === saved.entity)) continue;
    rows.push({
      entity: saved.entity,
      label: '自定义实体',
      actions: saved.actions,
      availableActions: caps.actions,
      scope: saved.scope ?? 'all',
      routeCount: 0,
      routes: [],
      custom: true,
    });
  }
  return rows;
}

function routeColumns(): TableColumnsType<ApiCapabilityRoute> {
  return [
    {
      title: '方法',
      dataIndex: 'method',
      width: 90,
      render: (method: string) => (
        <Tag color={METHOD_COLORS[method] ?? 'default'} style={{ margin: 0 }}>
          {method}
        </Tag>
      ),
    },
    {
      title: '路径',
      dataIndex: 'path',
      render: (path: string) => <Text code style={{ fontSize: 12 }}>{path}</Text>,
    },
    {
      title: '说明',
      dataIndex: 'summary',
      render: (summary?: string) => (
        <Text type="secondary" style={{ fontSize: 12 }}>{summary || '-'}</Text>
      ),
    },
  ];
}

/** 只读的能力总览：让管理员确认「全平台接入」到底覆盖了什么 */
function CapabilityOverview({ caps }: { caps: ApiCapabilities }) {
  const columns: TableColumnsType<ApiCapability> = [
    {
      title: '能力模块',
      dataIndex: 'label',
      render: (label: string, record) => (
        <Space size={4} wrap>
          <Text strong>{label}</Text>
          <Tag>{record.entity}</Tag>
        </Space>
      ),
    },
    {
      title: '可用操作',
      dataIndex: 'actions',
      render: (actions: string[]) => (
        <Space size={2} wrap>
          {actions.map((a) => <Tag key={a} bordered={false}>{ACTION_LABELS[a] ?? a}</Tag>)}
        </Space>
      ),
    },
    { title: '入口数', dataIndex: 'routeCount', width: 90 },
  ];
  return (
    <Table<ApiCapability>
      rowKey="entity"
      size="small"
      columns={columns}
      dataSource={caps.capabilities}
      pagination={{ pageSize: 10, size: 'small', showSizeChanger: false }}
      expandable={{
        expandedRowRender: (record) => (
          <Table<ApiCapabilityRoute>
            rowKey={(r) => `${r.method}-${r.path}`}
            size="small"
            columns={routeColumns()}
            dataSource={record.routes}
            pagination={false}
          />
        ),
      }}
    />
  );
}

export default function ApiUserEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const isEdit = !!id;

  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenPrefix, setTokenPrefix] = useState<string>('');
  // 新建默认「全平台接入」：API 客户开箱即可接入全部入口，管理员可随时改为精细授权
  const [fullAccess, setFullAccess] = useState(true);
  const [capabilities, setCapabilities] = useState<ApiCapabilities | null>(null);
  const [scopeRows, setScopeRows] = useState<ScopeRow[]>([]);
  const [customEntity, setCustomEntity] = useState('');
  const [search, setSearch] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [createdName, setCreatedName] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [caps, apiUser] = await Promise.all([
        apiUsersApi.capabilities(),
        id ? apiUsersApi.get(id) : Promise.resolve(null),
      ]);
      setCapabilities(caps);
      const existing = apiUser?.scopes ?? [];
      setScopeRows(buildRows(caps, existing));
      if (apiUser) {
        setTokenPrefix(apiUser.tokenPrefix ?? '');
        form.setFieldsValue({
          name: apiUser.name,
          description: apiUser.description ?? '',
          expiresAt: apiUser.expiresAt ? dayjs(apiUser.expiresAt) : undefined,
        });
        // 只有显式保存过通配授权的老用户才保持「全平台接入」
        setFullAccess(
          existing.some((s) => s.entity === '*' && s.actions.includes('*')),
        );
      }
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  }, [id, form]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (id && location.state) {
      const s = location.state as { createdToken?: string; createdName?: string } | null;
      if (s?.createdToken) {
        setCreatedToken(s.createdToken);
        setCreatedName(s.createdName ?? '');
        navigate(location.pathname, { replace: true, state: null });
      }
    }
  }, [id, location.state, location.pathname, navigate]);

  const updateRowActions = (entity: string, actions: string[]) => {
    setScopeRows((prev) =>
      prev.map((r) => (r.entity === entity ? { ...r, actions } : r)),
    );
  };

  const updateRowScope = (entity: string, scope: string) => {
    setScopeRows((prev) =>
      prev.map((r) => (r.entity === entity ? { ...r, scope } : r)),
    );
  };

  const handleAddEntity = () => {
    const name = customEntity.trim();
    if (!name) return;
    if (scopeRows.some((r) => r.entity === name)) {
      message.warning('该实体已存在');
      return;
    }
    setScopeRows((prev) => [
      ...prev,
      {
        entity: name,
        label: '自定义实体',
        actions: [],
        availableActions: capabilities?.actions ?? [],
        scope: 'all',
        routeCount: 0,
        routes: [],
        custom: true,
      },
    ]);
    setCustomEntity('');
  };

  const handleRemoveEntity = (entity: string) => {
    setScopeRows((prev) => prev.filter((r) => r.entity !== entity));
  };

  const handleCopyToken = async () => {
    if (!createdToken) return;
    const ok = await copyToClipboard(createdToken);
    if (ok) message.success('Token 已复制到剪贴板');
    else message.error('复制失败，请手动复制');
  };

  const handleSave = async () => {
    let values: Record<string, unknown>;
    try {
      values = (await form.validateFields()) as Record<string, unknown>;
    } catch {
      message.warning('请检查表单填写');
      return;
    }
    setSaving(true);
    try {
      const name = values.name as string;
      const description = (values.description as string) || undefined;
      const expiresAt = values.expiresAt
        ? dayjs(values.expiresAt as dayjs.Dayjs).toISOString()
        : null;

      // 通配授权：PermissionGuard 中 entity='*' + action='*' 会匹配所有权限声明，
      // 因此后续新增的实体/接口/操作无需重新配置即自动开放。
      const scopes = fullAccess
        ? [{ entity: '*', actions: ['*'], scope: 'all' }]
        : scopeRows
            .filter((r) => r.actions.length > 0)
            .map((r) => ({
              entity: r.entity,
              actions: r.actions,
              scope: r.scope || 'all',
            }));

      if (id) {
        await apiUsersApi.update(id, {
          name,
          description,
          expiresAt: expiresAt ?? null,
        });
        await apiUsersApi.setScopes(id, scopes);
        message.success('更新成功');
      } else {
        const created = await apiUsersApi.create({
          name,
          description,
          expiresAt: expiresAt ?? undefined,
        });
        await apiUsersApi.setScopes(created.id, scopes);
        message.success('创建成功');
        navigate(`/api-users/${created.id}`, {
          state: { createdToken: created.token, createdName: created.name },
        });
      }
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => navigate(-1);

  const filteredRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return scopeRows;
    return scopeRows.filter((r) =>
      `${r.entity} ${r.label}`.toLowerCase().includes(keyword),
    );
  }, [scopeRows, search]);

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip={isEdit ? '加载 API 用户与平台能力...' : '加载平台能力...'}><span /></Spin>
      </div>
    );
  }

  if (error || !capabilities) {
    return (
      <Result
        status="error"
        title="加载失败"
        subTitle={error ?? '无法获取平台能力清单'}
        extra={<Button type="primary" onClick={load}>重试</Button>}
      />
    );
  }

  const { stats } = capabilities;
  const scopeColumns: TableColumnsType<ScopeRow> = [
    {
      title: '能力模块',
      dataIndex: 'entity',
      key: 'entity',
      width: 230,
      render: (_: string, record: ScopeRow) => (
        <Space direction="vertical" size={0}>
          <Space size={4} wrap>
            <Text strong>{record.label}</Text>
            <Tag>{record.entity}</Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {record.routeCount > 0 ? `${record.routeCount} 个入口` : '自定义实体'}
          </Text>
        </Space>
      ),
    },
    {
      title: '操作权限',
      dataIndex: 'actions',
      key: 'actions',
      render: (_: unknown, record: ScopeRow) => (
        <Checkbox.Group
          options={record.availableActions.map((a) => ({
            label: ACTION_LABELS[a] ?? a,
            value: a,
          }))}
          value={record.actions}
          onChange={(checked) => updateRowActions(record.entity, checked as string[])}
        />
      ),
    },
    {
      title: '数据范围',
      dataIndex: 'scope',
      key: 'scope',
      width: 130,
      render: (_: unknown, record: ScopeRow) => (
        <ServhubSelect
          size="small"
          value={record.scope}
          options={DATA_SCOPE_OPTIONS}
          onChange={(v) => updateRowScope(record.entity, v)}
          disabled={record.actions.length === 0}
          style={{ width: 110 }}
        />
      ),
    },
    {
      title: '',
      key: 'op',
      width: 60,
      render: (_: unknown, record: ScopeRow) =>
        record.custom ? (
          <Button
            type="text"
            size="small"
            danger
            onClick={() => handleRemoveEntity(record.entity)}
          >
            移除
          </Button>
        ) : null,
    },
  ];

  const extraRoutePanels = [
    ...(stats.openRoutes > 0
      ? [{
          key: 'open',
          label: `无需额外授权的接口（${stats.openRoutes} 个，通过身份认证即可调用）`,
          children: (
            <Table<ApiCapabilityRoute>
              rowKey={(r) => `${r.method}-${r.path}`}
              size="small"
              columns={routeColumns()}
              dataSource={capabilities.openRoutes}
              pagination={{ pageSize: 10, size: 'small', showSizeChanger: false }}
            />
          ),
        }]
      : []),
    ...(stats.dynamicRoutes > 0
      ? [{
          key: 'dynamic',
          label: `动态实体接口（${stats.dynamicRoutes} 个，实体名由 URL 参数决定）`,
          children: (
            <>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 8 }}
                message="这类接口的权限实体在运行时由 entityName 参数决定，授予对应实体权限或开启「全平台接入」即可访问。"
              />
              <Table<ApiCapabilityRoute>
                rowKey={(r) => `${r.method}-${r.path}`}
                size="small"
                columns={routeColumns()}
                dataSource={capabilities.dynamicRoutes}
                pagination={{ pageSize: 10, size: 'small', showSizeChanger: false }}
              />
            </>
          ),
        }]
      : []),
  ];

  return (
    <div>
      <Card title={isEdit ? '编辑 API 用户' : '新建 API 用户'} size="small" style={{ marginBottom: 16 }}>
        {!isEdit && (
          <Alert
            type="info"
            showIcon
            message="保存后将生成 Token，仅显示一次，请妥善保存。"
            style={{ marginBottom: 16 }}
          />
        )}
        {isEdit && tokenPrefix && (
          <Alert
            type="info"
            showIcon
            message={`Token 前缀：${tokenPrefix.slice(0, 8)}...（完整 Token 仅在创建/重新生成时显示一次）`}
            style={{ marginBottom: 16 }}
          />
        )}
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="name"
                label="名称"
                rules={[{ required: true, message: '请输入名称' }]}
              >
                <Input placeholder="如 数据同步集成" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="expiresAt" label="过期时间">
                <DatePicker
                  showTime
                  style={{ width: '100%' }}
                  placeholder="选择过期时间（留空表示永久）"
                />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="description" label="描述">
                <Input.TextArea rows={2} placeholder="用途说明" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Card>

      <Card title="接入能力" size="small" style={{ marginBottom: 16 }}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`平台能力清单由后端运行时自动发现：${stats.controllers} 个控制器 / ${stats.routes} 个接口 / ${stats.entities} 个能力模块 / ${stats.actions} 类操作`}
          description="后续新增功能上线后会自动出现在这份清单里，无需手工维护；开启「全平台接入」时更是无需重新配置即自动开放。"
        />

        <div
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            border: '1px solid #f0f0f0',
            borderRadius: 8,
          }}
        >
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Space size={10} wrap>
              <Switch checked={fullAccess} onChange={setFullAccess} />
              <Text strong>全平台接入</Text>
              <Tag color={fullAccess ? 'green' : 'default'}>
                {fullAccess ? '全部入口已开放' : '按能力模块精细授权'}
              </Tag>
            </Space>
            <Text type="secondary" style={{ fontSize: 12 }}>
              开启后该 Token 以通配授权（* / *）覆盖全平台所有接口，包括后续新增的接口、实体与操作；关闭后可逐个能力模块勾选操作权限与数据范围。
            </Text>
          </Space>
        </div>

        {fullAccess ? (
          <>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="该 Token 将拥有全平台全部接口的读写权限"
              description="请仅下发给可信的集成方，并妥善保管；如需最小权限，请关闭上方开关改为精细授权。"
            />
            <Collapse
              items={[{
                key: 'overview',
                label: `查看自动发现的能力清单（${stats.entities} 个模块 / ${stats.routes} 个接口）`,
                children: <CapabilityOverview caps={capabilities} />,
              }]}
            />
          </>
        ) : (
          <>
            <Space wrap style={{ marginBottom: 12 }}>
              <Input.Search
                allowClear
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索能力模块 / 实体名"
                style={{ width: 240 }}
              />
              <Button
                onClick={() =>
                  setScopeRows((prev) =>
                    prev.map((r) => ({ ...r, actions: [...r.availableActions] })),
                  )
                }
              >
                全部授权
              </Button>
              <Button
                onClick={() =>
                  setScopeRows((prev) => prev.map((r) => ({ ...r, actions: [] })))
                }
              >
                清空授权
              </Button>
              <Text type="secondary" style={{ fontSize: 12 }}>
                已授权 {scopeRows.filter((r) => r.actions.length > 0).length} / {scopeRows.length} 个模块
              </Text>
            </Space>
            <Table<ScopeRow>
              rowKey="entity"
              columns={scopeColumns}
              dataSource={filteredRows}
              pagination={false}
              size="small"
              scroll={{ y: 420 }}
              expandable={{
                expandedRowRender: (record) =>
                  record.routes.length > 0 ? (
                    <Table<ApiCapabilityRoute>
                      rowKey={(r) => `${r.method}-${r.path}`}
                      size="small"
                      columns={routeColumns()}
                      dataSource={record.routes}
                      pagination={false}
                    />
                  ) : (
                    <Text type="secondary">自定义实体，无固定入口</Text>
                  ),
              }}
            />
            <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
              <Input
                value={customEntity}
                onChange={(e) => setCustomEntity(e.target.value)}
                placeholder="自定义实体名（如 Order）"
                style={{ width: 240 }}
                onPressEnter={handleAddEntity}
              />
              <Button icon={<PlusOutlined />} onClick={handleAddEntity}>
                添加实体
              </Button>
            </div>
          </>
        )}

        {extraRoutePanels.length > 0 && (
          <Collapse ghost items={extraRoutePanels} style={{ marginTop: 8 }} />
        )}

        <Alert
          type="success"
          showIcon
          style={{ marginTop: 12 }}
          message="调用方式"
          description={`在请求头携带 X-API-Token: <Token>，即可访问 ${capabilities.globalPrefix}/ 下已授权的接口。权限与数据范围按此处的配置实时生效。`}
        />
      </Card>

      <div style={{ textAlign: 'right', marginTop: 16 }}>
        <Space>
          <Button icon={<CloseOutlined />} onClick={handleCancel}>
            取消
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={handleSave}
          >
            保存
          </Button>
        </Space>
      </div>

      <Modal
        title="API Token 已生成"
        open={!!createdToken}
        closable={false}
        maskClosable={false}
        footer={[
          <Button key="copy" icon={<CopyOutlined />} onClick={handleCopyToken}>
            复制 Token
          </Button>,
          <Button key="close" type="primary" onClick={() => setCreatedToken(null)}>
            我已保存
          </Button>,
        ]}
      >
        <Alert
          type="warning"
          showIcon
          message="该 Token 仅显示一次"
          description="请立即复制并妥善保存，关闭后将无法再次查看。"
          style={{ marginBottom: 12 }}
        />
        <Text type="secondary">API 用户：{createdName}</Text>
        <Input.TextArea
          value={createdToken ?? ''}
          readOnly
          autoSize={{ minRows: 3 }}
          style={{ marginTop: 8, fontFamily: 'monospace', fontSize: 12 }}
        />
      </Modal>
    </div>
  );
}
