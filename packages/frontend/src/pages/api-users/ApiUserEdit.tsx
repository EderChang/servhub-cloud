import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Form,
  Input,
  Modal,
  Result,
  Row,
  Space,
  Spin,
  Table,
  Typography,
  message, } from 'antd';
import type { TableColumnsType } from 'antd';
import { CloseOutlined, CopyOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { apiUsersApi, type ApiUser } from '../../api';
import { ACTION_LABELS, DATA_SCOPE_LABELS, copyToClipboard } from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

const { Text } = Typography;

const DEFAULT_ENTITIES = [
  '*',
  'Ticket',
  'Customer',
  'KnowledgeBase',
  'User',
  'Role',
  'Team',
  'Workflow',
  'ApiUser',
  'Activity',
  'Attachment',
];
const ACTIONS = ['create', 'read', 'update', 'delete', 'export', 'assign', 'share'] as const;

const DATA_SCOPE_OPTIONS = Object.entries(DATA_SCOPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));
const ACTION_OPTIONS = ACTIONS.map((a) => ({ label: ACTION_LABELS[a], value: a }));

interface ScopeRow {
  entity: string;
  actions: string[];
  scope: string;
}

function defaultScopeRows(): ScopeRow[] {
  return DEFAULT_ENTITIES.map((e) => ({ entity: e, actions: [], scope: 'all' }));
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
  const [scopeRows, setScopeRows] = useState<ScopeRow[]>(() => defaultScopeRows());
  const [customEntity, setCustomEntity] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [createdName, setCreatedName] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (id) {
        const apiUser: ApiUser = await apiUsersApi.get(id);
        setTokenPrefix(apiUser.tokenPrefix ?? '');
        form.setFieldsValue({
          name: apiUser.name,
          description: apiUser.description ?? '',
          expiresAt: apiUser.expiresAt ? dayjs(apiUser.expiresAt) : undefined,
        });
        const existing = apiUser.scopes ?? [];
        const used = new Set<string>();
        const rows: ScopeRow[] = existing.map((s) => {
          used.add(s.entity);
          return {
            entity: s.entity,
            actions: [...(s.actions ?? [])],
            scope: s.scope || 'all',
          };
        });
        for (const e of DEFAULT_ENTITIES) {
          if (!used.has(e)) rows.push({ entity: e, actions: [], scope: 'all' });
        }
        setScopeRows(rows);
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
    setScopeRows((prev) => [...prev, { entity: name, actions: [], scope: 'all' }]);
    setCustomEntity('');
  };

  const handleRemoveEntity = (entity: string) => {
    if (DEFAULT_ENTITIES.includes(entity)) {
      message.warning('默认实体不可删除');
      return;
    }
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

      const scopes = scopeRows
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

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip={isEdit ? '加载 API 用户...' : '加载表单...'}><span /></Spin>
      </div>
    );
  }

  if (error) {
    return (
      <Result
        status="error"
        title="加载失败"
        subTitle={error}
        extra={
          <Button type="primary" onClick={load}>
            重试
          </Button>
        }
      />
    );
  }

  const scopeColumns: TableColumnsType<ScopeRow> = [
    {
      title: '实体',
      dataIndex: 'entity',
      key: 'entity',
      width: 160,
      render: (val: string) => (
        <Space>
          <Text strong>{val}</Text>
          {val === '*' && <Text type="secondary">(全部)</Text>}
        </Space>
      ),
    },
    {
      title: '操作权限',
      dataIndex: 'actions',
      key: 'actions',
      render: (_: unknown, record: ScopeRow) => (
        <Checkbox.Group
          options={ACTION_OPTIONS}
          value={record.actions}
          onChange={(checked) => updateRowActions(record.entity, checked as string[])}
        />
      ),
    },
    {
      title: '数据范围',
      dataIndex: 'scope',
      key: 'scope',
      width: 140,
      render: (_: unknown, record: ScopeRow) => (
        <ServhubSelect
          size="small"
          value={record.scope}
          options={DATA_SCOPE_OPTIONS}
          onChange={(v) => updateRowScope(record.entity, v)}
          disabled={record.actions.length === 0}
          style={{ width: 120 }}
        />
      ),
    },
    {
      title: '',
      key: 'op',
      width: 60,
      render: (_: unknown, record: ScopeRow) =>
        DEFAULT_ENTITIES.includes(record.entity) ? null : (
          <Button
            type="text"
            size="small"
            danger
            onClick={() => handleRemoveEntity(record.entity)}
          >
            移除
          </Button>
        ),
    },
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

      <Card title="权限范围" size="small" style={{ marginBottom: 16 }}>
        <Table<ScopeRow>
          rowKey="entity"
          columns={scopeColumns}
          dataSource={scopeRows}
          pagination={false}
          size="small"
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
