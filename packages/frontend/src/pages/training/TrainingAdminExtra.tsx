// 培训学院管理端扩展页签：培训任务 / 证书 / 课程评论 / 问卷 / 报表导出
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  trainingAdminApi,
  trainingApi,
  type TrainingAdminSurvey,
  type TrainingAdminTask,
  type TrainingCertificateItem,
  type TrainingCourseCommentItem,
  type TrainingProjectOption,
  type TrainingReportRow,
  type TrainingSurveyQuestion,
} from '../../api';
import { formatDateTime } from './shared';

/** 管理端项目下拉（培训任务覆盖范围 + 内容归属共用） */
export function useProjects() {
  const [projects, setProjects] = useState<TrainingProjectOption[]>([]);
  useEffect(() => {
    trainingAdminApi.listProjects().then(setProjects).catch(() => undefined);
  }, []);
  return projects;
}

/** 项目选择控件：shared=全体通用 */
export function ProjectSelect({
  projects,
  allowShared,
  value,
  onChange,
  placeholder,
  style,
}: {
  projects: TrainingProjectOption[];
  allowShared?: boolean;
  value?: string | null;
  onChange?: (v: string | undefined) => void;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  return (
    <Select
      allowClear
      showSearch
      optionFilterProp="label"
      value={value ?? undefined}
      placeholder={placeholder ?? '全部项目'}
      style={{ width: 180, ...style }}
      onChange={(v) => onChange?.(v ?? undefined)}
      options={[
        ...(allowShared ? [{ value: 'shared', label: '全体客服通用' }] : []),
        ...projects.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` })),
      ]}
    />
  );
}

/** 通用 CSV 导出（前端生成，规避后端文件流复杂度） */
export function downloadCsv(rows: TrainingReportRow[], filename: string) {
  if (!rows.length) {
    message.warning('没有可导出的数据');
    return;
  }
  const headers = Object.keys(rows[0]);
  const escape = (v: unknown) => {
    const text = String(v ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ════════════════════ 培训任务 ════════════════════

export function TaskTab() {
  const [tasks, setTasks] = useState<TrainingAdminTask[] | null>(null);
  const [projects, setProjects] = useState<TrainingProjectOption[]>([]);
  const [users, setUsers] = useState<Array<{ id: string; name: string; username: string }>>([]);
  const [courses, setCourses] = useState<Array<{ id: string; title: string }>>([]);
  const [exams, setExams] = useState<Array<{ id: string; title: string }>>([]);
  const [scenarios, setScenarios] = useState<Array<{ id: string; title: string }>>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminTask | null>(null);
  const [saving, setSaving] = useState(false);
  const [learnersTarget, setLearnersTarget] = useState<TrainingAdminTask | null>(null);
  const [learners, setLearners] = useState<Array<{ id: string; name: string; projectId: string | null; done: boolean; doneAt: string | null; progress: number; overdue: boolean }> | null>(null);
  const [reminding, setReminding] = useState<string | null>(null);
  const [form] = Form.useForm();
  const [kindWatch, setKindWatch] = useState<string>('course');

  const load = useCallback(() => {
    trainingAdminApi.listTasks().then(setTasks).catch(() => message.error('任务加载失败'));
  }, []);

  useEffect(() => {
    load();
    trainingAdminApi.listProjects().then(setProjects).catch(() => undefined);
    Promise.all([
      trainingAdminApi.listCourses().catch(() => []),
      trainingAdminApi.listExams().catch(() => []),
      trainingApi.listScenarios().catch(() => []),
    ]).then(([courseList, examList, scenarioList]) => {
      setCourses((courseList as Array<{ id: string; title: string }>).map((c) => ({ id: c.id, title: c.title })));
      setExams((examList as Array<{ id: string; title: string }>).map((e) => ({ id: e.id, title: e.title })));
      setScenarios(scenarioList.map((s) => ({ id: s.id, title: s.title })));
    });
  }, [load]);

  const openEdit = (t: TrainingAdminTask | null) => {
    setEditing(t);
    if (t) {
      setKindWatch(t.kind);
      form.setFieldsValue({
        title: t.title,
        description: t.description,
        kind: t.kind,
        targetId: t.targetId,
        projectIds: t.projectIds,
        newbieOnly: t.newbieOnly,
        newbieDays: t.newbieDays,
        required: t.required,
        dueDate: t.dueDate ? dayjs(t.dueDate) : null,
        status: t.status,
      });
    } else {
      setKindWatch('course');
      form.resetFields();
      form.setFieldsValue({ kind: 'course', required: true, newbieOnly: false, newbieDays: 30, status: 'published' });
    }
    setEditOpen(true);
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await trainingAdminApi.upsertTask({
        id: editing?.id,
        title: v.title,
        description: v.description,
        kind: v.kind,
        targetId: v.targetId,
        projectIds: v.projectIds ?? [],
        newbieOnly: Boolean(v.newbieOnly),
        newbieDays: v.newbieDays,
        required: v.required,
        dueDate: v.dueDate ? v.dueDate.format('YYYY-MM-DD') : null,
        status: v.status,
      });
      message.success(editing ? '任务已更新' : '任务已下发');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const showLearners = async (t: TrainingAdminTask) => {
    setLearnersTarget(t);
    setLearners(null);
    try {
      setLearners(await trainingAdminApi.taskLearners(t.id));
    } catch {
      message.error('加载学员明细失败');
    }
  };

  const remind = async (t: TrainingAdminTask) => {
    setReminding(t.id);
    try {
      const res = await trainingAdminApi.remindTask(t.id);
      message.success(`已提醒 ${res.reminded} 名未完成学员`);
    } catch {
      message.error('提醒失败');
    } finally {
      setReminding(null);
    }
  };

  const projectName = (ids: string[]) => {
    if (!ids.length) return '全员';
    return ids.map((id) => projects.find((p) => p.id === id)?.name ?? '项目').join('、');
  };

  const columns: ColumnsType<TrainingAdminTask> = [
    {
      title: '任务',
      render: (_, t) => (
        <div>
          <div style={{ fontWeight: 600 }}>
            {t.title}
            {t.required ? <Tag color="red" bordered={false} style={{ marginInlineStart: 6 }}>必修</Tag> : <Tag bordered={false}>选修</Tag>}
            {t.overdue && <Tag color="orange" bordered={false}>已逾期</Tag>}
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>{t.description}</Typography.Text>
        </div>
      ),
    },
    { title: '内容', width: 240, render: (_, t) => (<><Tag bordered={false} color="geekblue">{t.kindLabel}</Tag>{t.targetTitle}</>) },
    { title: '覆盖范围', width: 200, render: (_, t) => (
      <Typography.Text style={{ fontSize: 12 }} ellipsis>
        {projectName(t.projectIds)}
        {t.newbieOnly && ` · 新人(${t.newbieDays}天)`}
      </Typography.Text>
    ) },
    {
      title: '完成进度',
      width: 180,
      render: (_, t) => {
        const pct = t.learnerTotal ? Math.round((t.doneTotal / t.learnerTotal) * 100) : 0;
        return (
          <div>
            <Progress percent={pct} size="small" status={t.overdue ? 'exception' : pct === 100 ? 'success' : 'active'} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t.doneTotal}/{t.learnerTotal} 人</Typography.Text>
          </div>
        );
      },
    },
    { title: '截止', dataIndex: 'dueDate', width: 110, render: (v: string | null) => v ? <Typography.Text type={v && new Date(v) < new Date() ? 'danger' : undefined} style={{ fontSize: 12 }}>{dayjs(v).format('YYYY-MM-DD')}</Typography.Text> : '-' },
    {
      title: '操作',
      width: 220,
      render: (_, t) => (
        <Space size={0}>
          <Button size="small" type="link" onClick={() => showLearners(t)}>学员</Button>
          <Button size="small" type="link" icon={<SendOutlined />} loading={reminding === t.id} onClick={() => remind(t)}>提醒</Button>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(t)}>编辑</Button>
          <Popconfirm title="删除任务将同时清除完成记录，确定？" onConfirm={async () => {
            try { await trainingAdminApi.deleteTask(t.id); message.success('已删除'); load(); } catch { message.error('删除失败'); }
          }}>
            <Button size="small" type="link" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const targetOptions = kindWatch === 'course' ? courses : kindWatch === 'exam' ? exams : scenarios;

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>下发培训任务</Button>
        <Button icon={<ReloadOutlined />} onClick={load} />
      </Space>
      <Table rowKey="id" loading={!tasks} dataSource={tasks ?? []} columns={columns} pagination={false} />

      {/* 新建/编辑任务 */}
      <Modal
        title={editing ? '编辑培训任务' : '下发培训任务'}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="下发"
        cancelText="取消"
        width={640}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="任务标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input maxLength={80} placeholder="如：新人第一周必修课" />
          </Form.Item>
          <Form.Item name="description" label="任务说明">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} />
          </Form.Item>
          <Row2>
            <Form.Item name="kind" label="内容类型" initialValue="course" style={{ width: '32%' }}>
              <Select
                options={[{ value: 'course', label: '课程' }, { value: 'exam', label: '考试' }, { value: 'scenario', label: '情景演练' }]}
                onChange={(v) => setKindWatch(v)}
              />
            </Form.Item>
            <Form.Item name="targetId" label="选择内容" rules={[{ required: true, message: '请选择' }]} style={{ width: '64%' }}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder={targetOptions.length ? '搜索选择' : '该类型暂无内容'}
                options={targetOptions.map((t) => ({ value: t.id, label: t.title }))}
                notFoundContent="该类型暂无可选内容"
              />
            </Form.Item>
          </Row2>
          <Form.Item name="projectIds" label="覆盖项目（不选 = 全体客服）">
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="不选则覆盖全体客服"
              maxTagCount={4}
              options={projects.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` }))}
            />
          </Form.Item>
          <Row2>
            <Form.Item name="required" label="性质" initialValue={true} style={{ width: '32%' }}>
              <Select options={[{ value: true, label: '必修' }, { value: false, label: '选修' }]} />
            </Form.Item>
            <Form.Item name="dueDate" label="截止日期" style={{ width: '32%' }}>
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="status" label="状态" initialValue="published" style={{ width: '32%' }}>
              <Select options={[{ value: 'published', label: '立即下发' }, { value: 'draft', label: '存草稿' }]} />
            </Form.Item>
          </Row2>
          <Form.Item>
            <Space align="center">
              <Form.Item name="newbieOnly" valuePropName="checked" noStyle>
                <Checkbox>新人任务（自动覆盖近 N 天入职员工）</Checkbox>
              </Form.Item>
              <Form.Item name="newbieDays" noStyle>
                <InputNumber min={1} max={365} style={{ width: 90 }} />
              </Form.Item>
              <span style={{ color: 'var(--ant-color-text-secondary, #999)' }}>天</span>
            </Space>
          </Form.Item>
          <Alert type="info" showIcon message="下发后学员会在「培训学院 → 我的任务」看到任务，完成对应课程/考试后自动标记完成。" />
        </Form>
      </Modal>

      {/* 学员完成明细 */}
      <Drawer
        title={`完成明细：${learnersTarget?.title ?? ''}`}
        open={Boolean(learnersTarget)}
        onClose={() => setLearnersTarget(null)}
        width={560}
      >
        {!learners ? (
          <Typography.Text type="secondary">加载中…</Typography.Text>
        ) : learners.length === 0 ? (
          <Empty description="暂无学员（覆盖范围内没有可匹配的人）" />
        ) : (
          <Table
            rowKey="id"
            dataSource={learners}
            pagination={false}
            size="small"
            columns={[
              { title: '学员', dataIndex: 'name' },
              { title: '状态', width: 110, render: (_, r) => r.done ? <Tag color="green" bordered={false}>已完成</Tag> : r.overdue ? <Tag color="orange" bordered={false}>已逾期</Tag> : <Tag bordered={false}>进行中</Tag> },
              { title: '进度', width: 140, render: (_, r) => <Progress percent={r.progress} size="small" /> },
              { title: '完成时间', dataIndex: 'doneAt', width: 150, render: (v: string | null) => v ? formatDateTime(v) : '-' },
            ]}
          />
        )}
      </Drawer>
    </div>
  );
}

function Row2({ children }: { children: React.ReactNode }) {
  return <div style={{ display: 'flex', gap: '4%' }}>{children}</div>;
}

// ════════════════════ 证书管理 ════════════════════

export function CertificateTab() {
  const [certs, setCerts] = useState<TrainingCertificateItem[] | null>(null);
  const [sourceType, setSourceType] = useState<string | undefined>();

  const load = useCallback(() => {
    trainingAdminApi.listCertificates(sourceType ? { sourceType } : undefined)
      .then(setCerts)
      .catch(() => message.error('证书加载失败'));
  }, [sourceType]);

  useEffect(() => { load(); }, [load]);

  const columns: ColumnsType<TrainingCertificateItem> = [
    { title: '证书编号', dataIndex: 'serialNo', width: 220 },
    { title: '持有人', dataIndex: 'userName', width: 140 },
    { title: '类型', dataIndex: 'sourceType', width: 100, render: (v: string) => <Tag bordered={false} color={v === 'exam' ? 'gold' : 'blue'}>{v === 'exam' ? '考试通过' : '课程完成'}</Tag> },
    { title: '来源', dataIndex: 'sourceTitle' },
    { title: '成绩', dataIndex: 'score', width: 90, render: (v: number | null) => v ?? '-' },
    { title: '发放时间', dataIndex: 'issuedAt', width: 160, render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text> },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={sourceType ?? 'all'}
          onChange={(v) => setSourceType(v === 'all' ? undefined : (v as string))}
          options={[{ value: 'all', label: '全部' }, { value: 'exam', label: '考试证书' }, { value: 'course', label: '课程证书' }]}
        />
        <Button icon={<ReloadOutlined />} onClick={load} />
        <Typography.Text type="secondary">证书在考试通过 / 课程学完时自动发放</Typography.Text>
      </Space>
      <Table rowKey="id" loading={!certs} dataSource={certs ?? []} columns={columns} pagination={{ pageSize: 20, hideOnSinglePage: true }} />
    </div>
  );
}

// ════════════════════ 课程评论 ════════════════════

export function CommentTab() {
  const [comments, setComments] = useState<TrainingCourseCommentItem[] | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | undefined>();
  const [replyTarget, setReplyTarget] = useState<TrainingCourseCommentItem | null>(null);
  const [reply, setReply] = useState('');
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(() => {
    trainingAdminApi.listComments(statusFilter ? { status: statusFilter } : undefined)
      .then(setComments)
      .catch(() => message.error('评论加载失败'));
  }, [statusFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { form; }, [form]);

  const submitReply = async () => {
    if (!replyTarget) return;
    setSaving(true);
    try {
      await trainingAdminApi.reviewComment(replyTarget.id, { action: 'reply', reply });
      message.success('已回复');
      setReplyTarget(null);
      setReply('');
      load();
    } catch {
      message.error('回复失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleHide = async (c: TrainingCourseCommentItem) => {
    try {
      await trainingAdminApi.reviewComment(c.id, { action: c.status === 'visible' ? 'hide' : 'show' });
      message.success(c.status === 'visible' ? '已隐藏' : '已显示');
      load();
    } catch {
      message.error('操作失败');
    }
  };

  const columns: ColumnsType<TrainingCourseCommentItem> = [
    { title: '课程', dataIndex: 'courseTitle', width: 200, ellipsis: true },
    { title: '学员', dataIndex: 'authorName', width: 120 },
    { title: '评分', dataIndex: 'rating', width: 120, render: (v: number) => <span style={{ color: '#faad14' }}>{'★'.repeat(v)}{'☆'.repeat(5 - v)}</span> },
    { title: '内容', dataIndex: 'body', ellipsis: true },
    {
      title: '回复',
      width: 180,
      render: (_, c) => c.reply ? <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>{c.reply}</Typography.Text> : <Typography.Text type="secondary" style={{ fontSize: 12 }}>-</Typography.Text>,
    },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <Tag bordered={false} color={v === 'visible' ? 'green' : 'default'}>{v === 'visible' ? '显示中' : '已隐藏'}</Tag> },
    { title: '时间', dataIndex: 'createdAt', width: 150, render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text> },
    {
      title: '操作',
      width: 150,
      render: (_, c) => (
        <Space size={0}>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => { setReplyTarget(c); setReply(c.reply ?? ''); }}>回复</Button>
          <Button size="small" type="link" danger={c.status === 'visible'} onClick={() => toggleHide(c)}>{c.status === 'visible' ? '隐藏' : '显示'}</Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={statusFilter ?? 'all'}
          onChange={(v) => setStatusFilter(v === 'all' ? undefined : (v as string))}
          options={[{ value: 'all', label: '全部' }, { value: 'visible', label: '显示中' }, { value: 'hidden', label: '已隐藏' }]}
        />
        <Button icon={<ReloadOutlined />} onClick={load} />
      </Space>
      <Table rowKey="id" loading={!comments} dataSource={comments ?? []} columns={columns} pagination={{ pageSize: 20, hideOnSinglePage: true }} />

      <Modal
        title="回复课程评价"
        open={Boolean(replyTarget)}
        onCancel={() => setReplyTarget(null)}
        onOk={submitReply}
        confirmLoading={saving}
        okText="回复"
        cancelText="取消"
        destroyOnClose
      >
        {replyTarget && (
          <>
            <Card size="small" style={{ marginBottom: 12, background: 'var(--ant-color-fill-tertiary, #fafafa)' }}>
              <div style={{ marginBottom: 4 }}>
                <b>{replyTarget.authorName}</b>
                <span style={{ color: '#faad14', marginInlineStart: 8 }}>{'★'.repeat(replyTarget.rating)}</span>
              </div>
              <Typography.Paragraph style={{ marginBottom: 0 }} ellipsis={{ rows: 4 }}>{replyTarget.body}</Typography.Paragraph>
            </Card>
            <Input.TextArea value={reply} onChange={(e) => setReply(e.target.value)} placeholder="填写管理端回复，学员端可见" autoSize={{ minRows: 3, maxRows: 6 }} maxLength={500} showCount />
          </>
        )}
      </Modal>
    </div>
  );
}

// ════════════════════ 问卷管理 ════════════════════

export function SurveyTab() {
  const [surveys, setSurveys] = useState<TrainingAdminSurvey[] | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingAdminSurvey | null>(null);
  const [questions, setQuestions] = useState<TrainingSurveyQuestion[]>([]);
  const [saving, setSaving] = useState(false);
  const [resultTarget, setResultTarget] = useState<string | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof trainingAdminApi.surveyResponses>> | null>(null);
  const [form] = Form.useForm();

  const load = useCallback(() => {
    trainingAdminApi.listSurveys().then(setSurveys).catch(() => message.error('问卷加载失败'));
  }, []);

  useEffect(() => { load(); }, [load]);

  const openEdit = (s: TrainingAdminSurvey | null) => {
    setEditing(s);
    form.resetFields();
    if (s) {
      form.setFieldsValue({ title: s.title, description: s.description, status: s.status });
      // 题目从后端拉取详情
      trainingAdminApi.surveyResponses(s.id).then((r) => setQuestions(r.survey.questions)).catch(() => setQuestions([]));
    } else {
      setQuestions([{ id: `q${Date.now()}`, type: 'single', title: '', options: ['非常满意', '满意', '一般', '不满意'], required: true }]);
    }
    setEditOpen(true);
  };

  const handleSave = async () => {
    const v = await form.validateFields();
    if (!questions.length || questions.some((q) => !q.title.trim())) {
      message.warning('每个问题都需要填写标题');
      return;
    }
    setSaving(true);
    try {
      await trainingAdminApi.upsertSurvey({
        id: editing?.id,
        title: v.title,
        description: v.description,
        questions,
        status: v.status,
      });
      message.success('问卷已保存');
      setEditOpen(false);
      load();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const showResult = async (id: string) => {
    setResultTarget(id);
    setResult(null);
    try {
      setResult(await trainingAdminApi.surveyResponses(id));
    } catch {
      message.error('加载结果失败');
    }
  };

  const updateQuestion = (idx: number, patch: Partial<TrainingSurveyQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const columns: ColumnsType<TrainingAdminSurvey> = [
    { title: '问卷', render: (_, s) => (
      <div>
        <div style={{ fontWeight: 600 }}>{s.title}</div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>{s.description}</Typography.Text>
      </div>
    ) },
    { title: '题目数', dataIndex: 'questionCount', width: 90 },
    { title: '回收份数', dataIndex: 'responseCount', width: 100 },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <Tag bordered={false} color={v === 'published' ? 'green' : 'default'}>{v === 'published' ? '收集中' : '草稿'}</Tag> },
    { title: '创建时间', dataIndex: 'createdAt', width: 150, render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text> },
    { title: '操作', width: 200, render: (_, s) => (
      <Space size={0}>
        <Button size="small" type="link" onClick={() => showResult(s.id)}>回收结果</Button>
        <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(s)}>编辑</Button>
        <Popconfirm title="删除问卷将同时清空回答，确定？" onConfirm={async () => {
          try { await trainingAdminApi.deleteSurvey(s.id); message.success('已删除'); load(); } catch { message.error('删除失败'); }
        }}>
          <Button size="small" type="link" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      </Space>
    ) },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>新建问卷</Button>
        <Button icon={<ReloadOutlined />} onClick={load} />
        <Typography.Text type="secondary">满意度 / 培训需求 / 考后评估问卷，学员在「培训学院 → 问卷」填写</Typography.Text>
      </Space>
      <Table rowKey="id" loading={!surveys} dataSource={surveys ?? []} columns={columns} pagination={false} />

      {/* 新建/编辑问卷 */}
      <Modal
        title={editing ? '编辑问卷' : '新建问卷'}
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
          <Form.Item name="title" label="问卷标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input maxLength={60} placeholder="如：月度培训满意度调查" />
          </Form.Item>
          <Form.Item name="description" label="问卷说明">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 3 }} maxLength={300} />
          </Form.Item>
          <Form.Item name="status" label="状态" initialValue="published">
            <Select options={[{ value: 'published', label: '发布（收集中）' }, { value: 'draft', label: '草稿' }]} />
          </Form.Item>
        </Form>
        <div style={{ marginBottom: 8, fontWeight: 600 }}>问卷题目</div>
        {questions.map((q, idx) => (
          <Card key={q.id} size="small" style={{ marginBottom: 8 }}>
            <Space.Compact style={{ width: '100%', marginBottom: 8 }}>
              <Select
                value={q.type}
                style={{ width: 110 }}
                onChange={(v) => updateQuestion(idx, { type: v })}
                options={[{ value: 'single', label: '单选' }, { value: 'multi', label: '多选' }, { value: 'text', label: '填空' }]}
              />
              <Input
                value={q.title}
                placeholder={`问题 ${idx + 1} 标题`}
                onChange={(e) => updateQuestion(idx, { title: e.target.value })}
              />
              <Button danger icon={<DeleteOutlined />} disabled={questions.length <= 1} onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== idx))} />
            </Space.Compact>
            {q.type !== 'text' && (
              <Input.TextArea
                value={(q.options ?? []).join('\n')}
                placeholder="每行一个选项"
                autoSize={{ minRows: 2, maxRows: 6 }}
                onChange={(e) => updateQuestion(idx, { options: e.target.value.split(/\r?\n/).filter(Boolean) })}
              />
            )}
            <Checkbox
              checked={Boolean(q.required)}
              onChange={(e) => updateQuestion(idx, { required: e.target.checked })}
              style={{ marginTop: 6 }}
            >
              必答
            </Checkbox>
          </Card>
        ))}
        <Button
          block
          type="dashed"
          icon={<PlusOutlined />}
          onClick={() => setQuestions((prev) => [...prev, { id: `q${Date.now()}`, type: 'single', title: '', options: ['选项一', '选项二'], required: false }])}
        >
          添加问题
        </Button>
      </Modal>

      {/* 回收结果 */}
      <Modal
        title="问卷回收结果"
        open={Boolean(resultTarget)}
        onCancel={() => setResultTarget(null)}
        footer={null}
        width={720}
        destroyOnClose
      >
        {!result ? (
          <Typography.Text type="secondary">加载中…</Typography.Text>
        ) : (
          <>
            {result.stats.map((s) => (
              <Card key={s.id} size="small" title={s.title} style={{ marginBottom: 12 }}>
                {s.options.map((o) => {
                  const total = s.options.reduce((sum, x) => sum + x.count, 0) || 1;
                  return (
                    <div key={o.text} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ width: 180, flexShrink: 0, fontSize: 13 }}>{o.text}</span>
                      <Progress percent={Math.round((o.count / total) * 100)} size="small" style={{ flex: 1 }} format={() => `${o.count} 份`} />
                    </div>
                  );
                })}
              </Card>
            ))}
            <Table
              rowKey="id"
              size="small"
              dataSource={result.responses}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              columns={[
                { title: '学员', dataIndex: 'userName', width: 120 },
                { title: '回答', render: (_, r) => (
                  <Typography.Text style={{ fontSize: 12 }}>
                    {result.survey.questions.map((q) => {
                      const hit = r.answers.find((a) => a.id === q.id);
                      const val = Array.isArray(hit?.value) ? (hit?.value as string[]).join('、') : hit?.value;
                      return val ? `${q.title}：${val}` : null;
                    }).filter(Boolean).join('；')}
                  </Typography.Text>
                ) },
                { title: '时间', dataIndex: 'createdAt', width: 150, render: (v: string) => formatDateTime(v) },
              ]}
            />
          </>
        )}
      </Modal>
    </div>
  );
}

// ════════════════════ 报表导出 ════════════════════

export function ReportTab() {
  const [type, setType] = useState<'courses' | 'exams' | 'learners'>('courses');
  const [data, setData] = useState<TrainingReportRow[] | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = type === 'courses'
        ? await trainingAdminApi.reportCourses()
        : type === 'exams'
          ? await trainingAdminApi.reportExams()
          : await trainingAdminApi.reportLearners();
      setData(rows);
    } catch {
      message.error('报表加载失败');
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [type]);

  useEffect(() => { void load(); }, [load]);

  const columns = useMemo<ColumnsType<TrainingReportRow>>(() => {
    if (!data?.length) return [];
    return Object.keys(data[0]).map((key) => ({
      title: key,
      dataIndex: key,
      key,
      render: (v: string | number) => String(v),
    }));
  }, [data]);

  const filename = type === 'courses' ? '课程学习报表' : type === 'exams' ? '考试报表' : '学员学习报表';

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={type}
          onChange={(v) => setType(v as typeof type)}
          options={[{ value: 'courses', label: '课程学习' }, { value: 'exams', label: '考试' }, { value: 'learners', label: '学员' }]}
        />
        <Button icon={<DownloadOutlined />} onClick={() => downloadCsv(data ?? [], `${filename}-${dayjs().format('YYYYMMDD')}.csv`)}>
          导出 CSV
        </Button>
        <Button icon={<ReloadOutlined />} onClick={() => void load()} />
      </Space>
      <Table
        rowKey={(r, i) => String(i)}
        loading={loading}
        dataSource={data ?? []}
        columns={columns}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        size="small"
        locale={{ emptyText: <Empty description="暂无数据" /> }}
      />
    </div>
  );
}
