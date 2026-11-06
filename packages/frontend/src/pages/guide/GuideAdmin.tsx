import { useCallback, useEffect, useState } from 'react';
import {
  AutoComplete,
  Button,
  Card,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  PlusOutlined,
  BarChartOutlined,
  CloudUploadOutlined,
  DownloadOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  guideApi,
  type GuideFlowItem,
  type GuideFlowStats,
  type GuideFlowStep,
} from '../../api';
import {
  guidePageSelectOptions,
  guideAnchorsOf,
  guidePageLabel,
  GUIDE_PAGE_OPTIONS,
} from '../../components/guide-pages';

const { Text } = Typography;

interface EditorState {
  id?: string;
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
  placement: '',
});

const emptyEditor = (): EditorState => ({
  name: '',
  description: '',
  category: '',
  tags: [],
  targetAll: true,
  targetRoles: [],
  targetTeams: [],
  steps: [emptyStep()],
});

/**
 * 流程编排（管理端）：配置「一条流程 = 多个步骤」，发布后按范围下发给客服。
 *
 * 步骤可以只写说明（系统外动作，客服点"已完成"继续），
 * 也可以指定页面路径 + 控件锚点，要求客服真的点中该控件才前进。
 */
export default function GuideAdmin({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate();
  const [flows, setFlows] = useState<GuideFlowItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState<{
    roles: Array<{ value: string; label: string }>;
    teams: Array<{ value: string; label: string }>;
    categories: Array<{ value: string; label: string }>;
    tags: Array<{ value: string; label: string }>;
  }>({ roles: [], teams: [], categories: [], tags: [] });
  const [statsOpen, setStatsOpen] = useState(false);
  const [stats, setStats] = useState<GuideFlowStats | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batching, setBatching] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setFlows(await guideApi.list());
    } catch (error: any) {
      message.error(error?.message ?? '流程加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void guideApi.options().then(setOptions).catch(() => undefined);
  }, [load]);

  const openEditor = async (id?: string) => {
    if (!id) {
      setEditor(emptyEditor());
      return;
    }
    try {
      const flow = await guideApi.detail(id);
      setEditor({
        id: flow.id,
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
    }
  };

  const patchStep = (index: number, patch: Partial<GuideFlowStep>) => {
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            steps: prev.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
          }
        : prev,
    );
  };

  const moveStep = (index: number, offset: number) => {
    setEditor((prev) => {
      if (!prev) return prev;
      const next = [...prev.steps];
      const target = index + offset;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, steps: next };
    });
  };

  const save = async (publish?: boolean) => {
    if (!editor) return;
    if (!editor.name.trim()) {
      message.warning('先写流程名称');
      return;
    }
    const steps = editor.steps.filter((step) => step.title.trim());
    if (steps.length === 0) {
      message.warning('至少配一个步骤');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: editor.name.trim(),
        description: editor.description,
        category: editor.category,
        tags: editor.tags,
        targetAll: editor.targetAll,
        targetRoles: editor.targetRoles,
        targetTeams: editor.targetTeams,
        steps: steps.map((step, index) => ({ ...step, sortOrder: index })),
      };
      const saved = editor.id
        ? await guideApi.update(editor.id, payload)
        : await guideApi.create(payload);
      if (publish !== undefined) await guideApi.publish(saved.id, publish);
      message.success(publish === true ? '已发布，客服可在流程助手里看到' : '已保存');
      setEditor(null);
      void load();
    } catch (error: any) {
      message.error(error?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      const blob = await guideApi.template();
      const url = URL.createObjectURL(blob as Blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '流程导入模板.xlsx';
      link.click();
      URL.revokeObjectURL(url);
    } catch (error: any) {
      message.error(error?.message ?? '模板下载失败');
    }
  };

  const importExcel = async (file: File) => {
    try {
      const result = await guideApi.importFlows(file);
      if (result.created > 0) {
        message.success(
          `导入成功：${result.created} 条流程（${result.flows
            .map((flow) => `${flow.name} ${flow.steps}步`)
            .join('、')}）。${result.hint}`,
        );
        void load();
      }
      if (result.errors.length > 0) {
        Modal.warning({
          title: `有 ${result.errors.length} 行没导入`,
          content: (
            <div style={{ maxHeight: 240, overflow: 'auto', fontSize: 12 }}>
              {result.errors.slice(0, 20).map((item) => (
                <div key={`${item.row}-${item.message}`}>
                  第 {item.row} 行：{item.message}
                </div>
              ))}
            </div>
          ),
        });
      }
    } catch (error: any) {
      message.error(error?.message ?? '导入失败');
    }
    return false;
  };

  const openStats = async (flow: GuideFlowItem) => {
    setStatsOpen(true);
    setStats(null);
    try {
      setStats(await guideApi.stats(flow.id));
    } catch (error: any) {
      message.error(error?.message ?? '统计加载失败');
    }
  };

  const scopeText = (flow: GuideFlowItem) => {
    const parts: string[] = [];
    if (flow.targetAll) parts.push('全员');
    if (flow.targetRoles.length) parts.push(`角色 ${flow.targetRoles.length}`);
    if (flow.targetTeams.length) parts.push(`团队 ${flow.targetTeams.length}`);
    return parts.join(' · ') || '未配置';
  };

  const runBatch = async (action: 'publish' | 'unpublish' | 'delete') => {
    const ids = selectedIds.map(String);
    if (!ids.length) return;
    setBatching(true);
    try {
      if (action === 'delete') {
        const result = await guideApi.batchRemove(ids);
        message.success(
          `已删除 ${result.updated} 条流程${result.skipped ? `，${result.skipped} 条已不存在` : ''}`,
        );
      } else {
        const published = action === 'publish';
        const result = await guideApi.batchPublish(ids, published);
        message.success(
          `${published ? '已发布' : '已下架'} ${result.updated} 条流程${
            result.skipped
              ? `，${result.skipped} 条${published ? '没有步骤或已不存在，已跳过' : '已不存在'}`
              : ''
          }`,
        );
      }
      setSelectedIds([]);
      void load();
    } catch (error: any) {
      message.error(error?.message ?? '批量操作失败');
    } finally {
      setBatching(false);
    }
  };

  return (
    <div style={{ padding: embedded ? '4px 0 20px' : 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          流程编排
        </Typography.Title>
        <Text type="secondary" style={{ marginLeft: 12, fontSize: 12 }}>
          配置客服的标准动作，发布后按范围下发；每步可绑定页面控件，也可以只是系统外动作
        </Text>
        <Space style={{ marginLeft: 'auto' }}>
          {!embedded && <Button onClick={() => navigate('/guide')}>我的流程</Button>}
          <Button icon={<DownloadOutlined />} onClick={() => void downloadTemplate()}>
            下载模板
          </Button>
          <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={importExcel}>
            <Button icon={<CloudUploadOutlined />}>导入 Excel</Button>
          </Upload>
          <Button icon={<PlusOutlined />} onClick={() => navigate('/guide/design/new')}>
            画布新建
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => void openEditor()}>
            表单新建
          </Button>
        </Space>
      </div>

      {selectedIds.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 10,
            padding: '8px 12px',
            borderRadius: 8,
            background: 'var(--servhub-primary-light, #e6f0ff)',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 13 }}>已选 {selectedIds.length} 条流程</span>
          <span style={{ flex: 1 }} />
          <Button size="small" loading={batching} onClick={() => void runBatch('publish')}>
            批量发布
          </Button>
          <Button size="small" loading={batching} onClick={() => void runBatch('unpublish')}>
            批量下架
          </Button>
          <Popconfirm
            title={`删除选中的 ${selectedIds.length} 条流程？`}
            description="删除后客服将看不到这些流程，历史执行记录保留。"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => void runBatch('delete')}
          >
            <Button size="small" danger loading={batching}>
              批量删除
            </Button>
          </Popconfirm>
          <Button size="small" type="text" onClick={() => setSelectedIds([])}>
            取消选择
          </Button>
        </div>
      )}

      <Table<GuideFlowItem>
        rowKey="id"
        loading={loading}
        dataSource={flows}
        pagination={false}
        scroll={{ x: 980 }}
        rowSelection={{
          selectedRowKeys: selectedIds,
          onChange: (keys) => setSelectedIds(keys.map(String)),
          columnWidth: 44,
        }}
        columns={[
          {
            title: '流程',
            dataIndex: 'name',
            render: (_, flow) => (
              <div>
                <div style={{ fontWeight: 500 }}>{flow.name}</div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {flow.description || '无说明'}
                </Text>
              </div>
            ),
          },
          {
            title: '分类 / 标签',
            width: 220,
            render: (_, flow) => (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {flow.category ? (
                  <Tag color="blue" bordered={false} style={{ margin: 0 }}>
                    {flow.category}
                  </Tag>
                ) : (
                  <Text type="secondary" style={{ fontSize: 12 }}>未分类</Text>
                )}
                {(flow.tags ?? []).map((tag) => (
                  <Tag key={tag} bordered={false} style={{ margin: 0 }}>
                    {tag}
                  </Tag>
                ))}
              </div>
            ),
          },
          {
            title: '步骤',
            dataIndex: 'steps',
            width: 80,
            render: (steps: GuideFlowStep[]) => `${steps.length} 步`,
          },
          {
            title: '下发范围',
            width: 200,
            render: (_, flow) => <span style={{ fontSize: 12 }}>{scopeText(flow)}</span>,
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 100,
            render: (status: string) =>
              status === 'published' ? (
                <Tag color="green" bordered={false}>已发布</Tag>
              ) : status === 'archived' ? (
                <Tag bordered={false}>已归档</Tag>
              ) : (
                <Tag color="orange" bordered={false}>草稿</Tag>
              ),
          },
          {
            title: '执行情况',
            width: 150,
            render: (_, flow) => {
              const stats = flow.stats;
              if (!stats || stats.total === 0) {
                return <Text type="secondary" style={{ fontSize: 12 }}>还没有人走</Text>;
              }
              return (
                <span style={{ fontSize: 12 }}>
                  {stats.completed}/{stats.total} 完成
                  <Text type="secondary"> · {stats.completionRate}%</Text>
                </span>
              );
            },
          },
          {
            title: '操作',
            width: 330,
            render: (_, flow) => (
              <Space size={4} wrap>
                <Button size="small" type="link" onClick={() => void openEditor(flow.id)}>
                  表单编辑
                </Button>
                <Button size="small" type="link" onClick={() => navigate(`/guide/design/${flow.id}`)}>
                  画布编排
                </Button>
                <Button
                  size="small"
                  type="link"
                  onClick={async () => {
                    await guideApi.publish(flow.id, flow.status !== 'published');
                    void load();
                  }}
                >
                  {flow.status === 'published' ? '下架' : '发布'}
                </Button>
                <Button
                  size="small"
                  type="link"
                  icon={<BarChartOutlined />}
                  onClick={() => void openStats(flow)}
                >
                  执行情况
                </Button>
                <Popconfirm
                  title="删除这条流程？"
                  onConfirm={async () => {
                    await guideApi.remove(flow.id);
                    void load();
                  }}
                >
                  <Button size="small" type="link" danger>
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
        locale={{ emptyText: <Empty description="还没有流程，先新建一条" /> }}
      />

      <Drawer
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
        width={720}
        destroyOnHidden
        title={editor?.id ? '编辑流程' : '新建流程'}
        extra={
          <Space>
            <Button onClick={() => void save()} loading={saving}>
              保存草稿
            </Button>
            <Button type="primary" onClick={() => void save(true)} loading={saving}>
              保存并发布
            </Button>
          </Space>
        }
      >
        {editor && (
          <Form layout="vertical">
            <Form.Item label="流程名称" required>
              <Input
                value={editor.name}
                maxLength={60}
                placeholder="如：退款工单标准处理"
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
              />
            </Form.Item>
            <Form.Item label="说明（客服能看到）">
              <Input.TextArea
                rows={2}
                maxLength={200}
                value={editor.description}
                placeholder="什么情况下用这条流程"
                onChange={(event) => setEditor({ ...editor, description: event.target.value })}
              />
            </Form.Item>
            <Form.Item label="分类（一级归组，如：售后 / 工单 / 新人）">
              <AutoComplete
                style={{ width: '100%' }}
                value={editor.category}
                options={options.categories}
                placeholder="选已有分类，或直接输入新的"
                onChange={(value) => setEditor({ ...editor, category: value ?? '' })}
                filterOption={(input, option) =>
                  String(option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                }
              />
            </Form.Item>
            <Form.Item
              label="标签（可多个，用于横向筛选）"
              extra="例如：退款、时效、新人必看。标签与分类不同：分类是一级归组，标签可以跨分类。"
            >
              <Select
                mode="tags"
                style={{ width: '100%' }}
                value={editor.tags}
                options={options.tags}
                placeholder="输入后回车添加，可从已有标签里选"
                onChange={(value) => setEditor({ ...editor, tags: value })}
                tokenSeparators={[',', '，', ' ']}
              />
            </Form.Item>

            <Card size="small" title="下发给谁" style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <Switch
                  checked={editor.targetAll}
                  onChange={(checked) => setEditor({ ...editor, targetAll: checked })}
                />
                <span style={{ fontSize: 13 }}>全公司可见</span>
              </div>
              {!editor.targetAll && (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>指定角色</Text>
                    <Select
                      mode="multiple"
                      style={{ width: '100%', marginTop: 4 }}
                      placeholder="选角色的客服才看到"
                      value={editor.targetRoles}
                      options={options.roles}
                      onChange={(value) => setEditor({ ...editor, targetRoles: value })}
                    />
                  </div>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>指定团队</Text>
                    <Select
                      mode="multiple"
                      style={{ width: '100%', marginTop: 4 }}
                      placeholder="选团队的客服才看到"
                      value={editor.targetTeams}
                      options={options.teams}
                      onChange={(value) => setEditor({ ...editor, targetTeams: value })}
                    />
                  </div>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    角色与团队任一命中即可见；都不选等于不发。
                  </Text>
                </Space>
              )}
            </Card>

            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontWeight: 500 }}>步骤</span>
              <Button
                size="small"
                type="link"
                icon={<PlusOutlined />}
                style={{ marginLeft: 'auto' }}
                onClick={() => setEditor({ ...editor, steps: [...editor.steps, emptyStep()] })}
              >
                添加步骤
              </Button>
            </div>

            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              {editor.steps.map((step, index) => (
                <Card
                  key={index}
                  size="small"
                  styles={{ body: { padding: 12 } }}
                  title={
                    <span style={{ fontSize: 13 }}>
                      第 {index + 1} 步
                      {!step.title.trim() && <Text type="secondary"> · 待填写</Text>}
                    </span>
                  }
                  extra={
                    <Space size={0}>
                      <Button
                        size="small"
                        type="text"
                        icon={<ArrowUpOutlined />}
                        disabled={index === 0}
                        onClick={() => moveStep(index, -1)}
                      />
                      <Button
                        size="small"
                        type="text"
                        icon={<ArrowDownOutlined />}
                        disabled={index === editor.steps.length - 1}
                        onClick={() => moveStep(index, 1)}
                      />
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        disabled={editor.steps.length === 1}
                        onClick={() =>
                          setEditor({
                            ...editor,
                            steps: editor.steps.filter((_, i) => i !== index),
                          })
                        }
                      />
                    </Space>
                  }
                >
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <Input
                      placeholder="这一步做什么，如：确认工单信息"
                      value={step.title}
                      maxLength={60}
                      onChange={(event) => patchStep(index, { title: event.target.value })}
                    />
                    <Input.TextArea
                      rows={2}
                      placeholder="给客服的说明：看什么、注意什么"
                      value={step.content}
                      maxLength={400}
                      onChange={(event) => patchStep(index, { content: event.target.value })}
                    />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Select
                        style={{ width: 260 }}
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder="这一步在哪个页面"
                        value={step.route || undefined}
                        options={guidePageSelectOptions()}
                        onChange={(value) => patchStep(index, { route: value ?? '', target: '' })}
                      />
                      <AutoComplete
                        style={{ flex: 1 }}
                        allowClear
                        placeholder={
                          step.route
                            ? '选该页要点的控件（也可留空=人工确认）'
                            : '先选页面，再来选控件'
                        }
                        value={step.target}
                        options={guideAnchorsOf(step.route).map((anchor) => ({
                          value: anchor.value,
                          label: `${anchor.label}（${anchor.value}）`,
                        }))}
                        onChange={(value) => patchStep(index, { target: value ?? '' })}
                        filterOption={(input, option) =>
                          String(option?.label ?? '')
                            .toLowerCase()
                            .includes(input.toLowerCase())
                        }
                      />
                    </div>
                    {step.route && (
                      <Text
                        type={GUIDE_PAGE_OPTIONS.some((page) => page.value === step.route) ? 'secondary' : 'danger'}
                        style={{ fontSize: 12 }}
                      >
                        {GUIDE_PAGE_OPTIONS.some((page) => page.value === step.route)
                          ? `这一页：${guidePageLabel(step.route)}${
                              step.target
                                ? ' · 客服必须点中该控件才前进'
                                : ' · 没有指定控件，客服点「已完成」继续'
                            }`
                          : `「${step.route}」不是系统里的页面，客服点进去会打不开，请从左侧下拉重选`}
                      </Text>
                    )}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Input
                        placeholder="外部系统链接（可选，系统外动作填这个）"
                        value={step.externalUrl}
                        onChange={(event) => patchStep(index, { externalUrl: event.target.value })}
                      />
                      <Select
                        style={{ width: 190 }}
                        value={step.advanceOn ?? 'next'}
                        onChange={(value) => patchStep(index, { advanceOn: value })}
                        options={[
                          { value: 'next', label: '点「已完成」继续' },
                          { value: 'click', label: '必须点中锚点才继续' },
                        ]}
                      />
                    </div>
                  </Space>
                </Card>
              ))}
            </Space>
          </Form>
        )}
      </Drawer>

      <Modal
        open={statsOpen}
        onCancel={() => setStatsOpen(false)}
        footer={null}
        width={640}
        title="执行情况"
      >
        {!stats ? (
          <div style={{ padding: 30, textAlign: 'center' }}>
            <Text type="secondary">加载中…</Text>
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', gap: 12 }}>
              {[
                { label: '开始人数', value: stats.total },
                { label: '完成', value: stats.completed },
                { label: '完成率', value: `${stats.completionRate}%` },
                {
                  label: '平均耗时',
                  value: stats.avgSeconds ? `${Math.round(stats.avgSeconds / 60)} 分` : '—',
                },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    flex: 1,
                    border: '1px solid var(--servhub-border, #f0f0f0)',
                    borderRadius: 8,
                    padding: '10px 12px',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: 20, fontWeight: 600 }}>{item.value}</div>
                  <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                    {item.label}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 500, marginBottom: 8 }}>各步到达与流失</div>
              <Table
                rowKey="index"
                size="small"
                pagination={false}
                dataSource={stats.steps}
                columns={[
                  { title: '步骤', dataIndex: 'index', width: 60, render: (i: number) => i + 1 },
                  { title: '内容', dataIndex: 'title' },
                  { title: '到达人数', dataIndex: 'reached', width: 100 },
                  { title: '在此放弃', dataIndex: 'dropped', width: 100 },
                ]}
              />
            </div>

            {stats.dropOff.length > 0 && (
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 12 }}>
                最容易卡住的步骤：
                {stats.dropOff
                  .slice(0, 3)
                  .map((item) => `第 ${item.index + 1} 步（${item.count} 人）`)
                  .join('、')}
              </Text>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
