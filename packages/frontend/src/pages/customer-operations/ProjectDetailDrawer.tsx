import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  AppstoreOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  customerOperationsApi,
  usersApi,
  type AcceptanceResult,
  type MemberRole,
  type ProjectAcceptance,
  type ProjectDetail,
  type ProjectMember,
  type ProjectMilestone,
  type ProjectTask,
  type ProjectTimesheet,
  type TaskPriority,
  type TaskStatus,
  type UserWithRelations,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import {
  ACCEPTANCE_RESULT_META,
  ACCEPTANCE_RESULT_OPTIONS,
  MEMBER_ROLE_META,
  MEMBER_ROLE_OPTIONS,
  MILESTONE_STATUS_META,
  PROJECT_HEALTH_META,
  hoursText,
  userNameOf,
} from './constants';

interface ProjectDetailDrawerProps {
  open: boolean;
  projectId: string | null;
  onClose: () => void;
  /** 打开时定位的页签：milestones | tasks | members | timesheets | acceptances | quality */
  initialTab?: string;
  /** 项目或其子资源变更后通知外层刷新列表 */
  onChanged?: () => void;
}

const PROJECT_STATUS_META: Record<string, { label: string; color: string }> = {
  planning: { label: '规划中', color: 'default' },
  active: { label: '进行中', color: 'processing' },
  on_hold: { label: '已暂停', color: 'warning' },
  completed: { label: '已完成', color: 'success' },
};

export default function ProjectDetailDrawer({ open, projectId, onClose, initialTab, onChanged }: ProjectDetailDrawerProps) {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const canCreate = hasRole('admin') || hasPermission('ProjectContract', 'create');
  const canUpdate = hasRole('admin') || hasPermission('ProjectContract', 'update');
  const canDelete = hasRole('admin') || hasPermission('ProjectContract', 'delete');

  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [activeTab, setActiveTab] = useState('milestones');
  const [taskView, setTaskView] = useState<'kanban' | 'list'>('kanban');

  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [memberOpen, setMemberOpen] = useState(false);
  const [timesheetOpen, setTimesheetOpen] = useState(false);
  const [acceptanceOpen, setAcceptanceOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editingMilestone, setEditingMilestone] = useState<ProjectMilestone | null>(null);
  const [editingTask, setEditingTask] = useState<ProjectTask | null>(null);
  const [editingMember, setEditingMember] = useState<ProjectMember | null>(null);
  const [editingTimesheet, setEditingTimesheet] = useState<ProjectTimesheet | null>(null);
  const [editingAcceptance, setEditingAcceptance] = useState<ProjectAcceptance | null>(null);

  const [milestoneForm] = Form.useForm();
  const [taskForm] = Form.useForm();
  const [memberForm] = Form.useForm();
  const [timesheetForm] = Form.useForm();
  const [acceptanceForm] = Form.useForm();

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const row = await customerOperationsApi.getProjectDetail(projectId);
      setDetail(row);
    } catch (error: any) {
      message.error(error?.message || '项目详情加载失败');
    } finally {
      setLoading(false);
    }
  }, [message, projectId]);

  useEffect(() => {
    if (!open || !projectId) return;
    setActiveTab(initialTab || 'milestones');
    setDetail(null);
    void load();
    void usersApi
      .list({ page: 1, pageSize: 200 })
      .then((res) => setUsers(res.items))
      .catch(() => setUsers([]));
  }, [open, projectId, initialTab, load]);

  const refresh = useCallback(async () => {
    await load();
    onChanged?.();
  }, [load, onChanged]);

  const afterMutation = useCallback(
    async (tip: string) => {
      message.success(tip);
      await refresh();
    },
    [message, refresh],
  );

  const userOptions = useMemo(
    () => users.map((user) => ({ value: user.id, label: userNameOf(user) })),
    [users],
  );
  const memberUserOptions = useMemo(
    () => userOptions.filter((option) => !(detail?.members || []).some((member) => member.userId === option.value)),
    [detail, userOptions],
  );
  const milestoneOptions = useMemo(
    () => (detail?.milestones || []).map((item) => ({ value: item.id, label: item.name })),
    [detail],
  );
  const taskOptions = useMemo(
    () => (detail?.tasks || []).map((item) => ({ value: item.id, label: item.title })),
    [detail],
  );

  // ── 里程碑 ──────────────────────────────────────────────────
  const openMilestone = (record?: ProjectMilestone) => {
    setEditingMilestone(record ?? null);
    milestoneForm.resetFields();
    milestoneForm.setFieldsValue(
      record
        ? {
            name: record.name,
            description: record.description || undefined,
            startDate: record.startDate ? dayjs(record.startDate) : null,
            dueDate: record.dueDate ? dayjs(record.dueDate) : null,
            progress: record.progress,
          }
        : { progress: 0 },
    );
    setMilestoneOpen(true);
  };

  const saveMilestone = async () => {
    if (!projectId) return;
    const values = await milestoneForm.validateFields();
    const payload = {
      name: values.name,
      description: values.description,
      startDate: values.startDate ? values.startDate.toISOString() : null,
      dueDate: values.dueDate ? values.dueDate.toISOString() : null,
      progress: Number(values.progress) || 0,
    };
    setSaving(true);
    try {
      if (editingMilestone) {
        await customerOperationsApi.updateMilestone(editingMilestone.id, payload);
        setMilestoneOpen(false);
        await afterMutation('里程碑已更新');
      } else {
        await customerOperationsApi.createMilestone(projectId, payload);
        setMilestoneOpen(false);
        await afterMutation('里程碑已添加');
      }
    } finally {
      setSaving(false);
    }
  };

  const removeMilestone = (record: ProjectMilestone) => {
    modal.confirm({
      title: '删除里程碑',
      content: `确认删除里程碑“${record.name}”？其下任务的里程碑关联会被清空。`,
      onOk: async () => {
        await customerOperationsApi.deleteMilestone(record.id);
        await afterMutation('里程碑已删除');
      },
    });
  };

  // ── 任务 ────────────────────────────────────────────────────
  const openTask = (record?: ProjectTask) => {
    setEditingTask(record ?? null);
    taskForm.resetFields();
    taskForm.setFieldsValue(
      record
        ? {
            title: record.title,
            milestoneId: record.milestoneId || undefined,
            assigneeId: record.assigneeId || undefined,
            status: record.status,
            priority: record.priority,
            startDate: record.startDate ? dayjs(record.startDate) : null,
            dueDate: record.dueDate ? dayjs(record.dueDate) : null,
            estimatedHours: record.estimatedHours ?? undefined,
            description: record.description || undefined,
          }
        : { status: 'todo', priority: 'medium' },
    );
    setTaskOpen(true);
  };

  const saveTask = async () => {
    if (!projectId) return;
    const values = await taskForm.validateFields();
    const payload = {
      title: values.title,
      milestoneId: values.milestoneId || null,
      assigneeId: values.assigneeId || null,
      status: values.status,
      priority: values.priority,
      startDate: values.startDate ? values.startDate.toISOString() : null,
      dueDate: values.dueDate ? values.dueDate.toISOString() : null,
      estimatedHours: values.estimatedHours ?? null,
      description: values.description,
    };
    setSaving(true);
    try {
      if (editingTask) {
        await customerOperationsApi.updateTask(editingTask.id, payload);
        setTaskOpen(false);
        await afterMutation('任务已更新');
      } else {
        await customerOperationsApi.createTask(projectId, payload);
        setTaskOpen(false);
        await afterMutation('任务已创建');
      }
    } finally {
      setSaving(false);
    }
  };

  const quickMoveTask = async (record: ProjectTask, status: TaskStatus) => {
    await customerOperationsApi.updateTask(record.id, { status });
    await afterMutation(`任务已移至「${status === 'done' ? '已完成' : status === 'review' ? '评审中' : status === 'in_progress' ? '进行中' : '待开始'}」`);
  };

  const removeTask = (record: ProjectTask) => {
    modal.confirm({
      title: '删除任务',
      content: `确认删除任务“${record.title}”？已登记的关联工时将保留但不再关联任务。`,
      onOk: async () => {
        await customerOperationsApi.deleteTask(record.id);
        await afterMutation('任务已删除');
      },
    });
  };

  // ── 成员 ────────────────────────────────────────────────────
  const openMember = (record?: ProjectMember) => {
    setEditingMember(record ?? null);
    memberForm.resetFields();
    memberForm.setFieldsValue(
      record
        ? { userId: record.userId, role: record.role, allocation: record.allocation }
        : { role: 'member', allocation: 100 },
    );
    setMemberOpen(true);
  };

  const saveMember = async () => {
    if (!projectId) return;
    const values = await memberForm.validateFields();
    setSaving(true);
    try {
      if (editingMember) {
        await customerOperationsApi.updateProjectMember(editingMember.id, {
          role: values.role,
          allocation: Number(values.allocation) || 0,
        });
        setMemberOpen(false);
        await afterMutation('项目成员已更新');
      } else {
        await customerOperationsApi.createProjectMember(projectId, {
          userId: values.userId,
          role: values.role,
          allocation: Number(values.allocation) || 0,
        });
        setMemberOpen(false);
        await afterMutation('项目成员已添加');
      }
    } finally {
      setSaving(false);
    }
  };

  const removeMember = (record: ProjectMember) => {
    modal.confirm({
      title: '移出项目成员',
      content: `确认将“${record.userName || record.username || ''}”移出项目？其已登记的工时记录会保留。`,
      onOk: async () => {
        await customerOperationsApi.deleteProjectMember(record.id);
        await afterMutation('成员已移出项目');
      },
    });
  };

  // ── 工时 ────────────────────────────────────────────────────
  const openTimesheet = (record?: ProjectTimesheet) => {
    setEditingTimesheet(record ?? null);
    timesheetForm.resetFields();
    timesheetForm.setFieldsValue(
      record
        ? {
            userId: record.userId,
            taskId: record.taskId || undefined,
            workDate: dayjs(record.workDate),
            minutes: record.minutes,
            description: record.description || undefined,
            billable: record.billable,
          }
        : { workDate: dayjs(), minutes: 480, billable: true },
    );
    setTimesheetOpen(true);
  };

  const saveTimesheet = async () => {
    if (!projectId) return;
    const values = await timesheetForm.validateFields();
    const payload = {
      userId: values.userId,
      taskId: values.taskId || undefined,
      workDate: values.workDate.startOf('day').toISOString(),
      minutes: Number(values.minutes) || 0,
      description: values.description,
      billable: values.billable !== false,
    };
    setSaving(true);
    try {
      if (editingTimesheet) {
        await customerOperationsApi.updateTimesheet(editingTimesheet.id, payload);
        setTimesheetOpen(false);
        await afterMutation('工时已更新');
      } else {
        await customerOperationsApi.createTimesheet(projectId, payload);
        setTimesheetOpen(false);
        await afterMutation('工时已登记');
      }
    } finally {
      setSaving(false);
    }
  };

  const removeTimesheet = (record: ProjectTimesheet) => {
    modal.confirm({
      title: '删除工时记录',
      content: `确认删除 ${record.userName || ''} 在 ${dayjs(record.workDate).format('YYYY-MM-DD')} 的 ${hoursText(record.minutes)} 工时记录？`,
      onOk: async () => {
        await customerOperationsApi.deleteTimesheet(record.id);
        await afterMutation('工时记录已删除');
      },
    });
  };

  // ── 交付验收 ────────────────────────────────────────────────
  const openAcceptance = (record?: ProjectAcceptance) => {
    setEditingAcceptance(record ?? null);
    acceptanceForm.resetFields();
    acceptanceForm.setFieldsValue(
      record
        ? {
            title: record.title,
            milestoneId: record.milestoneId || undefined,
            acceptedByName: record.acceptedByName || undefined,
            acceptedAt: record.acceptedAt ? dayjs(record.acceptedAt) : null,
            result: record.result,
            score: record.score ?? undefined,
            notes: record.notes || undefined,
          }
        : { result: 'passed', acceptedAt: dayjs() },
    );
    setAcceptanceOpen(true);
  };

  const saveAcceptance = async () => {
    if (!projectId) return;
    const values = await acceptanceForm.validateFields();
    const payload = {
      title: values.title,
      milestoneId: values.milestoneId || null,
      acceptedByName: values.acceptedByName,
      acceptedAt: values.acceptedAt ? values.acceptedAt.toISOString() : undefined,
      result: values.result as AcceptanceResult,
      score: values.score ?? null,
      notes: values.notes,
    };
    setSaving(true);
    try {
      if (editingAcceptance) {
        await customerOperationsApi.updateAcceptance(editingAcceptance.id, payload);
        setAcceptanceOpen(false);
        await afterMutation('验收记录已更新');
      } else {
        await customerOperationsApi.createAcceptance(projectId, payload);
        setAcceptanceOpen(false);
        await afterMutation('验收记录已保存');
      }
    } finally {
      setSaving(false);
    }
  };

  const removeAcceptance = (record: ProjectAcceptance) => {
    modal.confirm({
      title: '删除验收记录',
      content: `确认删除验收记录“${record.title}”？`,
      onOk: async () => {
        await customerOperationsApi.deleteAcceptance(record.id);
        await afterMutation('验收记录已删除');
      },
    });
  };

  const health = detail?.health ? PROJECT_HEALTH_META[detail.health] : null;
  const statusMeta = detail ? PROJECT_STATUS_META[detail.status] || { label: detail.status, color: 'default' } : null;

  const summary = detail ? (
    <div className="ops-detail-summary">
      <div className="ops-detail-stat">
        <span>总体进度</span>
        <b>{detail.progress}% <small style={{ color: health?.color === 'success' ? 'var(--ops-green)' : health?.color === 'error' ? 'var(--ops-danger)' : 'var(--ops-orange)' }}>{health?.label}</small></b>
      </div>
      <div className="ops-detail-stat">
        <span>里程碑</span>
        <b>{detail.milestoneCompleted}/{detail.milestoneTotal} <small>{(detail.milestoneOverdue || 0) > 0 ? `逾期 ${detail.milestoneOverdue}` : '无逾期'}</small></b>
      </div>
      <div className="ops-detail-stat">
        <span>任务</span>
        <b>{detail.taskDone}/{detail.taskTotal} <small>{(detail.taskOverdue || 0) > 0 ? `逾期 ${detail.taskOverdue}` : '无逾期'}</small></b>
      </div>
      <div className="ops-detail-stat">
        <span>累计登记工时</span>
        <b>{hoursText(detail.loggedMinutes)} <small>本月 {hoursText(detail.monthLoggedMinutes)}</small></b>
      </div>
      <div className="ops-detail-stat">
        <span>交付验收</span>
        <b>{detail.acceptanceCount} 次 <small>{(detail.acceptanceFailed || 0) > 0 ? `未通过 ${detail.acceptanceFailed}` : '全部通过'}</small></b>
      </div>
      <div className="ops-detail-stat">
        <span>项目成员</span>
        <b>{detail.memberCount} 人 <small>工时 {detail.timesheetCount} 条</small></b>
      </div>
    </div>
  ) : null;

  return (
    <Drawer
      className="ops-vi"
      title={
        detail ? (
          <Space size={8} wrap>
            <span>项目详情</span>
            <Typography.Text type="secondary">{detail.code}</Typography.Text>
            <Typography.Text strong>{detail.name}</Typography.Text>
            {statusMeta && <Tag color={statusMeta.color}>{statusMeta.label}</Tag>}
          </Space>
        ) : (
          '项目详情'
        )
      }
      open={open}
      onClose={onClose}
      width="min(1180px, 100vw)"
      destroyOnHidden={false}
      extra={
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      }
    >
      {loading && !detail ? (
        <div style={{ padding: '80px 0', textAlign: 'center' }}>
          <Spin tip="正在加载项目详情..." />
        </div>
      ) : !detail ? (
        <Typography.Text type="secondary">暂无项目详情</Typography.Text>
      ) : (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {summary}
          <Descriptions
            size="small"
            column={4}
            bordered
            items={[
              { key: 'customer', label: '客户', children: detail.customerName || '-' },
              { key: 'owner', label: '项目负责人', children: detail.ownerName || '-' },
              {
                key: 'period',
                label: '项目周期',
                children: `${detail.startDate ? dayjs(detail.startDate).format('YYYY-MM-DD') : '-'} ~ ${detail.endDate ? dayjs(detail.endDate).format('YYYY-MM-DD') : '-'}`,
              },
              { key: 'contract', label: '合同金额', children: `¥${(detail.contractAmount || 0).toLocaleString()}` },
            ]}
          />

          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            className="ops-detail-tabs"
            items={[
              {
                key: 'milestones',
                label: `里程碑（${detail.milestones.length}）`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <div className="ops-inline-actions">
                      <Typography.Text type="secondary">按时间推进交付里程碑，进度达到 100% 自动记录完成时间。</Typography.Text>
                      {canCreate && (
                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openMilestone()}>
                          新增里程碑
                        </Button>
                      )}
                    </div>
                    <Table<ProjectMilestone>
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={detail.milestones}
                      scroll={{ x: 860 }}
                      columns={[
                        {
                          title: '里程碑',
                          dataIndex: 'name',
                          width: 220,
                          render: (value, row) => (
                            <Space direction="vertical" size={0}>
                              <Typography.Text strong>{value}</Typography.Text>
                              {row.description && (
                                <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: row.description }}>
                                  {row.description}
                                </Typography.Text>
                              )}
                            </Space>
                          ),
                        },
                        {
                          title: '起止日期',
                          width: 190,
                          render: (_, row) => `${row.startDate ? dayjs(row.startDate).format('YYYY-MM-DD') : '-'} ~ ${row.dueDate ? dayjs(row.dueDate).format('YYYY-MM-DD') : '-'}`,
                        },
                        {
                          title: '进度',
                          width: 200,
                          render: (_, row) => (
                            <Progress percent={row.progress} size="small" status={row.status === 'overdue' ? 'exception' : undefined} strokeColor={row.status === 'overdue' ? 'var(--ops-danger)' : 'var(--ops-bar)'} />
                          ),
                        },
                        {
                          title: '状态',
                          width: 90,
                          render: (_, row) => {
                            const meta = MILESTONE_STATUS_META[row.status || 'pending'];
                            return <Tag color={meta.color}>{meta.label}</Tag>;
                          },
                        },
                        {
                          title: '完成时间',
                          width: 120,
                          render: (_, row) => (row.completedAt ? dayjs(row.completedAt).format('YYYY-MM-DD') : '-'),
                        },
                        {
                          title: '操作',
                          width: 100,
                          fixed: 'right',
                          render: (_, row) => (
                            <Space>
                              {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openMilestone(row)} />}
                              {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeMilestone(row)} />}
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Space>
                ),
              },
              {
                key: 'tasks',
                label: `任务（${detail.tasks.length}）`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <div className="ops-inline-actions">
                      <Space size={8}>
                        <Segmented
                          size="small"
                          value={taskView}
                          onChange={(value) => setTaskView(value as 'kanban' | 'list')}
                          options={[
                            { value: 'kanban', icon: <AppstoreOutlined />, label: '看板' },
                            { value: 'list', icon: <UnorderedListOutlined />, label: '列表' },
                          ]}
                        />
                        <Typography.Text type="secondary">
                          逾期 {detail.taskOverdue} · 3 天内到期 {detail.taskDueSoon}
                        </Typography.Text>
                      </Space>
                      {canCreate && (
                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openTask()}>
                          新增任务
                        </Button>
                      )}
                    </div>

                    {taskView === 'kanban' ? (
                      <div className="ops-kanban">
                        {(['todo', 'in_progress', 'review', 'done'] as TaskStatus[]).map((status) => {
                          const items = detail.tasks.filter((task) => task.status === status);
                          return (
                            <div className="ops-kanban-col" key={status}>
                              <div className="ops-kanban-col-head">
                                {status === 'todo' ? '待开始' : status === 'in_progress' ? '进行中' : status === 'review' ? '评审中' : '已完成'}
                                <span>{items.length}</span>
                              </div>
                              {items.length === 0 ? (
                                <div className="ops-kanban-empty">暂无任务</div>
                              ) : (
                                items.map((task) => (
                                  <div
                                    key={task.id}
                                    className={`ops-task-card${task.overdue ? ' is-overdue' : ''}`}
                                    onClick={() => (canUpdate ? openTask(task) : undefined)}
                                    title={task.title} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                                  >
                                    <div className="ops-task-title">{task.title}</div>
                                    <div className="ops-task-meta">
                                      <Tag color={task.priority === 'urgent' ? 'red' : task.priority === 'high' ? 'orange' : task.priority === 'medium' ? 'gold' : 'blue'} style={{ marginInlineEnd: 0 }}>
                                        {task.priority === 'urgent' ? '紧急' : task.priority === 'high' ? '高' : task.priority === 'medium' ? '中' : '低'}
                                      </Tag>
                                      {task.assigneeName && <span>{task.assigneeName}</span>}
                                      {task.dueDate && (
                                        <span style={task.overdue ? { color: 'var(--ops-danger)' } : undefined}>
                                          {task.overdue ? '逾期 ' : ''}
                                          {dayjs(task.dueDate).format('MM-DD')}
                                        </span>
                                      )}
                                    </div>
                                    {canUpdate && (
                                      <div style={{ marginTop: 6, display: 'flex', gap: 4, flexWrap: 'wrap' }} onClick={(event) => event.stopPropagation()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                                        {status !== 'in_progress' && status !== 'done' && (
                                          <Button size="small" style={{ paddingInline: 6, fontSize: 12 }} onClick={() => void quickMoveTask(task, 'in_progress')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>开始</Button>
                                        )}
                                        {status === 'in_progress' && (
                                          <Button size="small" style={{ paddingInline: 6, fontSize: 12 }} onClick={() => void quickMoveTask(task, 'review')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>提交评审</Button>
                                        )}
                                        {status !== 'done' && (
                                          <Button size="small" type="primary" style={{ paddingInline: 6, fontSize: 12 }} onClick={() => void quickMoveTask(task, 'done')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>完成</Button>
                                        )}
                                        {status === 'done' && (
                                          <Button size="small" style={{ paddingInline: 6, fontSize: 12 }} onClick={() => void quickMoveTask(task, 'in_progress')}>重新打开</Button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ))
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <Table<ProjectTask>
                        rowKey="id"
                        size="small"
                        pagination={{ pageSize: 10, hideOnSinglePage: true }}
                        dataSource={detail.tasks}
                        scroll={{ x: 980 }}
                        columns={[
                          {
                            title: '任务',
                            dataIndex: 'title',
                            width: 230,
                            render: (value, row) => (
                              <Space direction="vertical" size={0}>
                                <Typography.Text strong>{value}</Typography.Text>
                                {row.milestoneName && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.milestoneName}</Typography.Text>}
                              </Space>
                            ),
                          },
                          { title: '负责人', dataIndex: 'assigneeName', width: 100, render: (value) => value || '-' },
                          {
                            title: '优先级',
                            dataIndex: 'priority',
                            width: 80,
                            render: (value: TaskPriority) => (
                              <Tag color={value === 'urgent' ? 'red' : value === 'high' ? 'orange' : value === 'medium' ? 'gold' : 'blue'}>
                                {value === 'urgent' ? '紧急' : value === 'high' ? '高' : value === 'medium' ? '中' : '低'}
                              </Tag>
                            ),
                          },
                          {
                            title: '状态',
                            dataIndex: 'status',
                            width: 90,
                            render: (value: TaskStatus) => <Tag color={value === 'done' ? 'success' : value === 'in_progress' ? 'processing' : value === 'review' ? 'purple' : 'default'}>{value === 'todo' ? '待开始' : value === 'in_progress' ? '进行中' : value === 'review' ? '评审中' : '已完成'}</Tag>,
                          },
                          {
                            title: '截止日期',
                            dataIndex: 'dueDate',
                            width: 130,
                            render: (value, row) =>
                              value ? (
                                <Typography.Text type={row.overdue ? 'danger' : undefined}>
                                  {dayjs(value).format('YYYY-MM-DD')}{row.overdue ? '（逾期）' : ''}
                                </Typography.Text>
                              ) : (
                                '-'
                              ),
                          },
                          { title: '预估工时', dataIndex: 'estimatedHours', width: 100, render: (value) => (value ? `${value}h` : '-') },
                          {
                            title: '操作',
                            width: 100,
                            fixed: 'right',
                            render: (_, row) => (
                              <Space>
                                {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openTask(row)} />}
                                {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeTask(row)} />}
                              </Space>
                            ),
                          },
                        ]}
                      />
                    )}
                  </Space>
                ),
              },
              {
                key: 'members',
                label: `成员（${detail.members.length}）`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <div className="ops-inline-actions">
                      <Typography.Text type="secondary">项目成员按角色与投入占比参与任务分配和绩效计算。</Typography.Text>
                      {canCreate && (
                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openMember()}>
                          添加成员
                        </Button>
                      )}
                    </div>
                    <Table<ProjectMember>
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={detail.members}
                      columns={[
                        { title: '成员', width: 180, render: (_, row) => <Space><Typography.Text strong>{row.userName || row.username}</Typography.Text>{row.username && <Typography.Text type="secondary">{row.username}</Typography.Text>}</Space> },
                        {
                          title: '项目角色',
                          dataIndex: 'role',
                          width: 140,
                          render: (value: MemberRole) => {
                            const meta = MEMBER_ROLE_META[value] || { label: value, color: 'default' };
                            return <Tag color={meta.color}>{meta.label}</Tag>;
                          },
                        },
                        { title: '投入占比', dataIndex: 'allocation', width: 180, render: (value: number) => <Progress percent={value} size="small" strokeColor="var(--ops-bar)" style={{ marginBottom: 0 }} /> },
                        {
                          title: '操作',
                          width: 100,
                          render: (_, row) => (
                            <Space>
                              {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openMember(row)} />}
                              {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeMember(row)} />}
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Space>
                ),
              },
              {
                key: 'timesheets',
                label: `工时（${detail.timesheets.length}）`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <div className="ops-inline-actions">
                      <Typography.Text type="secondary">
                        累计登记 {hoursText(detail.loggedMinutes)}（本月 {hoursText(detail.monthLoggedMinutes)}），当月工时计入绩效「工时登记」指标。
                      </Typography.Text>
                      {canCreate && (
                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openTimesheet()}>
                          登记工时
                        </Button>
                      )}
                    </div>
                    <Table<ProjectTimesheet>
                      rowKey="id"
                      size="small"
                      dataSource={detail.timesheets}
                      pagination={{ pageSize: 10, hideOnSinglePage: true }}
                      scroll={{ x: 860 }}
                      columns={[
                        { title: '日期', dataIndex: 'workDate', width: 110, render: (value) => dayjs(value).format('YYYY-MM-DD') },
                        { title: '成员', dataIndex: 'userName', width: 110, render: (value) => value || '-' },
                        { title: '关联任务', dataIndex: 'taskTitle', width: 200, ellipsis: true, render: (value) => value || '-' },
                        { title: '工时', dataIndex: 'minutes', width: 90, render: (value: number) => hoursText(value) },
                        { title: '工作说明', dataIndex: 'description', ellipsis: true, render: (value) => value || '-' },
                        { title: '可计费', dataIndex: 'billable', width: 80, render: (value: boolean) => (value ? <Tag color="success">是</Tag> : <Tag>否</Tag>) },
                        {
                          title: '操作',
                          width: 100,
                          fixed: 'right',
                          render: (_, row) => (
                            <Space>
                              {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openTimesheet(row)} />}
                              {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeTimesheet(row)} />}
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Space>
                ),
              },
              {
                key: 'acceptances',
                label: `交付验收（${detail.acceptances.length}）`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <div className="ops-inline-actions">
                      <Typography.Text type="secondary">记录阶段/终验结果；未通过的验收会触发「交付验收未通过风险」并影响项目健康度。</Typography.Text>
                      {canCreate && (
                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openAcceptance()}>
                          新增验收
                        </Button>
                      )}
                    </div>
                    <Table<ProjectAcceptance>
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={detail.acceptances}
                      scroll={{ x: 900 }}
                      columns={[
                        {
                          title: '验收事项',
                          dataIndex: 'title',
                          width: 220,
                          render: (value, row) => (
                            <Space direction="vertical" size={0}>
                              <Typography.Text strong>{value}</Typography.Text>
                              {row.notes && <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: row.notes }}>{row.notes}</Typography.Text>}
                            </Space>
                          ),
                        },
                        { title: '关联里程碑', dataIndex: 'milestoneName', width: 160, render: (value) => value || '-' },
                        { title: '验收人', dataIndex: 'acceptedByName', width: 150, ellipsis: true, render: (value) => value || '-' },
                        { title: '验收时间', dataIndex: 'acceptedAt', width: 120, render: (value) => (value ? dayjs(value).format('YYYY-MM-DD') : '-') },
                        {
                          title: '结果',
                          dataIndex: 'result',
                          width: 100,
                          render: (value: AcceptanceResult) => {
                            const meta = ACCEPTANCE_RESULT_META[value] || { label: value, color: 'default' };
                            return <Tag color={meta.color}>{meta.label}</Tag>;
                          },
                        },
                        { title: '评分', dataIndex: 'score', width: 70, render: (value) => value ?? '-' },
                        {
                          title: '操作',
                          width: 100,
                          fixed: 'right',
                          render: (_, row) => (
                            <Space>
                              {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openAcceptance(row)} />}
                              {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeAcceptance(row)} />}
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Space>
                ),
              },
              {
                key: 'quality',
                label: `关联质检（${detail.qualityInspections.length}）`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Typography.Text type="secondary">
                      该项目下成员在「项目质检考核」中的记录（最近 30 条）；质检通过率与平均分会计入成员绩效。
                    </Typography.Text>
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={detail.qualityInspections}
                      scroll={{ x: 760 }}
                      columns={[
                        { title: '成员', dataIndex: 'agentName', width: 120 },
                        { title: '质检模板', dataIndex: 'templateName', width: 180, ellipsis: true },
                        { title: '得分', dataIndex: 'totalScore', width: 90, render: (value: number) => `${value} 分` },
                        { title: '结果', dataIndex: 'passed', width: 90, render: (value: boolean) => (value ? <Tag color="success">通过</Tag> : <Tag color="error">未通过</Tag>) },
                        { title: '关联工单', dataIndex: 'ticketId', width: 130, render: (value) => value || '-' },
                        { title: '质检时间', dataIndex: 'inspectedAt', width: 130, render: (value) => dayjs(value).format('YYYY-MM-DD') },
                        { title: '问题发现', dataIndex: 'findings', ellipsis: true, render: (value) => value || '-' },
                      ]}
                    />
                  </Space>
                ),
              },
            ]}
          />
        </Space>
      )}

      {/* ── 里程碑弹窗 ─────────────────────────────────────── */}
      <Modal wrapClassName="ops-vi"
        title={editingMilestone ? '编辑里程碑' : '新增里程碑'}
        open={milestoneOpen}
        onCancel={() => setMilestoneOpen(false)}
        onOk={() => void saveMilestone()}
        confirmLoading={saving}
        width={620}
        forceRender
      >
        <Form form={milestoneForm} layout="vertical">
          <Form.Item name="name" label="里程碑名称" rules={[{ required: true, message: '请输入里程碑名称' }]}>
            <Input maxLength={160} placeholder="如：系统开发与集成" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="startDate" label="开始日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="dueDate" label="截止日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="progress" label="完成进度（%）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="说明"><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          <Typography.Text type="secondary">进度达到 100% 时自动记录完成时间，并参与绩效「里程碑按时完成率」计算。</Typography.Text>
        </Form>
      </Modal>

      {/* ── 任务弹窗 ───────────────────────────────────────── */}
      <Modal wrapClassName="ops-vi"
        title={editingTask ? '编辑任务' : '新增任务'}
        open={taskOpen}
        onCancel={() => setTaskOpen(false)}
        onOk={() => void saveTask()}
        confirmLoading={saving}
        width={680}
        forceRender
      >
        <Form form={taskForm} layout="vertical">
          <Form.Item name="title" label="任务标题" rules={[{ required: true, message: '请输入任务标题' }]}>
            <Input maxLength={200} />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="milestoneId" label="关联里程碑"><Select allowClear options={milestoneOptions} placeholder="可选" /></Form.Item></Col>
            <Col span={12}><Form.Item name="assigneeId" label="负责人"><Select allowClear showSearch optionFilterProp="label" options={userOptions} placeholder="可选" /></Form.Item></Col>
            <Col span={8}><Form.Item name="status" label="状态" rules={[{ required: true }]}><Select options={[{ value: 'todo', label: '待开始' }, { value: 'in_progress', label: '进行中' }, { value: 'review', label: '评审中' }, { value: 'done', label: '已完成' }]} /></Form.Item></Col>
            <Col span={8}><Form.Item name="priority" label="优先级" rules={[{ required: true }]}><Select options={[{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' }, { value: 'urgent', label: '紧急' }]} /></Form.Item></Col>
            <Col span={8}><Form.Item name="estimatedHours" label="预估工时（小时）"><InputNumber min={0} max={100000} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="startDate" label="开始日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="dueDate" label="截止日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="任务说明"><Input.TextArea rows={3} maxLength={4000} /></Form.Item>
        </Form>
      </Modal>

      {/* ── 成员弹窗 ───────────────────────────────────────── */}
      <Modal wrapClassName="ops-vi"
        title={editingMember ? '编辑项目成员' : '添加项目成员'}
        open={memberOpen}
        onCancel={() => setMemberOpen(false)}
        onOk={() => void saveMember()}
        confirmLoading={saving}
        width={520}
        forceRender
      >
        <Form form={memberForm} layout="vertical">
          <Form.Item name="userId" label="成员" rules={[{ required: true, message: '请选择成员' }]}>
            <Select showSearch optionFilterProp="label" options={editingMember ? userOptions : memberUserOptions} disabled={Boolean(editingMember)} placeholder="选择要加入项目的成员" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="role" label="项目角色" rules={[{ required: true }]}><Select options={MEMBER_ROLE_OPTIONS} /></Form.Item></Col>
            <Col span={12}><Form.Item name="allocation" label="投入占比（%）" rules={[{ required: true }]}><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>

      {/* ── 工时弹窗 ───────────────────────────────────────── */}
      <Modal wrapClassName="ops-vi"
        title={editingTimesheet ? '编辑工时记录' : '登记工时'}
        open={timesheetOpen}
        onCancel={() => setTimesheetOpen(false)}
        onOk={() => void saveTimesheet()}
        confirmLoading={saving}
        width={600}
        forceRender
      >
        <Form form={timesheetForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="userId" label="登记成员" rules={[{ required: true, message: '请选择成员' }]}><Select showSearch optionFilterProp="label" options={userOptions} /></Form.Item></Col>
            <Col span={12}><Form.Item name="workDate" label="工作日期" rules={[{ required: true, message: '请选择日期' }]}><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="minutes" label="工时（分钟）" rules={[{ required: true, message: '请输入分钟数' }]}><InputNumber min={1} max={1440} step={30} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="taskId" label="关联任务"><Select allowClear showSearch optionFilterProp="label" options={taskOptions} placeholder="可选" /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="工作说明"><Input.TextArea rows={2} maxLength={1000} placeholder="如：需求梳理与方案评审" /></Form.Item>
          <Form.Item name="billable" label="可计费工时" valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>

      {/* ── 验收弹窗 ───────────────────────────────────────── */}
      <Modal wrapClassName="ops-vi"
        title={editingAcceptance ? '编辑验收记录' : '新增交付验收'}
        open={acceptanceOpen}
        onCancel={() => setAcceptanceOpen(false)}
        onOk={() => void saveAcceptance()}
        confirmLoading={saving}
        width={640}
        forceRender
      >
        <Form form={acceptanceForm} layout="vertical">
          <Row gutter={16}>
            <Col span={16}><Form.Item name="title" label="验收事项" rules={[{ required: true, message: '请输入验收事项' }]}><Input maxLength={200} placeholder="如：终验评审" /></Form.Item></Col>
            <Col span={8}><Form.Item name="result" label="验收结果" rules={[{ required: true }]}><Select options={ACCEPTANCE_RESULT_OPTIONS} /></Form.Item></Col>
            <Col span={12}><Form.Item name="milestoneId" label="关联里程碑"><Select allowClear options={milestoneOptions} placeholder="可选" /></Form.Item></Col>
            <Col span={12}><Form.Item name="acceptedAt" label="验收时间"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="acceptedByName" label="验收人"><Input maxLength={80} placeholder="客户方验收人" /></Form.Item></Col>
            <Col span={12}><Form.Item name="score" label="验收评分（0-100）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="notes" label="验收意见"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>
    </Drawer>
  );
}
