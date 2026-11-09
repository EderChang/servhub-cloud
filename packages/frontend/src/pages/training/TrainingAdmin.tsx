// 培训学院管理端：统计 / 课程管理（含知识库一键转课）/ 题库审核（含一键出题）/ 试卷管理 / 学习者数据
import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactECharts from 'echarts-for-react';
import {
  Alert,
  AutoComplete,
  Button,
  Card,
  Col,
  ColorPicker,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  BookOutlined,
  BulbOutlined,
  CheckOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  FileAddOutlined,
  FileTextOutlined,
  LikeOutlined,
  MessageOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  RocketOutlined,
  SettingOutlined,
  StopOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
  UploadOutlined,
  VideoCameraOutlined,
  PictureOutlined,
} from '@ant-design/icons';
import {
  attachmentsApi,
  knowledgeApi,
  trainingAdminApi,
  trainingApi,
  type KnowledgeTreeNode,
  type Paginated,
  type QuizgenPreviewItem,
  type TrainingAdminCourse,
  type TrainingAdminDashboard,
  type TrainingAdminExam,
  type TrainingAdminLearner,
  type TrainingAdminPost,
  type TrainingAdminQuestion,
  type TrainingBadgeAdmin,
  type TrainingAdminEnrollment,
  type TrainingAdminScenario,
  type TrainingScenarioStage,
  type AiScenarioPreview,
  type TrainingLessonPlayInfo,
  type TrainingVideoConfig,
  type TrainingVideoSource,
} from '../../api';
import { KIND_LABELS, LEVEL_NAMES, QUESTION_TYPE_LABELS, Stars, formatDateTime } from './shared';
import CoverUploader from './CoverUploader';
import { BANNER_ASPECT, COURSE_COVER_ASPECT, type CoverCropParams } from './cover-crop';
import TrainingVideoPlayer from './TrainingVideoPlayer';
import { COURSE_ICON_OPTIONS, CourseIcon, THEME_COLOR_OPTIONS } from './course-icons';
import { AiQuestionModal, ImportQuestionsModal, LlmConfigModal } from './QuestionTools';
import { downloadQuestions } from './question-io';
import {
  CertificateTab,
  CommentTab,
  ProjectSelect,
  ReportTab,
  SurveyTab,
  TaskTab,
  useProjects,
} from './TrainingAdminExtra';
import type { TrainingProjectOption } from '../../api';

const STATUS_COLORS: Record<string, string> = {
  draft: 'orange',
  approved: 'green',
  disabled: 'red',
  published: 'green',
  hidden: 'default',
};

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  approved: '已通过',
  disabled: '已禁用',
  published: '已发布',
  hidden: '已隐藏',
};

/** 展开知识树，取文档节点 */
function flattenDocs(nodes: KnowledgeTreeNode[]): Array<{ id: string; title: string; source: string }> {
  const out: Array<{ id: string; title: string; source: string }> = [];
  const walk = (list: KnowledgeTreeNode[]) => {
    for (const n of list) {
      if (n.type === 'document') out.push({ id: n.id, title: n.title, source: n.source });
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

// ════════════════════ Tab 1：统计 ════════════════════

function DashboardTab() {
  const [data, setData] = useState<TrainingAdminDashboard | null>(null);

  useEffect(() => {
    trainingAdminApi.dashboard().then(setData).catch(() => undefined);
  }, []);

  if (!data) return <Skeleton active paragraph={{ rows: 10 }} />;

  return (
    <div>
      <Row gutter={16}>
        {[
          { title: '课程总数', value: data.courseCount, icon: <BookOutlined />, color: '#1677ff' },
          { title: '课时总数', value: data.lessonCount, icon: <FileTextOutlined />, color: '#13c2c2' },
          { title: '题目总数', value: data.questionTotal, icon: <QuestionCircleOutlined />, color: '#7c3aed' },
          { title: '待审草稿', value: data.draftCount, icon: <EyeOutlined />, color: '#ea580c' },
          { title: '试卷总数', value: data.examCount, icon: <FileAddOutlined />, color: '#eb2f96' },
          { title: '学习者数', value: data.learnerCount, icon: <TeamOutlined />, color: '#059669' },
          { title: '答题总次数', value: data.attemptCount, icon: <RocketOutlined />, color: '#dc2626' },
        ].map((s) => (
          <Col xs={12} sm={8} lg={6} xl={3} key={s.title}>
            <Card size="small">
              <Statistic title={s.title} value={s.value} prefix={<span style={{ color: s.color }}>{s.icon}</span>} />
            </Card>
          </Col>
        ))}
      </Row>

      <Row gutter={16} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12}>
          <Card title="最近生成题目" size="small">
            {data.recentQuestions.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />}
            {data.recentQuestions.map((q) => (
              <div key={q.id} style={{ padding: '6px 0', borderBottom: '1px solid #f5f5f5', fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <Typography.Text ellipsis style={{ flex: 1, maxWidth: 380 }}>{q.stem}</Typography.Text>
                <Space size={4} style={{ flexShrink: 0 }}>
                  <Tag bordered={false} color={q.sourceType === 'feishu' ? 'blue' : 'default'}>
                    {q.sourceType === 'feishu' ? '飞书' : q.sourceType === 'local' ? '本地知识' : q.sourceType}
                  </Tag>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(q.createdAt)}</Typography.Text>
                </Space>
              </div>
            ))}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="最近学习动态" size="small">
            {data.recentAttempts.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />}
            {data.recentAttempts.map((a) => (
              <div key={a.id} style={{ padding: '6px 0', borderBottom: '1px solid #f5f5f5', fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>
                  <Tag bordered={false}>{a.kind === 'practice' ? '练习' : a.kind === 'exam' ? '考试' : '训练'}</Tag>
                  {a.userName} · {a.title}
                </span>
                <span style={{ color: a.passed ? '#059669' : '#d97706', flexShrink: 0 }}>{a.score} 分 {a.passed ? '通过' : ''}</span>
              </div>
            ))}
          </Card>
        </Col>
      </Row>
    </div>
  );
}

// ════════════════════ 文档选择器（一键转课 / 一键出题共用） ════════════════════

function DocSelectModal({
  open,
  title,
  onCancel,
  onOk,
  okText,
  extraForm,
  loading,
}: {
  open: boolean;
  title: string;
  onCancel: () => void;
  onOk: (docIds: string[], extra: Record<string, unknown>) => void;
  okText: string;
  extraForm?: React.ReactNode;
  loading?: boolean;
}) {
  const [docs, setDocs] = useState<Array<{ id: string; title: string; source: string }> | null>(null);
  const [selected, setSelected] = useState<React.Key[]>([]);
  const [search, setSearch] = useState('');
  const [form] = Form.useForm();

  useEffect(() => {
    if (open && !docs) {
      knowledgeApi.tree()
        .then((t) => setDocs(flattenDocs(t)))
        .catch(() => {
          setDocs([]);
          message.error('知识库加载失败');
        });
    }
  }, [open, docs]);

  useEffect(() => {
    if (open) { setSelected([]); setSearch(''); form.resetFields(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filtered = useMemo(
    () => (docs ?? []).filter((d) => !search || d.title.includes(search)),
    [docs, search],
  );

  return (
    <Modal
      title={title}
      open={open}
      width={640}
      onCancel={onCancel}
      onOk={() => onOk(selected as string[], form.getFieldsValue())}
      okText={okText}
      cancelText="取消"
      okButtonProps={{ disabled: selected.length === 0, loading }}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="文档来源说明"
        description="可选择本地知识文档或飞书同步过来的文档；系统将读取文档内容自动生成课程/题目。"
      />
      {extraForm && (
        <div style={{ marginBottom: 12 }}><Form form={form} layout="inline">{extraForm}</Form></div>
      )}
      <Input.Search
        placeholder="搜索文档标题"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ marginBottom: 8 }}
        allowClear
      />
      <Table
        rowKey="id"
        size="small"
        loading={!docs}
        dataSource={filtered}
        pagination={{ pageSize: 8, showSizeChanger: false }}
        rowSelection={{ selectedRowKeys: selected, onChange: setSelected }}
        columns={[
          { title: '文档标题', dataIndex: 'title', ellipsis: true },
          {
            title: '来源',
            dataIndex: 'source',
            width: 90,
            render: (s: string) => (
              <Tag bordered={false} color={s === 'feishu' ? 'blue' : 'default'}>
                {s === 'feishu' ? '飞书' : '本地'}
              </Tag>
            ),
          },
        ]}
      />
    </Modal>
  );
}

// ════════════════════ Tab 2：课程管理 ════════════════════

function CourseTab() {
  const [courses, setCourses] = useState<TrainingAdminCourse[] | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminCourse | null>(null);
  const [fromDocOpen, setFromDocOpen] = useState(false);
  // 首页横幅背景（培训学院顶部）
  const [bannerOpen, setBannerOpen] = useState(false);
  const [banner, setBanner] = useState<{
    attachmentId: string | null;
    crop: CoverCropParams | null;
  }>({ attachmentId: null, crop: null });
  // 报名管理
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollCourse, setEnrollCourse] = useState<TrainingAdminCourse | null>(null);
  const [enrollList, setEnrollList] = useState<TrainingAdminEnrollment[] | null>(null);
  const [enrollFilter, setEnrollFilter] = useState<string>('all');
  const [enrollSelected, setEnrollSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [fromDocLoading, setFromDocLoading] = useState(false);
  const [lessonTarget, setLessonTarget] = useState<TrainingAdminCourse | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [batchAttrOpen, setBatchAttrOpen] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [form] = Form.useForm();
  const [batchForm] = Form.useForm();
  const projects = useProjects();
  const [projectFilter, setProjectFilter] = useState<string | undefined>();

  const load = useCallback(() => {
    trainingAdminApi.listCourses(projectFilter ? { projectId: projectFilter } : undefined)
      .then(setCourses)
      .catch(() => message.error('课程加载失败'));
  }, [projectFilter]);

  useEffect(() => { load(); }, [load]);

  const doBatch = async (action: 'publish' | 'hide' | 'delete' | 'update', extra?: { category?: string; level?: number }) => {
    setBatchLoading(true);
    try {
      const res = await trainingAdminApi.batchCourses({ ids: selectedKeys as string[], action, ...extra });
      message.success(`批量操作完成，影响 ${res.affected} 门课程`);
      setSelectedKeys([]);
      setBatchAttrOpen(false);
      batchForm.resetFields();
      load();
    } catch {
      message.error('批量操作失败');
    } finally {
      setBatchLoading(false);
    }
  };

  const openEdit = (c: TrainingAdminCourse | null) => {
    setEditing(c);
    if (c) {
      form.setFieldsValue({
        title: c.title, summary: c.summary, category: c.category, level: c.level,
        skills: c.skills?.join(', '), icon: c.icon, color: c.color, status: c.status, sortOrder: c.sortOrder,
        projectId: c.projectId ?? undefined,
        coverAttachmentId: c.coverAttachmentId ?? undefined,
        // 一定要回填已保存的裁剪参数：否则点开编辑再保存会把裁剪重置成「铺满居中」
        coverCrop: c.coverCrop ?? undefined,
        enrollmentMode: c.enrollmentMode ?? 'open',
        requireApproval: c.requireApproval ?? false,
        maxEnrollments: c.maxEnrollments ?? undefined,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({
        level: 1, icon: 'book', color: '#1677ff', status: 'published',
        enrollmentMode: 'open', requireApproval: false,
      });
    }
    setEditOpen(true);
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await trainingAdminApi.upsertCourse({
        id: editing?.id,
        ...v,
        projectId: v.projectId || null,
        skills: typeof v.skills === 'string'
          ? v.skills.split(/[,，]/).map((s: string) => s.trim()).filter(Boolean)
          : v.skills,
      });
      message.success(editing ? '课程已更新' : '课程已创建');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleFromDoc = async (docIds: string[], extra: Record<string, unknown>) => {
    setFromDocLoading(true);
    try {
      const c = await trainingAdminApi.createCourseFromDoc({
        docIds,
        title: (extra.title as string) || undefined,
        category: (extra.category as string) || undefined,
        level: (extra.level as number) || undefined,
      });
      message.success(`已根据 ${docIds.length} 篇文档生成课程「${c.title}」`);
      setFromDocOpen(false);
      load();
    } catch {
      message.error('生成失败，请确认所选文档有正文内容');
    } finally {
      setFromDocLoading(false);
    }
  };

  const handleDelete = async (c: TrainingAdminCourse) => {
    try {
      await trainingAdminApi.deleteCourse(c.id);
      message.success('已删除');
      load();
    } catch {
      message.error('删除失败');
    }
  };

  const columns: ColumnsType<TrainingAdminCourse> = [
    {
      title: '课程',
      dataIndex: 'title',
      width: 380,
      render: (_, c) => (
        // 用固定宽度的 flex 容器逐层 overflow:hidden，避免 inline-flex(Space) 被长标题撑破列宽；
        // 纯 CSS 省略 + 原生 title 替代 Typography ellipsis tooltip，hover 与移开表现一致
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, width: '100%', maxWidth: '100%', minWidth: 0 }}>
          <span style={{ flexShrink: 0, lineHeight: 0 }}>
            <CourseIcon name={c.icon} color={c.color} size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
            <div
              title={c.title}
              style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {c.title}
              {(c.enrolledCount ?? 0) > 0 && (
                <Tag bordered={false} color="purple" style={{ marginLeft: 6, fontWeight: 400 }}>
                  {c.enrolledCount} 人已报名
                </Tag>
              )}
            </div>
            <div
              title={c.summary}
              style={{
                fontSize: 12,
                color: '#8c8c8c',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {c.summary}
            </div>
          </div>
        </div>
      ),
    },
    { title: '分类', dataIndex: 'category', width: 110 },
    { title: '归属', dataIndex: 'projectId', width: 130, ellipsis: true, render: (v: string | null) => v ? <Tag bordered={false} color="purple">{projects.find((p) => p.id === v)?.name ?? '项目'}</Tag> : <Tag bordered={false}>通用</Tag> },
    { title: '难度', dataIndex: 'level', width: 100, render: (l: number) => <Tag color="blue">{LEVEL_NAMES[l] ?? `L${l}`}</Tag> },
    { title: '课时', dataIndex: 'lessonCount', width: 70, render: (v: number) => `${v} 节` },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (s: string) => <Tag color={STATUS_COLORS[s] ?? 'default'}>{STATUS_LABELS[s] ?? s}</Tag>,
    },
    { title: '更新时间', dataIndex: 'updatedAt', width: 150, render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text> },
    {
      title: '操作',
      width: 210,
      render: (_, c) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => setLessonTarget(c)}>课时</Button>
          <Button size="small" type="link" onClick={() => { setEnrollCourse(c); setEnrollOpen(true); }}>报名</Button>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(c)}>编辑</Button>
          <Popconfirm title="删除课程将同时删除其课时与关联数据，确定？" onConfirm={() => handleDelete(c)}>
            <Button size="small" type="link" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>新建课程</Button>
        <Button icon={<PictureOutlined />} onClick={() => { trainingAdminApi.getHomeBanner().then(setBanner).catch(() => undefined); setBannerOpen(true); }}>首页横幅背景</Button>
        <Button icon={<RocketOutlined />} onClick={() => setFromDocOpen(true)}>从知识库一键转课</Button>
        <ProjectSelect projects={projects} allowShared value={projectFilter} onChange={setProjectFilter} />
        <Button icon={<ReloadOutlined />} onClick={load} />
        {selectedKeys.length > 0 && (
          <>
            <Button loading={batchLoading} onClick={() => doBatch('publish')}>批量发布（{selectedKeys.length}）</Button>
            <Button loading={batchLoading} onClick={() => doBatch('hide')}>批量隐藏</Button>
            <Button loading={batchLoading} onClick={() => setBatchAttrOpen(true)}>批量改属性</Button>
            <Popconfirm title={`确定删除选中的 ${selectedKeys.length} 门课程？其课时与关联数据将一并删除`} onConfirm={() => doBatch('delete')}>
              <Button danger loading={batchLoading}>批量删除</Button>
            </Popconfirm>
          </>
        )}
      </Space>
      <Table
        rowKey="id"
        loading={!courses}
        dataSource={courses ?? []}
        columns={columns}
        pagination={false}
        tableLayout="fixed"
        scroll={{ x: 1180 }}
        rowSelection={{ selectedRowKeys: selectedKeys, onChange: setSelectedKeys }}
        expandable={{
          expandedRowRender: (c) => (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {c.lessons.map((l) => (
                <Tag key={l.id} bordered={false}>
                  {KIND_LABELS[l.kind] ?? l.kind} · {l.title}（{l.durationMin}min）
                  {l.sourceType === 'feishu' && <Tag color="blue" style={{ marginInlineStart: 4 }}>飞书</Tag>}
                </Tag>
              ))}
              {c.lessons.length === 0 && <Typography.Text type="secondary">暂无课时</Typography.Text>}
            </div>
          ),
        }}
      />

      {/* 新建/编辑课程 */}
      <Modal
        title={editing ? '编辑课程' : '新建课程'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="课程标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input maxLength={60} placeholder="如：新员工入职第一课" />
          </Form.Item>
          <Form.Item name="summary" label="课程简介">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} />
          </Form.Item>
          <Form.Item name="projectId" label="所属项目" extra="不选 = 全体客服通用。课程对所有人员可见，是否能学由下方报名设置决定">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="全体客服通用"
              options={projects.map((pr) => ({ value: pr.id, label: `${pr.name}（${pr.code}）` }))}
            />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="enrollmentMode" label="报名方式" initialValue="open" extra="自由报名=报名即可学；需审核=管理员通过后可学；不开放=不可报名">
                <Select
                  options={[
                    { value: 'open', label: '自由报名' },
                    { value: 'approval', label: '需审核' },
                    { value: 'closed', label: '不开放报名' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="requireApproval" label="需要审核" valuePropName="checked" extra="开启后报名需管理员通过">
                <Switch checkedChildren="需审核" unCheckedChildren="免审核" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="maxEnrollments" label="人数上限" extra="留空 = 不限">
                <InputNumber min={0} style={{ width: '100%' }} placeholder="不限" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="category" label="分类" initialValue="通用">
                <Input placeholder="如：新人培训" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="level" label="难度" initialValue={1}>
                <Select options={[1, 2, 3, 4].map((n) => ({ value: n, label: LEVEL_NAMES[n] }))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="status" label="状态" initialValue="published">
                <Select options={[{ value: 'published', label: '已发布' }, { value: 'hidden', label: '隐藏' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label="卡片背景图" extra="上传后可用鼠标拖动调整取景，裁剪框比例即课程卡封面的实际比例">
            <CoverUploader
              value={form.getFieldValue('coverAttachmentId') ?? null}
              crop={form.getFieldValue('coverCrop') ?? null}
              aspectRatio={COURSE_COVER_ASPECT}
              onUpload={async (f) => {
                const att = await attachmentsApi.upload(f, 'TrainingCourse', editing?.id ?? 'pending');
                form.setFieldsValue({ coverAttachmentId: att.id });
                return att.id;
              }}
              onChange={(v) => {
                form.setFieldsValue({
                  coverAttachmentId: v?.attachmentId ?? null,
                  coverCrop: v
                    ? { scale: v.scale, offsetX: v.offsetX, offsetY: v.offsetY, fit: v.fit }
                    : undefined,
                });
              }}
              srcUrl={(id) => `/api/attachments/training-image/${id}`}
            />
          </Form.Item>
          <Form.Item name="skills" label="技能标签（逗号分隔）">
            <Input placeholder="如：沟通表达, 情绪管理" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item
                name="icon"
                label="图标"
                initialValue="book"
                extra="从内置 SVG 图标中选择，列表与详情页统一按此渲染"
              >
                <Select
                  options={COURSE_ICON_OPTIONS}
                  optionLabelProp="label"
                  popupMatchSelectWidth={180}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="color" label="主题色" initialValue="#1677ff">
                <Select options={THEME_COLOR_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="sortOrder" label="排序权重" initialValue={0}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <EnrollmentModal
        open={enrollOpen}
        course={enrollCourse}
        onClose={() => setEnrollOpen(false)}
      />

      {/* 首页横幅背景设置 */}
      <Modal
        title="培训学院首页横幅背景"
        open={bannerOpen}
        onCancel={() => setBannerOpen(false)}
        onOk={async () => {
          try {
            await trainingAdminApi.saveHomeBanner({
              attachmentId: banner.attachmentId,
              crop: banner.crop,
            });
            message.success('首页横幅背景已保存');
            setBannerOpen(false);
          } catch {
            message.error('保存失败');
          }
        }}
        okText="保存"
        cancelText="取消"
        width={680}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="横幅固定按 6:1 显示，裁剪框的比例与学员端完全一致"
          description="导入普通照片建议「铺满裁切」；导入长条图 / 全景图会自动切换为「完整显示」，按宽度铺开，不再被放大裁掉。"
        />
        <CoverUploader
          value={banner.attachmentId}
          crop={banner.crop}
          aspectRatio={BANNER_ASPECT}
          thumbWidth={260}
          onUpload={async (f) => {
            const att = await attachmentsApi.upload(f, 'TrainingHomeBanner', 'home-banner');
            setBanner((b) => ({ ...b, attachmentId: att.id }));
            return att.id;
          }}
          onChange={(v) =>
            setBanner({
              attachmentId: v?.attachmentId ?? null,
              crop: v
                ? { scale: v.scale, offsetX: v.offsetX, offsetY: v.offsetY, fit: v.fit }
                : null,
            })
          }
          srcUrl={(id) => `/api/attachments/training-image/${id}`}
        />
      </Modal>

      {/* 批量修改属性 */}
      <Modal
        title={`批量修改属性（已选 ${selectedKeys.length} 门课程）`}
        open={batchAttrOpen}
        onCancel={() => setBatchAttrOpen(false)}
        okText="应用"
        cancelText="取消"
        confirmLoading={batchLoading}
        onOk={async () => {
          const v = await batchForm.validateFields();
          if (!v.category?.trim() && !v.level) {
            message.warning('请至少填写一项要修改的属性');
            return;
          }
          doBatch('update', { category: v.category?.trim() || undefined, level: v.level });
        }}
        destroyOnClose
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="留空的字段不会被修改" />
        <Form form={batchForm} layout="vertical" preserve={false}>
          <Form.Item name="category" label="分类">
            <Input placeholder="如：新人培训（留空不修改）" maxLength={30} />
          </Form.Item>
          <Form.Item name="level" label="难度">
            <Select allowClear placeholder="留空不修改" options={[1, 2, 3, 4].map((n) => ({ value: n, label: LEVEL_NAMES[n] }))} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 一键转课 */}
      <DocSelectModal
        open={fromDocOpen}
        title="从知识库文档一键转课"
        okText="生成课程"
        loading={fromDocLoading}
        onCancel={() => setFromDocOpen(false)}
        onOk={(docIds, extra) => handleFromDoc(docIds, extra)}
        extraForm={
          <>
            <Form.Item name="title" label="课程标题">
              <Input placeholder="留空则自动按文档标题生成" style={{ width: 220 }} />
            </Form.Item>
            <Form.Item name="category" label="分类">
              <Input placeholder="默认「通用」" style={{ width: 140 }} />
            </Form.Item>
            <Form.Item name="level" label="难度" initialValue={1}>
              <Select options={[1, 2, 3].map((n) => ({ value: n, label: LEVEL_NAMES[n] }))} style={{ width: 110 }} />
            </Form.Item>
          </>
        }
      />

      {/* 课时管理 */}
      <LessonDrawer course={lessonTarget} onClose={() => setLessonTarget(null)} onChanged={load} />
    </div>
  );
}

const VIDEO_SOURCE_OPTIONS: Array<{ label: string; value: TrainingVideoSource }> = [
  { label: '上传文件', value: 'upload' },
  { label: '哔哩哔哩', value: 'bilibili' },
  { label: '视频直链', value: 'url' },
  { label: 'm3u8 流', value: 'hls' },
  { label: '接口获取', value: 'api' },
];

const VIDEO_SOURCE_LABEL: Record<string, string> = {
  upload: '上传',
  bilibili: 'B站',
  url: '直链',
  hls: 'm3u8',
  api: '接口',
};

/** 整份 HTML 课件页的标记格式：<!--servhub-htmldoc:附件ID--> */
const HTMLDOC_PREFIX = '<!--servhub-htmldoc:';
const HTMLDOC_SUFFIX = '-->';
const isHtmlDocSlide = (entry: string) => entry.startsWith(HTMLDOC_PREFIX) && entry.endsWith(HTMLDOC_SUFFIX);
const htmlDocId = (entry: string) => entry.slice(HTMLDOC_PREFIX.length, entry.length - HTMLDOC_SUFFIX.length);
const IS_FULL_HTML_DOC = /<!doctype\s+html|<html[\s>]/i;

/**
 * 把上传的 HTML 文件转成一页幻灯片：
 * 提取 <style> 内联到页首（导出的 HTML 样式都在 head 里），取 <body> 内容，
 * 去掉 script 与文档骨架标签，保证在放映画布里正常显示。
 */
function extractSlideHtml(raw: string): string {
  const text = raw ?? '';
  const styleBlocks: string[] = [];
  const styleRe = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = styleRe.exec(text)) !== null) styleBlocks.push(m[1]);
  const bodyMatch = text.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch ? bodyMatch[1] : text;
  body = body.replace(/<script[\s\S]*?<\/script>/gi, '');
  body = body.replace(/<!doctype[^>]*>/gi, '');
  body = body.replace(/<\/?html[^>]*>/gi, '').replace(/<\/?head[^>]*>/gi, '').replace(/<\/?body[^>]*>/gi, '');
  const styleBlock = styleBlocks.join('\n').trim();
  const out = (styleBlock ? `<style>${styleBlock}</style>\n` : '') + body.trim();
  return out || text.trim();
}

/** 读取本地 HTML 文本文件（UTF-8） */
function readHtmlFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(extractSlideHtml(String(reader.result ?? '')));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file, 'utf-8');
  });
}

/** "Key: Value" 每行一条 → 对象（请求头） */
function parseHeaderText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  text.split(/\r?\n/).forEach((line) => {
    const idx = line.indexOf(':');
    if (idx <= 0) return;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key && value) out[key] = value;
  });
  return out;
}

/** "key=value" 每行一条 → 对象（接口查询参数） */
function parseQueryText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  text.split(/\r?\n/).forEach((line) => {
    const idx = line.indexOf('=');
    if (idx <= 0) return;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) out[key] = value;
  });
  return out;
}

function stringifyMap(obj?: Record<string, string>, sep = ': '): string {
  return Object.entries(obj ?? {}).map(([k, v]) => `${k}${sep}${v}`).join('\n');
}

function LessonDrawer({ course, onClose, onChanged }: { course: TrainingAdminCourse | null; onClose: () => void; onChanged: () => void }) {
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminCourse['lessons'][number] | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [videoName, setVideoName] = useState('');
  const [videoSource, setVideoSource] = useState<TrainingVideoSource>('upload');
  const [headersText, setHeadersText] = useState('');
  const [queryText, setQueryText] = useState('');
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState('');
  const [preview, setPreview] = useState<TrainingLessonPlayInfo | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const [slides, setSlides] = useState<string[]>([]);
  const [slidesLoading, setSlidesLoading] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [form] = Form.useForm();

  if (!course) return <Drawer open={false} onClose={onClose} />;

  const openEdit = (lesson: TrainingAdminCourse['lessons'][number] | null) => {
    setEditing(lesson);
    setPreview(null);
    setTestError('');
    setSlides([]);
    // HTML PPT：管理列表不带回正文，按需拉课程详情解析幻灯片
    if (lesson?.kind === 'slides' && course) {
      setSlidesLoading(true);
      trainingApi
        .courseDetail(course.id)
        .then((detail) => {
          const hit = detail.lessons.find((l) => l.id === lesson.id);
          if (hit) {
            try {
              const parsed = JSON.parse(hit.content) as unknown;
              setSlides(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [hit.content]);
            } catch {
              setSlides(hit.content.trim() ? [hit.content] : []);
            }
          }
        })
        .catch(() => undefined)
        .finally(() => setSlidesLoading(false));
    }
    if (lesson) {
      const cfg = lesson.videoConfig ?? {};
      setVideoSource(lesson.videoSource ?? 'upload');
      setHeadersText(stringifyMap(cfg.headers));
      setQueryText(stringifyMap(cfg.query, '='));
      // 详情字段需要从课程详情里取；管理端列表的 lessons 只有概要字段，编辑正文时由后端 upsert 接口支持按 id 传
      form.setFieldsValue({
        title: lesson.title,
        kind: lesson.kind,
        durationMin: lesson.durationMin,
        status: lesson.status,
        videoUrl: lesson.videoUrl ?? undefined,
        videoPoster: lesson.videoPoster ?? undefined,
        summary: undefined,
        content: undefined,
        videoConfig: {
          proxy: cfg.proxy,
          allowPrivate: cfg.allowPrivate,
          endpoint: cfg.endpoint,
          method: cfg.method ?? 'GET',
          urlPath: cfg.urlPath ?? 'data.url',
          typePath: cfg.typePath,
          cacheSec: cfg.cacheSec ?? 300,
          body: cfg.body,
        },
      });
      setVideoName(lesson.videoUrl
        ? (lesson.videoSource === 'upload' ? '已上传视频（重新上传可替换）' : lesson.videoUrl)
        : '');
    } else {
      form.resetFields();
      setVideoSource('upload');
      setHeadersText('');
      setQueryText('');
      form.setFieldsValue({
        kind: 'reading',
        durationMin: 10,
        status: 'published',
        videoConfig: { method: 'GET', urlPath: 'data.url', cacheSec: 300 },
      });
      setVideoName('');
    }
    setEditOpen(true);
  };

  const handleVideoUpload = async (file: File) => {
    const isAudio = form.getFieldValue('kind') === 'audio';
    if (!file.type.startsWith(isAudio ? 'audio/' : 'video/')) {
      message.error(isAudio ? '请选择音频文件' : '请选择视频文件');
      return;
    }
    setUploading(true);
    try {
      // 复用老系统附件机制：关联到 TrainingLesson（新建课时尚无 id，先挂到课程上）
      const att = await attachmentsApi.upload(file, 'TrainingLesson', editing?.id ?? course.id);
      form.setFieldsValue({ videoUrl: att.id });
      setVideoName(file.name);
      // 后端上传时已用 ffprobe 探测时长，这里自动回填课时时长（向上取整到分钟）
      const seconds = (att as { durationSec?: number | null }).durationSec;
      if (typeof seconds === 'number' && seconds > 0) {
        const minutes = Math.max(1, Math.ceil(seconds / 60));
        form.setFieldsValue({ durationMin: minutes });
        message.success(
          `${isAudio ? '音频' : '视频'}上传成功，已自动识别时长 ${minutes} 分钟`,
        );
      } else {
        message.success(isAudio ? '音频上传成功' : '视频上传成功');
      }
    } catch {
      message.error(isAudio ? '音频上传失败，请检查文件大小限制' : '视频上传失败，请检查文件大小限制');
    } finally {
      setUploading(false);
    }
  };

  /** 把表单里的视频字段整理成后端要的 videoConfig */
  const buildConfig = (): TrainingVideoConfig => {
    const raw = (form.getFieldValue('videoConfig') ?? {}) as TrainingVideoConfig;
    const cfg: TrainingVideoConfig = {};
    if (videoSource === 'url' || videoSource === 'hls') {
      if (raw.proxy !== undefined) cfg.proxy = raw.proxy;
    }
    if (videoSource === 'api') {
      cfg.endpoint = (raw.endpoint ?? '').trim();
      cfg.method = raw.method ?? 'GET';
      if (raw.urlPath) cfg.urlPath = raw.urlPath.trim();
      if (raw.typePath) cfg.typePath = raw.typePath.trim();
      if (raw.body) cfg.body = raw.body;
      if (raw.cacheSec !== undefined && raw.cacheSec !== null) cfg.cacheSec = Number(raw.cacheSec);
      const query = parseQueryText(queryText);
      if (Object.keys(query).length) cfg.query = query;
    }
    if (raw.allowPrivate) cfg.allowPrivate = true;
    const headers = parseHeaderText(headersText);
    if (Object.keys(headers).length) cfg.headers = headers;
    return cfg;
  };

  const handleTest = async () => {
    const values = form.getFieldsValue(true);
    if (videoSource !== 'upload' && videoSource !== 'api' && !String(values.videoUrl ?? '').trim()) {
      message.warning('请先填写视频地址');
      return;
    }
    if (videoSource === 'api' && !String(values.videoConfig?.endpoint ?? '').trim()) {
      message.warning('请先填写接口地址');
      return;
    }
    setTesting(true);
    setTestError('');
    setPreview(null);
    try {
      const res = await trainingAdminApi.testLessonVideo({
        lessonId: editing?.id,
        videoSource,
        videoUrl: values.videoUrl || null,
        videoConfig: buildConfig(),
      });
      setPreview(res);
      setPreviewKey((k) => k + 1);
      message.success(`解析成功（${res.playType === 'hls' ? 'm3u8 流' : res.playType === 'file' ? '本站文件' : '视频文件'}），耗时 ${res.elapsedMs ?? 0}ms`);
    } catch (err) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
        ?? (err as Error)?.message
        ?? '解析失败';
      setTestError(String(msg));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    const kindNow = String(v.kind ?? 'reading');
    if (kindNow === 'slides' && !slides.some((x) => x.trim())) {
      message.warning('请至少编写一页幻灯片');
      return;
    }
    setSaving(true);
    try {
      await trainingAdminApi.upsertLesson({
        id: editing?.id,
        courseId: course.id,
        ...v,
        ...(kindNow === 'slides' ? { content: JSON.stringify(slides.filter((x) => x.trim())) } : {}),
        videoSource,
        videoUrl: v.videoUrl || null,
        videoConfig: buildConfig(),
      });
      message.success('课时已保存');
      setEditOpen(false);
      onChanged();
      onClose();
    } catch {
      message.error('保存失败，请检查视频配置');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (lesson: TrainingAdminCourse['lessons'][number]) => {
    try {
      await trainingAdminApi.deleteLesson(lesson.id);
      message.success('已删除');
      onChanged();
    } catch {
      message.error('删除失败');
    }
  };

  return (
    <Drawer title={`课时管理 · ${course.title}`} width={720} open={!!course} onClose={onClose}>
      <Button
        type="primary"
        icon={<PlusOutlined />}
        style={{ marginBottom: 12 }}
        onClick={() => openEdit(null)}
      >
        新建课时
      </Button>
      <Table
        rowKey="id"
        size="small"
        dataSource={course.lessons}
        pagination={false}
        columns={[
          {
            title: '课时',
            dataIndex: 'title',
            render: (_, l) => (
              <Space>
                <Tag bordered={false} color="geekblue">{KIND_LABELS[l.kind] ?? l.kind}</Tag>
                <span>{l.title}</span>
                {l.kind === 'video' && (
                  <Tag color={l.videoUrl || l.videoSource === 'api' ? 'green' : 'default'}>
                    {VIDEO_SOURCE_LABEL[l.videoSource] ?? l.videoSource}
                  </Tag>
                )}
                {l.sourceType === 'feishu' && <Tag color="blue">飞书</Tag>}
              </Space>
            ),
          },
          { title: '时长', dataIndex: 'durationMin', width: 80, render: (v: number) => `${v} min` },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (s: string) => <Tag color={STATUS_COLORS[s] ?? 'default'}>{STATUS_LABELS[s] ?? s}</Tag>,
          },
          {
            title: '操作',
            width: 110,
            render: (_, l) => (
              <Space size={4}>
                <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(l)} />
                <Popconfirm title="确定删除该课时？" onConfirm={() => handleDelete(l)}>
                  <Button size="small" type="link" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={editing ? '编辑课时' : '新建课时'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        destroyOnClose
        width={720}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="课时标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input maxLength={60} />
          </Form.Item>

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="kind" label="类型" initialValue="reading">
                <Select options={Object.entries(KIND_LABELS).map(([v, l]) => ({ value: v, label: l }))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="durationMin" label="时长（分钟）" initialValue={10}>
                <InputNumber min={1} max={240} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="status" label="状态" initialValue="published">
                <Select options={[{ value: 'published', label: '已发布' }, { value: 'hidden', label: '隐藏' }]} />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="summary" label="课时摘要">
            <Input.TextArea autoSize={{ minRows: 1, maxRows: 3 }} maxLength={200} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(p, c) => p.kind !== c.kind}>
            {({ getFieldValue }) => getFieldValue('kind') === 'slides' ? null : (
              <Form.Item name="content" label="正文内容（HTML/纯文本）" extra="编辑已有课时留空则不修改正文；支持 HTML 富文本">
                <Input.TextArea autoSize={{ minRows: 6, maxRows: 16 }} />
              </Form.Item>
            )}
          </Form.Item>

          {/* 视频课时：上传 / 直链 / m3u8 / 接口取址 */}
          <Form.Item name="videoUrl" hidden><Input /></Form.Item>

          <Form.Item noStyle shouldUpdate={(p, c) => p.kind !== c.kind}>
            {({ getFieldValue }) => {
              const mediaKind = getFieldValue('kind') as 'video' | 'audio' | 'slides' | string;
              const isAudioKind = mediaKind === 'audio';
              const mediaOptions = isAudioKind
                ? VIDEO_SOURCE_OPTIONS.filter((o) => o.value === 'upload' || o.value === 'url')
                : VIDEO_SOURCE_OPTIONS;
              const mediaLabel = isAudioKind ? '课时音频' : '课时视频';
              if (mediaKind !== 'video' && mediaKind !== 'audio') return null;
              return (
              <Card size="small" title={mediaLabel} style={{ marginBottom: 16 }} loading={isAudioKind ? false : false}>
                <Segmented
                  block
                  options={mediaOptions}
                  value={mediaOptions.some((o) => o.value === videoSource) ? videoSource : 'upload'}
                  onChange={(v) => {
                    const next = v as TrainingVideoSource;
                    setVideoSource(next);
                    setPreview(null);
                    setTestError('');
                    const cfg = form.getFieldValue('videoConfig') ?? {};
                    // m3u8 默认走服务端代理：浏览器直连常见跨域 / 防盗链失败
                    if (next === 'hls' && cfg.proxy === undefined) {
                      form.setFieldsValue({ videoConfig: { ...cfg, proxy: true } });
                    }
                  }}
                />

                <div style={{ marginTop: 12 }}>
                  {videoSource === 'upload' && (
                    <>
                      <Upload.Dragger
                        accept={isAudioKind ? 'audio/*' : 'video/*'}
                        maxCount={1}
                        showUploadList={false}
                        customRequest={({ file, onSuccess, onError }) => {
                          handleVideoUpload(file as File)
                            .then(() => onSuccess?.({}))
                            .catch(onError);
                        }}
                        disabled={uploading}
                      >
                        <p style={{ fontSize: 26, color: '#1677ff', margin: '8px 0' }}>
                          {uploading ? <ReloadOutlined spin /> : <VideoCameraOutlined />}
                        </p>
                        <p style={{ fontWeight: 600 }}>{uploading ? '上传中…' : isAudioKind ? '点击或拖拽音频到此处上传' : '点击或拖拽视频到此处上传'}</p>
                        <p style={{ color: '#8c8c8c', fontSize: 12 }}>{isAudioKind ? '支持 MP3/M4A/WAV 等常见音频格式' : '支持 MP4/WebM 等常见格式'}，大小受系统附件限制</p>
                      </Upload.Dragger>
                      {videoName && (
                        <Space style={{ marginTop: 8 }}>
                          <Tag color="green" icon={<CheckOutlined />}>{videoName}</Tag>
                          <Button
                            size="small"
                            type="link"
                            danger
                            onClick={() => { form.setFieldsValue({ videoUrl: '' }); setVideoName(''); setPreview(null); }}
                          >
                            移除视频
                          </Button>
                        </Space>
                      )}
                    </>
                  )}

                  {videoSource === 'url' && (
                    <Form.Item
                      name="videoUrl"
                      label="视频直链"
                      rules={[{ required: true, message: '请填写视频地址' }]}
                      extra="支持 MP4 / WebM 直链；地址带防盗链或需要鉴权时，打开下方「服务端代理」"
                    >
                      <Input placeholder="https://cdn.example.com/course/lesson1.mp4" />
                    </Form.Item>
                  )}

                  {videoSource === 'hls' && (
                    <Form.Item
                      name="videoUrl"
                      label="m3u8 地址"
                      rules={[{ required: true, message: '请填写 m3u8 地址' }]}
                      extra="浏览器不能直接播放 m3u8，系统会用内置播放器（hls.js）加载；默认走服务端代理以规避跨域与防盗链"
                    >
                      <Input placeholder="https://vod.example.com/live/lesson1/index.m3u8" />
                    </Form.Item>
                  )}

                  {videoSource === 'bilibili' && (
                    <Form.Item
                      name="videoUrl"
                      label="B 站视频"
                      rules={[{ required: true, message: '请填写 BV 号或视频链接' }]}
                      extra="粘贴 B 站视频页完整链接（https://www.bilibili.com/video/BV…?p=2）或直接填 BV 号；分P 链接会自动识别页码。使用 B 站官方嵌入播放器，自动带上 UP 主信息"
                    >
                      <Input placeholder="https://www.bilibili.com/video/BV1xx411c7mD 或 BV1xx411c7mD" />
                    </Form.Item>
                  )}

                  {videoSource === 'bilibili' && (
                    <Form.Item
                      name="videoUrl"
                      label="B 站视频"
                      rules={[{ required: true, message: '请填写 BV 号或视频链接' }]}
                      extra="粘贴 B 站视频页完整链接（https://www.bilibili.com/video/BV…?p=2）或直接填 BV 号；分P 链接会自动识别页码。使用 B 站官方嵌入播放器，自动带上 UP 主信息"
                    >
                      <Input placeholder="https://www.bilibili.com/video/BV1xx411c7mD 或 BV1xx411c7mD" />
                    </Form.Item>
                  )}

                  {videoSource === 'api' && (
                    <>
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message="由服务端请求接口取播放地址"
                        description="填写接口地址与 JSON 取值路径（如 data.playInfo[0].playURL）。密钥放在请求头里不会下发到浏览器；解析结果会按缓存时长复用，避免每次播放都打接口。"
                      />
                      <Row gutter={12}>
                        <Col span={16}>
                          <Form.Item
                            name={['videoConfig', 'endpoint']}
                            label="接口地址"
                            rules={[{ required: true, message: '请填写接口地址' }]}
                          >
                            <Input placeholder="https://api.example.com/vod/playinfo?videoId=123" />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item name={['videoConfig', 'method']} label="请求方法" initialValue="GET">
                            <Select options={[{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }]} />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={12}>
                        <Col span={12}>
                          <Form.Item
                            name={['videoConfig', 'urlPath']}
                            label="播放地址取值路径"
                            initialValue="data.url"
                            extra="支持 a.b[0].c 形式"
                          >
                            <Input placeholder="data.playInfo[0].playURL" />
                          </Form.Item>
                        </Col>
                        <Col span={12}>
                          <Form.Item name={['videoConfig', 'typePath']} label="类型路径（可选）" extra="返回 hls/mp4 时用于判定播放方式">
                            <Input placeholder="data.playInfo[0].format" />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={12}>
                        <Col span={12}>
                          <Form.Item name={['videoConfig', 'cacheSec']} label="解析缓存（秒）" initialValue={300}>
                            <InputNumber min={0} max={7200} style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={12}>
                          <Form.Item label="查询参数（每行 key=value）">
                            <Input.TextArea
                              value={queryText}
                              onChange={(e) => setQueryText(e.target.value)}
                              autoSize={{ minRows: 2, maxRows: 4 }}
                              placeholder={'videoId=123\ntpl=hd'}
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item
                        noStyle
                        shouldUpdate={(p, c) => p.videoConfig?.method !== c.videoConfig?.method}
                      >
                        {({ getFieldValue: get }) => (get(['videoConfig', 'method']) === 'POST' ? (
                          <Form.Item name={['videoConfig', 'body']} label="请求体（JSON）">
                            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder='{"videoId":"123"}' />
                          </Form.Item>
                        ) : null)}
                      </Form.Item>
                    </>
                  )}
                </div>

                {videoSource !== 'upload' && (
                  <Row gutter={12} style={{ marginTop: 4 }}>
                    {(videoSource === 'url' || videoSource === 'hls') && (
                      <Col span={8}>
                        <Form.Item
                          name={['videoConfig', 'proxy']}
                          label="服务端代理"
                          valuePropName="checked"
                          extra={videoSource === 'hls' ? '默认开启' : '跨域/防盗链时开启'}
                        >
                          <Switch size="small" />
                        </Form.Item>
                      </Col>
                    )}
                    <Col span={8}>
                      <Form.Item
                        name={['videoConfig', 'allowPrivate']}
                        label="允许内网地址"
                        valuePropName="checked"
                        extra="自建媒体服务器时开启"
                      >
                        <Switch size="small" />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item name="videoPoster" label="封面（可选）" extra="留空用视频首帧">
                        <Input placeholder="https://.../cover.jpg" />
                      </Form.Item>
                    </Col>
                  </Row>
                )}

                {videoSource !== 'upload' && (
                  <Form.Item label="拉流请求头（每行 Key: Value，可选）" extra="如 Referer、User-Agent、Authorization，由服务端携带，不会暴露给浏览器">
                    <Input.TextArea
                      value={headersText}
                      onChange={(e) => setHeadersText(e.target.value)}
                      autoSize={{ minRows: 2, maxRows: 4 }}
                      placeholder={'Referer: https://example.com\nAuthorization: Bearer xxx'}
                    />
                  </Form.Item>
                )}

                <Space wrap>
                  <Button icon={<PlayCircleOutlined />} loading={testing} onClick={handleTest}>
                    测试播放地址
                  </Button>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    保存前先测一下，能出画面再保存
                  </Typography.Text>
                </Space>

                {testError && (
                  <Alert type="error" showIcon style={{ marginTop: 12 }} message="解析失败" description={testError} />
                )}

                {preview && (
                  <div style={{ marginTop: 12 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      解析结果：{preview.playType === 'hls' ? 'm3u8 流' : preview.playType === 'file' ? '本站附件' : '视频文件'}
                      {preview.proxied ? ' · 走服务端代理' : ''}
                      {preview.warning ? ` · ${preview.warning}` : ''}
                    </Typography.Text>
                    <div style={{ marginTop: 8 }}>
                      <TrainingVideoPlayer
                        key={previewKey}
                        lessonId={editing?.id ?? 'preview'}
                        info={preview}
                        height={300}
                      />
                    </div>
                  </div>
                )}
              </Card>
              );
            }}
          </Form.Item>

          {/* HTML PPT：逐页 HTML 幻灯片编辑 */}
          <Form.Item noStyle shouldUpdate={(p, c) => p.kind !== c.kind}>
            {({ getFieldValue }) => getFieldValue('kind') === 'slides' ? (
              <Card
                size="small"
                title={`HTML 幻灯片（${slides.length} 页）`}
                style={{ marginBottom: 16 }}
                loading={slidesLoading}
                extra={
                  <Space size={6} wrap>
                    <Upload
                      accept=".html,.htm"
                      showUploadList={false}
                      disabled={uploadingDoc}
                      beforeUpload={(file) => {
                        setUploadingDoc(true);
                        attachmentsApi
                          .upload(file as File, 'TrainingLesson', editing?.id ?? course.id)
                          .then((att) => {
                            setSlides((prev) => [...prev, `${HTMLDOC_PREFIX}${att.id}${HTMLDOC_SUFFIX}`]);
                            message.success('HTML 课件已上传，将整份嵌入播放');
                          })
                          .catch(() => message.error('课件上传失败，请检查文件大小限制'))
                          .finally(() => setUploadingDoc(false));
                        return false;
                      }}
                    >
                      <Button size="small" icon={<UploadOutlined />} loading={uploadingDoc}>上传整份 HTML 课件</Button>
                    </Upload>
                    <Upload
                      multiple
                      accept=".html,.htm"
                      showUploadList={false}
                      beforeUpload={(file, fileList) => {
                        // 只在首个文件触发整批处理，保证按选择顺序追加（每个文件一页）
                        if (file === fileList[0]) {
                          void (async () => {
                            try {
                              const pages: string[] = [];
                              let skippedDocs = 0;
                              for (const f of fileList) {
                                const raw = await new Promise<string>((resolve, reject) => {
                                  const reader = new FileReader();
                                  reader.onload = () => resolve(String(reader.result ?? ''));
                                  reader.onerror = () => reject(reader.error);
                                  reader.readAsText(f as File, 'utf-8');
                                });
                                // 完整 HTML 课件（自带翻页/缩放）必须走附件嵌入，拆页会丢失交互
                                if (IS_FULL_HTML_DOC.test(raw)) {
                                  skippedDocs += 1;
                                  continue;
                                }
                                pages.push(extractSlideHtml(raw));
                              }
                              if (pages.length) setSlides((prev) => [...prev, ...pages]);
                              if (skippedDocs > 0) {
                                message.warning(
                                  `${skippedDocs} 个完整 HTML 课件已跳过：请用「上传整份 HTML 课件」导入，才能保留翻页交互`,
                                );
                              } else if (pages.length) {
                                message.success(`已从 HTML 文件导入 ${pages.length} 页`);
                              }
                            } catch {
                              message.error('导入 HTML 文件失败');
                            }
                          })();
                        }
                        return false;
                      }}
                    >
                      <Button size="small" icon={<UploadOutlined />}>导入 HTML 文件</Button>
                    </Upload>
                    <Button
                      size="small"
                      type="primary"
                      icon={<PlusOutlined />}
                      onClick={() => setSlides((prev) => [...prev, '<h2>新幻灯片标题</h2>\n<p>这一页的内容…</p>'])}
                    >
                      添加一页
                    </Button>
                  </Space>
                }
              >
                {slides.length === 0 && (
                  <Typography.Text type="secondary">
                    还没有幻灯片。点击「导入 HTML 文件」上传做好的 .html（每个文件一页，可多选按顺序导入），
                    或「添加一页」手写 HTML；学员端用左右方向键或按钮翻页。
                  </Typography.Text>
                )}
                {slides.map((html, idx) => (
                  <Card
                    key={idx}
                    type="inner"
                    size="small"
                    title={`第 ${idx + 1} 页`}
                    style={{ marginBottom: 10 }}
                    extra={
                      <Space size={0}>
                        <Button size="small" type="link" disabled={idx === 0} onClick={() => setSlides((prev) => {
                          const next = [...prev];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          return next;
                        })}>上移</Button>
                        <Button size="small" type="link" disabled={idx === slides.length - 1} onClick={() => setSlides((prev) => {
                          const next = [...prev];
                          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                          return next;
                        })}>下移</Button>
                        <Button size="small" type="link" danger onClick={() => setSlides((prev) => prev.filter((_, i) => i !== idx))}>删除</Button>
                      </Space>
                    }
                  >
                    {isHtmlDocSlide(html) ? (
                      <>
                        <iframe
                          title={`课件预览 ${idx + 1}`}
                          src={`/api/attachments/training-doc/${htmlDocId(html)}`}
                          style={{
                            width: '100%',
                            height: 240,
                            border: '1px solid var(--servhub-divider, #eee)',
                            borderRadius: 6,
                            background: '#fff',
                          }}
                        />
                        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
                          整份 HTML 课件（附件 {htmlDocId(html)}），学员端原样嵌入播放，保留课件自带的翻页与缩放。
                        </Typography.Text>
                      </>
                    ) : (
                      <Input.TextArea
                        value={html}
                        onChange={(e) => setSlides((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
                        autoSize={{ minRows: 4, maxRows: 14 }}
                        placeholder={'<h2>页面标题</h2>\n<ul><li>要点一</li><li>要点二</li></ul>\n<img src="https://..." style="max-width:100%" />'}
                      />
                    )}
                  </Card>
                ))}
              </Card>
            ) : null}
          </Form.Item>
        </Form>
      </Modal>
    </Drawer>
  );
}

// ════════════════════ Tab 3：题库审核 ════════════════════

function QuestionTab() {
  const [data, setData] = useState<Paginated<TrainingAdminQuestion> | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<{
    status?: string; skillTag?: string; sourceType?: string; search?: string; page: number; pageSize: number;
  }>({ page: 1, pageSize: 10 });
  const [tags, setTags] = useState<string[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [genOpen, setGenOpen] = useState(false);
  const [genLoading, setGenLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewItems, setPreviewItems] = useState<QuizgenPreviewItem[] | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [pendingDocIds, setPendingDocIds] = useState<string[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminQuestion | null>(null);
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [form] = Form.useForm();
  const [importOpen, setImportOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [llmOpen, setLlmOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  // 批量编辑
  const [batchEditOpen, setBatchEditOpen] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchFormInst] = Form.useForm();
  const projects = useProjects();
  const [projectFilter, setProjectFilter] = useState<string | undefined>();

  const load = useCallback(() => {
    setLoading(true);
    trainingAdminApi.listQuestions({ ...filters, projectId: projectFilter })
      .then(setData)
      .catch(() => message.error('题目加载失败'))
      .finally(() => setLoading(false));
  }, [filters, projectFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    trainingAdminApi.skillTags().then(setTags).catch(() => undefined);
  }, []);

  const doExport = async (format: 'json' | 'csv') => {
    setExporting(true);
    try {
      const res = await trainingAdminApi.exportQuestions({
        status: filters.status,
        skillTag: filters.skillTag,
        sourceType: filters.sourceType,
        search: filters.search,
      });
      downloadQuestions(res.items, format);
      message.success(`已导出 ${res.count} 道题（按当前筛选条件）`);
    } catch {
      message.error('导出失败');
    } finally {
      setExporting(false);
    }
  };

  const doBatchDelete = async () => {
    try {
      const res = await trainingAdminApi.batchDeleteQuestions(selectedKeys as string[]);
      message.success(`已删除 ${res.deleted} 道题`);
      setSelectedKeys([]);
      load();
    } catch {
      message.error('批量删除失败');
    }
  };

  /** 批量编辑：只把填写过的项提交给后端，留空的保持原样 */
  const doBatchEdit = async () => {
    const v = await batchFormInst.validateFields();
    const ids = selectedKeys as string[];
    if (ids.length === 0) return;
    const payload: {
      ids: string[];
      type?: string;
      difficulty?: number;
      skillTag?: string;
      status?: string;
      projectId?: string | null;
    } = { ids };
    if (v.type) payload.type = v.type;
    if (typeof v.difficulty === 'number') payload.difficulty = v.difficulty;
    if (typeof v.skillTag === 'string' && v.skillTag.trim()) payload.skillTag = v.skillTag.trim();
    if (v.status) payload.status = v.status;
    if (v.projectId && v.projectId !== '__keep__') {
      payload.projectId = v.projectId === 'shared' ? null : v.projectId;
    }
    const touched = ['type', 'difficulty', 'skillTag', 'status']
      .some((k) => payload[k as keyof typeof payload] !== undefined);
    if (!touched && payload.projectId === undefined) {
      message.warning('请至少填写一项要修改的内容');
      return;
    }
    setBatchSaving(true);
    try {
      const res = await trainingAdminApi.batchUpdateQuestions(payload);
      message.success(`已更新 ${res.updated} 道题目`);
      setBatchEditOpen(false);
      batchFormInst.resetFields();
      setSelectedKeys([]);
      load();
    } catch (e) {
      message.error((e as { message?: string })?.message || '批量编辑失败');
    } finally {
      setBatchSaving(false);
    }
  };

  const doPreview = async (docIds: string[]) => {
    setPendingDocIds(docIds);
    setPreviewLoading(true);
    try {
      const res = await trainingAdminApi.quizgenPreview({ docIds });
      setPreviewItems(res.items);
      setPreviewOpen(true);
    } catch {
      message.error('预览失败，请确认文档有正文内容');
    } finally {
      setPreviewLoading(false);
    }
  };

  const doGenerate = async (docIds: string[]) => {
    setGenLoading(true);
    try {
      const res = await trainingAdminApi.quizgenGenerate({ docIds });
      message.success(`已从 ${res.docCount} 篇文档生成 ${res.created} 道题目（草稿），请审核后发布`);
      setGenOpen(false);
      load();
    } catch {
      message.error('生成失败，请确认文档有正文内容');
    } finally {
      setGenLoading(false);
    }
  };

  const openEdit = (q: TrainingAdminQuestion | null) => {
    setEditing(q);
    if (q) {
      form.setFieldsValue({
        type: q.type, stem: q.stem, answer: q.answer, explanation: q.explanation,
        difficulty: q.difficulty, skillTag: q.skillTag, status: q.status,
        projectId: q.projectId ?? undefined,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({ type: 'single', difficulty: 2, status: 'draft' });
    }
    setEditOpen(true);
  };

  const handleSaveQuestion = async () => {
    const v = await form.validateFields();
    // 单选/判断题处理选项
    let options = v.optionsJson;
    let answer = v.answer;
    if (v.type === 'single') {
      try {
        options = JSON.parse(v.optionsJson ?? '[]') as Array<{ key: string; text: string }>;
      } catch {
        message.error('选项格式错误，应为 JSON 数组');
        return;
      }
    } else {
      options = [];
    }
    if (v.type === 'judge') answer = v.answer === '对' || v.answer === 'true' ? '对' : '错';
    setSavingQuestion(true);
    try {
      await trainingAdminApi.upsertQuestion({
        id: editing?.id,
        type: v.type,
        stem: v.stem,
        options,
        answer,
        explanation: v.explanation,
        difficulty: v.difficulty,
        skillTag: v.skillTag,
        status: v.status,
        projectId: v.projectId || null,
      });
      message.success('题目已保存');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleReview = async (q: TrainingAdminQuestion, action: 'approve' | 'reject') => {
    try {
      await trainingAdminApi.reviewQuestion(q.id, action);
      message.success(action === 'approve' ? '已通过' : '已禁用');
      load();
    } catch {
      message.error('操作失败');
    }
  };

  const columns: ColumnsType<TrainingAdminQuestion> = [
    {
      title: '题目',
      dataIndex: 'stem',
      // 显式列宽 + 单元格省略：不写 width 时浏览器按内容抢宽度，
      // 长题干会把「来源」等列挤到屏幕外，表格看起来像错位
      width: 360,
      ellipsis: true,
      render: (_, q) => (
        <Space size={6}>
          <Tag bordered={false} color="geekblue">{QUESTION_TYPE_LABELS[q.type] ?? q.type}</Tag>
          <Typography.Text ellipsis style={{ maxWidth: 300 }}>{q.stem}</Typography.Text>
        </Space>
      ),
    },
    { title: '技能标签', dataIndex: 'skillTag', width: 100, ellipsis: true, render: (t: string) => t ? <Tag color="cyan" bordered={false}>{t}</Tag> : '-' },
    { title: '难度', dataIndex: 'difficulty', width: 70, render: (d: number) => <Stars value={Math.min(d, 3)} /> },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (s: string) => <Tag color={STATUS_COLORS[s] ?? 'default'}>{STATUS_LABELS[s] ?? s}</Tag>,
    },
    {
      title: '来源',
      width: 150,
      ellipsis: true,
      render: (_, q) => (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {q.sourceType === 'feishu' ? '飞书' : q.sourceType === 'local' ? '本地知识' : q.sourceType === 'manual' ? '手动' : q.sourceType}
          {q.sourceDocTitle ? ` · ${q.sourceDocTitle}` : ''}
        </Typography.Text>
      ),
    },
    { title: '创建时间', dataIndex: 'createdAt', width: 150, render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text> },
    {
      title: '操作',
      width: 240,
      fixed: 'right',
      render: (_, q) => (
        <Space size={0}>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(q)}>编辑</Button>
          {q.status === 'draft' && (
            <Button size="small" type="link" style={{ color: '#059669' }} onClick={() => handleReview(q, 'approve')}>通过</Button>
          )}
          {q.status === 'approved' && (
            <Button size="small" type="link" icon={<StopOutlined />} onClick={() => handleReview(q, 'reject')}>禁用</Button>
          )}
          <Popconfirm title="确定删除该题目？" onConfirm={async () => {
            try { await trainingAdminApi.deleteQuestion(q.id); message.success('已删除'); load(); }
            catch { message.error('删除失败'); }
          }}>
            <Button size="small" type="link" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <ProjectSelect projects={projects} allowShared value={projectFilter} onChange={setProjectFilter} />
        <Select
          placeholder="状态"
          allowClear
          style={{ width: 120 }}
          value={filters.status}
          onChange={(v) => setFilters((f) => ({ ...f, status: v, page: 1 }))}
          options={Object.entries(STATUS_LABELS).filter(([k]) => k !== 'hidden' && k !== 'published').map(([v, l]) => ({ value: v, label: l }))}
        />
        <Select
          placeholder="技能标签"
          allowClear
          style={{ width: 140 }}
          value={filters.skillTag}
          onChange={(v) => setFilters((f) => ({ ...f, skillTag: v, page: 1 }))}
          options={tags.map((t) => ({ value: t, label: t }))}
        />
        <Select
          placeholder="来源"
          allowClear
          style={{ width: 130 }}
          value={filters.sourceType}
          onChange={(v) => setFilters((f) => ({ ...f, sourceType: v, page: 1 }))}
          options={[
            { value: 'feishu', label: '飞书文档' },
            { value: 'local', label: '本地知识' },
            { value: 'manual', label: '手动创建' },
          ]}
        />
        <Input.Search
          placeholder="搜索题干"
          allowClear
          style={{ width: 220 }}
          onSearch={(v) => setFilters((f) => ({ ...f, search: v || undefined, page: 1 }))}
        />
        <Button type="primary" icon={<RocketOutlined />} onClick={() => setGenOpen(true)}>一键出题</Button>
        <Button
          disabled={selectedKeys.length === 0}
          onClick={async () => {
            try {
              const res = await trainingAdminApi.batchApprove(selectedKeys as string[]);
              message.success(`已批量通过 ${res.approved} 道题目`);
              setSelectedKeys([]);
              load();
            } catch {
              message.error('批量操作失败');
            }
          }}
        >
          批量通过（{selectedKeys.length}）
        </Button>
        <Button
          icon={<EditOutlined />}
          disabled={selectedKeys.length === 0}
          onClick={() => {
            batchFormInst.resetFields();
            batchFormInst.setFieldsValue({ projectId: '__keep__' });
            setBatchEditOpen(true);
          }}
        >
          批量编辑（{selectedKeys.length}）
        </Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedKeys.length} 道题？`}
          description="删除后不可恢复；若这些题已被考试选用，考试中的对应题目会失效，请重新配题。"
          onConfirm={doBatchDelete}
          okText="确认删除"
          okButtonProps={{ danger: true }}
        >
          <Button danger icon={<DeleteOutlined />} disabled={selectedKeys.length === 0}>
            批量删除（{selectedKeys.length}）
          </Button>
        </Popconfirm>
        <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>导入</Button>
        <Dropdown
          menu={{
            items: [
              { key: 'json', label: '导出 JSON（可再导入）' },
              { key: 'csv', label: '导出 CSV（Excel 可编辑）' },
            ],
            onClick: ({ key }) => doExport(key as 'json' | 'csv'),
          }}
        >
          <Button icon={<DownloadOutlined />} loading={exporting}>导出</Button>
        </Dropdown>
        <Button icon={<BulbOutlined />} onClick={() => setAiOpen(true)}>AI 智能出题</Button>
        <Button icon={<SettingOutlined />} onClick={() => setLlmOpen(true)}>AI 设置</Button>
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={data?.items ?? []}
        columns={columns}
        // 固定列宽总和，窄屏横向滚动，避免列被内容挤到屏幕外
        scroll={{ x: 1160 }}
        // 批量删除要能选中任意状态；批量通过由后端只对 draft 生效
        rowSelection={{ selectedRowKeys: selectedKeys, onChange: setSelectedKeys }}
        pagination={{
          current: data?.pagination.page ?? filters.page,
          // 每页条数必须跟着筛选状态走：写死 pageSize 时切到 100 条/页会让分页器与数据错位，表格变空白
          pageSize: filters.pageSize,
          total: data?.pagination.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50, 100],
          showTotal: (t) => `共 ${t} 题`,
          onChange: (p, ps) => setFilters((f) => (
            ps !== f.pageSize ? { ...f, pageSize: ps, page: 1 } : { ...f, page: p }
          )),
        }}
      />

      {/* 一键出题（选文档 → 直接生成） */}
      <DocSelectModal
        open={genOpen}
        title="按知识文档一键出题"
        okText="预览题目"
        loading={genLoading || previewLoading}
        onCancel={() => setGenOpen(false)}
        onOk={(docIds) => doPreview(docIds)}
      />

      {/* 出题预览 */}
      <Modal
        title={`出题预览（${previewItems?.length ?? 0} 题）`}
        open={previewOpen}
        width={720}
        onCancel={() => setPreviewOpen(false)}
        okText="确认生成入库"
        cancelText="放弃"
        okButtonProps={{ loading: genLoading }}
        onOk={async () => {
          await doGenerate(pendingDocIds);
          setPreviewOpen(false);
        }}
      >
        {!previewItems && <Skeleton active />}
        {previewItems?.length === 0 && <Empty description="未能从所选文档生成题目，可换选内容更丰富的文档" />}
        {previewItems?.map((it, i) => (
          <Card key={i} size="small" style={{ marginBottom: 8 }}>
            <Space size={6} style={{ marginBottom: 4 }}>
              <Tag bordered={false} color="geekblue">{QUESTION_TYPE_LABELS[it.type] ?? it.type}</Tag>
              <Tag color="cyan" bordered={false}>{it.skillTag}</Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>来源：{it.sourceDocTitle}</Typography.Text>
            </Space>
            <div style={{ fontWeight: 600 }}>{it.stem}</div>
            {it.options.length > 0 && (
              <div style={{ color: '#595959', fontSize: 13, marginTop: 4 }}>
                {it.options.map((o) => <div key={o.key}>{o.key}. {o.text}</div>)}
              </div>
            )}
            <div style={{ marginTop: 4, fontSize: 13 }}>
              答案：<b style={{ color: '#059669' }}>{it.answer}</b>
              {it.explanation && <span style={{ color: '#8c8c8c' }}>（{it.explanation}）</span>}
            </div>
          </Card>
        ))}
      </Modal>

      {/* 编辑题目 */}
      <Modal
        title={editing ? '编辑题目' : '新建题目'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSaveQuestion}
        confirmLoading={savingQuestion}
        okText="保存"
        cancelText="取消"
        width={640}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="type" label="题型" initialValue="single" rules={[{ required: true }]}>
                <Select
                  options={Object.entries(QUESTION_TYPE_LABELS).map(([v, l]) => ({ value: v, label: l }))}
                  onChange={() => form.setFieldsValue({ optionsJson: undefined })}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="difficulty" label="难度（1-5）" initialValue={2}>
                <InputNumber min={1} max={5} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="skillTag" label="技能标签">
                <Input placeholder="如：沟通表达" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="stem" label="题干" rules={[{ required: true, message: '请输入题干' }]}>
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(p, c) => p.type !== c.type}>
            {({ getFieldValue }) => {
              const type = getFieldValue('type');
              if (type === 'single') {
                return (
                  <>
                    <Form.Item
                      name="optionsJson"
                      label="选项（JSON 数组）"
                      extra='格式：[{"key":"A","text":"选项内容"},...]，至少 2 项'
                      rules={[{ required: true, message: '请填写选项' }]}
                    >
                      <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} placeholder='[{"key":"A","text":"..."},{"key":"B","text":"..."}]' />
                    </Form.Item>
                    <Form.Item name="answer" label="正确答案（选项 key，如 A）" rules={[{ required: true }]}>
                      <Input placeholder="A" style={{ width: 120 }} />
                    </Form.Item>
                  </>
                );
              }
              if (type === 'judge') {
                return (
                  <Form.Item name="answer" label="正确答案" initialValue="对" rules={[{ required: true }]}>
                    <Select options={[{ value: '对', label: '对' }, { value: '错', label: '错' }]} style={{ width: 120 }} />
                  </Form.Item>
                );
              }
              return (
                <Form.Item name="answer" label="参考答案（文本）" rules={[{ required: true }]}>
                  <Input />
                </Form.Item>
              );
            }}
          </Form.Item>
          <Form.Item name="explanation" label="答案解析">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="projectId" label="所属项目" extra="不选 = 全体客服通用；选项目后只在该项目的练习/考试里出现">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="全体客服通用"
                  options={projects.map((pr) => ({ value: pr.id, label: `${pr.name}（${pr.code}）` }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="status" label="状态" initialValue="draft">
                <Select options={[{ value: 'draft', label: '草稿' }, { value: 'approved', label: '已通过' }, { value: 'disabled', label: '禁用' }]} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 批量编辑题目：留空的字段保持原样 */}
      <Modal
        title={`批量编辑题目（已选 ${selectedKeys.length} 道）`}
        open={batchEditOpen}
        onCancel={() => setBatchEditOpen(false)}
        onOk={doBatchEdit}
        confirmLoading={batchSaving}
        okText="应用修改"
        cancelText="取消"
        width={560}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="只修改填写过的项目，留空的保持原样"
        />
        <Form form={batchFormInst} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="type" label="题型">
                <Select
                  allowClear
                  placeholder="不修改"
                  options={Object.entries(QUESTION_TYPE_LABELS).map(([v, l]) => ({ value: v, label: l }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="difficulty" label="难度（1-5）">
                <InputNumber min={1} max={5} style={{ width: '100%' }} placeholder="不修改" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="skillTag" label="技能标签">
                <AutoComplete
                  allowClear
                  placeholder="不修改"
                  options={tags.map((t) => ({ value: t }))}
                  filterOption={(input, option) => String(option?.value ?? '').includes(input)}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="status" label="状态">
                <Select
                  allowClear
                  placeholder="不修改"
                  options={[
                    { value: 'draft', label: '草稿' },
                    { value: 'approved', label: '已通过' },
                    { value: 'disabled', label: '禁用' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="projectId" label="所属项目" extra="选「全体客服通用」会清空这些题原有的项目归属">
            <Select
              placeholder="不修改"
              options={[
                { value: '__keep__', label: '不修改' },
                { value: 'shared', label: '全体客服通用' },
                ...projects.map((pr) => ({ value: pr.id, label: `${pr.name}（${pr.code}）` })),
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* 导入 / 导出使用同一套题目结构，可先导出再改完导回来 */}
      <ImportQuestionsModal open={importOpen} onCancel={() => setImportOpen(false)} onDone={load} />
      <LlmConfigModal open={llmOpen} onCancel={() => setLlmOpen(false)} onSaved={() => undefined} />
      <AiQuestionModal
        open={aiOpen}
        onCancel={() => setAiOpen(false)}
        onDone={load}
        onOpenSettings={() => setLlmOpen(true)}
      />
    </div>
  );
}

// ════════════════════ Tab 4：试卷管理 ════════════════════

// ════════════════════ 演练场景：阶段 / 话术选项编辑器 + AI 生成 ════════════════════

type ScenarioStage = TrainingScenarioStage;

const sfLabel = { fontSize: 12, color: '#8c8c8c', marginBottom: 4 };

const cloneStages = (list?: ScenarioStage[]): ScenarioStage[] =>
  JSON.parse(JSON.stringify(list ?? [])) as ScenarioStage[];

const emptyStage = (index: number): ScenarioStage => ({
  name: `第 ${index + 1} 阶段`,
  goal: '',
  customer: '',
  options: [
    { text: '', score: 9, feedback: '' },
    { text: '', score: 5, feedback: '' },
    { text: '', score: 1, feedback: '' },
  ],
});

/** 保存前校验：阶段、客户台词、话术文本、最佳话术档位 */
function validateStages(list: ScenarioStage[]): string | null {
  for (let i = 0; i < list.length; i += 1) {
    const s = list[i];
    if (!s.name?.trim() || !s.customer?.trim()) return `第 ${i + 1} 阶段：阶段名称和客户发言不能为空`;
    if (!s.options || s.options.length < 2) return `第 ${i + 1} 阶段：至少需要 2 个话术选项`;
    for (let j = 0; j < s.options.length; j += 1) {
      if (!s.options[j].text?.trim()) return `第 ${i + 1} 阶段第 ${j + 1} 个话术不能为空`;
    }
    if (!s.options.some((o) => Number(o.score) >= 8)) return `第 ${i + 1} 阶段：需要一个 8 分以上的最佳话术`;
  }
  return null;
}

/** 阶段与话术选项编辑器：新增 / 删除 / 排序 / 逐项编辑 */
function StageEditor({
  value,
  onChange,
}: {
  value: ScenarioStage[];
  onChange: (next: ScenarioStage[]) => void;
}) {
  const patchStage = (si: number, patch: Partial<ScenarioStage>) => {
    onChange(value.map((s, i) => (i === si ? { ...s, ...patch } : s)));
  };
  const patchOption = (si: number, oi: number, patch: Partial<ScenarioStage['options'][number]>) => {
    onChange(value.map((s, i) => (
      i === si
        ? { ...s, options: s.options.map((o, j) => (j === oi ? { ...o, ...patch } : o)) }
        : s
    )));
  };
  const moveStage = (si: number, delta: number) => {
    const target = si + delta;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    [next[si], next[target]] = [next[target], next[si]];
    onChange(next);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {value.length === 0 && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="还没有阶段。可以点「AI 生成」一键起草，或手动新增阶段。"
        />
      )}
      {value.map((stage, si) => (
        <Card
          key={si}
          size="small"
          title={<Space size={6}><Tag color="blue">阶段 {si + 1}</Tag><b>{stage.name || '（未命名）'}</b></Space>}
          extra={
            <Space size={2}>
              <Button size="small" type="text" disabled={si === 0} onClick={() => moveStage(si, -1)}>↑</Button>
              <Button size="small" type="text" disabled={si === value.length - 1} onClick={() => moveStage(si, 1)}>↓</Button>
              <Popconfirm title="删除该阶段？" onConfirm={() => onChange(value.filter((_, i) => i !== si))}>
                <Button size="small" type="text" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            </Space>
          }
        >
          <Row gutter={12}>
            <Col span={12}>
              <div style={sfLabel}>阶段名称</div>
              <Input
                value={stage.name}
                maxLength={40}
                placeholder="如：安抚情绪"
                onChange={(e) => patchStage(si, { name: e.target.value })}
              />
            </Col>
            <Col span={12}>
              <div style={sfLabel}>本阶段目标</div>
              <Input
                value={stage.goal}
                maxLength={80}
                placeholder="如：先承接情绪，再确认事实"
                onChange={(e) => patchStage(si, { goal: e.target.value })}
              />
            </Col>
          </Row>
          <div style={{ marginTop: 10 }}>
            <div style={sfLabel}>客户发言（本轮客户说的话）</div>
            <Input.TextArea
              value={stage.customer}
              autoSize={{ minRows: 2, maxRows: 4 }}
              placeholder="如：我昨天就下单了，到现在还没发货，你们到底怎么回事？"
              onChange={(e) => patchStage(si, { customer: e.target.value })}
            />
          </div>
          <div style={{ ...sfLabel, marginTop: 12, marginBottom: 8, fontWeight: 600 }}>
            话术选项（建议 3 个：最佳 / 中庸 / 错误）
          </div>
          {stage.options.map((opt, oi) => (
            <div key={oi} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
              <Tag bordered={false} style={{ marginTop: 4, flexShrink: 0 }}>{oi + 1}</Tag>
              <Input.TextArea
                style={{ flex: 2 }}
                value={opt.text}
                autoSize={{ minRows: 1, maxRows: 3 }}
                placeholder="客服可选话术"
                onChange={(e) => patchOption(si, oi, { text: e.target.value })}
              />
              <div style={{ width: 76, flexShrink: 0 }}>
                <div style={sfLabel}>得分</div>
                <InputNumber
                  min={0}
                  max={10}
                  value={opt.score}
                  style={{ width: '100%' }}
                  onChange={(n) => patchOption(si, oi, { score: Number(n ?? 0) })}
                />
              </div>
              <Input.TextArea
                style={{ flex: 2 }}
                value={opt.feedback}
                autoSize={{ minRows: 1, maxRows: 3 }}
                placeholder="选择后的点评"
                onChange={(e) => patchOption(si, oi, { feedback: e.target.value })}
              />
              <Popconfirm
                title="删除该话术？"
                onConfirm={() => patchStage(si, { options: stage.options.filter((_, j) => j !== oi) })}
              >
                <Button type="text" danger icon={<DeleteOutlined />} style={{ marginTop: 2, flexShrink: 0 }} />
              </Popconfirm>
            </div>
          ))}
          <Button
            type="dashed"
            block
            size="small"
            icon={<PlusOutlined />}
            onClick={() => patchStage(si, { options: [...stage.options, { text: '', score: 5, feedback: '' }] })}
          >
            添加话术选项
          </Button>
        </Card>
      ))}
      <Button type="dashed" block icon={<PlusOutlined />} onClick={() => onChange([...value, emptyStage(value.length)])}>
        新增阶段
      </Button>
    </div>
  );
}

/** AI 生成演练场景：填主题 / 选知识库文档 → 预览阶段草稿 → 应用到编辑器（不直接落库） */
function AiScenarioModal({
  open,
  onCancel,
  onApply,
  onOpenSettings,
}: {
  open: boolean;
  onCancel: () => void;
  onApply: (preview: AiScenarioPreview) => void;
  onOpenSettings: () => void;
}) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<AiScenarioPreview | null>(null);
  const [docs, setDocs] = useState<Array<{ id: string; title: string; source: string }> | null>(null);
  const [docIds, setDocIds] = useState<string[]>([]);

  useEffect(() => {
    if (open && !docs) {
      knowledgeApi.tree().then((t) => setDocs(flattenDocs(t))).catch(() => setDocs([]));
    }
    if (open) {
      setPreview(null);
      setDocIds([]);
      form.resetFields();
      form.setFieldsValue({ stageCount: 5, difficulty: 2 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const run = async () => {
    const v = await form.validateFields();
    setLoading(true);
    try {
      const res = await trainingAdminApi.generateScenario({
        topic: v.topic,
        material: v.material,
        docIds,
        stageCount: v.stageCount,
        difficulty: v.difficulty,
        customerName: v.customerName,
        customerRole: v.customerRole,
        customerMood: v.customerMood,
      });
      setPreview(res);
      message.success(`已生成 ${res.stages.length} 个阶段（模型 ${res.model}）`);
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string };
      message.error(`生成失败：${err?.response?.data?.message ?? err?.message ?? '请检查 AI 设置后重试'}`);
    } finally {
      setLoading(false);
    }
  };

  const optionCount = preview?.stages.reduce((n, s) => n + (s.options?.length ?? 0), 0) ?? 0;

  return (
    <Modal
      title="AI 生成演练场景"
      open={open}
      width={720}
      maskClosable={false}
      onCancel={onCancel}
      footer={preview ? [
        <Button key="regen" onClick={() => setPreview(null)}>重新填写</Button>,
        <Button key="apply" type="primary" onClick={() => onApply(preview)}>应用到编辑器</Button>,
      ] : [
        <Button key="settings" icon={<SettingOutlined />} onClick={onOpenSettings}>AI 设置</Button>,
        <Button key="cancel" onClick={onCancel}>取消</Button>,
        <Button key="run" type="primary" icon={<RocketOutlined />} loading={loading} onClick={run}>开始生成</Button>,
      ]}
    >
      {!preview ? (
        <>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="按客服服务流程生成分阶段对话剧本"
            description="填写主题即可生成；也可勾选知识库文档或粘贴业务资料，让话术与政策口径保持一致。生成结果只填入编辑器，确认后点保存才入库。"
          />
          <Form form={form} layout="vertical" preserve={false}>
            <Form.Item name="topic" label="场景主题" extra="如：买家催发货并要求改地址、客户投诉客服态度差要求赔偿">
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 4 }}
                maxLength={200}
                placeholder="留空则由 AI 根据所选资料自行提炼一个典型客户诉求"
              />
            </Form.Item>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="stageCount" label="阶段数" initialValue={5}>
                  <Select options={[3, 4, 5, 6, 7, 8].map((n) => ({ value: n, label: `${n} 段` }))} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="difficulty" label="难度（星）" initialValue={2}>
                  <Select options={[1, 2, 3, 4].map((n) => ({ value: n, label: `${n} 星` }))} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="customerMood" label="客户情绪">
                  <Input placeholder="留空由 AI 设定" />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="customerName" label="客户称呼">
                  <Input placeholder="留空由 AI 设定" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="customerRole" label="客户身份">
                  <Input placeholder="留空由 AI 设定" />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item label="引用知识库文档（可选）">
              <Select
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="不选则按通用客服规范生成"
                value={docIds}
                onChange={setDocIds}
                loading={!docs}
                maxTagCount={3}
                options={(docs ?? []).map((d) => ({
                  value: d.id,
                  label: `${d.title}（${d.source === 'feishu' ? '飞书' : '本地'}）`,
                }))}
              />
            </Form.Item>
            <Form.Item name="material" label="补充业务资料（可选）">
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="可粘贴退换货政策、时效承诺、话术红线等，AI 会据此约束剧本"
              />
            </Form.Item>
          </Form>
        </>
      ) : (
        <div>
          <Alert
            type="success"
            showIcon
            style={{ marginBottom: 12 }}
            message={`生成完成：${preview.stages.length} 个阶段 / ${optionCount} 条话术`}
            description={`模型 ${preview.model}${preview.docs?.length ? ` · 参考文档：${preview.docs.join('、')}` : ''}`}
          />
          <Card size="small" style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 600, fontSize: 15 }}>{preview.title}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{preview.intro}</Typography.Text>
            <div style={{ marginTop: 8 }}>
              <Space wrap size={4}>
                <Tag>{preview.customerName || '客户'}</Tag>
                <Tag>{preview.customerRole || '身份由 AI 设定'}</Tag>
                <Tag color="orange">{preview.customerMood || '情绪由 AI 设定'}</Tag>
                <Tag color="blue">{preview.difficulty} 星</Tag>
                {(preview.skillFocus ?? []).map((t) => <Tag key={t} bordered={false}>{t}</Tag>)}
              </Space>
            </div>
          </Card>
          <div style={{ maxHeight: 320, overflowY: 'auto', paddingRight: 4 }}>
            {preview.stages.map((s, i) => (
              <div key={i} style={{ padding: '8px 0', borderBottom: '1px dashed #eee' }}>
                <Space wrap size={6}>
                  <Tag color="blue">{i + 1}</Tag>
                  <b>{s.name}</b>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{s.goal}</Typography.Text>
                  <Tag>{s.options.length} 个话术</Tag>
                </Space>
                <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 4 }}>客户：{s.customer}</div>
              </div>
            ))}
          </div>
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message="应用后会覆盖编辑器中当前的阶段与选项（未保存的手工修改会丢失）"
          />
        </div>
      )}
    </Modal>
  );
}

/** 实战演练场景管理：按项目归属，支持新增/编辑/删除、阶段与选项编辑、AI 生成 */
function ScenarioTab() {
  const [list, setList] = useState<TrainingAdminScenario[] | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminScenario | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [stages, setStages] = useState<ScenarioStage[]>([]);
  const [pane, setPane] = useState<'basic' | 'stages'>('basic');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTarget, setAiTarget] = useState<'edit' | 'drawer'>('edit');
  const [llmOpen, setLlmOpen] = useState(false);
  const [drawerRow, setDrawerRow] = useState<TrainingAdminScenario | null>(null);
  const [drawerStages, setDrawerStages] = useState<ScenarioStage[]>([]);
  const [drawerSaving, setDrawerSaving] = useState(false);
  const projects = useProjects();
  const [projectFilter, setProjectFilter] = useState<string | undefined>();

  const load = useCallback(() => {
    trainingAdminApi.listScenarios(projectFilter ? { projectId: projectFilter } : undefined)
      .then(setList)
      .catch(() => message.error('场景加载失败'));
  }, [projectFilter]);

  useEffect(() => { load(); }, [load]);

  const openEdit = (row: TrainingAdminScenario | null) => {
    setEditing(row);
    setStages(cloneStages(row?.stages));
    setPane('basic');
    if (row) {
      form.setFieldsValue({
        title: row.title, intro: row.intro, difficulty: row.difficulty,
        customerName: row.customerName, customerRole: row.customerRole,
        customerMood: row.customerMood, sortOrder: row.sortOrder,
        status: row.status, projectId: row.projectId ?? undefined,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({ difficulty: 2, status: 'published', sortOrder: 0 });
    }
    setEditOpen(true);
  };

  const openDrawer = (row: TrainingAdminScenario) => {
    setDrawerRow(row);
    setDrawerStages(cloneStages(row.stages));
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    const invalid = validateStages(stages);
    if (invalid) {
      setPane('stages');
      message.warning(invalid);
      return;
    }
    setSaving(true);
    try {
      // 后端 upsert 会用 body.stages 覆盖整列，编辑基础信息时也必须回传阶段
      await trainingAdminApi.upsertScenario({
        id: editing?.id,
        ...v,
        skillFocus: editing?.skillFocus ?? [],
        stages,
      });
      message.success('场景已保存');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  /** 从列表直接编辑阶段：其余字段按原值原样回传，避免被空值覆盖 */
  const saveDrawerStages = async () => {
    if (!drawerRow) return;
    const invalid = validateStages(drawerStages);
    if (invalid) { message.warning(invalid); return; }
    setDrawerSaving(true);
    try {
      await trainingAdminApi.upsertScenario({
        id: drawerRow.id,
        title: drawerRow.title,
        intro: drawerRow.intro,
        difficulty: drawerRow.difficulty,
        customerName: drawerRow.customerName,
        customerRole: drawerRow.customerRole,
        customerMood: drawerRow.customerMood,
        skillFocus: drawerRow.skillFocus ?? [],
        sortOrder: drawerRow.sortOrder,
        status: drawerRow.status,
        projectId: drawerRow.projectId ?? null,
        stages: drawerStages,
      });
      message.success('阶段与选项已保存');
      setDrawerRow(null);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setDrawerSaving(false);
    }
  };

  const startAi = (target: 'edit' | 'drawer') => {
    setAiTarget(target);
    setAiOpen(true);
  };

  const applyAi = (p: AiScenarioPreview) => {
    if (aiTarget === 'drawer') {
      setDrawerStages(cloneStages(p.stages));
    } else {
      if (!editOpen) openEdit(null);
      form.setFieldsValue({
        title: form.getFieldValue('title') || p.title,
        intro: form.getFieldValue('intro') || p.intro,
        difficulty: p.difficulty,
        customerName: p.customerName,
        customerRole: p.customerRole,
        customerMood: p.customerMood,
      });
      setStages(cloneStages(p.stages));
      setPane('stages');
    }
    setAiOpen(false);
    message.success(`已填入 ${p.stages.length} 个阶段，请检查后再保存`);
  };

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>新建场景</Button>
        <Button icon={<RocketOutlined />} onClick={() => { setEditOpen(false); startAi('edit'); }}>AI 生成场景</Button>
        <Button icon={<SettingOutlined />} onClick={() => setLlmOpen(true)}>AI 设置</Button>
        <ProjectSelect projects={projects} allowShared value={projectFilter} onChange={setProjectFilter} />
        <Button icon={<ReloadOutlined />} onClick={load} />
      </Space>
      <Table
        rowKey="id"
        loading={!list}
        dataSource={list ?? []}
        pagination={false}
        tableLayout="fixed"
        scroll={{ x: 1060 }}
        columns={[
          {
            title: '场景',
            dataIndex: 'title',
            width: 320,
            render: (_, r) => (
              <div style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                <div
                  title={r.title}
                  style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                >{r.title}</div>
                <div
                  title={r.intro}
                  style={{ fontSize: 12, color: '#8c8c8c', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                >{r.intro || '（无简介）'}</div>
              </div>
            ),
          },
          {
            title: '归属',
            dataIndex: 'projectId',
            width: 140,
            ellipsis: true,
            render: (v: string | null) => v
              ? <Tag bordered={false} color="purple">{projects.find((p) => p.id === v)?.name ?? '项目'}</Tag>
              : <Tag bordered={false}>通用</Tag>,
          },
          { title: '难度', dataIndex: 'difficulty', width: 80, render: (d: number) => <Tag color="blue">{d} 星</Tag> },
          {
            title: '阶段',
            dataIndex: 'stageCount',
            width: 90,
            render: (n: number) => n ? <Tag color="blue">{n} 段</Tag> : <Tag color="warning">待补充</Tag>,
          },
          { title: '排序', dataIndex: 'sortOrder', width: 70 },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (v: string) => <Tag color={v === 'published' ? 'success' : 'default'}>{v === 'published' ? '已发布' : v}</Tag>,
          },
          {
            title: '操作',
            width: 205,
            render: (_, r) => (
              <Space size={4}>
                <Button size="small" type="link" onClick={() => openEdit(r)}>编辑</Button>
                <Button size="small" type="link" onClick={() => openDrawer(r)}>阶段 / 选项</Button>
                <Popconfirm title="删除该演练场景？" onConfirm={async () => {
                  try {
                    await trainingAdminApi.deleteScenario(r.id);
                    message.success('已删除');
                    load();
                  } catch {
                    message.error('删除失败');
                  }
                }}>
                  <Button size="small" type="link" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={editing ? '编辑场景' : '新建场景'}
        open={editOpen}
        width={880}
        forceRender
        maskClosable={false}
        onCancel={() => setEditOpen(false)}
        footer={[
          <Button key="cancel" onClick={() => setEditOpen(false)}>取消</Button>,
          <Button key="ai" icon={<RocketOutlined />} onClick={() => startAi('edit')}>AI 生成</Button>,
          <Button key="save" type="primary" loading={saving} onClick={handleSave}>保存</Button>,
        ]}
      >
        <Segmented
          block
          value={pane}
          onChange={(v) => setPane(v as 'basic' | 'stages')}
          options={[
            { label: '基础信息', value: 'basic' },
            { label: `阶段与选项（${stages.length}）`, value: 'stages' },
          ]}
          style={{ marginBottom: 16 }}
        />
        <div style={{ display: pane === 'basic' ? 'block' : 'none' }}>
          <Form form={form} layout="vertical" preserve={false}>
            <Form.Item name="title" label="场景标题" rules={[{ required: true, message: '请输入标题' }]}>
              <Input maxLength={60} placeholder="如：买家催发货并要求改地址" />
            </Form.Item>
            <Form.Item name="intro" label="场景简介">
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} />
            </Form.Item>
            <Form.Item name="projectId" label="归属项目" extra="不选 = 全体客服通用；学员只会看到本项目与通用的场景">
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="全体客服通用"
                options={projects.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` }))}
              />
            </Form.Item>
            <Row gutter={12}>
              <Col span={6}>
                <Form.Item name="difficulty" label="难度（星）" initialValue={2}>
                  <InputNumber min={1} max={4} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="sortOrder" label="排序" initialValue={0}>
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="status" label="状态" initialValue="published">
                  <Select options={[{ value: 'published', label: '已发布' }, { value: 'draft', label: '草稿' }]} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="customerName" label="客户称呼">
                  <Input placeholder="如：王女士" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="customerRole" label="客户身份">
                  <Input placeholder="如：老客户" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="customerMood" label="客户情绪">
                  <Input placeholder="如：焦急" />
                </Form.Item>
              </Col>
            </Row>
          </Form>
        </div>
        <div
          style={{ display: pane === 'stages' ? 'block' : 'none', maxHeight: '58vh', overflowY: 'auto', paddingRight: 4 }}
        >
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="阶段顺序即学员演练时的对话顺序"
            description="每阶段至少 2 个话术选项，且需有 1 个 8 分以上的最佳话术；得分用于结算星级与复盘。"
          />
          <StageEditor value={stages} onChange={setStages} />
        </div>
      </Modal>

      <Drawer
        title={`阶段与选项 · ${drawerRow?.title ?? ''}`}
        width={900}
        open={!!drawerRow}
        onClose={() => setDrawerRow(null)}
        extra={
          <Space>
            <Button icon={<SettingOutlined />} onClick={() => setLlmOpen(true)}>AI 设置</Button>
            <Button icon={<RocketOutlined />} onClick={() => startAi('drawer')}>AI 生成</Button>
            <Button type="primary" loading={drawerSaving} onClick={saveDrawerStages}>保存</Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="这里可以持续调整已发布场景的阶段与话术选项"
          description="保存后学员端立即生效；阶段数变化不会影响已产生的训练记录。"
        />
        <StageEditor value={drawerStages} onChange={setDrawerStages} />
      </Drawer>

      <AiScenarioModal
        open={aiOpen}
        onCancel={() => setAiOpen(false)}
        onApply={applyAi}
        onOpenSettings={() => setLlmOpen(true)}
      />
      <LlmConfigModal open={llmOpen} onCancel={() => setLlmOpen(false)} onSaved={() => undefined} />
    </div>
  );
}

/** 课程报名管理弹窗：查看报名名单、审核通过/拒绝 */
function EnrollmentModal({
  open,
  course,
  onClose,
}: {
  open: boolean;
  course: TrainingAdminCourse | null;
  onClose: () => void;
}) {
  const [list, setList] = useState<TrainingAdminEnrollment[] | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [selected, setSelected] = useState<string[]>([]);

  const load = useCallback(() => {
    if (!course) return;
    trainingAdminApi.listEnrollments(course.id, filter)
      .then(setList)
      .catch(() => message.error('报名名单加载失败'));
  }, [course, filter]);

  useEffect(() => { if (open) { setSelected([]); load(); } }, [open, load]);

  const review = async (action: 'approve' | 'reject') => {
    if (!course) return;
    const ids = selected.length > 0
      ? selected
      : (list ?? []).filter((e) => e.status === 'pending').map((e) => e.id);
    if (ids.length === 0) {
      message.warning('没有待审核的报名');
      return;
    }
    try {
      await trainingAdminApi.batchReviewEnrollments({ ids, action });
      message.success(action === 'approve' ? `已通过 ${ids.length} 条报名` : `已拒绝 ${ids.length} 条报名`);
      load();
    } catch {
      message.error('操作失败');
    }
  };

  const STATUS: Record<string, { text: string; color: string }> = {
    pending: { text: '待审核', color: 'gold' },
    approved: { text: '已通过', color: 'success' },
    rejected: { text: '已拒绝', color: 'red' },
    cancelled: { text: '已取消', color: 'default' },
  };

  return (
    <Modal
      title={`报名管理${course ? ` · ${course.title}` : ''}`}
      open={open}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>关闭</Button>
          <Button danger onClick={() => review('reject')}>拒绝</Button>
          <Button type="primary" onClick={() => review('approve')}>通过</Button>
        </Space>
      }
      width={820}
      destroyOnClose
    >
      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={filter}
          onChange={(v) => setFilter(v as string)}
          options={[
            { label: '全部', value: 'all' },
            { label: '待审核', value: 'pending' },
            { label: '已通过', value: 'approved' },
            { label: '已拒绝', value: 'rejected' },
            { label: '已取消', value: 'cancelled' },
          ]}
        />
        <Button icon={<ReloadOutlined />} onClick={load} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          已通过 {course?.enrolledCount ?? 0} 人
          {course?.maxEnrollments ? ` / 上限 ${course.maxEnrollments} 人` : ''}
        </Typography.Text>
      </Space>
      <Table
        rowKey="id"
        size="small"
        loading={!list}
        dataSource={list ?? []}
        pagination={false}
        tableLayout="fixed"
        scroll={{ x: 700, y: 380 }}
        rowSelection={{
          selectedRowKeys: selected,
          onChange: (keys) => setSelected(keys.map(String)),
        }}
        columns={[
          { title: '学员', dataIndex: 'userName', width: 140 },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (v: string) => {
              const s = STATUS[v] ?? { text: v, color: 'default' };
              return <Tag color={s.color}>{s.text}</Tag>;
            },
          },
          {
            title: '报名留言',
            dataIndex: 'note',
            ellipsis: true,
            render: (v: string) => v || '—',
          },
          {
            title: '报名时间',
            dataIndex: 'enrolledAt',
            width: 150,
            render: (v: string) => formatDateTime(v),
          },
          {
            title: '操作',
            width: 130,
            render: (_, r) => (
              <Space size={4}>
                {r.status !== 'approved' && (
                  <Button
                    size="small"
                    type="link"
                    onClick={async () => {
                      try {
                        await trainingAdminApi.reviewEnrollment(r.id, 'approve');
                        message.success('已通过');
                        load();
                      } catch {
                        message.error('操作失败');
                      }
                    }}
                  >
                    通过
                  </Button>
                )}
                {r.status !== 'rejected' && r.status !== 'cancelled' && (
                  <Button
                    size="small"
                    type="link"
                    danger
                    onClick={async () => {
                      try {
                        await trainingAdminApi.reviewEnrollment(r.id, 'reject');
                        message.success('已拒绝');
                        load();
                      } catch {
                        message.error('操作失败');
                      }
                    }}
                  >
                    拒绝
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />
    </Modal>
  );
}

function ExamTab() {
  const [exams, setExams] = useState<TrainingAdminExam[] | null>(null);
  const [questions, setQuestions] = useState<Array<{ id: string; stem: string; type: string }>>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminExam | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const projects = useProjects();
  const [projectFilter, setProjectFilter] = useState<string | undefined>();

  const load = useCallback(() => {
    trainingAdminApi.listExams(projectFilter ? { projectId: projectFilter } : undefined)
      .then(setExams)
      .catch(() => message.error('试卷加载失败'));
  }, [projectFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    // 拉取可用题目（已通过优先，取前 200）
    trainingAdminApi.listQuestions({ status: 'approved', pageSize: 200 })
      .then((res) => setQuestions(res.items.map((q) => ({ id: q.id, stem: q.stem, type: q.type }))))
      .catch(() => undefined);
  }, []);

  const openEdit = (e: TrainingAdminExam | null) => {
    setEditing(e);
    if (e) {
      form.setFieldsValue({
        title: e.title, description: e.description, passScore: e.passScore,
        durationMin: e.durationMin, level: e.level, status: e.status, questionIds: e.questionIds,
        retakeLimit: e.retakeLimit ?? 0, shuffle: Boolean(e.shuffle), projectId: e.projectId ?? undefined,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({ passScore: 60, durationMin: 30, level: 1, status: 'published', retakeLimit: 0, shuffle: false });
    }
    setEditOpen(true);
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await trainingAdminApi.upsertExam({ id: editing?.id, ...v });
      message.success('试卷已保存');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>新建试卷</Button>
        <ProjectSelect projects={projects} allowShared value={projectFilter} onChange={setProjectFilter} />
        <Button icon={<ReloadOutlined />} onClick={load} />
      </Space>
      <Table
        rowKey="id"
        loading={!exams}
        dataSource={exams ?? []}
        pagination={false}
        columns={[
          {
            title: '试卷',
            dataIndex: 'title',
            render: (_, e) => (
              <div>
                <div style={{ fontWeight: 600 }}>{e.title}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>{e.description}</Typography.Text>
              </div>
            ),
          },
          { title: '题数', dataIndex: 'questionCount', width: 80 },
          { title: '及格分', dataIndex: 'passScore', width: 90 },
          { title: '限时', dataIndex: 'durationMin', width: 90, render: (v: number) => `${v} 分钟` },
          {
            title: '规则',
            width: 150,
            render: (_, e) => (
              <Space size={2} wrap>
                {(e.retakeLimit ?? 0) > 0 ? <Tag bordered={false} color="orange">限{e.retakeLimit}次</Tag> : <Tag bordered={false}>不限次</Tag>}
                {e.shuffle && <Tag bordered={false} color="cyan">乱序</Tag>}
              </Space>
            ),
          },
          {
            title: '归属',
            dataIndex: 'projectId',
            width: 110,
            ellipsis: true,
            render: (v: string | null) => v ? <Tag bordered={false} color="purple">{projects.find((p) => p.id === v)?.name ?? '项目'}</Tag> : <Tag bordered={false}>通用</Tag>,
          },
          { title: '难度', dataIndex: 'level', width: 90, render: (l: number) => <Tag color="blue">{LEVEL_NAMES[l] ?? `L${l}`}</Tag> },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (s: string) => <Tag color={STATUS_COLORS[s] ?? 'default'}>{STATUS_LABELS[s] ?? s}</Tag>,
          },
          {
            title: '操作',
            width: 130,
            render: (_, e) => (
              <Space size={4}>
                <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(e)}>编辑</Button>
                <Popconfirm title="确定删除该试卷？" onConfirm={async () => {
                  try { await trainingAdminApi.deleteExam(e.id); message.success('已删除'); load(); }
                  catch { message.error('删除失败'); }
                }}>
                  <Button size="small" type="link" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={editing ? '编辑试卷' : '新建试卷'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={720}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="试卷标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input maxLength={60} placeholder="如：客服初级认证考试" />
          </Form.Item>
          <Form.Item name="description" label="试卷说明">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} />
          </Form.Item>
          <Form.Item name="projectId" label="所属项目" extra="不选 = 全体客服通用；选项目后仅该项目成员可考">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="全体客服通用"
              options={projects.map((pr) => ({ value: pr.id, label: `${pr.name}（${pr.code}）` }))}
            />
          </Form.Item>
          <Row gutter={12}>
            <Col span={4}>
              <Form.Item name="passScore" label="及格分" initialValue={60}>
                <InputNumber min={1} max={100} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="durationMin" label="限时（分钟）" initialValue={30}>
                <InputNumber min={5} max={180} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="level" label="难度" initialValue={1}>
                <Select options={[1, 2, 3, 4].map((n) => ({ value: n, label: LEVEL_NAMES[n] }))} />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="retakeLimit" label="补考次数" initialValue={0} extra="0=不限">
                <InputNumber min={0} max={99} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="shuffle" label="题目乱序" valuePropName="checked" initialValue={false}>
                <Switch />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="status" label="状态" initialValue="published">
                <Select options={[{ value: 'published', label: '已发布' }, { value: 'hidden', label: '隐藏' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="questionIds"
            label="选择题组（按住 Ctrl 多选）"
            rules={[{ required: true, message: '请选择题组' }]}
            extra="仅显示已通过审核的题目；如列表为空，请先在题库审核中通过若干题目"
          >
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              maxTagCount={6}
              options={questions.map((q) => ({ value: q.id, label: `[${QUESTION_TYPE_LABELS[q.type] ?? q.type}] ${q.stem.slice(0, 40)}` }))}
              placeholder="从题库中挑选题目组成试卷"
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// ════════════════════ Tab 5：学习者数据 ════════════════════

function LearnerTab() {
  const [data, setData] = useState<Paginated<TrainingAdminLearner> | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    trainingAdminApi.learners({ page, pageSize, search: search || undefined })
      .then(setData)
      .catch(() => message.error('加载失败'))
      .finally(() => setLoading(false));
  }, [page, pageSize, search]);

  useEffect(() => { load(); }, [load]);

  const radarData = useMemo(() => {
    const learners = data?.items ?? [];
    return {
      xAxis: { type: 'category', data: learners.map((l) => l.username), axisLabel: { rotate: 30 } },
      yAxis: { type: 'value' },
      series: [
        { type: 'bar', name: '经验值', data: learners.map((l) => l.xp), itemStyle: { color: '#1677ff' } },
        { type: 'bar', name: '完成课时', data: learners.map((l) => l.lessonDone), itemStyle: { color: '#13c2c2' } },
        { type: 'bar', name: '答题次数', data: learners.map((l) => l.attemptCount), itemStyle: { color: '#7c3aed' } },
      ],
      tooltip: { trigger: 'axis' },
      legend: {},
    };
  }, [data]);

  return (
    <div>
      <Input.Search
        placeholder="搜索用户名/姓名"
        allowClear
        style={{ width: 240, marginBottom: 12 }}
        onSearch={(v) => { setSearch(v); setPage(1); }}
      />
      {(data?.items.length ?? 0) > 0 && (
        <Card size="small" style={{ marginBottom: 16 }} title="学员活跃度对比（当前页）">
          <ReactECharts option={radarData} style={{ height: 260 }} notMerge />
        </Card>
      )}
      <Table
        rowKey="id"
        loading={loading}
        dataSource={data?.items ?? []}
        columns={[
          {
            title: '学员',
            dataIndex: 'username',
            render: (_, l) => (
              <span>
                <b>{l.username}</b>
                {(l.firstName || l.lastName) && (
                  <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                    {l.lastName}{l.firstName}
                  </Typography.Text>
                )}
              </span>
            ),
          },
          { title: '经验值', dataIndex: 'xp', width: 110, render: (v: number) => <Tag color="gold">{v} XP</Tag> },
          { title: '完成课时', dataIndex: 'lessonDone', width: 100 },
          { title: '答题次数', dataIndex: 'attemptCount', width: 100 },
          { title: '徽章', dataIndex: 'badgeCount', width: 90 },
          {
            title: '最近登录',
            dataIndex: 'lastLoginAt',
            width: 160,
            render: (v: string | null) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text>,
          },
        ]}
        pagination={{
          current: data?.pagination.page ?? page,
          pageSize,
          total: data?.pagination.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50, 100],
          showTotal: (t) => `共 ${t} 人`,
          onChange: (p, ps) => {
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
              return;
            }
            setPage(p);
          },
        }}
      />
    </div>
  );
}

// ════════════════════ Tab 6：成就徽章管理 ════════════════════

function BadgeTab() {
  const [badges, setBadges] = useState<TrainingBadgeAdmin[] | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingBadgeAdmin | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(() => {
    trainingAdminApi.listBadges().then(setBadges).catch(() => message.error('徽章加载失败'));
  }, []);

  useEffect(() => { load(); }, [load]);

  const openEdit = (b: TrainingBadgeAdmin | null) => {
    setEditing(b);
    if (b) {
      form.setFieldsValue({
        key: b.key, name: b.name, description: b.description,
        icon: b.icon, color: b.color, status: b.status, sortOrder: b.sortOrder,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({ status: 'published', sortOrder: 0, icon: '🏅', color: '#d97706' });
    }
    setEditOpen(true);
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await trainingAdminApi.upsertBadge({ id: editing?.id, ...v });
      message.success(editing ? '徽章已更新' : '徽章已创建');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (b: TrainingBadgeAdmin) => {
    try {
      await trainingAdminApi.deleteBadge(b.id);
      message.success('已删除');
      load();
    } catch {
      message.error('删除失败');
    }
  };

  const renderIcon = (icon: string) => {
    if (!icon) return <TrophyOutlined />;
    return <span style={{ fontSize: 16 }}>{icon.length <= 4 ? icon : <TrophyOutlined />}</span>;
  };

  const columns: ColumnsType<TrainingBadgeAdmin> = [
    {
      title: '图标',
      dataIndex: 'icon',
      width: 70,
      render: (_, b) => (
        <Tag bordered={false} color={b.color} style={{ width: 36, height: 36, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}>
          {renderIcon(b.icon)}
        </Tag>
      ),
    },
    { title: 'key', dataIndex: 'key', width: 150, render: (k: string) => <Typography.Text code>{k}</Typography.Text> },
    {
      title: '名称',
      dataIndex: 'name',
      render: (_, b) => (
        <div>
          <div style={{ fontWeight: 600 }}>{b.name}</div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>{b.description || '-'}</Typography.Text>
        </div>
      ),
    },
    {
      title: '颜色',
      dataIndex: 'color',
      width: 90,
      render: (c: string) => <Tag color={c}>{c || '-'}</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (s: string) => <Tag color={STATUS_COLORS[s] ?? 'default'}>{STATUS_LABELS[s] ?? s}</Tag>,
    },
    { title: '排序', dataIndex: 'sortOrder', width: 80 },
    {
      title: '操作',
      width: 130,
      render: (_, b) => (
        <Space size={4}>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(b)}>编辑</Button>
          <Popconfirm title="确定删除该徽章？" onConfirm={() => handleDelete(b)}>
            <Button size="small" type="link" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>新增徽章</Button>
        <Button icon={<ReloadOutlined />} onClick={load} />
      </Space>
      <Table
        rowKey="id"
        loading={!badges}
        dataSource={badges ?? []}
        columns={columns}
        pagination={false}
      />

      <Modal
        title={editing ? '编辑徽章' : '新增徽章'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        destroyOnClose
        width={520}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="key" label="key（唯一标识）" rules={[{ required: true, message: '请输入 key' }]}>
                <Input placeholder="如：lesson1" maxLength={32} disabled={!!editing} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="name" label="徽章名称" rules={[{ required: true, message: '请输入名称' }]}>
                <Input placeholder="如：初窥门径" maxLength={30} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="徽章描述">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={200} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="icon" label="图标（emoji，留空用奖杯）" initialValue="🏅">
                <Input placeholder="Medal / 🏅" maxLength={12} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="color" label="主题色" initialValue="#d97706">
                <Select options={THEME_COLOR_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="status" label="状态" initialValue="published">
                <Select options={[{ value: 'published', label: '已发布' }, { value: 'hidden', label: '隐藏' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="sortOrder" label="排序权重" initialValue={0}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// ════════════════════ Tab 7：学习社区管理 ════════════════════

const COMMUNITY_TOPIC_OPTIONS = ['经验分享', '问答', '案例讨论', '求助', '活动', '其他'];

function CommunityTab() {
  const [posts, setPosts] = useState<TrainingAdminPost[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminPost | null>(null);
  const [saving, setSaving] = useState(false);
  const [batchTopicOpen, setBatchTopicOpen] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [form] = Form.useForm();
  const [batchForm] = Form.useForm();

  const load = useCallback(() => {
    setLoading(true);
    trainingAdminApi.listPosts()
      .then(setPosts)
      .catch(() => message.error('帖子加载失败'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const doBatch = async (action: 'delete' | 'pin' | 'hide', extra?: { topic?: string }) => {
    setBatchLoading(true);
    try {
      const res = await trainingAdminApi.batchPosts({
        ids: selectedKeys as string[],
        action,
        ...(action === 'pin' ? { pinned: true } : undefined),
        ...(action === 'hide' ? { pinned: false } : undefined),
        topic: extra?.topic,
      });
      message.success(`批量操作完成，影响 ${res.affected} 条帖子`);
      setSelectedKeys([]);
      setBatchTopicOpen(false);
      batchForm.resetFields();
      load();
    } catch {
      message.error('批量操作失败');
    } finally {
      setBatchLoading(false);
    }
  };

  const openEdit = (p: TrainingAdminPost | null) => {
    setEditing(p);
    if (p) {
      form.setFieldsValue({ title: p.title, body: p.body, topic: p.topic, pinned: p.pinned });
    } else {
      form.resetFields();
      form.setFieldsValue({ topic: '经验分享', pinned: false });
    }
    setEditOpen(true);
  };

  const handleSave = async () => {
    if (!editing) { message.warning('只能编辑已有帖子'); return; }
    const v = await form.validateFields();
    setSaving(true);
    try {
      await trainingAdminApi.upsertPost({ id: editing.id, ...v });
      message.success('帖子已更新');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: TrainingAdminPost) => {
    try {
      await trainingAdminApi.deletePost(p.id);
      message.success('已删除');
      load();
    } catch {
      message.error('删除失败');
    }
  };

  const columns: ColumnsType<TrainingAdminPost> = [
    {
      title: '帖子标题',
      dataIndex: 'title',
      render: (_, p) => (
        <Space size={4}>
          {p.pinned && <Tag color="gold" bordered={false}><TrophyOutlined /> 置顶</Tag>}
          <Typography.Text strong style={{ cursor: 'pointer' }}>{p.title}</Typography.Text>
        </Space>
      ),
    },
    {
      title: '话题',
      dataIndex: 'topic',
      width: 110,
      render: (t: string) => t ? <Tag color="blue">{t}</Tag> : '-',
    },
    { title: '作者', dataIndex: 'authorName', width: 120 },
    {
      title: '互动',
      width: 160,
      render: (_, p) => (
        <Space size={12}>
          <span><LikeOutlined /> {p.likeCount}</span>
          <span><MessageOutlined /> {p.commentCount}</span>
        </Space>
      ),
    },
    {
      title: '发布时间',
      dataIndex: 'createdAt',
      width: 150,
      render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text>,
    },
    {
      title: '操作',
      width: 140,
      render: (_, p) => (
        <Space size={4}>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(p)}>编辑</Button>
          <Popconfirm title="确定删除该帖子？" onConfirm={() => handleDelete(p)}>
            <Button size="small" type="link" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button icon={<ReloadOutlined />} onClick={load} />
        {selectedKeys.length > 0 && (
          <>
            <Button loading={batchLoading} onClick={() => doBatch('pin')}>批量置顶（{selectedKeys.length}）</Button>
            <Button loading={batchLoading} onClick={() => doBatch('hide')}>批量取消置顶</Button>
            <Button loading={batchLoading} onClick={() => setBatchTopicOpen(true)}>批量改话题</Button>
            <Popconfirm
              title={`确定删除选中的 ${selectedKeys.length} 条帖子？此操作不可恢复`}
              onConfirm={() => doBatch('delete')}
              okButtonProps={{ danger: true }}
            >
              <Button danger loading={batchLoading}>批量删除</Button>
            </Popconfirm>
          </>
        )}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={posts ?? []}
        columns={columns}
        pagination={false}
        rowSelection={{ selectedRowKeys: selectedKeys, onChange: setSelectedKeys }}
      />

      {/* 编辑帖子 */}
      <Modal
        title={editing ? '编辑帖子' : '新建帖子'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={560}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input maxLength={80} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={14}>
              <Form.Item name="topic" label="话题">
                <Select options={COMMUNITY_TOPIC_OPTIONS.map((t) => ({ value: t, label: t }))} />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="pinned" label="置顶" valuePropName="checked">
                <Select options={[{ value: true, label: '置顶' }, { value: false, label: '不置顶' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="body" label="正文">
            <Input.TextArea autoSize={{ minRows: 5, maxRows: 14 }} maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 批量改话题 */}
      <Modal
        title={`批量修改话题（已选 ${selectedKeys.length} 条）`}
        open={batchTopicOpen}
        onCancel={() => setBatchTopicOpen(false)}
        okText="应用"
        cancelText="取消"
        confirmLoading={batchLoading}
        onOk={async () => {
          const v = await batchForm.validateFields();
          if (!v.topic?.trim()) { message.warning('请填写目标话题'); return; }
          // 复用 batchPosts 的 action 字段为 pin，携带 topic 给后端 update 分支
          setBatchLoading(true);
          try {
            const res = await trainingAdminApi.batchPosts({ ids: selectedKeys as string[], action: 'pin', topic: v.topic.trim() });
            message.success(`已批量更新 ${res.affected} 条帖子的话题`);
            setSelectedKeys([]);
            setBatchTopicOpen(false);
            batchForm.resetFields();
            load();
          } catch {
            message.error('批量操作失败');
          } finally {
            setBatchLoading(false);
          }
        }}
        destroyOnClose
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="将所选帖子的话题统一修改为指定值" />
        <Form form={batchForm} layout="vertical" preserve={false}>
          <Form.Item name="topic" label="目标话题" rules={[{ required: true, message: '请输入或选择话题' }]}>
            <Select
              showSearch
              allowClear
              placeholder="输入或选择话题"
              options={COMMUNITY_TOPIC_OPTIONS.map((t) => ({ value: t, label: t }))}
              filterOption={(input, option) => (option?.value as string)?.includes(input)}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// ════════════════════ 主页面（PlayEdu 风格：左侧分组菜单 + 右侧内容区） ════════════════════

const ADMIN_MENU = [
  {
    group: '数据总览',
    children: [{ key: 'dashboard', label: '总览统计', icon: <BulbOutlined /> }],
  },
  {
    group: '内容管理',
    children: [
      { key: 'courses', label: '课程管理', icon: <BookOutlined /> },
      { key: 'questions', label: '题库审核', icon: <QuestionCircleOutlined /> },
      { key: 'exams', label: '试卷管理', icon: <FileAddOutlined /> },
      { key: 'scenarios', label: '演练场景', icon: <ThunderboltOutlined /> },
    ],
  },
  {
    group: '培训运营',
    children: [
      { key: 'tasks', label: '培训任务', icon: <RocketOutlined /> },
      { key: 'certificates', label: '证书管理', icon: <TrophyOutlined /> },
      { key: 'surveys', label: '问卷管理', icon: <FileTextOutlined /> },
      { key: 'comments', label: '课程评论', icon: <MessageOutlined /> },
    ],
  },
  {
    group: '学员与互动',
    children: [
      { key: 'learners', label: '学习者数据', icon: <TeamOutlined /> },
      { key: 'reports', label: '报表导出', icon: <DownloadOutlined /> },
      { key: 'badges', label: '成就徽章', icon: <StopOutlined /> },
      { key: 'community', label: '学习社区', icon: <LikeOutlined /> },
    ],
  },
];

export default function TrainingAdmin() {
  const [tab, setTab] = useState<string>('dashboard');

  return (
    <div className="training-admin-layout" style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
      {/* 左侧菜单（对齐 PlayEdu 后台） */}
      <div
        className="training-admin-sider"
        style={{
          width: 200,
          minWidth: 200,
          background: 'var(--servhub-card, #fff)',
          border: '1px solid var(--servhub-divider, #f0f0f0)',
          borderRadius: 12,
          padding: '12px 8px',
          position: 'sticky',
          top: 16,
        }}
      >
        <div style={{ padding: '4px 12px 12px', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
          <BookOutlined style={{ color: 'var(--servhub-primary, #1677ff)' }} />
          培训后台
        </div>
        {ADMIN_MENU.map((section) => (
          <div key={section.group} style={{ marginBottom: 8 }}>
            <div style={{ padding: '6px 12px', fontSize: 11, color: 'var(--servhub-muted-foreground, #999)', letterSpacing: 1 }}>
              {section.group}
            </div>
            {section.children.map((item) => {
              const active = tab === item.key;
              return (
                <div
                  key={item.key}
                  onClick={() => setTab(item.key)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 12px',
                    margin: '2px 4px',
                    borderRadius: 8,
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: active ? 600 : 400,
                    color: active ? 'var(--servhub-primary, #1677ff)' : 'inherit',
                    background: active ? 'var(--servhub-primary-light, rgba(22, 119, 255,0.08))' : 'transparent',
                  }}
                >
                  {item.icon}
                  {item.label}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* 右侧内容 */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <Card styles={{ body: { paddingTop: 16 } }}>
          {tab === 'dashboard' && <DashboardTab />}
          {tab === 'courses' && <CourseTab />}
          {tab === 'questions' && <QuestionTab />}
          {tab === 'exams' && <ExamTab />}
      {tab === 'scenarios' && <ScenarioTab />}
          {tab === 'learners' && <LearnerTab />}
          {tab === 'badges' && <BadgeTab />}
          {tab === 'community' && <CommunityTab />}
          {tab === 'tasks' && <TaskTab />}
          {tab === 'certificates' && <CertificateTab />}
          {tab === 'surveys' && <SurveyTab />}
          {tab === 'comments' && <CommentTab />}
          {tab === 'reports' && <ReportTab />}
        </Card>
      </div>
    </div>
  );
}
