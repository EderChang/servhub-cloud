import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Empty,
  Form,
  InputNumber,
  Row,
  Segmented,
  Slider,
  Space,
  Spin,
  Statistic,
  Steps,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CalculatorOutlined,
  DatabaseOutlined,
  ReloadOutlined,
  ShopOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import {
  hrmsApi,
  type CalculationStep as CalculationStepType,
  type HrmsDimension,
  type HrmsHistorySummary,
  type HrmsPredictionResult,
  type HrmsPredictionSettings,
} from '../../api';
import './hrms.css';

const { Title, Text, Paragraph } = Typography;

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

function CalculationStepCard({
  step,
  level = 0,
}: {
  step: CalculationStepType;
  level?: number;
}) {
  const containerStyle: React.CSSProperties = {
    padding: level === 0 ? 0 : 12,
    marginLeft: level === 0 ? 0 : 16,
    borderLeft: level === 0 ? 'none' : '2px dashed var(--servhub-border, #e5e7eb)',
    marginBottom: 4,
  };

  return (
    <div style={containerStyle}>
      <div style={{ marginBottom: 8 }}>
        <Text
          strong
          style={{
            fontSize: level === 0 ? 15 : 13,
          }}
        >
          {step.title}
        </Text>
      </div>
      {step.description && (
        <Paragraph type="secondary" style={{ marginBottom: 8, fontSize: 12 }}>
          {step.description}
        </Paragraph>
      )}
      {step.formula && (
        <div
          style={{
            padding: '8px 12px',
            background: 'var(--servhub-primary-light, #f0f5ff)',
            borderRadius: 6,
            marginBottom: 10,
            border: '1px solid var(--servhub-border, #d6e4ff)',
            fontSize: 12,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          <Text style={{ color: 'var(--servhub-primary, #1d4ed8)' }}>{step.formula}</Text>
        </div>
      )}
      {step.values && step.values.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
            gap: 8,
            marginBottom: 8,
          }}
        >
          {step.values.map((v, i) => {
            const cardBg = v.highlight ? 'var(--servhub-primary-light, #f0fdf4)' : 'var(--servhub-muted, #fafafa)';
            const cardBorder = v.highlight ? '1px solid var(--servhub-border, #bbf7d0)' : '1px solid var(--servhub-border, #f0f0f0)';
            const valueColor = v.highlight ? 'var(--servhub-success, #15803d)' : 'var(--servhub-foreground, #111827)';
            return (
              <div
                key={i}
                style={{
                  padding: '8px 12px',
                  borderRadius: 6,
                  background: cardBg,
                  border: cardBorder,
                }}
              >
                <div
                  style={{
                    fontSize: 11,
                    color: 'var(--servhub-muted-foreground, #6b7280)',
                    marginBottom: 2,
                  }}
                >
                  {v.label}
                </div>
                <div style={{ fontSize: 14 }}>
                  <Text
                    strong={!!v.highlight}
                    style={{
                      color: valueColor,
                      fontWeight: v.highlight ? 600 : 500,
                    }}
                  >
                    {v.value}
                  </Text>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {step.subSteps && step.subSteps.length > 0 && (
        <div style={{ marginTop: 8 }}>
          {step.subSteps.map((sub) => (
            <CalculationStepCard key={sub.id} step={sub} level={level + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function HrmsPrediction() {
  const [form] = Form.useForm();
  const [dimension, setDimension] = useState<HrmsDimension>('daily');
  const [settings, setSettings] = useState<HrmsPredictionSettings | null>(null);
  const [history, setHistory] = useState<HrmsHistorySummary | null>(null);
  const [result, setResult] = useState<HrmsPredictionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [detailSection, setDetailSection] = useState<string | null>('process');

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
      color: ['#0085d0', '#16a34a'],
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

  const shopColumns = [
    {
      title: (
        <Space>
          <ShopOutlined />
          店铺/来源
        </Space>
      ),
      dataIndex: 'shop',
      fixed: 'left' as const,
      width: 180,
    },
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
      render: (value: number) => <Tag color="geekblue">{value}%</Tag>,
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
      render: (value: number | null) =>
        value === null ? <Tag color="default">缺数据</Tag> : numberText(value),
    },
    {
      title: '接待比法接待',
      dataIndex: 'receptionByRatio',
      width: 130,
      render: (value: number | null) =>
        value === null ? <Tag color="default">缺数据</Tag> : numberText(value),
    },
    {
      title: '融合接待量',
      dataIndex: 'estimatedReception',
      width: 130,
      render: (value: number) => (
        <Text strong style={{ color: '#0085d0' }}>
          {numberText(value)}
        </Text>
      ),
    },
  ];

  const processStepsItems = result?.calculationSteps?.map((step) => ({
    key: step.id,
    title: step.title
      .replace(/^第\d+步：/, '')
      .replace('最终结论', '结论'),
  }));
  const confidenceStddev = result && result.capacityDays > 0
    ? result.confidence95.margin / (1.96 * Math.sqrt(result.capacityDays))
    : 0;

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
          <Tag
            icon={<DatabaseOutlined />}
            color={history?.sourceCount ? 'blue' : 'default'}
          >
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
          <Row gutter={[14, 12]} align="bottom">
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
                <Form.Item
                  name="periods"
                  label="预测周期数"
                  style={{ marginBottom: 0 }}
                >
                  <InputNumber min={1} max={24} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            )}
            <Col xs={12} md={5} xl={3}>
              <Form.Item
                name="maxPerPerson"
                label="单人每日接待上限"
                style={{ marginBottom: 0 }}
              >
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Form.Item
                className="hrms-slider-field"
                name="priceWeight"
                label={
                  <div className="hrms-slider-label">
                    <span>客单价法 / 接待比法 权重</span>
                    <Form.Item
                      noStyle
                      shouldUpdate={(prev, cur) =>
                        prev.priceWeight !== cur.priceWeight
                      }
                    >
                      {({ getFieldValue }) => {
                        const w = getFieldValue('priceWeight');
                        const other = 100 - Number(w ?? 0);
                        return (
                          <Tag color="blue">
                            {w ?? 0}% / {other}%
                          </Tag>
                        );
                      }}
                    </Form.Item>
                  </div>
                }
                style={{ marginBottom: 0 }}
              >
                <Slider
                  min={0}
                  max={100}
                  step={5}
                  marks={{
                    0: '0%',
                    50: '50%',
                    100: '100%',
                  }}
                  tooltip={{
                    formatter: (v) =>
                      `客单价法 ${v}% / 接待比法 ${100 - (v ?? 0)}%`,
                  }}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12} xl={5}>
              <Form.Item
                className="hrms-slider-field"
                name="bufferRate"
                label={
                  <div className="hrms-slider-label">
                    <span>弹性缓冲</span>
                    <Form.Item
                      noStyle
                      shouldUpdate={(prev, cur) =>
                        prev.bufferRate !== cur.bufferRate
                      }
                    >
                      {({ getFieldValue }) => (
                        <Tag color="orange">
                          {getFieldValue('bufferRate') ?? 0}%
                        </Tag>
                      )}
                    </Form.Item>
                  </div>
                }
                style={{ marginBottom: 0 }}
              >
                <Slider
                  min={0}
                  max={100}
                  step={5}
                  marks={{
                    0: '0%',
                    50: '50%',
                    100: '100%',
                  }}
                  tooltip={{
                    formatter: (v) => `缓冲率 ${v}%`,
                  }}
                />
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
                valueStyle={{ color: '#0085d0' }}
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

          <Card
            className="hrms-confidence-card"
            title="本次测算的实际计算逻辑与 95% 置信区间"
          >
            <div className="hrms-calculation-summary">
              <div className="hrms-calculation-line">
                <Text strong>路径 A · 客单价法</Text>
                <code>{numberText(result.receptionByPrice)} 人次</code>
                <Text type="secondary">预估销售额 ÷ 历史客单价 × 历史每单接待量</Text>
              </div>
              <div className="hrms-calculation-line">
                <Text strong>路径 B · 接待比法</Text>
                <code>{numberText(result.receptionByRatio)} 人次</code>
                <Text type="secondary">预估销售额 × 历史接待量/销售额中位数</Text>
              </div>
              <div className="hrms-calculation-line hrms-calculation-line-highlight">
                <Text strong>融合接待量</Text>
                <code>
                  {numberText(result.receptionByPrice)} × {numberText(result.priceWeight * 100)}%
                  {' + '}
                  {numberText(result.receptionByRatio)} × {numberText(result.receptionWeight * 100)}%
                  {' = '}{numberText(result.estimatedReception)} 人次
                </code>
                <Text type="secondary">两条路径按当前滑块权重加权，避免单一方法偏差。</Text>
              </div>
              <div className="hrms-calculation-line">
                <Text strong>95% 置信区间</Text>
                <code>
                  {numberText(result.estimatedReception)} ± 1.96 × {numberText(confidenceStddev, 2)} × √{result.capacityDays}
                  {' = '}{numberText(result.confidence95.low)} ～ {numberText(result.confidence95.high)} 人次
                </code>
                <Text type="secondary">
                  历史每日接待量标准差约 {numberText(confidenceStddev, 2)}；误差边界为 ±{numberText(result.confidence95.margin)} 人次。
                </Text>
              </div>
              <div className="hrms-calculation-line">
                <Text strong>人力换算</Text>
                <code>
                  ⌈{numberText(result.estimatedReception)} ÷ ({numberText(result.maxPerPerson)} × {result.capacityDays} 天)⌉
                  {' = '}{result.baseManpower} 人；缓冲后 {result.bufferedManpower} 人；最终建议 {result.finalManpower} 人
                </code>
                <Text type="secondary">
                  参考区间为 {result.manpowerRange.low} ～ {result.manpowerRange.high} 人；多周期场景最终取各周期需求峰值。
                </Text>
              </div>
            </div>
            <Alert
              type="info"
              showIcon
              message="如何理解置信区间"
              description={
                <div>
                  <div>该区间反映历史每日接待量波动对预测结果的影响，不代表业务结果必然落在区间内。</div>
                  <div>历史数据越稳定、有效天数越多，区间通常越窄；大促、活动、渠道结构变化会使实际需求偏离历史区间。</div>
                  <div>建议部署人数已叠加 {numberText(result.bufferRate * 100)}% 弹性缓冲，并保留最小覆盖规则，排班时仍需结合班次覆盖、休息与峰值时段。</div>
                </div>
              }
            />
          </Card>

          <div className="hrms-section">
            <div className="hrms-section-heading">
              <Title level={5} style={{ margin: 0 }}>
                计算详情
              </Title>
              <Segmented
                size="small"
                value={detailSection}
                onChange={(v) => setDetailSection(String(v))}
                options={[
                  { label: '🧮 整体计算过程', value: 'process' },
                  { label: '🏷️ 品牌维度明细', value: 'brand' },
                  { label: '🏪 店铺维度明细', value: 'shop' },
                  { label: '📋 周期拆分', value: 'period' },
                ]}
              />
            </div>

            {detailSection === 'process' && (
              <div>
                {processStepsItems && processStepsItems.length > 0 && (
                  <div
                    style={{
                      marginBottom: 20,
                      padding: '16px 24px',
                      background: 'var(--servhub-muted, #fafafa)',
                      borderRadius: 8,
                    }}
                  >
                    <Steps
                      size="small"
                      current={processStepsItems.length - 1}
                      items={processStepsItems}
                    />
                  </div>
                )}
                <Collapse
                  defaultActiveKey={
                    result?.calculationSteps?.map((s) => s.id) ?? []
                  }
                  items={
                    result?.calculationSteps?.map((step) => ({
                      key: step.id,
                      label: (
                        <Space>
                          <Text strong>{step.title}</Text>
                          {step.description && (
                            <Text
                              type="secondary"
                              style={{ fontSize: 12 }}
                            >
                              {step.description.length > 40
                                ? step.description.slice(0, 40) + '...'
                                : step.description}
                            </Text>
                          )}
                        </Space>
                      ),
                      children: <CalculationStepCard step={step} />,
                    })) ?? []
                  }
                />
              </div>
            )}

            {detailSection === 'brand' && (
              <div>
                <div
                  className="hrms-section-heading"
                  style={{ padding: '0 0 12px 0' }}
                >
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
            )}

            {detailSection === 'shop' && (
              <div>
                {result.shops && result.shops.length > 0 ? (
                  <div>
                    <div style={{ marginBottom: 12 }}>
                      <Alert
                        type="info"
                        showIcon
                        message="按店铺/数据来源维度的测算结果，有助于了解各渠道的单独人力需求"
                      />
                    </div>
                    <Table
                      rowKey={(r) => r.bindingId || r.shop}
                      columns={shopColumns}
                      dataSource={result.shops}
                      pagination={false}
                      scroll={{ x: 1150 }}
                      size="middle"
                    />
                  </div>
                ) : (
                  <Empty description="暂无店铺维度数据（请配置店铺级数据接入）" />
                )}
              </div>
            )}

            {detailSection === 'period' && (
              <div>
                {result.byPeriod.length > 1 ? (
                  <Table
                    rowKey="key"
                    dataSource={result.byPeriod}
                    pagination={false}
                    scroll={{ x: 'max-content' }}
                    columns={[
                      { title: '周期', dataIndex: 'label', width: 120 },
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
                      {
                        title: '基础人力',
                        dataIndex: 'baseManpower',
                        render: (v: number) => `${v} 人`,
                      },
                      {
                        title: '缓冲人力',
                        dataIndex: 'bufferedManpower',
                        render: (v: number) => `${v} 人`,
                      },
                      {
                        title: '覆盖补充',
                        dataIndex: 'coverageExtra',
                        render: (v: number) => (v ? '+1 人' : '—'),
                      },
                      {
                        title: '建议部署',
                        dataIndex: 'finalManpower',
                        render: (value: number) => (
                          <Tag
                            color="green"
                            style={{ fontSize: 14, padding: '2px 10px' }}
                          >
                            <strong>{value} 人</strong>
                          </Tag>
                        ),
                      },
                    ]}
                  />
                ) : (
                  <Empty description="当前为单日维度，无需周期拆分（切换周/月维度可查看）" />
                )}
              </div>
            )}
          </div>

          <div className="hrms-section">
            <div className="hrms-section-heading">
              <Title level={5} style={{ margin: 0 }}>
                计算口径速查
              </Title>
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
            <div style={{ padding: 60, textAlign: 'center' }}>
              <Spin />
            </div>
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
            <Title level={5} style={{ margin: 0 }}>
              历史数据趋势
            </Title>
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
