// 角色权限编辑：分组折叠矩阵 + 搜索 + 行级快捷预设 + 自动发现权限合并
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  Form,
  Input,
  Result,
  Row,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { CloseOutlined, SaveOutlined, SearchOutlined } from '@ant-design/icons';
import {
  entitiesApi,
  rolesApi,
  settingsApi,
  type RoleWithPermissions,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import { ACTION_LABELS, DATA_SCOPE_LABELS } from '../../utils';
import {
  buildPermissionResources,
  PERMISSION_ACTIONS,
  SYSTEM_PERMISSION_RESOURCES,
  type PermissionAction,
  type PermissionResource,
} from '../../permissions/catalog';
import ServhubSelect from '../../components/ServhubSelect';
import HelpTip from '../../components/HelpTip';

const { Text } = Typography;

const ACTIONS = PERMISSION_ACTIONS;

/**
 * 这些权限项的管理端接口要求最低数据范围（后端守卫强制）：
 * 范围不足时即使勾选保存成功，员工侧也会全部 403（「分配了但不生效」）。
 * 保存时做硬校验，把问题拦在配置阶段。
 */
const ELEVATED_SCOPE_REQUIREMENTS: Record<string, 'team' | 'all'> = {
  HrmsManagement: 'team',
};

const SCOPE_RANK = (scope: string | null | undefined) =>
  scope === 'all' ? 2 : scope === 'team' ? 1 : 0;

const DATA_SCOPE_OPTIONS = [
  { value: '', label: '不设默认（按权限项）' },
  ...Object.entries(DATA_SCOPE_LABELS).map(([value, label]) => ({ value, label })),
];

interface RowState {
  actions: Record<string, boolean>;
  scopes: Record<string, string>;
}
type MatrixState = Record<string, RowState>;

function emptyMatrix(resources: PermissionResource[]): MatrixState {
  const m: MatrixState = {};
  for (const resource of resources) {
    const actions: Record<string, boolean> = {};
    const scopes: Record<string, string> = {};
    for (const a of ACTIONS) {
      actions[a] = false;
      scopes[a] = '';
    }
    m[resource.key] = { actions, scopes };
  }
  return m;
}

/** 行级快捷预设 */
function presetActions(resource: PermissionResource, preset: 'read' | 'common' | 'all'): Record<string, boolean> {
  const actions: Record<string, boolean> = {};
  for (const a of ACTIONS) actions[a] = false;
  if (preset === 'read') actions.read = true;
  if (preset === 'common') {
    ['read', 'create', 'update'].forEach((a) => {
      if (resource.actions.includes(a as PermissionAction)) actions[a] = true;
    });
  }
  if (preset === 'all') {
    for (const a of resource.actions) actions[a] = true;
  }
  return actions;
}

export default function RoleEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [form] = Form.useForm();
  const defaultDataScope = Form.useWatch('dataScope', form) as string | undefined;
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
  const [search, setSearch] = useState('');
  const [autoDiscovered, setAutoDiscovered] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entityResult, navigationResult, catalogResult] = await Promise.allSettled([
        entitiesApi.list({ page: 1, pageSize: 200 }),
        settingsApi.getNavigation(),
        rolesApi.permissionCatalog(),
      ]);
      const scanned =
        catalogResult.status === 'fulfilled' ? catalogResult.value : [];
      const nextResources = buildPermissionResources(
        entityResult.status === 'fulfilled' ? entityResult.value.items : [],
        navigationResult.status === 'fulfilled' ? navigationResult.value.iframePages : [],
        scanned,
      );
      setResources(nextResources);
      setAutoDiscovered(
        nextResources.filter((r) => r.group === '自动发现').length,
      );

      if (id) {
        const role: RoleWithPermissions = await rolesApi.get(id);
        setIsSystem(role.isSystem);
        form.setFieldsValue({
          name: role.name,
          label: role.label,
          description: role.description ?? '',
          dataScope: role.dataScope ?? '',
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
        for (const p of role.permissions ?? []) {
          if (!m[p.entity]) continue;
          if (ACTIONS.includes(p.action as PermissionAction)) {
            m[p.entity].actions[p.action] = true;
            m[p.entity].scopes[p.action] = p.scope ?? '';
          }
        }
        setMatrix(m);
      } else {
        form.setFieldsValue({ dataScope: '' });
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
    void load();
  }, [load]);

  const toggleAction = (entity: string, action: string, checked: boolean) => {
    setMatrix((prev) => {
      const current = { ...prev[entity].actions, [action]: checked };
      // 在线接待的接待、快捷回复都建立在其会话接口之上，没有查看权限时员工侧会全部 403。
      // 勾选任一业务动作时自动补上查看；取消查看时同步清掉其余动作，避免「勾了但不生效」。
      if (entity === 'LiveChat') {
        if (checked && action !== 'read') current.read = true;
        if (!checked && action === 'read') {
          ['create', 'update', 'delete'].forEach((a) => {
            current[a] = false;
          });
        }
      }
      return { ...prev, [entity]: { ...prev[entity], actions: current } };
    });
  };

  const setPermissionScope = (
    entity: string,
    action: PermissionAction,
    scope: string,
  ) => {
    setMatrix((prev) => ({
      ...prev,
      [entity]: {
        ...prev[entity],
        scopes: { ...prev[entity].scopes, [action]: scope },
      },
    }));
  };

  const applyRowPreset = (resource: PermissionResource, preset: 'read' | 'common' | 'all' | 'none') => {
    setMatrix((prev) => ({
      ...prev,
      [resource.key]: {
        ...prev[resource.key],
        actions: preset === 'none' ? emptyMatrix([resource])[resource.key].actions : presetActions(resource, preset),
      },
    }));
  };

  const applyGroupPreset = (
    groupResources: PermissionResource[],
    preset: 'all' | 'none' | 'read',
  ) => {
    setMatrix((prev) => {
      const next = { ...prev };
      for (const resource of groupResources) {
        next[resource.key] = {
          ...next[resource.key],
          actions:
            preset === 'none'
              ? emptyMatrix([resource])[resource.key].actions
              : presetActions(resource, preset),
        };
      }
      return next;
    });
  };

  // 搜索过滤（按名称/分组/描述，不区分大小写）
  const filteredResources = useMemo(() => {
    const kw = search.trim().toLowerCase();
    if (!kw) return resources;
    return resources.filter(
      (r) =>
        r.key.toLowerCase().includes(kw) ||
        r.label.toLowerCase().includes(kw) ||
        r.group.toLowerCase().includes(kw) ||
        (r.description ?? '').toLowerCase().includes(kw),
    );
  }, [resources, search]);

  // 按分组聚合（保持目录顺序）
  const grouped = useMemo(() => {
    const map = new Map<string, PermissionResource[]>();
    for (const r of filteredResources) {
      if (!map.has(r.group)) map.set(r.group, []);
      map.get(r.group)!.push(r);
    }
    return Array.from(map.entries());
  }, [filteredResources]);

  const checkedCount = useMemo(
    () =>
      Object.values(matrix).reduce(
        (sum, row) => sum + Object.values(row.actions).filter(Boolean).length,
        0,
      ),
    [matrix],
  );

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
      const dataScopeValue = (values.dataScope as string | undefined) || '';
      const dataScope = dataScopeValue
        ? (dataScopeValue as 'self' | 'team' | 'all')
        : null;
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
      const perms: Array<{ entity: string; action: string; scope?: string }> = [];
      for (const resource of resources) {
        const row = matrix[resource.key];
        if (!row) continue;
        for (const a of resource.actions) {
          if (row.actions[a]) {
            const permissionScope = row.scopes[a] || '';
            perms.push({
              entity: resource.key,
              action: a,
              // 操作级范围优先；没有设置时由后端继承角色默认范围。
              ...(permissionScope ? { scope: permissionScope } : {}),
            });
          }
        }
      }
      // 范围硬校验：需要 团队/全部 的权限项，逐动作检查「权限项范围 或 角色默认范围」是否达标。
      const insufficient: string[] = [];
      const defaultRank = SCOPE_RANK(dataScope);
      for (const resource of resources) {
        const required = ELEVATED_SCOPE_REQUIREMENTS[resource.key];
        if (!required) continue;
        const row = matrix[resource.key];
        if (!row) continue;
        const needed = required === 'all' ? 2 : 1;
        const badActions = resource.actions.filter(
          (a) =>
            row.actions[a] &&
            Math.max(SCOPE_RANK(row.scopes[a] || null), defaultRank) < needed,
        );
        if (badActions.length > 0) {
          insufficient.push(
            `${resource.label}（${badActions
              .map((a) => resource.actionLabels?.[a] ?? ACTION_LABELS[a] ?? a)
              .join('/')}）`,
          );
        }
      }
      if (insufficient.length > 0) {
        message.error(
          `以下权限的数据范围不足，保存后将无法使用：${insufficient.join(
            '、',
          )}。请在对应权限项的「数据范围」或角色「默认数据范围」中选择「团队」或「全部」。`,
        );
        setSaving(false);
        return;
      }
      if (roleId) {
        await rolesApi.setPermissions(roleId, perms);
      }
      // 角色可能刚好是当前账号所属角色，立即同步前端菜单和按钮权限。
      await useAuthStore.getState().refreshPermissions();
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
        <Spin size="large" tip={isEdit ? '加载角色...' : '加载表单...'}>
          <span />
        </Spin>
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

  const scopeColumn = (resource: PermissionResource) => {
    const row = matrix[resource.key];
    const selectedActions = row
      ? resource.actions.filter((action) => row.actions[action])
      : [];
    if (!resource.usesDataScope) {
      return <Text type="secondary">不适用</Text>;
    }
    if (selectedActions.length === 0) {
      return <Text type="secondary">-</Text>;
    }
    const inheritLabel = defaultDataScope
      ? `跟随默认（${DATA_SCOPE_LABELS[defaultDataScope] ?? defaultDataScope}）`
      : '未设置（按仅本人处理）';
    const permissionScopeOptions = [
      { value: '', label: inheritLabel },
      ...Object.entries(DATA_SCOPE_LABELS).map(([value, label]) => ({
        value,
        label,
      })),
    ];
    // 需要提升范围的功能项：任一勾选动作的范围不足时给出行内预警，
    // 让管理员在配置阶段就看到问题，而不是等员工使用时全部 403。
    const requiredScope = ELEVATED_SCOPE_REQUIREMENTS[resource.key];
    const scopeShortfall =
      requiredScope &&
      selectedActions.some(
        (action) =>
          Math.max(
            SCOPE_RANK(row.scopes[action] || null),
            SCOPE_RANK(defaultDataScope || null),
          ) < (requiredScope === 'all' ? 2 : 1),
      );
    return (
      <Space direction="vertical" size={4} style={{ width: '100%' }}>
        {scopeShortfall && (
          <Text type="warning" style={{ fontSize: 12 }}>
            数据范围需为「{requiredScope === 'all' ? '全部' : '团队'}」或更高，否则该权限无法生效
          </Text>
        )}
        {selectedActions.map((action) => (
          <Space key={action} size={6}>
            <Text type="secondary" style={{ width: 44, fontSize: 12 }}>
              {ACTION_LABELS[action]}
            </Text>
            <ServhubSelect
              size="small"
              value={row.scopes[action] || ''}
              onChange={(scope) => setPermissionScope(resource.key, action, scope)}
              options={permissionScopeOptions}
              style={{ width: 170 }}
            />
          </Space>
        ))}
      </Space>
    );
  };

  const renderResourceRow = (resource: PermissionResource) => (
    <div
      key={resource.key}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '10px 4px',
        borderBottom: '1px solid var(--servhub-divider, #f2f2f2)',
      }}
    >
      {/* 功能名 + 快捷预设 */}
      <div style={{ width: 250, flexShrink: 0 }}>
        <div>
          <Text strong>{resource.label}</Text>
        </div>
        <div style={{ marginTop: 2 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {resource.description}
          </Text>
        </div>
        <Space size={0} style={{ marginTop: 4, display: 'flex' }}>
          <Button size="small" type="link" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => applyRowPreset(resource, 'read')}>
            只读
          </Button>
          <Button size="small" type="link" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => applyRowPreset(resource, 'common')}>
            常用
          </Button>
          <Button size="small" type="link" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => applyRowPreset(resource, 'all')}>
            全部
          </Button>
          <Button size="small" type="link" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => applyRowPreset(resource, 'none')}>
            清空
          </Button>
        </Space>
      </div>

      {/* 动作勾选 */}
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', flex: 1, paddingTop: 2 }}>
        {resource.actions.map((a) => {
          const label = resource.actionLabels?.[a] ?? ACTION_LABELS[a];
          const hint = resource.actionHints?.[a];
          const box = (
            <Checkbox
              key={a}
              checked={matrix[resource.key]?.actions[a] ?? false}
              onChange={(e) => toggleAction(resource.key, a, e.target.checked)}
            >
              <span style={{ fontSize: 13 }}>{label}</span>
            </Checkbox>
          );
          return hint ? (
            <Tooltip key={a} title={hint} placement="top">
              {box}
            </Tooltip>
          ) : (
            box
          );
        })}
      </div>

      {/* 数据范围 */}
      <div style={{ width: 240, flexShrink: 0 }}>{scopeColumn(resource)}</div>
    </div>
  );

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
              <Form.Item
                name="dataScope"
                label="默认数据范围"
                extra="可留空；留空后每个权限项单独设置，未设置项按最小权限处理"
              >
                <ServhubSelect options={DATA_SCOPE_OPTIONS} placeholder="按权限项自定义" />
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
        title={
          <Space size={12} wrap>
            <span>功能权限（{checkedCount} 项已勾选）</span>
            <HelpTip title="每行可用「只读 / 常用 / 全部 / 清空」一键设置，分组标题旁可整组套用。功能、业务实体、嵌入网页以及后端新上线的权限（自动发现）都会出现在这里。" />
            {autoDiscovered > 0 && (
              <Tag color="cyan" bordered={false}>
                自动发现 {autoDiscovered} 项
              </Tag>
            )}
          </Space>
        }
        size="small"
        extra={
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: '#bbb' }} />}
            placeholder="搜索功能 / 分组"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 220 }}
          />
        }
      >
        {grouped.length === 0 ? (
          <Text type="secondary">没有匹配「{search}」的权限项</Text>
        ) : (
          <Collapse
            defaultActiveKey={grouped.slice(0, 2).map(([group]) => group)}
            items={grouped.map(([group, items]) => ({
              key: group,
              label: (
                <Space size={10} wrap>
                  <Text strong>{group}</Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {items.length} 项
                  </Text>
                  <Space size={0} onClick={(e) => e.stopPropagation()}>
                    <Button size="small" type="link" style={{ fontSize: 12 }} onClick={() => applyGroupPreset(items, 'read')}>
                      全组只读
                    </Button>
                    <Button size="small" type="link" style={{ fontSize: 12 }} onClick={() => applyGroupPreset(items, 'all')}>
                      全组勾选
                    </Button>
                    <Button size="small" type="link" style={{ fontSize: 12 }} onClick={() => applyGroupPreset(items, 'none')}>
                      全组清空
                    </Button>
                  </Space>
                </Space>
              ),
              children: <div>{items.map(renderResourceRow)}</div>,
            }))}
          />
        )}
      </Card>

      <div style={{ textAlign: 'right', marginTop: 16 }}>
        <Space>
          <Button icon={<CloseOutlined />} onClick={handleCancel}>
            取消
          </Button>
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
            保存
          </Button>
        </Space>
      </div>
    </div>
  );
}
