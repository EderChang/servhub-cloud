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
  customerOperationsApi,
  type RiskEvent,
  type RiskRule,
  type RiskSourceType,
} from '../../api';
import { biCenterApi } from '../../api/biCenter';
import type { FieldMeta, TableSummary } from '../bi-center/types';
import { useAuthStore } from '../../stores/auth';
import BoardEmbed from './BoardEmbed';
import OpsPageHeader from './OpsPageHeader';

const sourceLabels: Record<RiskSourceType, string> = {
  ticket_sla: '工单 SLA',
  bi_field: 'BI 数据集字段',
  quality: '质检考核',
  contract: '项目合同',
  performance: '绩效结算',
  project: '项目执行',
};

const severityLabels = {
  low: { label: '低', color: 'blue' },
  medium: { label: '中', color: 'gold' },
  high: { label: '高', color: 'orange' },
  critical: { label: '严重', color: 'red' },
} as const;

const aggregateLabels: Record<string, string> = {
  sum: '求和',
  avg: '平均值',
  max: '最大值',
  min: '最小值',
  count: '记录数',
};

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
  project: [
    { value: 'overdueTasks', label: '逾期任务数' },
    { value: 'overdueMilestones', label: '逾期里程碑数' },
    { value: 'failedAcceptances', label: '验收未通过数' },
    { value: 'dueSoonTasks', label: '7 天内到期任务数' },
    { value: 'atRiskProjects', label: '存在风险的项目数' },
    { value: 'activeProjects', label: '进行中项目数' },
  ],
};

const metricLabelOf = (sourceType: RiskSourceType, metricKey?: string) => {
  if (!metricKey || sourceType === 'bi_field') return '';
  return metricOptions[sourceType]?.find((item) => item.value === metricKey)?.label || metricKey;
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
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [tableFields, setTableFields] = useState<FieldMeta[]>([]);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RiskRule | null>(null);
  const [form] = Form.useForm();
  const sourceType = Form.useWatch('sourceType', form) as RiskSourceType | undefined;
  const selectedTableId = Form.useWatch('tableId', form) as string | undefined;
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
      const [ruleRows, eventRows, tableRows] = await Promise.all([
        customerOperationsApi.getRiskRules(),
        customerOperationsApi.getRiskEvents(),
        biCenterApi.listTables().catch(() => [] as TableSummary[]),
      ]);
      setRules(ruleRows);
      setEvents(eventRows);
      setTables(tableRows);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadFields = useCallback(async (tableId: string) => {
    setFieldsLoading(true);
    try {
      const detail = await biCenterApi.getTable(tableId);
      setTableFields(detail.fields || []);
      return detail.fields || [];
    } catch {
      setTableFields([]);
      return [] as FieldMeta[];
    } finally {
      setFieldsLoading(false);
    }
  }, []);

  const evaluate = async () => {
    setLoading(true);
    try {
      setEvents(await customerOperationsApi.evaluateRisks());
      message.success('风控规则已重新计算');
    } finally {
      setLoading(false);
    }
  };

  const openRule = async (record?: RiskRule) => {
    setEditingRule(record ?? null);
    form.resetFields();
    setTableFields([]);
    form.setFieldsValue(
      record
        ? {
            ...record,
            metricKey: record.sourceConfig.metricKey,
            tableId: record.sourceConfig.tableId,
            fieldKey: record.sourceConfig.fieldKey,
            aggregate: record.sourceConfig.aggregate || 'avg',
          }
        : {
            sourceType: 'ticket_sla',
            metricKey: 'overdue',
            operator: 'gt',
            threshold: 0,
            severity: 'medium',
            aggregate: 'avg',
            isEnabled: true,
            sortOrder: rules.length * 10 + 10,
          },
    );
    setRuleOpen(true);
    if (record?.sourceType === 'bi_field' && record.sourceConfig.tableId) {
      await loadFields(record.sourceConfig.tableId);
    }
  };

  const handleTableChange = async (tableId: string | undefined) => {
    form.setFieldsValue({ fieldKey: undefined });
    if (!tableId) {
      setTableFields([]);
      return;
    }
    await loadFields(tableId);
  };

  const saveRule = async () => {
    const values = await form.validateFields();
    const sourceConfig =
      values.sourceType === 'bi_field'
        ? {
            tableId: values.tableId,
            fieldKey: values.fieldKey,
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

  const tableOptions = useMemo(
    () => tables.map((item) => ({ value: item.id, label: `${item.name}（${item.rowCount} 行）` })),
    [tables],
  );
  const selectedTable = tables.find((item) => item.id === selectedTableId);
  const metricFieldOptions = useMemo(
    () =>
      tableFields.map((field) => ({
        value: field.name,
        label: `${field.displayName || field.name}（${field.dataType === 'number' ? '数值' : field.dataType}）`,
      })),
    [tableFields],
  );

  const ruleTargetText = (row: RiskRule) => {
    if (row.sourceType === 'bi_field') {
      const table = tables.find((item) => item.id === row.sourceConfig.tableId);
      const agg = aggregateLabels[row.sourceConfig.aggregate || 'sum'] || row.sourceConfig.aggregate;
      return `${table?.name || '未知数据集'} · ${row.sourceConfig.fieldKey || '-'}（${agg || '-'}）`;
    }
    return metricLabelOf(row.sourceType, row.sourceConfig.metricKey) || '-';
  };

  return (
    <div className="ops-page ops-vi">
      <OpsPageHeader
        title="数据风控"
        description="配置风险预警规则，自动巡检项目、工单、质检与合同风险并跟进待办"
      >
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
        {canUpdate && <Button type="primary" icon={<SafetyCertificateOutlined />} loading={loading} onClick={() => void evaluate()}>立即执行风控检查</Button>}
        {canCreate && <Button icon={<PlusOutlined />} onClick={() => void openRule()}>新增预警规则</Button>}
      </OpsPageHeader>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>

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
                          {row.status !== 'resolved' && <Button size="small" onClick={() => void updateEvent(row, 'resolved')}>关闭</Button>}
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
                  scroll={{ x: 980 }}
                  columns={[
                    { title: '规则名称', dataIndex: 'name', width: 190, fixed: 'left' },
                    { title: '数据来源', dataIndex: 'sourceType', width: 130, render: (value: RiskSourceType) => sourceLabels[value] || value },
                    { title: '监控指标 / 数据集字段', width: 280, ellipsis: true, render: (_, row) => ruleTargetText(row) },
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
                          {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => void openRule(row)} />}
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

      <Modal wrapClassName="ops-vi" title={editingRule ? '编辑预警规则' : '新增预警规则'} open={ruleOpen} onCancel={() => setRuleOpen(false)} onOk={() => void saveRule()} width={780} forceRender>
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="规则名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="sourceType" label="数据来源" rules={[{ required: true }]}><Select options={Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
            {sourceType === 'bi_field' ? (
              <>
                <Col span={12}>
                  <Form.Item name="tableId" label="BI 数据集" rules={[{ required: true, message: '请选择数据集' }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="选择新 BI 中心的数据集"
                      options={tableOptions}
                      onChange={(value) => void handleTableChange(value)}
                    />
                  </Form.Item>
                </Col>
                <Col span={6}>
                  <Form.Item name="fieldKey" label="监控字段" rules={[{ required: true, message: '请选择字段' }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      loading={fieldsLoading}
                      placeholder={selectedTableId ? '选择数值字段' : '请先选择数据集'}
                      options={metricFieldOptions}
                    />
                  </Form.Item>
                </Col>
                <Col span={6}>
                  <Form.Item name="aggregate" label="聚合方式" rules={[{ required: true }]}>
                    <Select options={Object.entries(aggregateLabels).map(([value, label]) => ({ value, label }))} />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                    执行风控检查时会对该数据集字段实时聚合{selectedTable ? `（数据集「${selectedTable.name}」共 ${selectedTable.rowCount} 行）` : ''}，结果与阈值比较生成风险待办。
                  </Typography.Text>
                </Col>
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
          <Form.Item name="messageTemplate" label="待办提示模板" extra="可使用 {value} 和 {threshold} 占位符；留空时按来源自动生成说明"><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>

      <BoardEmbed section="risk" title="数据风控看板" />
      </Space>
    </div>
  );
}
