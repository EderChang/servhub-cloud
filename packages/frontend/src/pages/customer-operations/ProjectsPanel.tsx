import { useCallback, useEffect, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, EditOutlined, EyeOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  customerOperationsApi,
  usersApi,
  type ServiceContract,
  type ServiceProject,
  type UserWithRelations,
} from '../../api';
import { COVERAGE_MODE_OPTIONS, WEEKDAY_OPTIONS, coverageModeText } from '../../utils/coverage';
import { useAuthStore } from '../../stores/auth';
import BoardEmbed from './BoardEmbed';
import OpsPageHeader from './OpsPageHeader';
import ProjectDetailDrawer from './ProjectDetailDrawer';
import { PROJECT_HEALTH_META, PROJECT_STAGE_META, PROJECT_STAGE_OPTIONS } from './constants';
import HelpTip from '../../components/HelpTip';
import './customer-operations.css';

const projectStatus = {
  planning: { label: '规划中', color: 'default' },
  active: { label: '进行中', color: 'processing' },
  on_hold: { label: '已暂停', color: 'warning' },
  completed: { label: '已完成', color: 'success' },
} as const;

const contractStatus = {
  draft: { label: '草稿', color: 'default' },
  active: { label: '生效', color: 'success' },
  expiring: { label: '即将到期', color: 'warning' },
  expired: { label: '已到期', color: 'error' },
  terminated: { label: '已终止', color: 'default' },
} as const;

const WEEKDAY_LABELS: Array<{ value: string; label: string }> = [
  { value: '1', label: '周一' },
  { value: '2', label: '周二' },
  { value: '3', label: '周三' },
  { value: '4', label: '周四' },
  { value: '5', label: '周五' },
  { value: '6', label: '周六' },
  { value: '0', label: '周日' },
];

function coverageLabel(row: { coverageStartTime?: string | null; coverageEndTime?: string | null; coverageDays?: string }) {
  if (!row.coverageStartTime || !row.coverageEndTime) return <Typography.Text type="secondary">未设置</Typography.Text>;
  const days = coverageModeText(row);
  return (
    <Space direction="vertical" size={0}>
      <Typography.Text>{row.coverageStartTime} - {row.coverageEndTime}</Typography.Text>
      <Typography.Text type="secondary">{days}</Typography.Text>
    </Space>
  );
}

function userName(user: UserWithRelations) {
  return [user.lastName, user.firstName].filter(Boolean).join('') || user.username;
}

export default function ProjectsPanel() {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const canCreate = hasRole('admin') || hasPermission('ProjectContract', 'create');
  const canUpdate = hasRole('admin') || hasPermission('ProjectContract', 'update');
  const canDelete = hasRole('admin') || hasPermission('ProjectContract', 'delete');
  const [loading, setLoading] = useState(false);
  const [projects, setProjects] = useState<ServiceProject[]>([]);
  const [contracts, setContracts] = useState<ServiceContract[]>([]);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [projectOpen, setProjectOpen] = useState(false);
  const [contractOpen, setContractOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ServiceProject | null>(null);
  const [editingContract, setEditingContract] = useState<ServiceContract | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null);
  const [projectForm] = Form.useForm();
  const [contractForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [projectRows, contractRows, userRows] = await Promise.all([
        customerOperationsApi.getProjects(),
        customerOperationsApi.getContracts(),
        usersApi.list({ page: 1, pageSize: 200 }),
      ]);
      setProjects(projectRows);
      setContracts(contractRows);
      setUsers(userRows.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = (record: ServiceProject) => {
    setDetailProjectId(record.id);
    setDetailOpen(true);
  };

  const openProject = (record?: ServiceProject) => {
    setEditingProject(record ?? null);
    projectForm.resetFields();
    projectForm.setFieldsValue(
      record
        ? {
            ...record,
            startDate: record.startDate ? dayjs(record.startDate) : null,
            endDate: record.endDate ? dayjs(record.endDate) : null,
            coverageDays: (record.coverageDays || '1,2,3,4,5').split(','),
            coverageMode: record.coverageMode || 'custom',
          }
        : { status: 'planning', stage: 'initiation', budget: 0, coverageMode: 'custom', coverageDays: ['1', '2', '3', '4', '5'] },
    );
    setProjectOpen(true);
  };

  const saveProject = async () => {
    const values = await projectForm.validateFields();
    const payload = {
      ...values,
      startDate: values.startDate?.toISOString(),
      endDate: values.endDate?.toISOString(),
      coverageDays: Array.isArray(values.coverageDays) ? values.coverageDays.join(',') : values.coverageDays,
      // 休息日不再由项目指定：六休一/五休二由排班轮休，自定义星期时未选中的星期即休息日
      coverageRestDays: null,
    };
    if (editingProject) {
      await customerOperationsApi.updateProject(editingProject.id, payload);
      message.success('项目已更新');
    } else {
      await customerOperationsApi.createProject(payload);
      message.success('项目已创建');
    }
    setProjectOpen(false);
    projectForm.resetFields();
    await load();
  };

  const openContract = (record?: ServiceContract) => {
    setEditingContract(record ?? null);
    contractForm.resetFields();
    contractForm.setFieldsValue(
      record
        ? {
            ...record,
            signedAt: record.signedAt ? dayjs(record.signedAt) : null,
            startDate: record.startDate ? dayjs(record.startDate) : null,
            endDate: record.endDate ? dayjs(record.endDate) : null,
          }
        : { status: 'draft', amount: 0, renewalNoticeDays: 30 },
    );
    setContractOpen(true);
  };

  const saveContract = async () => {
    const values = await contractForm.validateFields();
    const payload = {
      ...values,
      signedAt: values.signedAt?.toISOString(),
      startDate: values.startDate?.toISOString(),
      endDate: values.endDate?.toISOString(),
    };
    if (editingContract) {
      await customerOperationsApi.updateContract(editingContract.id, payload);
      message.success('合同已更新');
    } else {
      await customerOperationsApi.createContract(payload);
      message.success('合同已创建');
    }
    setContractOpen(false);
    contractForm.resetFields();
    await load();
  };

  const confirmDelete = (kind: 'project' | 'contract', id: string, title: string) => {
    modal.confirm({
      title: `删除${kind === 'project' ? '项目' : '合同'}`,
      content: `确认删除“${title}”？${kind === 'project' ? '项目的里程碑、任务、成员、工时与验收记录会一并删除。' : ''}`,
      onOk: async () => {
        if (kind === 'project') await customerOperationsApi.deleteProject(id);
        else await customerOperationsApi.deleteContract(id);
        message.success('已删除');
        await load();
      },
    });
  };

  return (
    <div className="ops-page ops-vi">
      <OpsPageHeader
        title="项目与合同"
        description="管理服务项目台账、合同信息与项目健康状态"
      >
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
        {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => openProject()}>新增项目</Button>}
        {canCreate && <Button icon={<PlusOutlined />} onClick={() => openContract()}>新增合同</Button>}
      </OpsPageHeader>

      <Tabs
        items={[
          {
            key: 'projects',
            label: `项目（${projects.length}）`,
            children: (
              <Card>
                <Table<ServiceProject>
                  rowKey="id"
                  loading={loading}
                  dataSource={projects}
                  scroll={{ x: 1480 }}
                  columns={[
                    { title: '项目编号', dataIndex: 'code', width: 120, fixed: 'left' },
                    {
                      title: '项目名称',
                      dataIndex: 'name',
                      width: 220,
                      fixed: 'left',
                      render: (value, row) => (
                        <Button type="link" style={{ paddingInline: 0, height: 'auto', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => openDetail(row)}>
                          {value}
                        </Button>
                      ),
                    },
                    { title: '客户', dataIndex: 'customerName', width: 140 },
                    { title: '负责人', dataIndex: 'ownerName', width: 100, render: (value) => value || '-' },
                    {
                      title: '阶段',
                      dataIndex: 'stage',
                      width: 90,
                      render: (value: keyof typeof PROJECT_STAGE_META) => {
                        const meta = PROJECT_STAGE_META[value] || PROJECT_STAGE_META.initiation;
                        return <Tag color={meta.color}>{meta.label}</Tag>;
                      },
                    },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 90,
                      render: (value: keyof typeof projectStatus) => <Tag color={projectStatus[value]?.color}>{projectStatus[value]?.label || value}</Tag>,
                    },
                    {
                      title: '健康度',
                      dataIndex: 'health',
                      width: 90,
                      render: (value: keyof typeof PROJECT_HEALTH_META) => {
                        const meta = PROJECT_HEALTH_META[value] || PROJECT_HEALTH_META.healthy;
                        return <Tag color={meta.color}>{meta.label}</Tag>;
                      },
                    },
                    {
                      title: '进度',
                      dataIndex: 'progress',
                      width: 150,
                      render: (value: number, row) => (
                        <Progress
                          percent={value ?? 0}
                          size="small"
                          status={row.health === 'at_risk' ? 'exception' : undefined}
                          strokeColor={
                            row.health === 'at_risk'
                              ? 'var(--ops-danger)'
                              : row.health === 'done'
                                ? '#a3abb3'
                                : 'var(--ops-bar)'
                          }
                        />
                      ),
                    },
                    {
                      title: '里程碑',
                      width: 110,
                      render: (_, row) => (
                        <Typography.Text type={row.milestoneOverdue ? 'danger' : undefined}>
                          {row.milestoneCompleted ?? 0}/{row.milestoneTotal ?? 0}
                          {row.milestoneOverdue ? `（逾期 ${row.milestoneOverdue}）` : ''}
                        </Typography.Text>
                      ),
                    },
                    {
                      title: '任务',
                      width: 110,
                      render: (_, row) => (
                        <Typography.Text type={row.taskOverdue ? 'danger' : undefined}>
                          {row.taskDone ?? 0}/{row.taskTotal ?? 0}
                          {row.taskOverdue ? `（逾期 ${row.taskOverdue}）` : ''}
                        </Typography.Text>
                      ),
                    },
                    { title: '本月工时', width: 100, render: (_, row) => `${Math.round(((row.monthLoggedMinutes || 0) / 60) * 10) / 10}h` },
                    { title: '预算', dataIndex: 'budget', width: 120, render: (value: number) => `¥${value.toLocaleString()}` },
                    { title: '合同金额', dataIndex: 'contractAmount', width: 120, render: (value: number) => `¥${(value || 0).toLocaleString()}` },
                    { title: '周期', width: 185, render: (_, row) => `${row.startDate ? dayjs(row.startDate).format('YYYY-MM-DD') : '-'} 至 ${row.endDate ? dayjs(row.endDate).format('YYYY-MM-DD') : '-'}` },
                    { title: '每日覆盖服务时间', width: 160, render: (_, row) => coverageLabel(row) },
                    {
                      title: '操作',
                      width: 130,
                      fixed: 'right',
                      render: (_, row) => (
                        <Space size={2}>
                          <Button type="text" icon={<EyeOutlined />} title="项目详情" onClick={() => openDetail(row)} />
                          {canUpdate && <Button type="text" icon={<EditOutlined />} title="编辑项目" onClick={() => openProject(row)} />}
                          {canDelete && <Button type="text" danger icon={<DeleteOutlined />} title="删除项目" onClick={() => confirmDelete('project', row.id, row.name)} />}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'contracts',
            label: `合同（${contracts.length}）`,
            children: (
              <Card>
                <Table<ServiceContract>
                  rowKey="id"
                  loading={loading}
                  dataSource={contracts}
                  scroll={{ x: 1100 }}
                  columns={[
                    { title: '合同编号', dataIndex: 'contractNo', width: 140, fixed: 'left' },
                    { title: '合同名称', dataIndex: 'title', width: 200, fixed: 'left' },
                    { title: '项目', dataIndex: ['project', 'name'], width: 160, render: (value) => value || '-' },
                    { title: '客户', dataIndex: 'customerName', width: 160 },
                    { title: '金额', dataIndex: 'amount', width: 130, render: (value: number) => `¥${value.toLocaleString()}` },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 100,
                      render: (value: keyof typeof contractStatus) => <Tag color={contractStatus[value]?.color}>{contractStatus[value]?.label || value}</Tag>,
                    },
                    { title: '到期日', dataIndex: 'endDate', width: 120, render: (value) => value ? dayjs(value).format('YYYY-MM-DD') : '-' },
                    { title: '提前提醒', dataIndex: 'renewalNoticeDays', width: 100, render: (value) => `${value} 天` },
                    {
                      title: '操作',
                      width: 100,
                      fixed: 'right',
                      render: (_, row) => (
                        <Space>
                          {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openContract(row)} />}
                          {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmDelete('contract', row.id, row.title)} />}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />

      <BoardEmbed section="projects" title="项目与合同看板" />

      <Modal wrapClassName="ops-vi" title={editingProject ? '编辑项目' : '新增项目'} open={projectOpen} onCancel={() => setProjectOpen(false)} onOk={() => void saveProject()} width={760} forceRender>
        <Form form={projectForm} layout="vertical">
          <Row gutter={16}>
            <Col span={8}><Form.Item name="code" label="项目编号" rules={[{ required: true }]}><Input maxLength={80} /></Form.Item></Col>
            <Col span={16}><Form.Item name="name" label="项目名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="customerName" label="客户名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="ownerId" label="负责人"><Select allowClear showSearch optionFilterProp="label" options={users.map((user) => ({ value: user.id, label: userName(user) }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="status" label="状态" rules={[{ required: true }]}><Select options={Object.entries(projectStatus).map(([value, item]) => ({ value, label: item.label }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="stage" label="项目阶段" rules={[{ required: true }]}><Select options={PROJECT_STAGE_OPTIONS} /></Form.Item></Col>
            <Col span={8}><Form.Item name="budget" label="预算"><InputNumber min={0} precision={2} style={{ width: '100%' }} prefix="¥" /></Form.Item></Col>
            <Col span={8}><Form.Item name="startDate" label="开始日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="endDate" label="结束日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Typography.Title level={5} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            每日覆盖服务时间要求
            <HelpTip title="填写后，人力资源的自动排班与手动排班将要求当天在班班次完整覆盖该时间窗口；留空表示不校验。项目信息会与「人力资源 - 组织与人员 - 项目」保持同步。" />
          </Typography.Title>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="coverageStartTime" label="覆盖开始"><Input type="time" /></Form.Item></Col>
            <Col span={8}><Form.Item name="coverageEndTime" label="覆盖结束"><Input type="time" /></Form.Item></Col>
            <Col span={8}>
              <Form.Item
                name="coverageMode"
                label={(
                  <Space size={4}>
                    覆盖模式
                    <HelpTip title="六休一：每人每周工作 6 天、轮休 1 天；五休二：每周工作 5 天、轮休 2 天，休息日均由排班自动轮转；全覆盖：每天都需要覆盖服务时间，人员按休息规则轮休。" />
                  </Space>
                )}
              >
                <Select options={COVERAGE_MODE_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={16}><Form.Item noStyle shouldUpdate>{(() => {
              const mode = projectForm.getFieldValue('coverageMode') ?? 'custom';
              if (mode === 'custom') {
                return (
                  <Form.Item name="coverageDays" label="覆盖星期">
                    <Checkbox.Group options={WEEKDAY_LABELS} />
                  </Form.Item>
                );
              }
              return null;
            })()}</Form.Item></Col>
          </Row>
          <Form.Item name="description" label="项目说明" style={{ marginTop: 12 }}><Input.TextArea rows={4} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>

      <Modal wrapClassName="ops-vi" title={editingContract ? '编辑合同' : '新增合同'} open={contractOpen} onCancel={() => setContractOpen(false)} onOk={() => void saveContract()} width={760} forceRender>
        <Form form={contractForm} layout="vertical">
          <Row gutter={16}>
            <Col span={8}><Form.Item name="contractNo" label="合同编号" rules={[{ required: true }]}><Input maxLength={100} /></Form.Item></Col>
            <Col span={16}><Form.Item name="title" label="合同名称" rules={[{ required: true }]}><Input maxLength={200} /></Form.Item></Col>
            <Col span={12}><Form.Item name="projectId" label="关联项目"><Select allowClear options={projects.map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))} /></Form.Item></Col>
            <Col span={12}><Form.Item name="customerName" label="客户名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={8}><Form.Item name="amount" label="合同金额"><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="status" label="状态" rules={[{ required: true }]}><Select options={Object.entries(contractStatus).map(([value, item]) => ({ value, label: item.label }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="renewalNoticeDays" label="提前提醒天数"><InputNumber min={0} max={3650} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="signedAt" label="签署日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="startDate" label="生效日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="endDate" label="到期日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="notes" label="备注"><Input.TextArea rows={4} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>

      <ProjectDetailDrawer
        open={detailOpen}
        projectId={detailProjectId}
        onClose={() => setDetailOpen(false)}
        onChanged={() => void load()}
      />
    </div>
  );
}
