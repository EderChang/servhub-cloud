import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  Result,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { CloseOutlined, SaveOutlined } from '@ant-design/icons';
import {
  entitiesApi,
  rolesApi,
  settingsApi,
  type RoleWithPermissions,
} from '../../api';
import { ACTION_LABELS, DATA_SCOPE_LABELS } from '../../utils';
import {
  buildPermissionResources,
  PERMISSION_ACTIONS,
  SYSTEM_PERMISSION_RESOURCES,
  type PermissionAction,
  type PermissionResource,
} from '../../permissions/catalog';

const { Text } = Typography;

const ACTIONS = PERMISSION_ACTIONS;

const DATA_SCOPE_OPTIONS = Object.entries(DATA_SCOPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

interface RowState {
  actions: Record<string, boolean>;
  scope: string;
}
type MatrixState = Record<string, RowState>;

function emptyMatrix(resources: PermissionResource[]): MatrixState {
  const m: MatrixState = {};
  for (const resource of resources) {
    const actions: Record<string, boolean> = {};
    for (const a of ACTIONS) actions[a] = false;
    // scope 留空：保存时和显示时都 fallback 到顶部「默认数据范围」(dataScope)
    m[resource.key] = { actions, scope: '' };
  }
  return m;
}

export default function RoleEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSystem, setIsSystem] = useState(false);
  const [resources, setResources] = useState<PermissionResource[]>(
    SYSTEM_PERMISSION_RESOURCES,
  );
  const [matrix, setMatrix] = useState<MatrixState>(() =>
    emptyMatrix(SYSTEM_PERMISSION_RESOURCES),
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entityResult, navigationResult] = await Promise.allSettled([
        entitiesApi.list({ page: 1, pageSize: 200 }),
        settingsApi.getNavigation(),
      ]);
      const nextResources = buildPermissionResources(
        entityResult.status === 'fulfilled' ? entityResult.value.items : [],
        navigationResult.status === 'fulfilled' ? navigationResult.value.iframePages : [],
      );
      setResources(nextResources);

      if (id) {
        const role: RoleWithPermissions = await rolesApi.get(id);
        setIsSystem(role.isSystem);
        form.setFieldsValue({
          name: role.name,
          label: role.label,
          description: role.description ?? '',
          dataScope: role.dataScope,
        });
        const missingResources: PermissionResource[] = [];
        const knownResources = new Set(nextResources.map((item) => item.key));
        for (const permission of role.permissions ?? []) {
          if (knownResources.has(permission.entity)) continue;
          knownResources.add(permission.entity);
          missingResources.push({
            key: permission.entity,
            label: permission.entity,
            group: '历史权限',
            description: '该权限来自现有角色配置，保留后可继续使用',
            actions: [...ACTIONS],
            usesDataScope: true,
          });
        }
        const completeResources = [...nextResources, ...missingResources];
        if (missingResources.length > 0) setResources(completeResources);
        const m = emptyMatrix(completeResources);
        // 统一记录每个 entity 的 scope（若有多个权限则取最宽范围，与后端 rank 逻辑一致）
        const entityScopeMap = new Map<string, string>();
        for (const p of role.permissions ?? []) {
          if (!m[p.entity]) continue;
          if (ACTIONS.includes(p.action as PermissionAction)) {
            m[p.entity].actions[p.action] = true;
          }
          if (p.scope) {
            const rank = (s: string) => (s === 'all' ? 2 : s === 'team' ? 1 : 0);
            const prev = entityScopeMap.get(p.entity);
            if (!prev || rank(p.scope) > rank(prev)) {
              entityScopeMap.set(p.entity, p.scope);
            }
          }
        }
        // 写回 scope；只有数据库中明确有 scope 的才写入，否则留空跟随默认 dataScope
        for (const [entity, scope] of entityScopeMap.entries()) {
          if (m[entity]) m[entity].scope = scope;
        }
        setMatrix(m);
      } else {
        form.setFieldsValue({ dataScope: 'all' });
        setMatrix(emptyMatrix(nextResources));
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

  const toggleAction = (entity: string, action: string, checked: boolean) => {
    setMatrix((prev) => ({
      ...prev,
      [entity]: {
        ...prev[entity],
        actions: { ...prev[entity].actions, [action]: checked },
      },
    }));
  };

  const setRowScope = (entity: string, scope: string) => {
    setMatrix((prev) => ({
      ...prev,
      [entity]: { ...prev[entity], scope },
    }));
  };

  const selectAll = () => {
    setMatrix((prev) => {
      const next: MatrixState = {};
      for (const resource of resources) {
        const actions: Record<string, boolean> = {};
        for (const a of ACTIONS) actions[a] = resource.actions.includes(a);
        // 保留已有的 scope 设定；未设置的保持空，跟随默认 dataScope
        next[resource.key] = {
          actions,
          scope: prev[resource.key]?.scope ?? '',
        };
      }
      return next;
    });
  };

  const invertAll = () => {
    setMatrix((prev) => {
      const next: MatrixState = {};
      for (const resource of resources) {
        const actions: Record<string, boolean> = {};
        for (const a of ACTIONS) {
          actions[a] = resource.actions.includes(a)
            ? !prev[resource.key]?.actions[a]
            : false;
        }
        next[resource.key] = {
          actions,
          scope: prev[resource.key]?.scope ?? '',
        };
      }
      return next;
    });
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
      const dataScope = ((values.dataScope as string) || 'all') as 'self' | 'team' | 'all';
      let roleId = id;
      if (id) {
        await rolesApi.update(id, {
          label: values.label as string,
          description: values.description as string,
          dataScope,
        });
      } else {
        const created = await rolesApi.create({
          name: values.name as string,
          label: values.label as string,
          description: values.description as string,
          dataScope,
        });
        roleId = created.id;
      }
      const perms: Array<{ entity: string; action: string; scope: string }> = [];
      for (const resource of resources) {
        const row = matrix[resource.key];
        if (!row) continue;
        for (const a of resource.actions) {
          if (row.actions[a]) {
            perms.push({
              entity: resource.key,
              action: a,
              scope: row.scope || dataScope,
            });
          }
        }
      }
      if (roleId) {
        await rolesApi.setPermissions(roleId, perms);
      }
      message.success(isEdit ? '更新成功' : '创建成功');
      navigate('/roles');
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
        <Spin size="large" tip={isEdit ? '加载角色...' : '加载表单...'} />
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

  const matrixRows = resources;

  const matrixColumns: TableColumnsType<PermissionResource> = [
    {
      title: '功能模块',
      key: 'resource',
      width: 260,
      fixed: 'left',
      render: (_: unknown, resource) => (
        <div>
          <Space size={6} wrap>
            <Text strong>{resource.label}</Text>
            <Tag>{resource.group}</Tag>
          </Space>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {resource.description}
            </Text>
          </div>
        </div>
      ),
    },
    ...ACTIONS.map((a) => ({
      title: ACTION_LABELS[a],
      key: a,
      width: 80,
      align: 'center' as const,
      render: (_: unknown, resource: PermissionResource) =>
        resource.actions.includes(a) ? (
          <Checkbox
            checked={matrix[resource.key]?.actions[a] ?? false}
            onChange={(e) => toggleAction(resource.key, a, e.target.checked)}
          />
        ) : (
          <Text type="secondary">-</Text>
        ),
    })),
    {
      title: '数据范围',
      key: 'scope',
      width: 130,
      render: (_: unknown, resource: PermissionResource) => {
        const row = matrix[resource.key];
        const hasAction = row
          ? resource.actions.some((a) => row.actions[a])
          : false;
        const currentDefault = (form.getFieldValue('dataScope') as string) || 'all';
        // 未显式设置 scope 的行，显示当前默认 dataScope，视觉上让用户看到「跟随默认」的效果
        const displayValue = row?.scope || currentDefault;
        return (
          <Select
            size="small"
            value={displayValue}
            onChange={(v) => setRowScope(resource.key, v)}
            options={DATA_SCOPE_OPTIONS}
            disabled={!hasAction || !resource.usesDataScope}
            style={{ width: 110 }}
          />
        );
      },
    },
  ];

  return (
    <div>
      <Card title={isEdit ? '编辑角色' : '新建角色'} size="small" style={{ marginBottom: 16 }}>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item
                name="name"
                label="标识 (name)"
                rules={isEdit ? [] : [{ required: true, message: '请输入标识' }]}
                extra={isSystem ? '系统预置角色，标识不可修改' : '唯一标识，创建后不可修改'}
              >
                <Input placeholder="如 admin" disabled={isEdit} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                name="label"
                label="标签"
                rules={[{ required: true, message: '请输入标签' }]}
              >
                <Input placeholder="如 管理员" />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="dataScope" label="默认数据范围" rules={[{ required: true }]}>
                <Select options={DATA_SCOPE_OPTIONS} placeholder="选择数据范围" />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="description" label="描述">
                <Input.TextArea rows={2} placeholder="角色描述" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Card>

      <Card
        title="权限矩阵"
        size="small"
        extra={
          <Space>
            <Button size="small" onClick={selectAll}>
              全选
            </Button>
            <Button size="small" onClick={invertAll}>
              反选
            </Button>
          </Space>
        }
      >
        <div style={{ marginBottom: 12 }}>
          <Text type="secondary">
            功能、业务实体及嵌入网页会自动加入此处。嵌入网页勾选“查看”后，该角色才能看到并访问对应页面。
          </Text>
        </div>
        <Table<PermissionResource>
          rowKey="key"
          columns={matrixColumns}
          dataSource={matrixRows}
          pagination={false}
          size="small"
          scroll={{ x: 1020 }}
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
    </div>
  );
}
