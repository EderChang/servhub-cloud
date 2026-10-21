import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Col, DatePicker, Form, Modal, Progress, Row, Select, Space, Statistic, Table, Tag, Tooltip, Typography } from 'antd';
import { AlertOutlined, AuditOutlined, ClockCircleOutlined, FileDoneOutlined, InfoCircleOutlined, ReloadOutlined, SettingOutlined, SmileOutlined, TeamOutlined, ToolOutlined, DollarOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { customerOperationsApi, hrmsApi, type CustomerOperationsOverview, type CustomerOperationsShop, type RiskEvent } from '../../api';
import ServhubSelect from '../../components/ServhubSelect';

const statusLabels: Record<string, string> = { online: '签入', away: '离开', break: '小休', lunch: '饭点', meeting: '会议', coaching: '辅导', training: '培训', offline: '签出' };
const statusColors: Record<string, string> = { online: 'success', away: 'warning', break: 'gold', lunch: 'orange', meeting: 'blue', coaching: 'purple', training: 'cyan', offline: 'default' };
const severityColors: Record<string, string> = { low: 'blue', medium: 'gold', high: 'orange', critical: 'red' };
const formatMinutes = (m: number) => !m ? '0 分钟' : m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)}小时 ${m % 60}分钟`;
const hours = (m: number) => Math.round((m / 60) * 10) / 10;

const sourceLabels: Record<string, string> = { bi: 'BI 数据', system: '系统数据' };
const workHoursModeLabels: Record<string, string> = {
  session_based: '会话累计模式',
  first_last_check: '首末次签入签出模式',
};

interface StatCardConfig {
  title: string;
  value: string | number;
  suffix?: string;
  prefix?: React.ReactNode;
  note: string;
  source?: string;
  sourceFields?: string[];
}

function StatCard({ title, value, suffix, prefix, note, source, sourceFields, loading }: StatCardConfig & { loading?: boolean }) {
  return (
    <Card loading={loading} style={{ height: '100%' }} bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 148 }}>
      <Statistic
        title={
          <Space size={4}>
            <span>{title}</span>
            {source && (
              <Tag color="blue" style={{ marginInlineStart: 0, fontSize: 11, padding: '0 6px', height: 18, lineHeight: '16px' }}>
                {sourceLabels[source] || source}
              </Tag>
            )}
          </Space>
        }
        value={value as any}
        suffix={suffix}
        prefix={prefix}
        valueStyle={{ fontSize: 24, fontWeight: 600 }}
      />
      <div style={{ marginTop: 'auto', minHeight: 20 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {note}
        </Typography.Text>
      </div>
      {sourceFields && sourceFields.length > 0 && (
        <Tooltip title={`字段：${sourceFields.join('、')}`}>
          <Typography.Text type="secondary" style={{ fontSize: 11, cursor: 'help' }}>
            <InfoCircleOutlined /> 映射字段：{sourceFields.slice(0, 2).join('、')}{sourceFields.length > 2 ? '...' : ''}
          </Typography.Text>
        </Tooltip>
      )}
    </Card>
  );
}

export default function OverviewPanel() {
  const [period, setPeriod] = useState<Dayjs>(dayjs());
  const [loading, setLoading] = useState(false);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [shops, setShops] = useState<CustomerOperationsShop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState('__all__');
  const [teamId, setTeamId] = useState('');
  const [data, setData] = useState<CustomerOperationsOverview | null>(null);
  const [workHoursMode, setWorkHoursMode] = useState<'session_based' | 'first_last_check'>('session_based');
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mappingShopId, setMappingShopId] = useState('');
  const [mappingFields, setMappingFields] = useState<string[]>([]);
  const [mappingForm] = Form.useForm();

  const loadWorkHoursMode = useCallback(async () => {
    try {
      const result = await hrmsApi.getWorkHoursCalculationMode();
      setWorkHoursMode(result.mode);
    } catch {
      // 忽略错误，使用默认值
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewData] = await Promise.all([
        customerOperationsApi.getOverview({
          ...(selectedShopId !== '__all__' ? { shopId: selectedShopId } : {}),
          ...(teamId ? { teamId } : {}),
          period: period.format('YYYY-MM'),
        }),
        loadWorkHoursMode(),
      ]);
      setData(overviewData);
    } finally { setLoading(false); }
  }, [period, selectedShopId, teamId, loadWorkHoursMode]);
  useEffect(() => { let active = true; setShopsLoading(true); customerOperationsApi.getOverviewShops().then((items) => active && setShops(items)).finally(() => active && setShopsLoading(false)); return () => { active = false; }; }, []);
  useEffect(() => { void load(); }, [load]);

  const openMapping = async () => { const shopId = mappingShopId || (selectedShopId !== '__all__' ? selectedShopId : shops[0]?.id || ''); if (!shopId) return; const result = await customerOperationsApi.getMetricMappings(shopId); setMappingShopId(shopId); setMappingFields(result.availableFields); mappingForm.setFieldsValue(result); setMappingOpen(true); };
  const saveMapping = async () => { const values = await mappingForm.validateFields(); await customerOperationsApi.updateMetricMappings(mappingShopId, values); setMappingOpen(false); void load(); };
  // 切换店铺时，上一轮"全部店铺"或其他店铺的响应可能仍在 state 中。
  // 在新响应确认属于当前店铺前不要把聚合响应当成单店铺数据读取，
  // 否则 quality/response 等字段为空会导致页面渲染异常。
  const current =
    selectedShopId === '__all__' || data?.shop?.id !== selectedShopId ? null : data;
  const overallRows = data?.byShop ?? [];
  const risks = current?.risks.items ?? [];
  const manpower = current?.manpower.employees ?? [];
  const allManpower = useMemo(
    () => (data?.byShop ?? []).flatMap((shop) => shop.manpower?.employees ?? []),
    [data?.byShop],
  );
  const workHours = current?.workHours.rows ?? [];
  const teams = useMemo(
    () =>
      Array.from(
        new Map(
          [...manpower, ...allManpower]
            .flatMap((employee) => employee.teams ?? [])
            .map((team) => [team.id, team]),
        ).values(),
      ),
    [allManpower, manpower],
  );
  const metricColumns = [
    { title: '店铺', key: 'shop', render: (_: unknown, row: any) => row.shop?.name },
    { title: '质检达成', key: 'quality', render: (_: unknown, row: any) => `${row.quality?.passRate ?? 0}%` },
    { title: '响应时效', key: 'response', render: (_: unknown, row: any) => row.response?.dataAvailable ? formatMinutes(row.response.avgResponseMins) : '--' },
    { title: '工单', key: 'tickets', render: (_: unknown, row: any) => `${row.tickets?.total ?? 0}（异常 ${row.tickets?.overdue ?? 0}）` },
    { title: '满意度', key: 'satisfaction', render: (_: unknown, row: any) => row.satisfaction?.dataAvailable ? `${row.satisfaction.rate}%` : '--' },
    { title: '人力', key: 'manpower', render: (_: unknown, row: any) => `${row.manpower?.summary?.online ?? 0}/${row.manpower?.summary?.total ?? 0}` },
    { title: '有效工时', key: 'workHours', render: (_: unknown, row: any) => `${hours(row.workHours?.totals?.actualMinutes ?? 0)} 小时` },
  ];

  const qualityCard: StatCardConfig = {
    title: '质检达成',
    value: current?.quality.passRate ?? 0,
    suffix: '%',
    prefix: <AuditOutlined />,
    note: `${current?.quality.passed ?? 0} / ${current?.quality.total ?? 0}`,
    source: 'system',
  };

  const responseCard: StatCardConfig = {
    title: '客服响应时效',
    value: current?.response.dataAvailable ? formatMinutes(current.response.avgResponseMins) : '--',
    prefix: <ClockCircleOutlined />,
    note: current?.response.dataAvailable ? `中位 ${formatMinutes(current.response.medianResponseMins)} · SLA ${current.response.slaComplianceRate}%` : '暂无字段数据',
    source: current?.response.dataAvailable ? 'bi' : undefined,
    sourceFields: current?.response.sourceFields,
  };

  const ticketsCard: StatCardConfig = {
    title: '工单情况',
    value: current?.tickets.total ?? 0,
    suffix: '单',
    prefix: <FileDoneOutlined />,
    note: `达标 ${current?.tickets.compliant ?? 0} · 异常 ${current?.tickets.overdue ?? 0}`,
    source: 'system',
  };

  const satisfactionCard: StatCardConfig = {
    title: '客服满意度',
    value: current?.satisfaction.dataAvailable ? current.satisfaction.rate : '--',
    suffix: current?.satisfaction.dataAvailable ? '%' : '',
    prefix: <SmileOutlined />,
    note: current?.satisfaction.dataAvailable ? `${current.satisfaction.responseCount} 条评价` : '暂无字段数据',
    source: current?.satisfaction.dataAvailable ? 'bi' : undefined,
    sourceFields: current?.satisfaction.sourceFields,
  };

  const riskCard: StatCardConfig = {
    title: '风险待办',
    value: current?.risks.todoCount ?? 0,
    suffix: '项',
    prefix: <AlertOutlined />,
    note: `严重 ${current?.risks.criticalCount ?? 0}`,
    source: 'system',
  };

  const manpowerCard: StatCardConfig = {
    title: '当日人力',
    value: `${current?.manpower.summary.online ?? 0}/${current?.manpower.summary.total ?? 0}`,
    prefix: <TeamOutlined />,
    note: `小休 ${current?.manpower.summary.break ?? 0} · 饭点 ${current?.manpower.summary.lunch ?? 0}`,
    source: 'system',
  };

  const workHoursCard: StatCardConfig = {
    title: '本月有效工时',
    value: hours(current?.workHours.totals.actualMinutes ?? 0),
    suffix: '小时',
    prefix: <ToolOutlined />,
    note: `利用/出勤率 ${current?.workHours.totals.attendanceRate ?? 0}%`,
    source: 'system',
  };

  const performanceCard: StatCardConfig = {
    title: '绩效待结算',
    value: current?.performance.pendingCount ?? 0,
    suffix: '人',
    prefix: <DollarOutlined />,
    note: `扣款 ¥${(current?.performance.deductionAmount ?? 0).toLocaleString()}`,
    source: 'system',
  };

  const statCards = [qualityCard, responseCard, ticketsCard, satisfactionCard, riskCard, manpowerCard, workHoursCard, performanceCard];

  return <Space direction="vertical" size={16} style={{ width: '100%' }}>
    <Card size="small"><Space wrap>
      <Typography.Text strong>查看范围</Typography.Text>
      <ServhubSelect value={selectedShopId} loading={shopsLoading} style={{ minWidth: 220 }} options={[{ value: '__all__', label: '全部店铺（整体）' }, ...shops.map((s) => ({ value: s.id, label: `${s.name} · ${s.platform}` }))]} onChange={setSelectedShopId} />
      <Typography.Text strong>团队</Typography.Text><Select allowClear placeholder="全部团队" style={{ width: 160 }} value={teamId || undefined} options={teams.map((t) => ({ value: t.id, label: t.name }))} onChange={(v) => setTeamId(v || '')} />
      <Typography.Text strong>统计月份</Typography.Text><DatePicker picker="month" value={period} onChange={(v) => v && setPeriod(v)} allowClear={false} />
      <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新看板</Button><Button icon={<SettingOutlined />} disabled={!shops.length} onClick={() => void openMapping()}>指标字段映射</Button>
      <Typography.Text type="secondary">响应与满意度按店铺读取 BI 字段映射；小休、饭点不计入有效工时。</Typography.Text>
    </Space></Card>
    {!shopsLoading && shops.length === 0 && <Alert type="warning" showIcon message="暂无可查看的 BI 店铺" description="请先在 BI 数据配置中创建并启用店铺。" />}
    {selectedShopId === '__all__' ? <Card title="客服总览 · 全部店铺"><Table rowKey={(r: any) => r.shop.id} loading={loading} dataSource={overallRows} columns={metricColumns} scroll={{ x: 900 }} pagination={{ pageSize: 10 }} /></Card> : <>
      {/* 核心指标卡片 - 统一高度布局 */}
      <Row gutter={[16, 16]} align="stretch">
        {statCards.map((card) => (
          <Col xs={24} sm={12} md={8} xl={6} key={card.title}>
            <StatCard {...card} loading={loading} />
          </Col>
        ))}
      </Row>

      {/* 风险与项目 */}
      <Row gutter={[16, 16]} align="stretch">
        <Col xs={24} xl={12}>
          <Card title="风险待办" extra={<Tag color={risks.length ? 'error' : 'success'}>{risks.length} 项</Tag>} style={{ height: '100%' }}>
            {risks.length ? (
              <Table<RiskEvent> rowKey="id" size="small" pagination={false} scroll={{ x: 'max-content' }} dataSource={risks.slice(0, 8)} columns={[
                { title: '风险', dataIndex: 'title' },
                { title: '等级', dataIndex: 'severity', render: (v: string) => <Tag color={severityColors[v]}>{v}</Tag> },
                { title: '说明', dataIndex: 'message' },
              ]} />
            ) : <Alert type="success" showIcon message="当前没有触发预警规则" />}
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="项目与合同概览" style={{ height: '100%' }}>
            <Row gutter={[12, 20]}>
              <Col span={8}><Statistic title="进行中项目" value={current?.projects.activeProjects ?? 0} /></Col>
              <Col span={8}><Statistic title="合同数量" value={current?.projects.contractCount ?? 0} /></Col>
              <Col span={8}><Statistic title="续约提醒" value={current?.projects.expiringCount ?? 0} /></Col>
              <Col span={12}><Statistic title="项目预算" value={current?.projects.projectBudget ?? 0} prefix="¥" /></Col>
              <Col span={12}><Statistic title="生效合同金额" value={current?.projects.activeContractAmount ?? 0} prefix="¥" /></Col>
            </Row>
          </Card>
        </Col>
      </Row>

      {/* 人力与工时看板 */}
      <Row gutter={[16, 16]} align="stretch">
        <Col xs={24} xl={12}>
          <Card title="当日人力看板" style={{ height: '100%' }}>
            <Table rowKey="id" size="small" loading={loading} dataSource={manpower} pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} columns={[
              { title: '客服', dataIndex: 'name' },
              { title: '团队', render: (_: unknown, r: any) => r.teams?.map((t: any) => t.name).join('、') || '-' },
              { title: '状态', dataIndex: 'status', render: (v: string) => <Tag color={statusColors[v]}>{statusLabels[v] || v}</Tag> },
              { title: '有效工时', dataIndex: 'todaySeconds', render: (v: number) => `${Math.round((v / 3600) * 10) / 10} 小时` },
            ]} />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card
            title="工时看板"
            extra={
              <Tooltip title={`当前模式：${workHoursModeLabels[workHoursMode]}，可在系统设置-考勤设置中切换`}>
                <Tag color="blue" style={{ cursor: 'help' }}>
                  <InfoCircleOutlined /> {workHoursModeLabels[workHoursMode]}
                </Tag>
              </Tooltip>
            }
            style={{ height: '100%' }}
          >
            <Table rowKey="employeeId" size="small" loading={loading} dataSource={workHours} pagination={{ pageSize: 8, hideOnSinglePage: true }} columns={[
              { title: '员工', dataIndex: 'name' },
              { title: '实际工时', dataIndex: 'actualMinutes', render: (v: number) => `${hours(v)} 小时` },
              { title: '应出勤', dataIndex: 'expectedMinutes', render: (v: number) => `${hours(v)} 小时` },
              { title: '利用/出勤率', dataIndex: 'attendanceRate', render: (v: number | null) => v == null ? '-' : <Progress percent={Math.min(100, v)} size="small" /> },
            ]} />
          </Card>
        </Col>
      </Row>
    </>}
    <Modal title="客服响应与满意度字段映射" open={mappingOpen} onCancel={() => setMappingOpen(false)} onOk={() => void saveMapping()} okText="保存"><Form form={mappingForm} layout="vertical"><Form.Item label="配置店铺"><Select value={mappingShopId} options={shops.map((s) => ({ value: s.id, label: s.name }))} onChange={async (v) => { setMappingShopId(v); const r = await customerOperationsApi.getMetricMappings(v); setMappingFields(r.availableFields); mappingForm.setFieldsValue(r); }} /></Form.Item><Form.Item name="responseField" label="客服响应时效字段"><Select allowClear options={mappingFields.map((v) => ({ value: v, label: v }))} /></Form.Item><Form.Item name="satisfactionField" label="客服满意度字段"><Select allowClear options={mappingFields.map((v) => ({ value: v, label: v }))} /></Form.Item></Form></Modal>
  </Space>;
}
