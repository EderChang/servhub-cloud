import { useEffect, useState, useCallback } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { analysisApi, type SlaPolicy, type SlaPolicyInput } from '../../../api/analysis';

interface SlaPolicySettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  teams?: Array<{ id: string; name: string }>;
}

const TICKET_TYPE_OPTIONS = [
  { label: '全部', value: '' },
  { label: '咨询', value: 'question' },
  { label: '事件', value: 'incident' },
  { label: '问题', value: 'problem' },
  { label: '变更', value: 'change' },
  { label: '投诉', value: 'complaint' },
];

const PRIORITY_OPTIONS = [
  { label: '全部', value: '' },
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
  { label: '紧急', value: 'urgent' },
];

const TYPE_LABELS: Record<string, string> = {
  question: '咨询', incident: '事件', problem: '问题', change: '变更', complaint: '投诉',
};
const PRIORITY_LABELS: Record<string, string> = {
  low: '低', medium: '中', high: '高', urgent: '紧急',
};
const PRIORITY_COLORS: Record<string, string> = {
  low: 'default', medium: 'blue', high: 'orange', urgent: 'red',
};

function formatMinutes(mins: number): string {
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export default function SlaPolicySettingsModal({
  open,
  onClose,
  onSaved,
  teams = [],
}: SlaPolicySettingsModalProps) {
  const [policies, setPolicies] = useState<SlaPolicy[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<SlaPolicy | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<SlaPolicyInput>();

  const loadPolicies = useCallback(async () => {
    setLoading(true);
    try {
      const res = await analysisApi.listSlaPolicies();
      setPolicies(Array.isArray(res) ? res : []);
    } catch {
      setPolicies([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) loadPolicies();
  }, [open, loadPolicies]);

  const openAdd = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({
      responseTargetMins: 60,
      resolveTargetMins: 1440,
      useWorkHours: true,
      isActive: true,
    });
    setFormOpen(true);
  };

  const openEdit = (record: SlaPolicy) => {
    setEditing(record);
    form.setFieldsValue({
      name: record.name,
      ticketType: record.ticketType ?? '',
      priority: record.priority ?? '',
      teamId: record.teamId ?? '',
      responseTargetMins: record.responseTargetMins,
      resolveTargetMins: record.resolveTargetMins,
      useWorkHours: record.useWorkHours,
      isActive: record.isActive,
    });
    setFormOpen(true);
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload: SlaPolicyInput = {
        ...values,
        ticketType: values.ticketType || undefined,
        priority: values.priority || undefined,
        teamId: values.teamId || undefined,
      };
      if (editing) {
        await analysisApi.updateSlaPolicy(editing.id, payload);
        message.success('SLA 策略已更新');
      } else {
        await analysisApi.createSlaPolicy(payload);
        message.success('SLA 策略已创建');
      }
      setFormOpen(false);
      await loadPolicies();
      onSaved?.();
    } catch (e: unknown) {
      if (e instanceof Error && e.message) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await analysisApi.deleteSlaPolicy(id);
      message.success('已删除');
      await loadPolicies();
      onSaved?.();
    } catch {
      message.error('删除失败');
    }
  };

  const handleToggleActive = async (record: SlaPolicy, checked: boolean) => {
    try {
      await analysisApi.updateSlaPolicy(record.id, { isActive: checked });
      await loadPolicies();
    } catch {
      message.error('更新失败');
    }
  };

  const teamOptions = [
    { label: '全局', value: '' },
    ...teams.map((t) => ({ label: t.name, value: t.id })),
  ];

  const columns = [
    {
      title: '策略名称',
      dataIndex: 'name',
      width: 140,
      ellipsis: true,
    },
    {
      title: '工单类型',
      dataIndex: 'ticketType',
      width: 80,
      render: (v: string | null) =>
        v ? <Tag>{TYPE_LABELS[v] ?? v}</Tag> : <Typography.Text type="secondary">全部</Typography.Text>,
    },
    {
      title: '优先级',
      dataIndex: 'priority',
      width: 70,
      render: (v: string | null) =>
        v ? <Tag color={PRIORITY_COLORS[v] ?? 'default'}>{PRIORITY_LABELS[v] ?? v}</Tag> : <Typography.Text type="secondary">全部</Typography.Text>,
    },
    {
      title: '团队',
      dataIndex: 'teamId',
      width: 100,
      ellipsis: true,
      render: (v: string | null) =>
        v ? (teams.find((t) => t.id === v)?.name ?? v) : <Typography.Text type="secondary">全局</Typography.Text>,
    },
    {
      title: '响应时限',
      dataIndex: 'responseTargetMins',
      width: 100,
      render: (v: number) => formatMinutes(v),
    },
    {
      title: '解决时限',
      dataIndex: 'resolveTargetMins',
      width: 100,
      render: (v: number) => formatMinutes(v),
    },
    {
      title: '工作时间',
      dataIndex: 'useWorkHours',
      width: 80,
      render: (v: boolean) => (v ? <Tag color="green">是</Tag> : <Tag>否</Tag>),
    },
    {
      title: '启用',
      dataIndex: 'isActive',
      width: 60,
      render: (_: unknown, record: SlaPolicy) => (
        <Switch
          size="small"
          checked={record.isActive}
          onChange={(checked) => handleToggleActive(record, checked)}
        />
      ),
    },
    {
      title: '操作',
      width: 100,
      render: (_: unknown, record: SlaPolicy) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(record)} />
          <Popconfirm
            title="确认删除该策略？"
            onConfirm={() => handleDelete(record.id)}
            okText="删除"
            cancelText="取消"
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <>
      <Modal
        title="SLA 策略设置"
        open={open}
        onCancel={onClose}
        footer={
          <Button onClick={onClose}>关闭</Button>
        }
        destroyOnHidden
        width={900}
      >
        <Space
          style={{ marginBottom: 12, width: '100%', justifyContent: 'space-between' }}
        >
          <Typography.Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }}>
            按工单类型 / 优先级 / 团队组合配置响应和解决时限。匹配越精确优先级越高；未匹配时默认 响应 60 分钟 / 解决 24 小时。
          </Typography.Paragraph>
          <Button type="primary" icon={<PlusOutlined />} onClick={openAdd}>
            新增策略
          </Button>
        </Space>
        <Table
          dataSource={policies}
          columns={columns}
          rowKey="id"
          loading={loading}
          size="small"
          pagination={false}
          scroll={{ y: 400 }}
        />
      </Modal>

      <Modal
        title={editing ? '编辑 SLA 策略' : '新增 SLA 策略'}
        open={formOpen}
        onCancel={() => setFormOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        destroyOnHidden
        width={520}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="策略名称"
            rules={[{ required: true, message: '请输入策略名称' }]}
          >
            <Input placeholder="如：紧急事件-15分钟响应" maxLength={100} />
          </Form.Item>
          <Space style={{ display: 'flex' }} size="middle">
            <Form.Item name="ticketType" label="工单类型" style={{ flex: 1 }}>
              <Select options={TICKET_TYPE_OPTIONS} placeholder="选择类型" />
            </Form.Item>
            <Form.Item name="priority" label="优先级" style={{ flex: 1 }}>
              <Select options={PRIORITY_OPTIONS} placeholder="选择优先级" />
            </Form.Item>
          </Space>
          <Form.Item name="teamId" label="团队">
            <Select options={teamOptions} placeholder="选择团队" />
          </Form.Item>
          <Space style={{ display: 'flex' }} size="middle">
            <Form.Item
              name="responseTargetMins"
              label="响应时限（分钟）"
              rules={[{ required: true, message: '请输入响应时限' }]}
            >
              <InputNumber min={1} max={10080} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="resolveTargetMins"
              label="解决时限（分钟）"
              rules={[{ required: true, message: '请输入解决时限' }]}
            >
              <InputNumber min={1} max={43200} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} size="large">
            <Form.Item name="useWorkHours" label="按工作时间计时" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="isActive" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -8 }}>
            提示：响应/解决时限单位为分钟。如 15 分钟=0.25 小时，480 分钟=8 小时，1440 分钟=24 小时。
            开启「按工作时间计时」后将依据工作时间设置跳过下班/周末/假日。
          </Typography.Paragraph>
        </Form>
      </Modal>
    </>
  );
}
