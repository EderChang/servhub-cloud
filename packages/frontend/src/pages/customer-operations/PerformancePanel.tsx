import { useCallback, useEffect, useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { CalculatorOutlined, DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  customerOperationsApi,
  type PerformanceMetricKey,
  type PerformanceRule,
  type PerformanceSettlement,
} from '../../api';
import { useAuthStore } from '../../stores/auth';

const metricLabels: Record<PerformanceMetricKey, string> = {
  quality_pass_rate: '质检通过率（%）',
  quality_avg_score: '质检平均分',
  resolved_tickets: '已解决工单数',
  avg_response_mins: '平均响应时长（分钟）',
  satisfaction_rate: '客服满意度（%）',
  attendance_rate: '出勤率（%）',
  work_hours: '实际工时（小时）',
};

const statusLabels = {
  draft: { label: '待确认', color: 'warning' },
  confirmed: { label: '已确认', color: 'processing' },
  paid: { label: '已结算', color: 'success' },
} as const;

export default function PerformancePanel() {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const canCreate = hasRole('admin') || hasPermission('PerformanceSettlement', 'create');
  const canUpdate = hasRole('admin') || hasPermission('PerformanceSettlement', 'update');
  const canDelete = hasRole('admin') || hasPermission('PerformanceSettlement', 'delete');
  const [period, setPeriod] = useState(dayjs());
  const [loading, setLoading] = useState(false);
  const [rules, setRules] = useState<PerformanceRule[]>([]);
  const [settlements, setSettlements] = useState<PerformanceSettlement[]>([]);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PerformanceRule | null>(null);
  const [detail, setDetail] = useState<PerformanceSettlement | null>(null);
  const [ruleForm] = Form.useForm();
  const [generateForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ruleRows, settlementRows] = await Promise.all([
        customerOperationsApi.getPerformanceRules(),
        customerOperationsApi.getSettlements(period.format('YYYY-MM')),
      ]);
      setRules(ruleRows);
      setSettlements(settlementRows);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  const openRule = (record?: PerformanceRule) => {
    setEditingRule(record ?? null);
    ruleForm.resetFields();
    ruleForm.setFieldsValue(
      record ?? {
        metricKey: 'quality_pass_rate',
        comparator: 'gte',
        targetValue: 90,
        unitValue: 1,
        deductionPoints: 0,
        deductionAmount: 0,
        isEnabled: true,
        sortOrder: rules.length * 10 + 10,
      },
    );
    setRuleOpen(true);
  };

  const saveRule = async () => {
    const values = await ruleForm.validateFields();
    if (editingRule) {
      await customerOperationsApi.updatePerformanceRule(editingRule.id, values);
      message.success('绩效规则已更新');
    } else {
      await customerOperationsApi.createPerformanceRule(values);
      message.success('绩效规则已创建');
    }
    setRuleOpen(false);
    ruleForm.resetFields();
    await load();
  };

  const removeRule = (record: PerformanceRule) => {
    modal.confirm({
      title: '删除绩效规则',
      content: `确认删除“${record.name}”？历史结算快照不受影响。`,
      onOk: async () => {
        await customerOperationsApi.deletePerformanceRule(record.id);
        message.success('规则已删除');
        await load();
      },
    });
  };

  const openGenerate = () => {
    generateForm.resetFields();
    generateForm.setFieldsValue({ period, baseAmount: 0, bonusAmount: 0 });
    setGenerateOpen(true);
  };

  const generate = async () => {
    const values = await generateForm.validateFields();
    await customerOperationsApi.generateSettlements({
      period: values.period.format('YYYY-MM'),
      baseAmount: values.baseAmount,
      bonusAmount: values.bonusAmount,
    });
    message.success('绩效计算已完成，质检通过率已从质检系统同步');
    setGenerateOpen(false);
    await load();
  };

  const updateStatus = async (record: PerformanceSettlement, status: PerformanceSettlement['status']) => {
    await customerOperationsApi.updateSettlement(record.id, { status });
    message.success(status === 'confirmed' ? '结算已确认' : status === 'paid' ? '已标记为结算完成' : '已退回待确认');
    await load();
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <Space wrap>
          <DatePicker picker="month" value={period} onChange={(value) => value && setPeriod(value)} allowClear={false} />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
          {canCreate && <Button type="primary" icon={<CalculatorOutlined />} onClick={openGenerate}>计算本月绩效</Button>}
          {canCreate && <Button icon={<PlusOutlined />} onClick={() => openRule()}>新增扣分规则</Button>}
          <Typography.Text type="secondary">支持自定义目标、扣分和扣款金额；质检指标直接读取质检考核系统。</Typography.Text>
        </Space>
      </Card>

      <Card title="绩效扣分与金额规则">
        <Table<PerformanceRule>
          rowKey="id"
          loading={loading}
          dataSource={rules}
          pagination={false}
          scroll={{ x: 1000 }}
          columns={[
            { title: '规则名称', dataIndex: 'name', width: 190, fixed: 'left' },
            { title: '指标', dataIndex: 'metricKey', width: 180, render: (value: PerformanceMetricKey) => metricLabels[value] || value },
            { title: '达标条件', width: 130, render: (_, row) => `${row.comparator === 'gte' ? '≥' : '≤'} ${row.targetValue}` },
            { title: '扣减单位', dataIndex: 'unitValue', width: 100 },
            { title: '每单位扣分', dataIndex: 'deductionPoints', width: 110 },
            { title: '每单位扣款', dataIndex: 'deductionAmount', width: 120, render: (value) => `¥${value}` },
            { title: '状态', dataIndex: 'isEnabled', width: 90, render: (value) => value ? <Tag color="success">启用</Tag> : <Tag>停用</Tag> },
            {
              title: '操作',
              width: 100,
              fixed: 'right',
              render: (_, row) => (
                <Space>
                  {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openRule(row)} />}
                  {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeRule(row)} />}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Card title={`${period.format('YYYY-MM')} 绩效与结算`}>
        <Table<PerformanceSettlement>
          rowKey="id"
          loading={loading}
          dataSource={settlements}
          scroll={{ x: 1150 }}
          columns={[
            { title: '客服', dataIndex: 'agentName', width: 140, fixed: 'left' },
            { title: '质检通过率', width: 120, render: (_, row) => `${row.metrics.quality_pass_rate ?? 0}%` },
            { title: '平均响应', width: 110, render: (_, row) => `${row.metrics.avg_response_mins ?? 0} 分钟` },
            { title: '满意度', width: 100, render: (_, row) => `${row.metrics.satisfaction_rate ?? 0}%` },
            { title: '出勤率', width: 100, render: (_, row) => `${row.metrics.attendance_rate ?? 0}%` },
            { title: '扣分', dataIndex: 'deductionPoints', width: 90, render: (value) => <Tag color={value > 0 ? 'warning' : 'success'}>{value}</Tag> },
            { title: '扣款', dataIndex: 'deductionAmount', width: 110, render: (value) => `¥${value.toLocaleString()}` },
            { title: '应结算', dataIndex: 'payableAmount', width: 120, render: (value) => <Typography.Text strong>¥{value.toLocaleString()}</Typography.Text> },
            { title: '状态', dataIndex: 'status', width: 100, render: (value: keyof typeof statusLabels) => <Tag color={statusLabels[value].color}>{statusLabels[value].label}</Tag> },
            {
              title: '操作',
              width: 210,
              fixed: 'right',
              render: (_, row) => (
                <Space>
                  <Button size="small" onClick={() => setDetail(row)}>明细</Button>
                  {canUpdate && row.status === 'draft' && <Button size="small" type="primary" onClick={() => void updateStatus(row, 'confirmed')}>确认</Button>}
                  {canUpdate && row.status === 'confirmed' && <Button size="small" type="primary" onClick={() => void updateStatus(row, 'paid')}>完成结算</Button>}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal title={editingRule ? '编辑绩效规则' : '新增绩效规则'} open={ruleOpen} onCancel={() => setRuleOpen(false)} onOk={() => void saveRule()} width={700} forceRender>
        <Form form={ruleForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="规则名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="metricKey" label="计算指标" rules={[{ required: true }]}><Select options={Object.entries(metricLabels).map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="comparator" label="达标条件" rules={[{ required: true }]}><Select options={[{ value: 'gte', label: '指标 ≥ 目标' }, { value: 'lte', label: '指标 ≤ 目标' }]} /></Form.Item></Col>
            <Col span={8}><Form.Item name="targetValue" label="目标值" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="unitValue" label="每多少差值扣一次" rules={[{ required: true }]}><InputNumber min={0.0001} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="deductionPoints" label="每单位扣分"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="deductionAmount" label="每单位扣款"><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="maxDeductionPoints" label="最高扣分"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="maxDeductionAmount" label="最高扣款"><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="sortOrder" label="排序"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="isEnabled" label="启用" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>

      <Modal title="计算客服绩效" open={generateOpen} onCancel={() => setGenerateOpen(false)} onOk={() => void generate()} forceRender>
        <Form form={generateForm} layout="vertical">
          <Form.Item name="period" label="结算月份" rules={[{ required: true }]}><DatePicker picker="month" style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="baseAmount" label="统一基础绩效金额"><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="bonusAmount" label="统一奖励金额"><InputNumber precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item>
          <Typography.Text type="secondary">将为所有启用账号计算。已完成结算的记录不会被覆盖。</Typography.Text>
        </Form>
      </Modal>

      <Drawer title={`${detail?.agentName || ''} · 绩效计算明细`} open={Boolean(detail)} onClose={() => setDetail(null)} width={720} destroyOnHidden>
        {detail && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="基础金额">¥{detail.baseAmount.toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="奖励金额">¥{detail.bonusAmount.toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="累计扣分">{detail.deductionPoints}</Descriptions.Item>
              <Descriptions.Item label="累计扣款">¥{detail.deductionAmount.toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="应结算金额" span={2}><Typography.Text strong>¥{detail.payableAmount.toLocaleString()}</Typography.Text></Descriptions.Item>
            </Descriptions>
            <Table
              rowKey="ruleId"
              size="small"
              pagination={false}
              dataSource={detail.details}
              columns={[
                { title: '规则', dataIndex: 'ruleName' },
                { title: '当前值', dataIndex: 'value' },
                { title: '目标', dataIndex: 'targetValue' },
                { title: '扣分', dataIndex: 'points' },
                { title: '扣款', dataIndex: 'amount', render: (value) => `¥${value}` },
              ]}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
