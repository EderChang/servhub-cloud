import { useCallback, useEffect, useMemo, useState } from 'react';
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
  teamsApi,
  type PerformanceMetricKey,
  type PerformancePlan,
  type PerformanceRule,
  type PerformanceSettlement,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import BoardEmbed from './BoardEmbed';
import OpsPageHeader from './OpsPageHeader';
import HrmsRulesCard from './HrmsRulesCard';

const metricLabels: Record<PerformanceMetricKey, string> = {
  quality_pass_rate: '质检通过率（%）',
  quality_avg_score: '质检平均分',
  resolved_tickets: '已解决工单数',
  avg_response_mins: '平均响应时长（分钟）',
  satisfaction_rate: '客户满意度（%）',
  attendance_rate: '出勤率（%）',
  work_hours: '实际工时（小时）',
  task_on_time_rate: '任务按时完成率（%）',
  milestone_on_time_rate: '里程碑按时完成率（%）',
  logged_hours: '当月登记工时（小时）',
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
  const [plans, setPlans] = useState<PerformancePlan[]>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [settlements, setSettlements] = useState<PerformanceSettlement[]>([]);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PerformanceRule | null>(null);
  const [editingPlan, setEditingPlan] = useState<PerformancePlan | null>(null);
  const [detail, setDetail] = useState<PerformanceSettlement | null>(null);
  const [ruleForm] = Form.useForm();
  const [planForm] = Form.useForm();
  const [generateForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ruleRows, planRows, settlementRows, teamRows] = await Promise.all([
        customerOperationsApi.getPerformanceRules(),
        customerOperationsApi.getPerformancePlans(),
        customerOperationsApi.getSettlements(period.format('YYYY-MM')),
        teamsApi.list({ page: 1, pageSize: 200 }),
      ]);
      setRules(ruleRows);
      setPlans(planRows);
      setSettlements(settlementRows);
      setTeams(teamRows.items.map((team) => ({ id: team.id, name: team.name })));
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
        planId: undefined,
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

  const openPlan = (record?: PerformancePlan) => {
    setEditingPlan(record ?? null);
    planForm.resetFields();
    planForm.setFieldsValue(
      record ?? {
        baseAmount: 0,
        bonusAmount: 0,
        isActive: true,
        sortOrder: plans.length * 10 + 10,
      },
    );
    setPlanOpen(true);
  };

  const savePlan = async () => {
    const values = await planForm.validateFields();
    if (editingPlan) {
      await customerOperationsApi.updatePerformancePlan(editingPlan.id, values);
      message.success('绩效方案已更新');
    } else {
      await customerOperationsApi.createPerformancePlan(values);
      message.success('绩效方案已创建');
    }
    setPlanOpen(false);
    planForm.resetFields();
    await load();
  };

  const removePlan = (record: PerformancePlan) => {
    modal.confirm({
      title: '删除绩效方案',
      content: `确认删除“${record.name}”？方案下的专属规则将一并删除，历史结算快照不受影响。`,
      onOk: async () => {
        await customerOperationsApi.deletePerformancePlan(record.id);
        message.success('方案已删除');
        await load();
      },
    });
  };

  const planOptions = useMemo(
    () => [
      { value: '', label: '全局规则（适用所有成员）' },
      ...plans.map((plan) => ({ value: plan.id, label: plan.teamName ? `${plan.name}（${plan.teamName}）` : `${plan.name}（默认方案）` })),
    ],
    [plans],
  );

  const openGenerate = () => {
    generateForm.resetFields();
    generateForm.setFieldsValue({ period, baseAmount: 0, bonusAmount: 0, useTeamPlans: true });
    setGenerateOpen(true);
  };

  const generate = async () => {
    const values = await generateForm.validateFields();
    const useTeamPlans = values.useTeamPlans !== false;
    await customerOperationsApi.generateSettlements({
      period: values.period.format('YYYY-MM'),
      baseAmount: useTeamPlans ? undefined : values.baseAmount,
      bonusAmount: useTeamPlans ? undefined : values.bonusAmount,
      useTeamPlans,
    });
    message.success(useTeamPlans ? '绩效计算已完成，已按团队绩效方案结算' : '绩效计算已完成，质检通过率已从质检系统同步');
    setGenerateOpen(false);
    await load();
  };

  const updateStatus = async (record: PerformanceSettlement, status: PerformanceSettlement['status']) => {
    await customerOperationsApi.updateSettlement(record.id, { status });
    message.success(status === 'confirmed' ? '结算已确认' : status === 'paid' ? '已标记为结算完成' : '已退回待确认');
    await load();
  };

  return (
    <div className="ops-page ops-vi">
      <OpsPageHeader
        title="绩效与结算"
        description="配置绩效方案与扣分规则，汇总质检、任务、工时等指标并生成月度结算"
      >
        <DatePicker picker="month" value={period} onChange={(value) => value && setPeriod(value)} allowClear={false} />
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
        {canCreate && <Button type="primary" icon={<CalculatorOutlined />} onClick={openGenerate}>计算本月绩效</Button>}
        {canCreate && <Button icon={<PlusOutlined />} onClick={() => openPlan()}>新增绩效方案</Button>}
        {canCreate && <Button icon={<PlusOutlined />} onClick={() => openRule()}>新增扣分规则</Button>}
      </OpsPageHeader>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>

      <HrmsRulesCard />

      <Card title="绩效扣分与金额规则">
        <Table<PerformanceRule>
          rowKey="id"
          loading={loading}
          dataSource={rules}
          pagination={false}
          scroll={{ x: 1000 }}
          columns={[
            { title: '规则名称', dataIndex: 'name', width: 190, fixed: 'left' },
            {
              title: '所属方案',
              width: 170,
              render: (_, row) => {
                const plan = plans.find((item) => item.id === row.planId);
                if (!plan) return <Tag>全局</Tag>;
                return <Tag color="blue">{plan.teamName ? `${plan.name}（${plan.teamName}）` : `${plan.name}（默认）`}</Tag>;
              },
            },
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

      <Card title="团队绩效方案" extra={<Typography.Text type="secondary">计算时按成员所属团队自动匹配：团队专属方案 → 默认方案 → 统一金额</Typography.Text>}>
        <Table<PerformancePlan>
          rowKey="id"
          loading={loading}
          dataSource={plans}
          pagination={false}
          scroll={{ x: 900 }}
          columns={[
            { title: '方案名称', dataIndex: 'name', width: 180, fixed: 'left' },
            {
              title: '适用团队',
              width: 160,
              render: (_, row) => row.teamId ? <Tag color="blue">{row.teamName || row.teamId}</Tag> : <Tag color="green">默认方案（所有团队）</Tag>,
            },
            { title: '基础绩效', dataIndex: 'baseAmount', width: 120, render: (value: number) => `¥${value.toLocaleString()}` },
            { title: '奖励金额', dataIndex: 'bonusAmount', width: 120, render: (value: number) => `¥${value.toLocaleString()}` },
            { title: '专属规则', dataIndex: 'ruleCount', width: 100, render: (value: number) => `${value ?? 0} 条` },
            { title: '已生成结算', dataIndex: 'settlementCount', width: 110, render: (value: number) => `${value ?? 0} 条` },
            { title: '状态', dataIndex: 'isActive', width: 90, render: (value) => value ? <Tag color="success">启用</Tag> : <Tag>停用</Tag> },
            {
              title: '操作',
              width: 100,
              fixed: 'right',
              render: (_, row) => (
                <Space>
                  {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openPlan(row)} />}
                  {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removePlan(row)} />}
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
            { title: '成员', dataIndex: 'agentName', width: 140, fixed: 'left' },
            { title: '团队', dataIndex: 'teamName', width: 100, render: (value: string) => value || '-' },
            { title: '绩效方案', dataIndex: 'planName', width: 140, render: (value: string) => value || '-' },
            { title: '质检通过率', width: 100, render: (_, row) => `${row.metrics.quality_pass_rate ?? 0}%` },
            { title: '任务按时率', width: 100, render: (_, row) => (row.metrics.task_on_time_rate === undefined ? '-' : `${row.metrics.task_on_time_rate}%`) },
            { title: '登记工时', width: 90, render: (_, row) => (row.metrics.logged_hours === undefined ? '-' : `${row.metrics.logged_hours}h`) },
            { title: '平均响应', width: 100, render: (_, row) => `${row.metrics.avg_response_mins ?? 0} 分钟` },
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

      <Modal wrapClassName="ops-vi" title={editingRule ? '编辑绩效规则' : '新增绩效规则'} open={ruleOpen} onCancel={() => setRuleOpen(false)} onOk={() => void saveRule()} width={700} forceRender>
        <Form form={ruleForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="规则名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="planId" label="所属方案" tooltip="留空为全局规则，适用所有成员"><Select allowClear showSearch optionFilterProp="label" options={planOptions} /></Form.Item></Col>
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

      <Modal wrapClassName="ops-vi" title={editingPlan ? '编辑绩效方案' : '新增绩效方案'} open={planOpen} onCancel={() => setPlanOpen(false)} onOk={() => void savePlan()} width={640} forceRender>
        <Form form={planForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="name" label="方案名称" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="teamId" label="适用团队" tooltip="留空为默认方案，未配置专属方案的团队将回退到默认方案"><Select allowClear showSearch optionFilterProp="label" options={teams.map((team) => ({ value: team.id, label: team.name }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="baseAmount" label="基础绩效金额" rules={[{ required: true }]}><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="bonusAmount" label="奖励金额"><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="sortOrder" label="排序"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="isActive" label="启用" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="方案说明"><Input.TextArea rows={3} maxLength={2000} placeholder="例如：白班团队基础绩效 + 质检达标奖励" /></Form.Item>
          <Typography.Text type="secondary">一个团队只能配置一个方案；方案下的扣分规则请在“新增扣分规则”时选择归属。</Typography.Text>
        </Form>
      </Modal>

      <Modal wrapClassName="ops-vi" title="计算成员绩效" open={generateOpen} onCancel={() => setGenerateOpen(false)} onOk={() => void generate()} forceRender>
        <Form form={generateForm} layout="vertical">
          <Form.Item name="period" label="结算月份" rules={[{ required: true }]}><DatePicker picker="month" style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="useTeamPlans" label="按团队绩效方案计算" valuePropName="checked" tooltip="开启后按成员所属团队自动匹配绩效方案（团队专属方案 → 默认方案 → 统一金额）">
            <Switch />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(prev, next) => prev.useTeamPlans !== next.useTeamPlans}>
            {() => generateForm.getFieldValue('useTeamPlans') === false ? (
              <Row gutter={16}>
                <Col span={12}><Form.Item name="baseAmount" label="统一基础绩效金额"><InputNumber min={0} precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
                <Col span={12}><Form.Item name="bonusAmount" label="统一奖励金额"><InputNumber precision={2} prefix="¥" style={{ width: '100%' }} /></Form.Item></Col>
              </Row>
            ) : (
              <Card size="small" title="将按以下方案结算" style={{ marginBottom: 16 }}>
                {plans.length === 0 && <Typography.Text type="warning">尚未配置任何绩效方案，将按 0 元基础绩效计算，请先新增方案。</Typography.Text>}
                <Table<PerformancePlan>
                  rowKey="id"
                  size="small"
                  pagination={false}
                  scroll={{ x: 'max-content' }}
                  dataSource={plans}
                  columns={[
                    { title: '方案', dataIndex: 'name' },
                    { title: '适用团队', render: (_, row) => row.teamId ? row.teamName || row.teamId : '默认（所有团队）' },
                    { title: '基础绩效', dataIndex: 'baseAmount', render: (value: number) => `¥${value.toLocaleString()}` },
                    { title: '奖励金额', dataIndex: 'bonusAmount', render: (value: number) => `¥${value.toLocaleString()}` },
                    { title: '专属规则', dataIndex: 'ruleCount', render: (value: number) => `${value ?? 0} 条` },
                  ]}
                />
              </Card>
            )}
          </Form.Item>
          <Typography.Text type="secondary">将为所有启用账号计算。已完成结算（已结算）的记录不会被覆盖。</Typography.Text>
        </Form>
      </Modal>

      <Drawer title={`${detail?.agentName || ''} · 绩效计算明细`} open={Boolean(detail)} onClose={() => setDetail(null)} width="min(720px, 100vw)" destroyOnHidden>
        {detail && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="所属团队">{detail.teamName || '-'}</Descriptions.Item>
              <Descriptions.Item label="绩效方案">{detail.planName || '-'}</Descriptions.Item>
              <Descriptions.Item label="基础金额">¥{detail.baseAmount.toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="奖励金额">¥{detail.bonusAmount.toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="累计扣分">{detail.deductionPoints}</Descriptions.Item>
              <Descriptions.Item label="累计扣款">¥{detail.deductionAmount.toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="任务按时完成率">{detail.metrics.task_on_time_rate ?? '-'}%</Descriptions.Item>
              <Descriptions.Item label="里程碑按时完成率">{detail.metrics.milestone_on_time_rate ?? '-'}%</Descriptions.Item>
              <Descriptions.Item label="当月登记工时">{detail.metrics.logged_hours ?? '-'} 小时</Descriptions.Item>
              <Descriptions.Item label="应结算金额"><Typography.Text strong>¥{detail.payableAmount.toLocaleString()}</Typography.Text></Descriptions.Item>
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

      <BoardEmbed section="performance" title="绩效与结算看板" />
      </Space>
    </div>
  );
}
