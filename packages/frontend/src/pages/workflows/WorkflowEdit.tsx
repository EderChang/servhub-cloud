import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  InputNumber,
  Result,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  message,
} from 'antd';
import type { FormInstance } from 'antd';
import {
  CloseOutlined,
  DeleteOutlined,
  PlusOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import {
  entitiesApi,
  workflowsApi,
  type EntityDef,
  type Workflow,
} from '../../api';
import {
  OPERATOR_LABELS,
  WORKFLOW_ACTION_LABELS,
  WORKFLOW_TRIGGER_LABELS,
} from '../../utils';

const TRIGGER_OPTIONS = Object.entries(WORKFLOW_TRIGGER_LABELS).map(
  ([value, label]) => ({ value, label }),
);
const ACTION_OPTIONS = Object.entries(WORKFLOW_ACTION_LABELS).map(
  ([value, label]) => ({ value, label }),
);
const OPERATOR_OPTIONS = Object.entries(OPERATOR_LABELS).map(
  ([value, label]) => ({ value, label }),
);
const LOGIC_OPTIONS = [
  { value: 'and', label: '且 (AND)' },
  { value: 'or', label: '或 (OR)' },
];
const WEBHOOK_METHOD_OPTIONS = [
  { value: 'GET', label: 'GET' },
  { value: 'POST', label: 'POST' },
  { value: 'PUT', label: 'PUT' },
  { value: 'PATCH', label: 'PATCH' },
  { value: 'DELETE', label: 'DELETE' },
];

const DEFAULTS = {
  name: '',
  description: '',
  entityId: undefined as string | undefined,
  executionOrder: 0,
  isActive: true,
  triggerType: 'recordCreated',
  triggerConditions: [] as Array<{
    field: string;
    operator: string;
    value: string;
    logic?: 'and' | 'or';
  }>,
  conditions: [] as Array<{
    field: string;
    operator: string;
    value: string;
    logic?: 'and' | 'or';
  }>,
  actions: [] as Array<{
    type: string;
    config: Record<string, unknown>;
    order: number;
  }>,
};

// ===== 值序列化辅助 =====
function stringifyValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function parseValue(v: string): unknown {
  if (v === undefined || v === null) return v;
  const text = typeof v === 'string' ? v : String(v);
  if (text === '') return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function safeStringify(v: unknown): string {
  if (v === null || v === undefined) return '';
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return '';
  }
}

// ===== JSON 编辑字段 =====
function JsonField({
  value,
  onChange,
  rows,
  placeholder,
}: {
  value?: unknown;
  onChange?: (v: Record<string, unknown> | undefined) => void;
  rows?: number;
  placeholder?: string;
}) {
  const [text, setText] = useState(() => safeStringify(value));
  const [error, setError] = useState<string | null>(null);
  const lastEmittedRef = useRef<unknown>(value);

  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      setText(safeStringify(value));
      setError(null);
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newText = e.target.value;
    setText(newText);
    if (!newText.trim()) {
      setError(null);
      lastEmittedRef.current = undefined;
      onChange?.(undefined);
      return;
    }
    try {
      const parsed = JSON.parse(newText);
      setError(null);
      lastEmittedRef.current = parsed;
      onChange?.(parsed as Record<string, unknown>);
    } catch {
      setError('JSON 格式错误');
    }
  };

  return (
    <>
      <Input.TextArea
        rows={rows ?? 4}
        value={text}
        onChange={handleChange}
        placeholder={placeholder}
        style={error ? { borderColor: '#ff4d4f' } : undefined}
      />
      {error && (
        <div style={{ color: '#ff4d4f', fontSize: 12, marginTop: 4 }}>
          {error}
        </div>
      )}
    </>
  );
}

// ===== 条件列表子组件 =====
interface ConditionRow {
  field: string;
  operator: string;
  value: string;
  logic?: 'and' | 'or';
}

function ConditionList({
  listName,
  emptyText,
}: {
  listName: 'triggerConditions' | 'conditions';
  emptyText: string;
}) {
  return (
    <Form.List name={listName}>
      {(fields, { add, remove }) => (
        <div>
          {fields.length === 0 && (
            <Empty
              description={emptyText}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              style={{ margin: '8px 0' }}
            />
          )}
          {fields.map(({ key, name }) => (
            <Row gutter={8} key={key} style={{ marginBottom: 8 }} align="middle">
              <Col flex="auto">
                <Form.Item
                  name={[name, 'field']}
                  noStyle
                  rules={[{ required: true, message: '请输入字段' }]}
                >
                  <Input placeholder="字段名" />
                </Form.Item>
              </Col>
              <Col flex="180px">
                <Form.Item name={[name, 'operator']} noStyle>
                  <Select
                    options={OPERATOR_OPTIONS}
                    placeholder="操作符"
                    allowClear
                  />
                </Form.Item>
              </Col>
              <Col flex="auto">
                <Form.Item name={[name, 'value']} noStyle>
                  <Input placeholder="值" />
                </Form.Item>
              </Col>
              <Col flex="120px">
                <Form.Item name={[name, 'logic']} noStyle>
                  <Select
                    options={LOGIC_OPTIONS}
                    placeholder="逻辑"
                    allowClear
                  />
                </Form.Item>
              </Col>
              <Col flex="32px">
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => remove(name)}
                />
              </Col>
            </Row>
          ))}
          <Button
            type="dashed"
            icon={<PlusOutlined />}
            onClick={() =>
              add({ field: '', operator: 'equals', value: '', logic: 'and' })
            }
            block
          >
            添加条件
          </Button>
        </div>
      )}
    </Form.List>
  );
}

// ===== 动作配置字段 =====
function ActionConfigFields({
  form,
  index,
}: {
  form: FormInstance;
  index: number;
}) {
  const type = Form.useWatch(['actions', index, 'type'], form) as
    | string
    | undefined;

  if (type === 'updateField') {
    return (
      <Row gutter={8}>
        <Col span={12}>
          <Form.Item
            name={[index, 'config', 'field']}
            label="字段名"
            rules={[{ required: true, message: '请输入字段名' }]}
          >
            <Input placeholder="字段名" />
          </Form.Item>
        </Col>
        <Col span={12}>
          <Form.Item name={[index, 'config', 'value']} label="值">
            <Input placeholder="值" />
          </Form.Item>
        </Col>
      </Row>
    );
  }

  if (type === 'assignTo') {
    return (
      <Form.Item
        name={[index, 'config', 'userId']}
        label="用户 ID"
        rules={[{ required: true, message: '请输入用户 ID' }]}
      >
        <Input placeholder="用户 ID" />
      </Form.Item>
    );
  }

  if (type === 'assignToTeam') {
    return (
      <Form.Item
        name={[index, 'config', 'teamId']}
        label="团队 ID"
        rules={[{ required: true, message: '请输入团队 ID' }]}
      >
        <Input placeholder="团队 ID" />
      </Form.Item>
    );
  }

  if (type === 'sendEmail') {
    return (
      <Row gutter={8}>
        <Col span={12}>
          <Form.Item name={[index, 'config', 'to']} label="收件人">
            <Input placeholder="to@example.com" />
          </Form.Item>
        </Col>
        <Col span={6}>
          <Form.Item name={[index, 'config', 'cc']} label="抄送">
            <Input placeholder="cc@example.com" />
          </Form.Item>
        </Col>
        <Col span={6}>
          <Form.Item name={[index, 'config', 'bcc']} label="密送">
            <Input placeholder="bcc@example.com" />
          </Form.Item>
        </Col>
        <Col span={24}>
          <Form.Item name={[index, 'config', 'subject']} label="主题">
            <Input placeholder="邮件主题" />
          </Form.Item>
        </Col>
        <Col span={24}>
          <Form.Item name={[index, 'config', 'emailBody']} label="正文">
            <Input.TextArea rows={4} placeholder="邮件正文" />
          </Form.Item>
        </Col>
      </Row>
    );
  }

  if (type === 'createRecord') {
    return (
      <>
        <Form.Item
          name={[index, 'config', 'entityName']}
          label="实体名称"
          rules={[{ required: true, message: '请输入实体名称' }]}
        >
          <Input placeholder="如 Ticket" />
        </Form.Item>
        <Form.Item name={[index, 'config', 'recordData']} label="记录数据 (JSON)">
          <JsonField rows={6} placeholder='{"field": "value"}' />
        </Form.Item>
      </>
    );
  }

  if (type === 'webhook') {
    return (
      <>
        <Row gutter={8}>
          <Col flex="auto">
            <Form.Item
              name={[index, 'config', 'url']}
              label="URL"
              rules={[{ required: true, message: '请输入 URL' }]}
            >
              <Input placeholder="https://..." />
            </Form.Item>
          </Col>
          <Col flex="120px">
            <Form.Item name={[index, 'config', 'method']} label="方法">
              <Select options={WEBHOOK_METHOD_OPTIONS} placeholder="POST" />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name={[index, 'config', 'headers']} label="请求头 (JSON)">
          <JsonField rows={4} placeholder='{"Content-Type": "application/json"}' />
        </Form.Item>
        <Form.Item name={[index, 'config', 'body']} label="请求体">
          <Input.TextArea rows={4} placeholder="请求体内容" />
        </Form.Item>
      </>
    );
  }

  if (type === 'changeStatus') {
    return (
      <Form.Item
        name={[index, 'config', 'status']}
        label="状态"
        rules={[{ required: true, message: '请输入状态' }]}
      >
        <Input placeholder="如 resolved" />
      </Form.Item>
    );
  }

  if (type === 'addComment') {
    return (
      <Form.Item
        name={[index, 'config', 'comment']}
        label="评论内容"
        rules={[{ required: true, message: '请输入评论内容' }]}
      >
        <Input.TextArea rows={4} placeholder="评论内容" />
      </Form.Item>
    );
  }

  if (type === 'notify') {
    return (
      <>
        <Form.Item
          name={[index, 'config', 'userIds']}
          label="用户 ID (逗号分隔)"
          rules={[{ required: true, message: '请输入用户 ID' }]}
        >
          <Input placeholder="user1, user2, user3" />
        </Form.Item>
        <Form.Item
          name={[index, 'config', 'message']}
          label="消息内容"
          rules={[{ required: true, message: '请输入消息内容' }]}
        >
          <Input.TextArea rows={3} placeholder="通知消息" />
        </Form.Item>
      </>
    );
  }

  if (type === 'apiCall' || type === 'createTask') {
    return (
      <Form.Item name={[index, 'config']} label="配置 (JSON)">
        <JsonField rows={6} placeholder='{"key": "value"}' />
      </Form.Item>
    );
  }

  return null;
}

// ===== 主组件 =====
export default function WorkflowEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entities, setEntities] = useState<EntityDef[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const entitiesRes = await entitiesApi.list();
      setEntities(entitiesRes.items);
      if (id) {
        const wf = await workflowsApi.get(id);
        form.setFieldsValue({
          ...wf,
          triggerConditions: (wf.triggerConditions ?? []).map((c) => ({
            ...c,
            value: stringifyValue(c.value),
          })),
          conditions: (wf.conditions ?? []).map((c) => ({
            ...c,
            value: stringifyValue(c.value),
          })),
          actions: (wf.actions ?? []).map((a) => ({
            ...a,
            config: {
              ...a.config,
              userIds:
                a.type === 'notify' && Array.isArray(a.config?.userIds)
                  ? (a.config.userIds as string[]).join(', ')
                  : a.config?.userIds,
            },
          })),
        });
      } else {
        form.setFieldsValue(DEFAULTS);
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
      const triggerConditions = (
        (values.triggerConditions as ConditionRow[] | undefined) ?? []
      ).map((c, i) => ({
        field: c.field,
        operator: c.operator,
        value: parseValue(c.value),
        logic: i === 0 ? undefined : c.logic,
      }));
      const conditions = (
        (values.conditions as ConditionRow[] | undefined) ?? []
      ).map((c, i) => ({
        field: c.field,
        operator: c.operator,
        value: parseValue(c.value),
        logic: i === 0 ? undefined : c.logic,
      }));
      const actions = (
        (values.actions as Array<{
          type: string;
          config: Record<string, unknown>;
          order?: number;
        }> | undefined) ?? []
      ).map((a, i) => {
        const config: Record<string, unknown> = { ...(a.config ?? {}) };
        if (a.type === 'notify' && typeof config.userIds === 'string') {
          config.userIds = (config.userIds as string)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
        return { type: a.type, config, order: i };
      });
      const payload = {
        name: values.name,
        description: values.description,
        entityId: values.entityId,
        executionOrder: values.executionOrder,
        isActive: values.isActive,
        triggerType: values.triggerType,
        triggerConditions,
        conditions,
        actions,
      } as unknown as Partial<Workflow>;
      const saved: Workflow = id
        ? await workflowsApi.update(id, payload)
        : await workflowsApi.create(payload);
      message.success(isEdit ? '更新成功' : '创建成功');
      navigate(`/workflows/${saved.id}`);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    navigate(-1);
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip={isEdit ? '加载工作流...' : '加载表单...'} />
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

  const entityOptions = entities.map((ent) => ({
    value: ent.id,
    label: ent.label || ent.name,
  }));

  return (
    <div>
      <Form form={form} layout="vertical" initialValues={DEFAULTS}>
        {/* 基本信息 */}
        <Card title="基本信息" size="small" style={{ marginBottom: 16 }}>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="name"
                label="名称"
                rules={[{ required: true, message: '请输入名称' }]}
              >
                <Input placeholder="工作流名称" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="entityId"
                label="关联实体"
                rules={[{ required: true, message: '请选择实体' }]}
              >
                <Select
                  options={entityOptions}
                  placeholder="选择实体"
                  showSearch
                  optionFilterProp="label"
                  allowClear
                />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="description" label="描述">
                <Input.TextArea rows={2} placeholder="工作流描述" />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="executionOrder" label="执行顺序">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item
                name="isActive"
                label="启用"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Card>

        {/* 触发条件 */}
        <Card title="触发条件" size="small" style={{ marginBottom: 16 }}>
          <Form.Item
            name="triggerType"
            label="触发类型"
            rules={[{ required: true, message: '请选择触发类型' }]}
          >
            <Select
              options={TRIGGER_OPTIONS}
              placeholder="选择触发类型"
            />
          </Form.Item>
          <div style={{ marginBottom: 8, color: '#666', fontSize: 13 }}>
            触发条件（满足以下条件时触发）：
          </div>
          <ConditionList
            listName="triggerConditions"
            emptyText="暂无触发条件"
          />
        </Card>

        {/* 执行条件 */}
        <Card title="执行条件" size="small" style={{ marginBottom: 16 }}>
          <div style={{ marginBottom: 8, color: '#666', fontSize: 13 }}>
            执行条件（触发后，记录需额外满足以下条件才会执行动作）：
          </div>
          <ConditionList
            listName="conditions"
            emptyText="暂无执行条件"
          />
        </Card>

        {/* 动作列表 */}
        <Card title="动作列表" size="small" style={{ marginBottom: 16 }}>
          <Form.List name="actions">
            {(fields, { add, remove }) => (
              <div>
                {fields.length === 0 && (
                  <Empty
                    description="暂无动作"
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    style={{ margin: '8px 0' }}
                  />
                )}
                {fields.map(({ key, name }) => (
                  <Card
                    key={key}
                    size="small"
                    style={{ marginBottom: 12 }}
                    title={
                      <Space>
                        <span>动作 #{name + 1}</span>
                      </Space>
                    }
                    extra={
                      <Button
                        type="text"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() => remove(name)}
                      />
                    }
                  >
                    <Row gutter={16}>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name={[name, 'type']}
                          label="动作类型"
                          rules={[
                            { required: true, message: '请选择动作类型' },
                          ]}
                        >
                          <Select
                            options={ACTION_OPTIONS}
                            placeholder="选择动作类型"
                            onChange={() => {
                              form.setFieldValue(
                                ['actions', name, 'config'],
                                {},
                              );
                            }}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    <ActionConfigFields form={form} index={name} />
                  </Card>
                ))}
                <Button
                  type="dashed"
                  icon={<PlusOutlined />}
                  onClick={() =>
                    add({
                      type: 'updateField',
                      config: {},
                      order: fields.length,
                    })
                  }
                  block
                >
                  添加动作
                </Button>
              </div>
            )}
          </Form.List>
        </Card>
      </Form>

      {/* 底部按钮 */}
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
