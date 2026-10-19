import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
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
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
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
  return [user.firstName, user.lastName].filter(Boolean).join('') || user.username;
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
            coverageRestDays: record.coverageRestDays ? String(record.coverageRestDays).split(',') : [],
          }
        : { status: 'planning', budget: 0, coverageMode: 'custom', coverageDays: ['1', '2', '3', '4', '5'], coverageRestDays: [] },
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
      coverageRestDays: Array.isArray(values.coverageRestDays) ? values.coverageRestDays.join(',') || null : (values.coverageRestDays ?? null),
    };
    if (!['rest1', 'rest2'].includes(String(payload.coverageMode ?? 'custom'))) payload.coverageRestDays = null;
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
      content: `确认删除“${title}”？`,
      onOk: async () => {
        if (kind === 'project') await customerOperationsApi.deleteProject(id);
        else await customerOperationsApi.deleteContract(id);
        message.success('已删除');
        await load();
      },
    });
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <Space wrap>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
          {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => openProject()}>新增项目</Button>}
          {canCreate && <Button icon={<PlusOutlined />} onClick={() => openContract()}>新增合同</Button>}
          <Typography.Text type="secondary">合同到期日期和提醒天数会自动进入风险待办。</Typography.Text>
        </Space>
      </Card>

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
                  scroll={{ x: 1000 }}
                  columns={[
                    { title: '项目编号', dataIndex: 'code', width: 130, fixed: 'left' },
                    { title: '项目名称', dataIndex: 'name', width: 180, fixed: 'left' },
                    { title: '客户', dataIndex: 'customerName', width: 160 },
                    { title: '负责人', dataIndex: 'ownerName', width: 120, render: (value) => value || '-' },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 100,
                      render: (value: keyof typeof projectStatus) => <Tag color={projectStatus[value]?.color}>{projectStatus[value]?.label || value}</Tag>,
                    },
                    { title: '预算', dataIndex: 'budget', width: 130, render: (value: number) => `¥${value.toLocaleString()}` },
                    { title: '合同金额', dataIndex: 'contractAmount', width: 130, render: (value: number) => `¥${(value || 0).toLocaleString()}` },
                    { title: '周期', width: 190, render: (_, row) => `${row.startDate ? dayjs(row.startDate).format('YYYY-MM-DD') : '-'} 至 ${row.endDate ? dayjs(row.endDate).format('YYYY-MM-DD') : '-'}` },
                    { title: '每日覆盖服务时间', width: 170, render: (_, row) => coverageLabel(row) },
                    {
                      title: '操作',
                      width: 100,
                      fixed: 'right',
                      render: (_, row) => (
                        <Space>
                          {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openProject(row)} />}
                          {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmDelete('project', row.id, row.name)} />}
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

      <Modal title={editingProject ? '编辑项目' : '新增项目'} open={projectOpen} onCancel={() => setProjectOpen(false)} onOk={() => void saveProject()} width={720} forceRender>
        <Form form={projectForm} layout="vertical">
          <Row gutter={16}>
            <Col span={8}><Form.Item name="code" label="项目编号" rules={[{ required: true }]}><Input maxLength={80} /></Form.Item></Col>
            <Col span={16}><Form.Item name="name" label="项目名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="customerName" label="客户名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="ownerId" label="负责人"><Select allowClear showSearch optionFilterProp="label" options={users.map((user) => ({ value: user.id, label: userName(user) }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="status" label="状态" rules={[{ required: true }]}><Select options={Object.entries(projectStatus).map(([value, item]) => ({ value, label: item.label }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="budget" label="预算"><InputNumber min={0} precision={2} style={{ width: '100%' }} prefix="¥" /></Form.Item></Col>
            <Col span={8}><Form.Item name="startDate" label="开始日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="endDate" label="结束日期"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Typography.Title level={5}>每日覆盖服务时间要求</Typography.Title>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="coverageStartTime" label="覆盖开始"><Input type="time" /></Form.Item></Col>
            <Col span={8}><Form.Item name="coverageEndTime" label="覆盖结束"><Input type="time" /></Form.Item></Col>
            <Col span={8}><Form.Item name="coverageMode" label="覆盖模式">
              <Select options={COVERAGE_MODE_OPTIONS} onChange={() => projectForm.setFieldsValue({ coverageRestDays: [] })} />
            </Form.Item></Col>
            <Col span={16}><Form.Item noStyle shouldUpdate>{(() => {
              const mode = projectForm.getFieldValue('coverageMode') ?? 'custom';
              if (mode === 'rest1' || mode === 'rest2') return (
                <Form.Item name="coverageRestDays" label={mode === 'rest1' ? '休息日（六休一：选 1 天）' : '休息日（五休二：选 2 天）'} rules={[{ validator: (_rule, value: string[]) => (value?.length === (mode === 'rest1' ? 1 : 2) ? Promise.resolve() : Promise.reject(new Error(mode === 'rest1' ? '六休一需选择 1 个休息日' : '五休二需选择 2 个休息日'))) }]}>
                  <Checkbox.Group options={WEEKDAY_LABELS} />
                </Form.Item>
              );
              if (mode === 'all') return <Alert type="info" showIcon message="全覆盖：每天都需要覆盖服务时间" />;
              return (
                <Form.Item name="coverageDays" label="覆盖星期">
                  <Checkbox.Group options={WEEKDAY_LABELS} />
                </Form.Item>
              );
            })()}</Form.Item></Col>
          </Row>
          <Typography.Text type="secondary">
            填写后，人力资源的自动排班与手动排班将要求当天在班班次完整覆盖该时间窗口；留空表示不校验。项目信息会与「人力资源 - 组织与人员 - 项目」保持同步。
          </Typography.Text>
          <Form.Item name="description" label="项目说明" style={{ marginTop: 12 }}><Input.TextArea rows={4} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={editingContract ? '编辑合同' : '新增合同'} open={contractOpen} onCancel={() => setContractOpen(false)} onOk={() => void saveContract()} width={760} forceRender>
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
    </Space>
  );
}
