import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  biApi,
  customerOperationsApi,
  type BiShop,
  type RiskEvent,
  type RiskRule,
  type RiskSourceType,
} from '../../api';
import { useAuthStore } from '../../stores/auth';

const sourceLabels: Record<RiskSourceType, string> = {
  ticket_sla: '工单 SLA',
  bi_field: 'BI 预警字段',
  quality: '质检考核',
  contract: '项目合同',
  performance: '绩效结算',
};

const severityLabels = {
  low: { label: '低', color: 'blue' },
  medium: { label: '中', color: 'gold' },
  high: { label: '高', color: 'orange' },
  critical: { label: '严重', color: 'red' },
} as const;

const metricOptions: Record<Exclude<RiskSourceType, 'bi_field'>, Array<{ value: string; label: string }>> = {
  ticket_sla: [
    { value: 'overdue', label: 'SLA 异常工单数' },
    { value: 'complianceRate', label: 'SLA 达成率' },
    { value: 'avgResponseMins', label: '平均响应时长' },
    { value: 'avgResolveMins', label: '平均解决时长' },
  ],
  quality: [
    { value: 'passRate', label: '质检通过率' },
    { value: 'avgScore', label: '质检平均分' },
    { value: 'failed', label: '质检未通过数' },
  ],
  contract: [
    { value: 'expiringCount', label: '即将到期合同数' },
    { value: 'expiredCount', label: '已到期合同数' },
    { value: 'activeContractAmount', label: '生效合同金额' },
  ],
  performance: [
    { value: 'deductionAmount', label: '绩效扣款总额' },
    { value: 'payableAmount', label: '应结算总额' },
    { value: 'pendingCount', label: '待确认结算人数' },
  ],
};

export default function RiskPanel() {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const canCreate = hasRole('admin') || hasPermission('RiskControl', 'create');
  const canUpdate = hasRole('admin') || hasPermission('RiskControl', 'update');
  const canDelete = hasRole('admin') || hasPermission('RiskControl', 'delete');
  const [loading, setLoading] = useState(false);
  const [rules, setRules] = useState<RiskRule[]>([]);
  const [events, setEvents] = useState<RiskEvent[]>([]);
  const [eventFilter, setEventFilter] = useState<'active' | RiskEvent['status'] | 'all'>('active');
  const [shops, setShops] = useState<BiShop[]>([]);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RiskRule | null>(null);
  const [form] = Form.useForm();
  const sourceType = Form.useWatch('sourceType', form) as RiskSourceType | undefined;
  const currentMetricOptions = useMemo(
    () => (sourceType && sourceType !== 'bi_field' ? metricOptions[sourceType] : []),
    [sourceType],
  );
  const pendingEventCount = useMemo(
    () => events.filter((item) => item.status !== 'resolved').length,
    [events],
  );
  const filteredEvents = useMemo(() => {
    if (eventFilter === 'all') return events;
    if (eventFilter === 'active') return events.filter((item) => item.status !== 'resolved');
    return events.filter((item) => item.status === eventFilter);
  }, [eventFilter, events]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ruleRows, eventRows, shopRows] = await Promise.all([
        customerOperationsApi.getRiskRules(),
        customerOperationsApi.getRiskEvents(),
        biApi.getShops({ page: 1, pageSize: 200 }).catch(() => ({ items: [], total: 0, limit: 200, offset: 0 })),
      ]);
      setRules(ruleRows);
      setEvents(eventRows);
      setShops(shopRows.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const evaluate = async () => {
    setLoading(true);
    try {
      setEvents(await customerOperationsApi.evaluateRisks());
      message.success('风控规则已重新计算');
    } finally {
      setLoading(false);
    }
  };

  const openRule = (record?: RiskRule) => {
    setEditingRule(record ?? null);
    form.resetFields();
    form.setFieldsValue(
      record
        ? {
            ...record,
            metricKey: record.sourceConfig.metricKey,
            fieldKey: record.sourceConfig.fieldKey,
            shopId: record.sourceConfig.shopId,
            dashboardType: record.sourceConfig.dashboardType,
            aggregate: record.sourceConfig.aggregate || 'sum',
          }
        : {
            sourceType: 'ticket_sla',
            metricKey: 'overdue',
            operator: 'gt',
            threshold: 0,
            severity: 'medium',
            aggregate: 'sum',
            isEnabled: true,
            sortOrder: rules.length * 10 + 10,
          },
    );
    setRuleOpen(true);
  };

  const saveRule = async () => {
    const values = await form.validateFields();
    const sourceConfig =
      values.sourceType === 'bi_field'
        ? {
            fieldKey: values.fieldKey,
            shopId: values.shopId,
            dashboardType: values.dashboardType,
            aggregate: values.aggregate,
          }
        : { metricKey: values.metricKey };
    const payload = {
      name: values.name,
      sourceType: values.sourceType,
      sourceConfig,
      operator: values.operator,
      threshold: values.threshold,
      severity: values.severity,
      messageTemplate: values.messageTemplate,
      isEnabled: values.isEnabled,
      sortOrder: values.sortOrder,
    };
    if (editingRule) {
      await customerOperationsApi.updateRiskRule(editingRule.id, payload);
      message.success('风控规则已更新');
    } else {
      await customerOperationsApi.createRiskRule(payload);
      message.success('风控规则已创建');
    }
    setRuleOpen(false);
    form.resetFields();
    await load();
  };

  const removeRule = (record: RiskRule) => {
    modal.confirm({
      title: '删除风控规则',
      content: `确认删除“${record.name}”？历史风险事件会继续保留。`,
      onOk: async () => {
        await customerOperationsApi.deleteRiskRule(record.id);
        message.success('规则已删除');
        await load();
      },
    });
  };

  const updateEvent = async (record: RiskEvent, status: RiskEvent['status']) => {
    await customerOperationsApi.updateRiskEvent(record.id, status);
    message.success(status === 'acknowledged' ? '风险已接收' : status === 'resolved' ? '风险已关闭' : '风险已重新打开');
    await load();
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <Space wrap>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
          {canUpdate && <Button type="primary" icon={<SafetyCertificateOutlined />} loading={loading} onClick={() => void evaluate()}>立即执行风控检查</Button>}
          {canCreate && <Button icon={<PlusOutlined />} onClick={() => openRule()}>新增预警规则</Button>}
          <Typography.Text type="secondary">BI 规则可指定店铺、看板类型、字段与聚合方式；工单 SLA 异常可直接作为风险待办。</Typography.Text>
        </Space>
      </Card>

      <Tabs
        items={[
          {
            key: 'events',
            label: `风险待办（${pendingEventCount}）`,
            children: (
              <Card>
                <Space style={{ marginBottom: 16 }}>
                  <Typography.Text type="secondary">事件状态</Typography.Text>
                  <Select
                    value={eventFilter}
                    onChange={setEventFilter}
                    style={{ width: 150 }}
                    options={[
                      { value: 'active', label: '当前待办' },
                      { value: 'open', label: '待处理' },
                      { value: 'acknowledged', label: '处理中' },
                      { value: 'resolved', label: '已关闭' },
                      { value: 'all', label: '全部事件' },
                    ]}
                  />
                </Space>
                <Table<RiskEvent>
                  rowKey="id"
                  loading={loading}
                  dataSource={filteredEvents}
                  scroll={{ x: 1050 }}
                  columns={[
                    { title: '风险事项', dataIndex: 'title', width: 190, fixed: 'left' },
                    { title: '来源', dataIndex: 'sourceType', width: 120, render: (value: RiskSourceType) => sourceLabels[value] || value },
                    { title: '等级', dataIndex: 'severity', width: 80, render: (value: keyof typeof severityLabels) => <Tag color={severityLabels[value].color}>{severityLabels[value].label}</Tag> },
                    { title: '当前值', dataIndex: 'currentValue', width: 90, render: (value) => value ?? '-' },
                    { title: '阈值', dataIndex: 'threshold', width: 90, render: (value) => value ?? '-' },
                    { title: '说明', dataIndex: 'message', ellipsis: true },
                    { title: '发生时间', dataIndex: 'occurredAt', width: 160, render: (value) => dayjs(value).format('YYYY-MM-DD HH:mm') },
                    { title: '状态', dataIndex: 'status', width: 100, render: (value) => <Tag color={value === 'open' ? 'error' : value === 'acknowledged' ? 'processing' : 'success'}>{value === 'open' ? '待处理' : value === 'acknowledged' ? '处理中' : '已关闭'}</Tag> },
                    {
                      title: '操作',
                      width: 150,
                      fixed: 'right',
                      render: (_, row) => canUpdate && (
                        <Space>
                          {row.status === 'open' && <Button size="small" onClick={() => void updateEvent(row, 'acknowledged')}>接收</Button>}
                          {row.status !== 'resolved' && <Button size="small" type="primary" onClick={() => void updateEvent(row, 'resolved')}>关闭</Button>}
                          {row.status === 'resolved' && <Button size="small" onClick={() => void updateEvent(row, 'open')}>重开</Button>}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'rules',
            label: `预警规则（${rules.length}）`,
            children: (
              <Card>
                <Table<RiskRule>
                  rowKey="id"
                  loading={loading}
                  dataSource={rules}
                  pagination={false}
                  scroll={{ x: 950 }}
                  columns={[
                    { title: '规则名称', dataIndex: 'name', width: 190, fixed: 'left' },
                    { title: '数据来源', dataIndex: 'sourceType', width: 130, render: (value: RiskSourceType) => sourceLabels[value] || value },
                    { title: '指标/字段', width: 160, render: (_, row) => row.sourceConfig.fieldKey || row.sourceConfig.metricKey || '-' },
                    { title: '条件', width: 130, render: (_, row) => `${row.operator} ${row.threshold}` },
                    { title: '等级', dataIndex: 'severity', width: 90, render: (value: keyof typeof severityLabels) => <Tag color={severityLabels[value].color}>{severityLabels[value].label}</Tag> },
                    { title: '状态', dataIndex: 'isEnabled', width: 90, render: (value) => value ? <Tag color="success">启用</Tag> : <Tag>停用</Tag> },
                    { title: '提示模板', dataIndex: 'messageTemplate', ellipsis: true },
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
            ),
          },
        ]}
      />

      <Modal title={editingRule ? '编辑预警规则' : '新增预警规则'} open={ruleOpen} onCancel={() => setRuleOpen(false)} onOk={() => void saveRule()} width={760} forceRender>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="规则名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="sourceType" label="数据来源" rules={[{ required: true }]}><Select options={Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
            {sourceType === 'bi_field' ? (
              <>
                <Col span={12}><Form.Item name="shopId" label="BI 店铺"><Select allowClear options={shops.map((shop) => ({ value: shop.id, label: shop.name }))} /></Form.Item></Col>
                <Col span={12}><Form.Item name="dashboardType" label="看板类型"><Input placeholder="operation / service / 自定义 key" /></Form.Item></Col>
                <Col span={12}><Form.Item name="fieldKey" label="BI 预警字段" rules={[{ required: true }]}><Input placeholder="如 refundAmount、ticketCount" /></Form.Item></Col>
                <Col span={12}><Form.Item name="aggregate" label="聚合方式" rules={[{ required: true }]}><Select options={[{ value: 'sum', label: '求和' }, { value: 'avg', label: '平均' }, { value: 'max', label: '最大值' }, { value: 'min', label: '最小值' }, { value: 'count', label: '记录数' }]} /></Form.Item></Col>
              </>
            ) : (
              <Col span={24}><Form.Item name="metricKey" label="监控指标" rules={[{ required: true }]}><Select options={currentMetricOptions} /></Form.Item></Col>
            )}
            <Col span={8}><Form.Item name="operator" label="触发条件" rules={[{ required: true }]}><Select options={[{ value: 'gt', label: '大于' }, { value: 'gte', label: '大于等于' }, { value: 'lt', label: '小于' }, { value: 'lte', label: '小于等于' }, { value: 'eq', label: '等于' }]} /></Form.Item></Col>
            <Col span={8}><Form.Item name="threshold" label="预警阈值" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="severity" label="风险等级" rules={[{ required: true }]}><Select options={Object.entries(severityLabels).map(([value, item]) => ({ value, label: item.label }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="sortOrder" label="排序"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="isEnabled" label="启用" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
          <Form.Item name="messageTemplate" label="待办提示模板" extra="可使用 {value} 和 {threshold} 占位符"><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
