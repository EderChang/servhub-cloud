import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Progress,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  AlertOutlined,
  AuditOutlined,
  ClockCircleOutlined,
  FileDoneOutlined,
  ReloadOutlined,
  SmileOutlined,
  TeamOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  customerOperationsApi,
  type CustomerOperationsOverview,
  type CustomerOperationsShop,
  type RiskEvent,
} from '../../api';
import ServhubSelect from '../../components/ServhubSelect';

const severityColors: Record<string, string> = {
  low: 'blue',
  medium: 'gold',
  high: 'orange',
  critical: 'red',
};

function formatMinutes(minutes: number) {
  if (!minutes) return '0 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)}小时 ${minutes % 60}分钟`;
}

function hours(minutes: number) {
  return Math.round((minutes / 60) * 10) / 10;
}

export default function OverviewPanel() {
  const [period, setPeriod] = useState<Dayjs>(dayjs());
  const [loading, setLoading] = useState(false);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [shops, setShops] = useState<CustomerOperationsShop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [data, setData] = useState<CustomerOperationsOverview | null>(null);

  const load = useCallback(async () => {
    if (!selectedShopId) {
      setData(null);
      return;
    }
    setLoading(true);
    try {
      setData(await customerOperationsApi.getOverview({
        shopId: selectedShopId,
        period: period.format('YYYY-MM'),
      }));
    } finally {
      setLoading(false);
    }
  }, [period, selectedShopId]);

  useEffect(() => {
    let active = true;
    setShopsLoading(true);
    customerOperationsApi.getOverviewShops()
      .then((items) => {
        if (!active) return;
        setShops(items);
        setSelectedShopId((current) => (
          current && items.some((shop) => shop.id === current) ? current : items[0]?.id || ''
        ));
      })
      .finally(() => {
        if (active) setShopsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const risks = data?.risks.items ?? [];
  const manpower = data?.manpower.employees ?? [];
  const workHours = data?.workHours.rows ?? [];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <Space wrap>
          <Typography.Text strong>查看店铺</Typography.Text>
          <ServhubSelect
            value={selectedShopId || undefined}
            loading={shopsLoading}
            placeholder="请选择 BI 店铺"
            style={{ minWidth: 220 }}
            options={shops.map((shop) => ({
              value: shop.id,
              label: `${shop.name} · ${shop.platform}`,
            }))}
            onChange={setSelectedShopId}
          />
          <Typography.Text strong>统计月份</Typography.Text>
          <DatePicker picker="month" value={period} onChange={(value) => value && setPeriod(value)} allowClear={false} />
          <Button icon={<ReloadOutlined />} loading={loading} disabled={!selectedShopId} onClick={() => void load()}>
            刷新看板
          </Button>
          <Typography.Text type="secondary">
            客服响应与满意度来自 BI 数据中心客服面板，质检来自质检考核，工时来自 HRMS 考勤。
          </Typography.Text>
        </Space>
      </Card>

      {!shopsLoading && shops.length === 0 && (
        <Alert
          type="warning"
          showIcon
          message="暂无可查看的 BI 店铺"
          description="请先在 BI 数据配置中创建并启用店铺，然后上传客服面板数据。"
        />
      )}

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading}>
            <Statistic title="质检达成" value={data?.quality.passRate ?? 0} suffix="%" prefix={<AuditOutlined />} />
            <Progress percent={data?.quality.passRate ?? 0} size="small" status={(data?.quality.passRate ?? 0) >= 90 ? 'success' : 'active'} />
            <Typography.Text type="secondary">
              通过 {data?.quality.passed ?? 0} / {data?.quality.total ?? 0}，平均 {data?.quality.avgScore ?? 0} 分
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading} extra={<Tag color="blue">BI 数据中心</Tag>}>
            <Statistic
              title="客服响应时效"
              value={data?.response.dataAvailable ? formatMinutes(data.response.avgResponseMins) : '--'}
              prefix={<ClockCircleOutlined />}
            />
            <Typography.Text type="secondary">
              {data?.response.dataAvailable
                ? `中位响应 ${formatMinutes(data.response.medianResponseMins)} · SLA 达成 ${data.response.slaComplianceRate}% · ${data.response.sampleCount} 条样本`
                : '当前店铺本月暂无客服响应字段数据'}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading}>
            <Statistic title="工单情况" value={data?.tickets.total ?? 0} suffix="单" prefix={<FileDoneOutlined />} />
            <Space>
              <Tag color="success">达标 {data?.tickets.compliant ?? 0}</Tag>
              <Tag color="error">SLA 异常 {data?.tickets.overdue ?? 0}</Tag>
            </Space>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading} extra={<Tag color="blue">BI 数据中心</Tag>}>
            <Statistic
              title="客服满意度"
              value={data?.satisfaction.dataAvailable ? data.satisfaction.rate : '--'}
              suffix={data?.satisfaction.dataAvailable ? '%' : undefined}
              prefix={<SmileOutlined />}
            />
            <Typography.Text type="secondary">
              {data?.satisfaction.dataAvailable
                ? `已统计 ${data.satisfaction.responseCount} 条有效评价`
                : '当前店铺本月暂无客服满意度字段数据'}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading}>
            <Statistic title="风险待办" value={data?.risks.todoCount ?? 0} suffix="项" prefix={<AlertOutlined />} />
            <Typography.Text type={(data?.risks.criticalCount ?? 0) > 0 ? 'danger' : 'secondary'}>
              严重风险 {data?.risks.criticalCount ?? 0} 项
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading}>
            <Statistic title="当日人力" value={data?.manpower.summary.online ?? 0} suffix={`/ ${data?.manpower.summary.total ?? 0}`} prefix={<TeamOutlined />} />
            <Typography.Text type="secondary">
              离开 {data?.manpower.summary.away ?? 0} · 离线 {data?.manpower.summary.offline ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading}>
            <Statistic title="本月工时" value={hours(data?.workHours.totals.actualMinutes ?? 0)} suffix="小时" prefix={<ToolOutlined />} />
            <Typography.Text type="secondary">
              出勤率 {data?.workHours.totals.attendanceRate ?? 0}% · 应出勤 {hours(data?.workHours.totals.expectedMinutes ?? 0)} 小时
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card loading={loading}>
            <Statistic title="绩效待结算" value={data?.performance.pendingCount ?? 0} suffix="人" />
            <Typography.Text type="secondary">
              扣款 ¥{(data?.performance.deductionAmount ?? 0).toLocaleString()} · 应付 ¥{(data?.performance.payableAmount ?? 0).toLocaleString()}
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <Card title="风险待办" extra={<Tag color={risks.length ? 'error' : 'success'}>{risks.length} 项</Tag>}>
            {risks.length === 0 ? (
              <Alert type="success" showIcon message="当前没有触发预警规则" />
            ) : (
              <Table<RiskEvent>
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={risks.slice(0, 8)}
                columns={[
                  { title: '风险', dataIndex: 'title', ellipsis: true },
                  {
                    title: '等级',
                    dataIndex: 'severity',
                    width: 80,
                    render: (value: string) => <Tag color={severityColors[value]}>{value}</Tag>,
                  },
                  { title: '说明', dataIndex: 'message', ellipsis: true },
                ]}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="项目与合同概览">
            <Row gutter={[12, 20]}>
              <Col span={8}><Statistic title="进行中项目" value={data?.projects.activeProjects ?? 0} /></Col>
              <Col span={8}><Statistic title="合同数量" value={data?.projects.contractCount ?? 0} /></Col>
              <Col span={8}><Statistic title="续约提醒" value={data?.projects.expiringCount ?? 0} valueStyle={{ color: (data?.projects.expiringCount ?? 0) > 0 ? '#fa8c16' : undefined }} /></Col>
              <Col span={12}><Statistic title="项目预算" value={data?.projects.projectBudget ?? 0} prefix="¥" precision={2} /></Col>
              <Col span={12}><Statistic title="生效合同金额" value={data?.projects.activeContractAmount ?? 0} prefix="¥" precision={2} /></Col>
            </Row>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <Card title="当日人力看板">
            <Table
              rowKey="id"
              size="small"
              loading={loading}
              dataSource={manpower}
              pagination={{ pageSize: 8, hideOnSinglePage: true }}
              columns={[
                { title: '客服', dataIndex: 'name' },
                {
                  title: '状态',
                  dataIndex: 'status',
                  width: 90,
                  render: (value: string) => (
                    <Tag color={value === 'online' ? 'success' : value === 'away' ? 'warning' : 'default'}>
                      {value === 'online' ? '在线' : value === 'away' ? '离开' : '离线'}
                    </Tag>
                  ),
                },
                { title: '今日工时', dataIndex: 'todaySeconds', render: (value: number) => `${Math.round((value / 3600) * 10) / 10} 小时` },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="工时看板">
            <Table
              rowKey="employeeId"
              size="small"
              loading={loading}
              dataSource={workHours}
              pagination={{ pageSize: 8, hideOnSinglePage: true }}
              columns={[
                { title: '员工', dataIndex: 'name' },
                { title: '实际工时', dataIndex: 'actualMinutes', render: (value: number) => `${hours(value)} 小时` },
                { title: '应出勤', dataIndex: 'expectedMinutes', render: (value: number) => `${hours(value)} 小时` },
                {
                  title: '出勤率',
                  dataIndex: 'attendanceRate',
                  render: (value: number | null) => (value == null ? '-' : <Progress percent={Math.min(100, value)} size="small" />),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
