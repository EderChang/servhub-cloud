import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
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
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  customerOperationsApi,
  usersApi,
  type QualityCriterion,
  type QualityInspection,
  type QualityInspectionTemplate,
  type UserWithRelations,
} from '../../api';
import { useAuthStore } from '../../stores/auth';

function userLabel(user: UserWithRelations) {
  return [user.firstName, user.lastName].filter(Boolean).join('') || user.username;
}

export default function QualityPanel() {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const canCreate = hasRole('admin') || hasPermission('QualityInspection', 'create');
  const canUpdate = hasRole('admin') || hasPermission('QualityInspection', 'update');
  const canDelete = hasRole('admin') || hasPermission('QualityInspection', 'delete');
  const [loading, setLoading] = useState(false);
  const [period, setPeriod] = useState(dayjs());
  const [templates, setTemplates] = useState<QualityInspectionTemplate[]>([]);
  const [inspections, setInspections] = useState<QualityInspection[]>([]);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<QualityInspectionTemplate | null>(null);
  const [templateForm] = Form.useForm();
  const [inspectionForm] = Form.useForm();
  const selectedTemplateId = Form.useWatch('templateId', inspectionForm);
  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId),
    [selectedTemplateId, templates],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [templateRows, inspectionRows, userRows] = await Promise.all([
        customerOperationsApi.getQualityTemplates(),
        customerOperationsApi.getQualityInspections({ period: period.format('YYYY-MM') }),
        usersApi.list({ page: 1, pageSize: 200 }),
      ]);
      setTemplates(templateRows);
      setInspections(inspectionRows);
      setUsers(userRows.items);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  const openTemplate = (record?: QualityInspectionTemplate) => {
    setEditingTemplate(record ?? null);
    templateForm.resetFields();
    templateForm.setFieldsValue(
      record
        ? {
            name: record.name,
            description: record.description,
            passingScore: record.passingScore,
            criteria: record.criteria,
            isActive: record.isActive,
          }
        : {
            passingScore: 80,
            isActive: true,
            criteria: [
              { key: 'service_attitude', name: '服务态度', maxScore: 25 },
              { key: 'response_accuracy', name: '答复准确性', maxScore: 25 },
            ],
          },
    );
    setTemplateOpen(true);
  };

  const saveTemplate = async () => {
    const values = await templateForm.validateFields();
    if (editingTemplate) {
      await customerOperationsApi.updateQualityTemplate(editingTemplate.id, values);
      message.success('质检模板已更新');
    } else {
      await customerOperationsApi.createQualityTemplate(values);
      message.success('质检模板已创建');
    }
    setTemplateOpen(false);
    templateForm.resetFields();
    await load();
  };

  const openInspection = () => {
    const activeTemplate = templates.find((item) => item.isActive);
    inspectionForm.resetFields();
    inspectionForm.setFieldsValue({
      templateId: activeTemplate?.id,
      period,
      inspectedAt: dayjs(),
      status: 'completed',
      scores: {},
    });
    setInspectionOpen(true);
  };

  const saveInspection = async () => {
    const values = await inspectionForm.validateFields();
    await customerOperationsApi.createQualityInspection({
      ...values,
      period: values.period.format('YYYY-MM'),
      inspectedAt: values.inspectedAt.toISOString(),
    });
    message.success('质检记录已保存');
    setInspectionOpen(false);
    inspectionForm.resetFields();
    await load();
  };

  const removeTemplate = (record: QualityInspectionTemplate) => {
    modal.confirm({
      title: record.inspectionCount ? '停用质检模板' : '删除质检模板',
      content: record.inspectionCount
        ? '该模板已有质检记录，将保留历史数据并停用模板。'
        : '确认删除该质检模板？',
      onOk: async () => {
        await customerOperationsApi.deleteQualityTemplate(record.id);
        message.success(record.inspectionCount ? '模板已停用' : '模板已删除');
        await load();
      },
    });
  };

  const removeInspection = (record: QualityInspection) => {
    modal.confirm({
      title: '删除质检记录',
      content: `确认删除 ${record.agentName} 的本次质检记录？`,
      onOk: async () => {
        await customerOperationsApi.deleteQualityInspection(record.id);
        message.success('质检记录已删除');
        await load();
      },
    });
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <Space wrap>
          <DatePicker picker="month" value={period} onChange={(value) => value && setPeriod(value)} allowClear={false} />
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
          {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={openInspection}>新增质检</Button>}
          {canCreate && <Button icon={<PlusOutlined />} onClick={() => openTemplate()}>新增模板</Button>}
          <Typography.Text type="secondary">质检通过率会自动进入运营总览和客服绩效计算。</Typography.Text>
        </Space>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={8}>
          <Card title="质检模板">
            <Table<QualityInspectionTemplate>
              rowKey="id"
              size="small"
              loading={loading}
              dataSource={templates}
              pagination={false}
              columns={[
                {
                  title: '模板',
                  dataIndex: 'name',
                  render: (value, record) => (
                    <Space direction="vertical" size={0}>
                      <Space><Typography.Text strong>{value}</Typography.Text>{record.isActive ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>}</Space>
                      <Typography.Text type="secondary">{record.criteria.length} 项 · 及格 {record.passingScore} 分</Typography.Text>
                    </Space>
                  ),
                },
                {
                  title: '操作',
                  width: 90,
                  render: (_, record) => (
                    <Space>
                      {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openTemplate(record)} />}
                      {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeTemplate(record)} />}
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} xl={16}>
          <Card title={`${period.format('YYYY-MM')} 质检记录`}>
            <Table<QualityInspection>
              rowKey="id"
              size="small"
              loading={loading}
              dataSource={inspections}
              pagination={{ pageSize: 12, hideOnSinglePage: true }}
              columns={[
                { title: '客服', dataIndex: 'agentName' },
                { title: '模板', dataIndex: ['template', 'name'], ellipsis: true },
                {
                  title: '得分',
                  dataIndex: 'totalScore',
                  width: 150,
                  render: (value: number, record) => (
                    <Space>
                      <Progress type="circle" size={42} percent={value} format={(percent) => `${percent}`} />
                      {record.passed ? <Tag color="success">通过</Tag> : <Tag color="error">未通过</Tag>}
                    </Space>
                  ),
                },
                { title: '关联工单', dataIndex: 'ticketId', render: (value) => value || '-' },
                { title: '质检人', dataIndex: 'inspectorName', render: (value) => value || '-' },
                { title: '日期', dataIndex: 'inspectedAt', render: (value) => dayjs(value).format('MM-DD HH:mm') },
                {
                  title: '操作',
                  width: 70,
                  render: (_, record) => canDelete && (
                    <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeInspection(record)} />
                  ),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Modal
        title={editingTemplate ? '编辑质检模板' : '新增质检模板'}
        open={templateOpen}
        onCancel={() => setTemplateOpen(false)}
        onOk={() => void saveTemplate()}
        width={760}
        forceRender
      >
        <Form form={templateForm} layout="vertical">
          <Row gutter={16}>
            <Col span={16}><Form.Item name="name" label="模板名称" rules={[{ required: true }]}><Input maxLength={120} /></Form.Item></Col>
            <Col span={8}><Form.Item name="passingScore" label="及格分" rules={[{ required: true }]}><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="说明"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
          <Form.Item name="isActive" label="启用" valuePropName="checked"><Switch /></Form.Item>
          <Typography.Title level={5}>评分项</Typography.Title>
          <Form.List name="criteria">
            {(fields, { add, remove }) => (
              <Space direction="vertical" style={{ width: '100%' }}>
                {fields.map((field) => (
                  <Row gutter={8} key={field.key} align="middle">
                    <Col span={7}><Form.Item name={[field.name, 'name']} rules={[{ required: true }]}><Input placeholder="评分项名称" /></Form.Item></Col>
                    <Col span={7}><Form.Item name={[field.name, 'key']} rules={[{ required: true, pattern: /^[a-zA-Z][a-zA-Z0-9_]*$/ }]}><Input placeholder="字段标识" /></Form.Item></Col>
                    <Col span={5}><Form.Item name={[field.name, 'maxScore']} rules={[{ required: true }]}><InputNumber min={1} max={1000} placeholder="最高分" style={{ width: '100%' }} /></Form.Item></Col>
                    <Col span={3}><Button danger type="text" onClick={() => remove(field.name)}>删除</Button></Col>
                  </Row>
                ))}
                <Button type="dashed" block icon={<PlusOutlined />} onClick={() => add({ key: `criterion_${fields.length + 1}`, maxScore: 10 })}>添加评分项</Button>
              </Space>
            )}
          </Form.List>
        </Form>
      </Modal>

      <Modal
        title="新增客服质检"
        open={inspectionOpen}
        onCancel={() => setInspectionOpen(false)}
        onOk={() => void saveInspection()}
        width={720}
        forceRender
      >
        <Form form={inspectionForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="templateId" label="质检模板" rules={[{ required: true }]}><Select options={templates.filter((item) => item.isActive).map((item) => ({ value: item.id, label: item.name }))} /></Form.Item></Col>
            <Col span={12}><Form.Item name="agentId" label="被考核客服" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={users.map((user) => ({ value: user.id, label: userLabel(user) }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="period" label="考核月份" rules={[{ required: true }]}><DatePicker picker="month" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="inspectedAt" label="质检时间" rules={[{ required: true }]}><DatePicker showTime style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="ticketId" label="关联工单"><Input placeholder="可选：工单编号" /></Form.Item></Col>
          </Row>
          {selectedTemplate && (
            <Card size="small" title="评分明细" style={{ marginBottom: 16 }}>
              <Row gutter={16}>
                {selectedTemplate.criteria.map((criterion: QualityCriterion) => (
                  <Col xs={24} sm={12} key={criterion.key}>
                    <Form.Item
                      name={['scores', criterion.key]}
                      label={`${criterion.name}（满分 ${criterion.maxScore}）`}
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={0} max={criterion.maxScore} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                ))}
              </Row>
            </Card>
          )}
          <Form.Item name="findings" label="问题发现"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
          <Form.Item name="improvementAction" label="改进要求"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
