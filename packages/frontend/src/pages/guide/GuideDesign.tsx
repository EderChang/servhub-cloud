import { useCallback, useEffect, useState } from 'react';
import {
  AutoComplete,
  Button,
  Empty,
  Form,
  Input,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  HolderOutlined,
  PlusOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { useNavigate, useParams } from 'react-router-dom';
import { guideApi, type GuideFlowStep } from '../../api';
import { guideAnchorsOf, guidePageLabel, guidePageSelectOptions } from '../../components/guide-pages';

const { Text } = Typography;

interface DesignState {
  name: string;
  description: string;
  category: string;
  tags: string[];
  targetAll: boolean;
  targetRoles: string[];
  targetTeams: string[];
  steps: GuideFlowStep[];
}

const emptyStep = (): GuideFlowStep => ({
  title: '',
  content: '',
  route: '',
  target: '',
  externalUrl: '',
  advanceOn: 'next',
});

const initial: DesignState = {
  name: '',
  description: '',
  category: '',
  tags: [],
  targetAll: true,
  targetRoles: [],
  targetTeams: [],
  steps: [emptyStep()],
};

/**
 * 画布编排：拖拽调整步骤顺序 + 点选节点改属性。
 *
 * 与表单式编辑器同一份数据，两种操作方式：
 * - 列表：快速改文案/页面/控件
 * - 画布：先把链路排顺，再逐个填细节
 */
export default function GuideDesign() {
  const { id = 'new' } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<DesignState>(initial);
  const [loading, setLoading] = useState(id !== 'new');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [options, setOptions] = useState<{
    roles: Array<{ value: string; label: string }>;
    teams: Array<{ value: string; label: string }>;
    categories: Array<{ value: string; label: string }>;
    tags: Array<{ value: string; label: string }>;
  }>({ roles: [], teams: [], categories: [], tags: [] });

  useEffect(() => {
    void guideApi.options().then(setOptions).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    if (id === 'new') return;
    setLoading(true);
    try {
      const flow = await guideApi.detail(id);
      setState({
        name: flow.name,
        description: flow.description,
        category: flow.category,
        tags: flow.tags ?? [],
        targetAll: flow.targetAll,
        targetRoles: flow.targetRoles ?? [],
        targetTeams: flow.targetTeams ?? [],
        steps: flow.steps.length > 0 ? flow.steps : [emptyStep()],
      });
    } catch (error: any) {
      message.error(error?.message ?? '流程加载失败');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchStep = (index: number, patch: Partial<GuideFlowStep>) => {
    setState((prev) => ({
      ...prev,
      steps: prev.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    }));
  };

  const move = (from: number, to: number) => {
    if (from === to) return;
    setState((prev) => {
      const next = [...prev.steps];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return { ...prev, steps: next };
    });
    setSelected(to);
  };

  const save = async (publish?: boolean) => {
    if (!state.name.trim()) {
      message.warning('先写流程名称');
      return;
    }
    const steps = state.steps.filter((step) => step.title.trim());
    if (steps.length === 0) {
      message.warning('至少一个步骤');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: state.name.trim(),
        description: state.description,
        category: state.category,
        tags: state.tags,
        targetAll: state.targetAll,
        targetRoles: state.targetRoles,
        targetTeams: state.targetTeams,
        steps: steps.map((step, index) => ({ ...step, sortOrder: index })),
      };
      const saved = id === 'new'
        ? await guideApi.create(payload)
        : await guideApi.update(id, payload);
      if (publish !== undefined) await guideApi.publish(saved.id, publish);
      message.success(publish ? '已发布' : '已保存');
      if (id === 'new') navigate(`/guide/design/${saved.id}`, { replace: true });
    } catch (error: any) {
      message.error(error?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const step = state.steps[selected];

  if (loading) {
    return (
      <div style={{ padding: 60, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  return (
    <div style={{ padding: '14px 20px 30px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <Button type="text" size="small" icon={<ArrowLeftOutlined />} onClick={() => navigate('/guide')}>
          流程中心
        </Button>
        <Space style={{ marginLeft: 'auto' }}>
          <Button icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
            保存草稿
          </Button>
          <Button type="primary" loading={saving} onClick={() => void save(true)}>
            保存并发布
          </Button>
        </Space>
      </div>

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        {/* 画布 */}
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <Input
              style={{ maxWidth: 260 }}
              placeholder="流程名称"
              value={state.name}
              onChange={(event) => setState({ ...state, name: event.target.value })}
            />
            <AutoComplete
              style={{ width: 160 }}
              placeholder="分类"
              value={state.category}
              options={options.categories}
              onChange={(value) => setState({ ...state, category: value ?? '' })}
              filterOption={(input, option) =>
                String(option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
            />
            <Select
              mode="tags"
              style={{ flex: 1, minWidth: 180 }}
              placeholder="标签（回车添加）"
              value={state.tags}
              options={options.tags}
              onChange={(value) => setState({ ...state, tags: value })}
              tokenSeparators={[',', '，']}
            />
          </div>

          <div
            style={{
              background: 'var(--servhub-muted, #fafafa)',
              border: '1px dashed var(--servhub-border, #e5e5e5)',
              borderRadius: 12,
              padding: 14,
              minHeight: 320,
            }}
          >
            {state.steps.map((item, index) => {
              const active = selected === index;
              return (
                <div
                  key={index}
                  draggable
                  onDragStart={() => setDragging(index)}
                  onDragEnd={() => {
                    setDragging(null);
                    setOverIndex(null);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setOverIndex(index);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragging !== null) move(dragging, index);
                    setDragging(null);
                    setOverIndex(null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  onClick={() => setSelected(index)}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '9px 12px',
                    marginBottom: 10,
                    borderRadius: 10,
                    cursor: 'grab',
                    background: 'var(--servhub-card, #fff)',
                    border: `1px solid ${
                      active ? 'rgba(22, 119, 255,0.6)' : 'var(--servhub-border, #eee)'
                    }`,
                    boxShadow: overIndex === index && dragging !== null
                      ? '0 0 0 2px rgba(22, 119, 255,0.35)'
                      : 'none',
                    opacity: dragging === index ? 0.5 : 1,
                  }}
                >
                  <HolderOutlined style={{ color: '#bfbfbf', marginTop: 4 }} />
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      background: active ? '#0085d0' : '#f0f0f0',
                      color: active ? '#fff' : '#666',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      flex: 'none',
                    }}
                  >
                    {index + 1}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 500 }}>
                      {item.title || <Text type="secondary">未填写标题</Text>}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--servhub-muted-foreground)', marginTop: 2 }}>
                      {guidePageLabel(item.route)}
                      {item.target ? ` · 控件 ${item.target}` : ' · 人工确认'}
                      {item.externalUrl ? ' · 外部系统' : ''}
                    </div>
                    {item.content && (
                      <div
                        style={{
                          fontSize: 11.5,
                          color: 'var(--servhub-muted-foreground)',
                          marginTop: 3,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.content}
                      </div>
                    )}
                  </div>
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={state.steps.length === 1}
                    onClick={(event) => {
                      event.stopPropagation();
                      setState((prev) => ({
                        ...prev,
                        steps: prev.steps.filter((_, i) => i !== index),
                      }));
                      setSelected(0);
                    }}
                  />
                </div>
              );
            })}

            <Button
              block
              type="dashed"
              icon={<PlusOutlined />}
              onClick={() => {
                setState((prev) => ({ ...prev, steps: [...prev.steps, emptyStep()] }));
                setSelected(state.steps.length);
              }}
            >
              添加步骤
            </Button>
            <Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 11.5 }}>
              拖动卡片调整顺序；点卡片在右侧改内容。顺序即成员看到的执行顺序。
            </Text>
          </div>
        </div>

        {/* 属性面板 */}
        <div
          style={{
            width: 340,
            flex: 'none',
            border: '1px solid var(--servhub-border, #f0f0f0)',
            borderRadius: 12,
            padding: 14,
            background: 'var(--servhub-card, #fff)',
          }}
        >
          {!step ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选一个步骤" />
          ) : (
            <Form layout="vertical">
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontWeight: 600 }}>第 {selected + 1} 步</span>
                <Tag bordered={false} style={{ marginLeft: 8 }}>
                  {step.target ? '需点控件' : step.externalUrl ? '系统外' : '人工确认'}
                </Tag>
              </div>
              <Form.Item label="标题" style={{ marginBottom: 10 }}>
                <Input
                  value={step.title}
                  maxLength={60}
                  placeholder="这一步做什么"
                  onChange={(event) => patchStep(selected, { title: event.target.value })}
                />
              </Form.Item>
              <Form.Item label="说明" style={{ marginBottom: 10 }}>
                <Input.TextArea
                  rows={3}
                  maxLength={400}
                  value={step.content}
                  placeholder="看什么、注意什么"
                  onChange={(event) => patchStep(selected, { content: event.target.value })}
                />
              </Form.Item>
              <Form.Item label="页面" style={{ marginBottom: 10 }}>
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="在哪一页"
                  value={step.route || undefined}
                  options={guidePageSelectOptions()}
                  onChange={(value) => patchStep(selected, { route: value ?? '', target: '' })}
                />
              </Form.Item>
              <Form.Item label="控件（留空=人工确认）" style={{ marginBottom: 10 }}>
                <AutoComplete
                  allowClear
                  placeholder={step.route ? '选该页控件' : '先选页面'}
                  value={step.target}
                  options={guideAnchorsOf(step.route).map((anchor) => ({
                    value: anchor.value,
                    label: `${anchor.label}（${anchor.value}）`,
                  }))}
                  onChange={(value) => patchStep(selected, { target: value ?? '' })}
                  filterOption={(input, option) =>
                    String(option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                  }
                />
              </Form.Item>
              <Form.Item label="外部系统链接" style={{ marginBottom: 10 }}>
                <Input
                  value={step.externalUrl}
                  placeholder="https://…"
                  onChange={(event) => patchStep(selected, { externalUrl: event.target.value })}
                />
              </Form.Item>
              <Form.Item label="推进方式" style={{ marginBottom: 12 }}>
                <Select
                  value={step.advanceOn ?? 'next'}
                  onChange={(value) => patchStep(selected, { advanceOn: value })}
                  options={[
                    { value: 'next', label: '点「已完成」继续' },
                    { value: 'click', label: '必须点中控件才继续' },
                  ]}
                />
              </Form.Item>

              <div style={{ borderTop: '1px solid var(--servhub-border, #f0f0f0)', paddingTop: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 6 }}>下发给谁</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <Switch
                    size="small"
                    checked={state.targetAll}
                    onChange={(checked) => setState({ ...state, targetAll: checked })}
                  />
                  <span style={{ fontSize: 12 }}>全公司可见</span>
                </div>
                {!state.targetAll && (
                  <Space direction="vertical" size={6} style={{ width: '100%' }}>
                    <Select
                      mode="multiple"
                      placeholder="指定角色"
                      value={state.targetRoles}
                      options={options.roles}
                      onChange={(value) => setState({ ...state, targetRoles: value })}
                    />
                    <Select
                      mode="multiple"
                      placeholder="指定团队"
                      value={state.targetTeams}
                      options={options.teams}
                      onChange={(value) => setState({ ...state, targetTeams: value })}
                    />
                  </Space>
                )}
              </div>
            </Form>
          )}
        </div>
      </div>
    </div>
  );
}
