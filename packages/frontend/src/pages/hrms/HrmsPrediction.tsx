import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Form,
  InputNumber,
  Row,
  Segmented,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CalculatorOutlined,
  DatabaseOutlined,
  ReloadOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import {
  hrmsApi,
  type HrmsDimension,
  type HrmsHistorySummary,
  type HrmsPredictionResult,
  type HrmsPredictionSettings,
} from '../../api';
import './hrms.css';

const { Title, Text } = Typography;

const dimensionLabels: Record<HrmsDimension, string> = {
  daily: '按日',
  weekly: '按周',
  monthly: '按月',
};

function numberText(value?: number | null, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export default function HrmsPrediction() {
  const [form] = Form.useForm();
  const [dimension, setDimension] = useState<HrmsDimension>('daily');
  const [settings, setSettings] = useState<HrmsPredictionSettings | null>(null);
  const [history, setHistory] = useState<HrmsHistorySummary | null>(null);
  const [result, setResult] = useState<HrmsPredictionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);

  const loadHistory = async (nextDimension: HrmsDimension) => {
    setLoading(true);
    try {
      const data = await hrmsApi.getHistory(nextDimension);
      setHistory(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void Promise.all([
      hrmsApi.getSettings().then((data) => {
        setSettings(data);
        form.setFieldsValue({
          maxPerPerson: data.maxPerPerson,
          priceWeight: Math.round(data.priceWeight * 100),
          bufferRate: Math.round(data.bufferRate * 100),
          periods: 1,
        });
      }),
      loadHistory('daily'),
    ]);
  }, [form]);

  const onDimensionChange = (value: string | number) => {
    const next = value as HrmsDimension;
    setDimension(next);
    form.setFieldValue('periods', next === 'daily' ? 1 : 4);
    setResult(null);
    void loadHistory(next);
  };

  const onCalculate = async () => {
    const values = await form.validateFields();
    setCalculating(true);
    try {
      const data = await hrmsApi.predict({
        dimension,
        periods: Number(values.periods || 1),
        estimatedSales: Number(values.estimatedSales),
        maxPerPerson: Number(values.maxPerPerson),
        priceWeight: Number(values.priceWeight) / 100,
        bufferRate: Number(values.bufferRate) / 100,
      });
      setResult(data);
      message.success('人力测算完成');
    } finally {
      setCalculating(false);
    }
  };

  const chartOption = useMemo(
    () => ({
      color: ['#1677ff', '#16a34a'],
      tooltip: { trigger: 'axis' },
      legend: { data: ['销售额', '接待量'], top: 0 },
      grid: { left: 56, right: 56, top: 42, bottom: 34 },
      xAxis: {
        type: 'category',
        data: history?.trend.map((item) => item.date) ?? [],
        axisLabel: { hideOverlap: true },
      },
      yAxis: [
        {
          type: 'value',
          name: '销售额',
          axisLabel: {
            formatter: (value: number) =>
              value >= 10000 ? `${Math.round(value / 10000)}万` : value,
          },
        },
        { type: 'value', name: '接待量' },
      ],
      series: [
        {
          name: '销售额',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: history?.trend.map((item) => item.sales) ?? [],
          areaStyle: { opacity: 0.08 },
        },
        {
          name: '接待量',
          type: 'line',
          smooth: true,
          showSymbol: false,
          yAxisIndex: 1,
          data: history?.trend.map((item) => item.reception) ?? [],
        },
      ],
    }),
    [history],
  );

  const brandColumns = [
    { title: '品牌', dataIndex: 'brand', fixed: 'left' as const, width: 140 },
    {
      title: '历史天数',
      dataIndex: 'historyDays',
      width: 100,
      render: (value: number) => `${value} 天`,
    },
    {
      title: '销售占比',
      dataIndex: 'salesSharePercent',
      width: 110,
      render: (value: number) => `${value}%`,
    },
    {
      title: '历史客单价',
      dataIndex: 'avgPrice',
      width: 120,
      render: (value: number | null) =>
        value === null ? '—' : `¥${numberText(value, 2)}`,
    },
    {
      title: '预估销售额',
      dataIndex: 'estimatedSales',
      width: 130,
      render: (value: number) => `¥${numberText(value)}`,
    },
    {
      title: '预估订单',
      dataIndex: 'estimatedOrders',
      width: 110,
      render: (value: number) => numberText(value),
    },
    {
      title: '客单价法接待',
      dataIndex: 'receptionByPrice',
      width: 130,
      render: (value: number | null) => numberText(value),
    },
    {
      title: '接待比法接待',
      dataIndex: 'receptionByRatio',
      width: 130,
      render: (value: number | null) => numberText(value),
    },
    {
      title: '融合接待量',
      dataIndex: 'estimatedReception',
      width: 120,
      render: (value: number) => <Text strong>{numberText(value)}</Text>,
    },
  ];

  return (
    <div className="hrms-page">
      <div className="hrms-page-header">
        <div>
          <Title level={3} className="hrms-page-title">
            人力测算
          </Title>
          <Text className="hrms-page-subtitle">
            基于销售/订单与全店接待量数据，按品牌历史表现估算接待量与客服部署人数
          </Text>
        </div>
        <div className="hrms-source-summary">
          <Tag icon={<DatabaseOutlined />} color={history?.sourceCount ? 'blue' : 'default'}>
            {history?.sourceCount ?? 0} 个有效来源
          </Tag>
          <Tag>{history?.dayCount ?? 0} 天历史数据</Tag>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => void loadHistory(dimension)}
            loading={loading}
          >
            刷新数据
          </Button>
        </div>
      </div>

      {!loading && history?.sourceCount === 0 && (
        <Alert
          type="warning"
          showIcon
          message="尚未配置人力测算数据"
          description="请先前往“数据接入”，分别配置销售/订单来源和全店接待量来源。"
          style={{ marginBottom: 16 }}
        />
      )}

      <div className="hrms-toolbar">
        <Form form={form} layout="vertical">
          <Row gutter={[14, 8]} align="bottom">
            <Col xs={24} md={8} xl={5}>
              <Form.Item label="预测维度" style={{ marginBottom: 0 }}>
                <Segmented
                  block
                  value={dimension}
                  options={[
                    { label: '单日', value: 'daily' },
                    { label: '单周', value: 'weekly' },
                    { label: '自然月', value: 'monthly' },
                  ]}
                  onChange={onDimensionChange}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={5} xl={4}>
              <Form.Item
                name="estimatedSales"
                label="预估总销售额"
                rules={[{ required: true, message: '请输入预估销售额' }]}
                style={{ marginBottom: 0 }}
              >
                <InputNumber
                  min={1}
                  precision={0}
                  prefix="¥"
                  style={{ width: '100%' }}
                  placeholder="请输入"
                />
              </Form.Item>
            </Col>
            {dimension !== 'daily' && (
              <Col xs={12} md={4} xl={3}>
                <Form.Item name="periods" label="预测周期数" style={{ marginBottom: 0 }}>
                  <InputNumber min={1} max={24} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            )}
            <Col xs={12} md={5} xl={3}>
              <Form.Item name="maxPerPerson" label="单人每日接待上限" style={{ marginBottom: 0 }}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={5} xl={3}>
              <Form.Item name="priceWeight" label="客单价法权重" style={{ marginBottom: 0 }}>
                <InputNumber min={0} max={100} suffix="%" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={5} xl={3}>
              <Form.Item name="bufferRate" label="弹性缓冲" style={{ marginBottom: 0 }}>
                <InputNumber min={0} max={100} suffix="%" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={4} xl={3}>
              <Button
                type="primary"
                icon={<CalculatorOutlined />}
                block
                loading={calculating}
                disabled={!history?.sourceCount}
                onClick={() => void onCalculate()}
              >
                开始测算
              </Button>
            </Col>
          </Row>
        </Form>
      </div>

      {result ? (
        <>
          <div className="hrms-stat-grid">
            <Card className="hrms-stat-card">
              <Statistic
                title="预估接待量"
                value={result.estimatedReception}
                suffix="人次"
                valueStyle={{ color: '#1677ff' }}
              />
            </Card>
            <Card className="hrms-stat-card">
              <Statistic
                title="基础人力"
                value={result.baseManpower}
                suffix="人"
              />
            </Card>
            <Card className="hrms-stat-card">
              <Statistic
                title="建议部署"
                value={result.finalManpower}
                suffix="人"
                prefix={<TeamOutlined />}
                valueStyle={{ color: '#15803d' }}
              />
            </Card>
            <Card className="hrms-stat-card">
              <Statistic
                title="人力参考区间"
                value={`${result.manpowerRange.low} - ${result.manpowerRange.high}`}
                suffix="人"
              />
            </Card>
          </div>

          <div className="hrms-section">
            <div className="hrms-section-heading">
              <Title level={5} style={{ margin: 0 }}>品牌测算明细</Title>
              <Tag color="blue">{result.formula.blend}</Tag>
            </div>
            <Table
              rowKey="brand"
              columns={brandColumns}
              dataSource={result.brands}
              pagination={false}
              scroll={{ x: 1070 }}
              size="middle"
            />
          </div>

          {result.byPeriod.length > 1 && (
            <div className="hrms-section">
              <div className="hrms-section-heading">
                <Title level={5} style={{ margin: 0 }}>周期拆分</Title>
              </div>
              <Table
                rowKey="key"
                dataSource={result.byPeriod}
                pagination={false}
                columns={[
                  { title: '周期', dataIndex: 'label' },
                  {
                    title: '历史销售份额',
                    dataIndex: 'sharePercent',
                    render: (value: number) => `${value}%`,
                  },
                  {
                    title: '预估销售额',
                    dataIndex: 'estimatedSales',
                    render: (value: number) => `¥${numberText(value)}`,
                  },
                  {
                    title: '预估接待量',
                    dataIndex: 'estimatedReception',
                    render: (value: number) => numberText(value),
                  },
                  { title: '基础人力', dataIndex: 'baseManpower' },
                  {
                    title: '建议部署',
                    dataIndex: 'finalManpower',
                    render: (value: number) => <Text strong>{value} 人</Text>,
                  },
                ]}
              />
            </div>
          )}

          <div className="hrms-section">
            <div className="hrms-section-heading">
              <Title level={5} style={{ margin: 0 }}>计算口径</Title>
            </div>
            <div className="hrms-formula-grid">
              {Object.entries(result.formula).map(([key, value]) => (
                <div className="hrms-formula-item" key={key}>
                  <Text strong>
                    {key === 'pathA'
                      ? '客单价法'
                      : key === 'pathB'
                        ? '接待比法'
                        : key === 'blend'
                          ? '融合权重'
                          : '人力公式'}
                  </Text>
                  <br />
                  <Text type="secondary">{value}</Text>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="hrms-section">
          {loading ? (
            <div style={{ padding: 60, textAlign: 'center' }}><Spin /></div>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="填写预测条件后开始测算"
            />
          )}
        </div>
      )}

      <div className="hrms-section">
        <div className="hrms-section-heading">
          <div>
            <Title level={5} style={{ margin: 0 }}>历史数据趋势</Title>
            <Text type="secondary">
              {history?.dateRange.start && history?.dateRange.end
                ? `${history.dateRange.start} 至 ${history.dateRange.end}`
                : `当前${dimensionLabels[dimension]}无有效历史数据`}
            </Text>
          </div>
        </div>
        {history?.trend.length ? (
          <div className="hrms-chart">
            <ReactECharts option={chartOption} style={{ height: '100%' }} />
          </div>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" />
        )}
      </div>
    </div>
  );
}
