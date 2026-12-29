import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Empty,
  Form,
  InputNumber,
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
  type HrmsIndustry,
  type HrmsPredictionResult,
  type HrmsPredictionSettings,
} from '../../api';
import HelpTip from '../../components/HelpTip';
import ServhubSelect from '../../components/ServhubSelect';
import './hrms.css';

const { Title, Text, Paragraph } = Typography;

const dimensionLabels: Record<HrmsDimension, string> = {
  daily: '按日',
  weekly: '按周',
  monthly: '按月',
};

const industryCopy: Record<
  HrmsIndustry,
  {
    label: string;
    volumeLabel: string;
    unit: string;
    workloadLabel: string;
    groupLabel: string;
    desc: string;
  }
> = {
  ecommerce: {
    label: '电商客服',
    volumeLabel: '预估总销售额',
    unit: '元',
    workloadLabel: '接待量',
    groupLabel: '品牌 / 店铺',
    desc: '按销售额、客单价与接待比推算接待量，再按单人接待上限换算人力',
  },
  call_center: {
    label: '呼叫中心',
    volumeLabel: '预估话务量',
    unit: '通',
    workloadLabel: '话务量',
    groupLabel: '队列 / 技能组',
    desc: '按话务量、AHT 与服务水平目标（X 秒内接通 Y%），用 Erlang C 计算峰值坐席与班次人力',
  },
  online_service: {
    label: '在线客服 / 工单',
    volumeLabel: '预估会话 / 工单量',
    unit: '件',
    workloadLabel: '会话 / 工单量',
    groupLabel: '渠道 / 业务线',
    desc: '按会话量或工单量、平均处理时长、人均并发与有效工时，用容量法计算人力',
  },
  general: {
    label: '通用业务量',
    volumeLabel: '预估业务量',
    unit: '件',
    workloadLabel: '业务量',
    groupLabel: '业务分组',
    desc: '不限定行业：按业务量、平均单件处理时长与有效工时，用容量法计算人力',
  },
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
        <Text strong style={{ fontSize: level === 0 ? 15 : 13 }}>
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
            fontFamily: 'inherit',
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
            const cardBg = v.highlight
              ? 'var(--servhub-primary-light, #f0fdf4)'
              : 'var(--servhub-muted, #fafafa)';
            const cardBorder = v.highlight
              ? '1px solid var(--servhub-border, #bbf7d0)'
              : '1px solid var(--servhub-border, #f0f0f0)';
            const valueColor = v.highlight
              ? 'var(--servhub-success, #15803d)'
              : 'var(--servhub-foreground, #111827)';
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
  const [industry, setIndustry] = useState<HrmsIndustry>('ecommerce');
  const [dimension, setDimension] = useState<HrmsDimension>('daily');
  const [settings, setSettings] = useState<HrmsPredictionSettings | null>(null);
  const [history, setHistory] = useState<HrmsHistorySummary | null>(null);
  const [result, setResult] = useState<HrmsPredictionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [detailSection, setDetailSection] = useState<string>('process');

  const activeIndustry = (result?.industry || industry) as HrmsIndustry;
  const copy = industryCopy[activeIndustry] || industryCopy.ecommerce;

  const applyIndustryDefaults = (nextIndustry: HrmsIndustry, data: HrmsPredictionSettings) => {
    const base = {
      bufferRate: Math.round((data.bufferRate ?? 0.2) * 100),
    };
    if (nextIndustry === 'ecommerce') {
      form.setFieldsValue({
        ...base,
        maxPerPerson: data.maxPerPerson,
        priceWeight: Math.round((data.priceWeight ?? 0.5) * 100),
      });
      return;
    }
    const callCenter = nextIndustry === 'call_center';
    form.setFieldsValue({
      ...base,
      avgHandleTimeSeconds: data.avgHandleTimeSeconds,
      shiftEffectiveHours: data.shiftEffectiveHours,
      operatingHours: data.operatingHours,
      ...(callCenter
        ? {
            serviceLevelTarget: Math.round((data.serviceLevelTarget ?? 0.8) * 100),
            serviceLevelSeconds: data.serviceLevelSeconds,
            peakFactor: data.peakFactor,
          }
        : {
            concurrency: data.concurrency,
          }),
    });
  };

  const loadHistory = async (nextDimension: HrmsDimension, nextIndustry: HrmsIndustry) => {
    setLoading(true);
    try {
      const data = await hrmsApi.getHistory(nextDimension, nextIndustry);
      setHistory(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void hrmsApi.getSettings().then((data) => {
      setSettings(data);
      const initialIndustry = (data.industry || 'ecommerce') as HrmsIndustry;
      setIndustry(initialIndustry);
      form.setFieldsValue({ periods: 1 });
      applyIndustryDefaults(initialIndustry, data);
      void loadHistory('daily', initialIndustry);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const onIndustryChange = (value: string | number) => {
    const next = value as HrmsIndustry;
    setIndustry(next);
    setResult(null);
    setDetailSection('process');
    if (settings) applyIndustryDefaults(next, settings);
    void loadHistory(dimension, next);
  };

  const onDimensionChange = (value: string | number) => {
    const next = value as HrmsDimension;
    setDimension(next);
    form.setFieldValue('periods', next === 'daily' ? 1 : 4);
    setResult(null);
    void loadHistory(next, industry);
  };

  const onCalculate = async () => {
    const values = await form.validateFields();
    setCalculating(true);
    try {
      const payload =
        industry === 'ecommerce'
          ? {
              industry,
              dimension,
              periods: Number(values.periods || 1),
              estimatedSales: Number(values.estimatedSales),
              maxPerPerson: Number(values.maxPerPerson),
              priceWeight: Number(values.priceWeight) / 100,
              bufferRate: Number(values.bufferRate) / 100,
            }
          : {
              industry,
              dimension,
              periods: Number(values.periods || 1),
              estimatedVolume: Number(values.estimatedVolume),
              avgHandleTimeSeconds: Number(values.avgHandleTimeSeconds),
              shiftEffectiveHours: Number(values.shiftEffectiveHours),
              bufferRate: Number(values.bufferRate) / 100,
              ...(industry === 'call_center'
                ? {
                    serviceLevelTarget: Number(values.serviceLevelTarget) / 100,
                    serviceLevelSeconds: Number(values.serviceLevelSeconds),
                    operatingHours: Number(values.operatingHours),
                    peakFactor: Number(values.peakFactor),
                  }
                : {
                    concurrency: Number(values.concurrency),
                  }),
            };
      const data = await hrmsApi.predict(payload);
      setResult(data);
      setDetailSection('process');
      message.success('人力测算完成');
    } finally {
      setCalculating(false);
    }
  };

  const chartOption = useMemo(() => {
    if (industry === 'ecommerce') {
      return {
        color: ['#0085d0', '#5e9a22'],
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
      };
    }
    const trend = history?.trend ?? [];
    const hasHandleTime = trend.some((item) => item.handleTimeAvg !== null && item.handleTimeAvg !== undefined);
    const series: Array<Record<string, unknown>> = [
      {
        name: copy.workloadLabel,
        type: 'line',
        smooth: true,
        showSymbol: false,
        data: trend.map((item) => item.reception),
        areaStyle: { opacity: 0.08 },
      },
    ];
    if (hasHandleTime) {
      series.push({
        name: '平均处理时长（原值）',
        type: 'line',
        smooth: true,
        showSymbol: false,
        yAxisIndex: 1,
        data: trend.map((item) => item.handleTimeAvg ?? null),
      });
    }
    return {
      color: ['#0085d0', '#5e9a22'],
      tooltip: { trigger: 'axis' },
      legend: { data: series.map((item) => item.name), top: 0 },
      grid: { left: 56, right: 56, top: 42, bottom: 34 },
      xAxis: {
        type: 'category',
        data: trend.map((item) => item.date),
        axisLabel: { hideOverlap: true },
      },
      yAxis: [
        { type: 'value', name: copy.workloadLabel },
        ...(hasHandleTime ? [{ type: 'value', name: '处理时长' }] : []),
      ],
      series,
    };
  }, [history, industry, copy.workloadLabel]);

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

  const groupColumns = [
    {
      title: copy.groupLabel,
      dataIndex: 'group',
      fixed: 'left' as const,
      width: 150,
    },
    {
      title: '历史天数',
      dataIndex: 'historyDays',
      width: 90,
      render: (value: number) => `${value} 天`,
    },
    {
      title: '业务量占比',
      dataIndex: 'volumeSharePercent',
      width: 105,
      render: (value: number) => <Tag color="geekblue">{value}%</Tag>,
    },
    {
      title: '历史处理时长',
      dataIndex: 'handleTimeAvg',
      width: 120,
      render: (value: number | null) => (value === null || value === undefined ? '—' : value),
    },
    {
      title: `预估${copy.workloadLabel}`,
      dataIndex: 'estimatedVolume',
      width: 125,
      render: (value: number) => numberText(value),
    },
    ...(activeIndustry === 'call_center'
      ? [
          {
            title: '峰值小时量',
            dataIndex: 'hourlyVolume',
            width: 110,
            render: (value: number | null) => numberText(value, 2),
          },
          {
            title: '话务强度(Erlangs)',
            dataIndex: 'offeredLoadErlangs',
            width: 140,
            render: (value: number | null) => numberText(value, 2),
          },
          {
            title: '峰值坐席',
            dataIndex: 'requiredAgents',
            width: 100,
            render: (value: number | null) => numberText(value),
          },
        ]
      : []),
    {
      title: '基础人力',
      dataIndex: 'baseManpower',
      width: 100,
      render: (value: number) => `${value} 人`,
    },
    {
      title: '建议部署',
      dataIndex: 'finalManpower',
      width: 110,
      render: (value: number) => (
        <Text strong style={{ color: '#0085d0' }}>
          {value} 人
        </Text>
      ),
    },
  ];

  const processStepsItems = result?.calculationSteps?.map((step) => ({
    key: step.id,
    title: step.title.replace(/^第\d+步：/, '').replace('最终结论', '结论'),
  }));
  const confidenceStddev =
    result && result.capacityDays > 0
      ? result.confidence95.margin / (1.96 * Math.sqrt(result.capacityDays))
      : 0;

  const renderSummaryLines = () => {
    if (!result) return null;
    if (activeIndustry === 'ecommerce') {
      return (
        <>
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
              {' = '}
              {numberText(result.estimatedReception)} 人次
            </code>
            <Text type="secondary">两条路径按当前滑块权重加权，避免单一方法偏差。</Text>
          </div>
          <div className="hrms-calculation-line">
            <Text strong>人力换算</Text>
            <code>
              ⌈{numberText(result.estimatedReception)} ÷ ({numberText(result.maxPerPerson)} ×{' '}
              {result.capacityDays} 天)⌉ = {result.baseManpower} 人；缓冲后 {result.bufferedManpower} 人；
              最终建议 {result.finalManpower} 人
            </code>
          </div>
        </>
      );
    }
    return (
      <>
        <div className="hrms-calculation-line hrms-calculation-line-highlight">
          <Text strong>{copy.label} · 模型公式</Text>
          <code>{result.formula.pathA}</code>
          <Text type="secondary">{result.formula.blend}</Text>
        </div>
        {result.serviceLevel && (
          <div className="hrms-calculation-line">
            <Text strong>Erlang C 服务水平</Text>
            <code>
              峰值小时量 {numberText(result.serviceLevel.hourlyVolume, 2)} 通/h；话务强度{' '}
              {numberText(result.serviceLevel.offeredLoadErlangs, 2)} Erlangs；目标{' '}
              {result.serviceLevel.targetPercent}% / {result.serviceLevel.targetSeconds}s；按队列合计峰值坐席{' '}
              {result.serviceLevel.requiredAgents} 人
            </code>
            <Text type="secondary">
              在该坐席规模下整体理论服务水平约 {result.serviceLevel.achievedServiceLevelPercent}%（参考值）。
            </Text>
          </div>
        )}
        <div className="hrms-calculation-line">
          <Text strong>人力换算</Text>
          <code>
            基础人力 {result.baseManpower} 人 × (1 + {numberText(result.bufferRate * 100)}%) = 缓冲{' '}
            {result.bufferedManpower} 人；覆盖补充 {result.coverageExtra} 人；最终建议 {result.finalManpower} 人
          </code>
          <Text type="secondary">{result.formula.manpower}</Text>
        </div>
      </>
    );
  };

  return (
    <div className="hrms-page">
      <div className="hrms-pred-header">
        <div className="hrms-pred-title-wrap">
          <Title level={4} style={{ margin: 0 }}>人力测算</Title>
          <Text type="secondary">
            按行业模型与历史业务量，测算基础人力、建议部署人数及 95% 置信区间
          </Text>
        </div>
        <Space wrap size={8}>
          <Tag icon={<DatabaseOutlined />} color={history?.sourceCount ? 'blue' : 'default'}>
            {history?.sourceCount ?? 0} 个有效来源
          </Tag>
          <Tag>{history?.dayCount ?? 0} 天历史数据</Tag>
          <Button icon={<ReloadOutlined />} onClick={() => void loadHistory(dimension, industry)} loading={loading}>
            刷新数据
          </Button>
        </Space>
      </div>

      {!loading && history?.sourceCount === 0 && (
        <Alert
          type="warning"
          showIcon
          message="尚未配置当前行业的数据接入"
          description={`请先前往「数据接入」，选择新版 BI 数据集并映射日期与${copy.workloadLabel}字段（适用场景选择「${copy.label}」）。`}
          style={{ marginBottom: 12 }}
        />
      )}

      <div className="hrms-toolbar hrms-pred-form">
        <div className="hrms-pred-form-head">
          <div className="hrms-pred-form-title">
            <Text strong>测算条件</Text>
            <Tag color="blue">{copy.label}</Tag>
          </div>
          <Text type="secondary" className="hrms-pred-form-tip">{copy.desc}</Text>
        </div>
        <Form form={form} layout="vertical">
          <div className="hrms-pred-grid">
            <div className="hrms-pred-field">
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
            </div>
            <div className="hrms-pred-field">
              <Form.Item
                label={
                  <Space size={4}>
                    行业模型
                    <HelpTip title={copy.desc} />
                  </Space>
                }
                style={{ marginBottom: 0 }}
              >
                <ServhubSelect
                  value={industry}
                  options={(Object.keys(industryCopy) as HrmsIndustry[]).map((key) => ({
                    value: key,
                    label: industryCopy[key].label,
                  }))}
                  onChange={onIndustryChange}
                />
              </Form.Item>
            </div>
            {industry === 'ecommerce' ? (
              <>
                <div className="hrms-pred-field">
                  <Form.Item
                    name="estimatedSales"
                    label="预估总销售额"
                    rules={[{ required: true, message: '请输入预估销售额' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} precision={0} prefix="¥" style={{ width: '100%' }} placeholder="请输入" />
                  </Form.Item>
                </div>
                {dimension !== 'daily' && (
                  <div className="hrms-pred-field">
                    <Form.Item name="periods" label="预测周期数" style={{ marginBottom: 0 }}>
                      <InputNumber min={1} max={24} style={{ width: '100%' }} />
                    </Form.Item>
                  </div>
                )}
                <div className="hrms-pred-field">
                  <Form.Item name="maxPerPerson" label="单人每日接待上限" style={{ marginBottom: 0 }}>
                    <InputNumber min={1} style={{ width: '100%' }} />
                  </Form.Item>
                </div>
              </>
            ) : (
              <>
                <div className="hrms-pred-field">
                  <Form.Item
                    name="estimatedVolume"
                    label={`${industryCopy[industry].volumeLabel}（${industryCopy[industry].unit}）`}
                    rules={[{ required: true, message: `请输入${industryCopy[industry].volumeLabel}` }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="请输入" />
                  </Form.Item>
                </div>
                {dimension !== 'daily' && (
                  <div className="hrms-pred-field">
                    <Form.Item name="periods" label="预测周期数" style={{ marginBottom: 0 }}>
                      <InputNumber min={1} max={24} style={{ width: '100%' }} />
                    </Form.Item>
                  </div>
                )}
                <div className="hrms-pred-field">
                  <Form.Item
                    name="avgHandleTimeSeconds"
                    label="平均处理时长 AHT"
                    rules={[{ required: true, message: '请输入 AHT' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} max={86400} suffix="秒" style={{ width: '100%' }} />
                  </Form.Item>
                </div>
                <div className="hrms-pred-field">
                  <Form.Item name="shiftEffectiveHours" label="班次有效工时" style={{ marginBottom: 0 }}>
                    <InputNumber min={0.5} max={24} step={0.5} suffix="小时" style={{ width: '100%' }} />
                  </Form.Item>
                </div>
                {industry === 'call_center' ? (
                  <>
                    <div className="hrms-pred-field">
                      <Form.Item name="operatingHours" label="每日服务时长" style={{ marginBottom: 0 }}>
                        <InputNumber min={0.5} max={24} step={0.5} suffix="小时" style={{ width: '100%' }} />
                      </Form.Item>
                    </div>
                    <div className="hrms-pred-field">
                      <Form.Item
                        name="serviceLevelTarget"
                        label={
                          <Space size={4}>
                            服务水平目标
                            <HelpTip title="Erlang C 的目标接通率，例如 80% 的来电在 20 秒内接起；目标越高所需坐席越多。" />
                          </Space>
                        }
                        rules={[{ required: true, message: '请输入服务水平目标' }]}
                        style={{ marginBottom: 0 }}
                      >
                        <InputNumber min={5} max={100} suffix="%" style={{ width: '100%' }} />
                      </Form.Item>
                    </div>
                    <div className="hrms-pred-field">
                      <Form.Item name="serviceLevelSeconds" label="应答时限" style={{ marginBottom: 0 }}>
                        <InputNumber min={1} max={600} suffix="秒" style={{ width: '100%' }} />
                      </Form.Item>
                    </div>
                    <div className="hrms-pred-field">
                      <Form.Item
                        name="peakFactor"
                        label={
                          <Space size={4}>
                            忙时系数
                            <HelpTip title="忙时小时话务量 ÷ 日均小时话务量，用于把日均话务量折算为忙时峰值。" />
                          </Space>
                        }
                        style={{ marginBottom: 0 }}
                      >
                        <InputNumber min={0.5} max={5} step={0.05} style={{ width: '100%' }} />
                      </Form.Item>
                    </div>
                  </>
                ) : (
                  <div className="hrms-pred-field">
                    <Form.Item
                      name="concurrency"
                      label={
                        <Space size={4}>
                          人均并发
                          <HelpTip title="一名客服同时处理的会话数；工单类一般填 1，在线聊天可按实际填 2~5。" />
                        </Space>
                      }
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber min={0.1} max={100} step={0.1} style={{ width: '100%' }} />
                    </Form.Item>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="hrms-pred-sliders">
            {industry === 'ecommerce' ? (
              <>
                <div className="hrms-pred-field">
                  <Form.Item
                    className="hrms-slider-field"
                    name="priceWeight"
                    label={
                      <div className="hrms-slider-label">
                        <span>客单价法 / 接待比法 权重</span>
                        <Form.Item noStyle shouldUpdate={(prev, cur) => prev.priceWeight !== cur.priceWeight}>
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
                      marks={{ 0: '0%', 50: '50%', 100: '100%' }}
                      tooltip={{
                        formatter: (v) => `客单价法 ${v}% / 接待比法 ${100 - (v ?? 0)}%`,
                      }}
                    />
                  </Form.Item>
                </div>
                <div className="hrms-pred-field">
                  <Form.Item
                    className="hrms-slider-field"
                    name="bufferRate"
                    label={
                      <div className="hrms-slider-label">
                        <span>弹性缓冲</span>
                        <Form.Item noStyle shouldUpdate={(prev, cur) => prev.bufferRate !== cur.bufferRate}>
                          {({ getFieldValue }) => (
                            <Tag color="orange">{getFieldValue('bufferRate') ?? 0}%</Tag>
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
                      marks={{ 0: '0%', 50: '50%', 100: '100%' }}
                      tooltip={{ formatter: (v) => `缓冲率 ${v}%` }}
                    />
                  </Form.Item>
                </div>
              </>
            ) : (
              <div className="hrms-pred-field">
                <Form.Item
                  className="hrms-slider-field"
                  name="bufferRate"
                  label={
                    <div className="hrms-slider-label">
                      <span>弹性缓冲 / 出勤损耗</span>
                      <Form.Item noStyle shouldUpdate={(prev, cur) => prev.bufferRate !== cur.bufferRate}>
                        {({ getFieldValue }) => (
                          <Tag color="orange">{getFieldValue('bufferRate') ?? 0}%</Tag>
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
                    marks={{ 0: '0%', 50: '50%', 100: '100%' }}
                    tooltip={{ formatter: (v) => `缓冲率 ${v}%` }}
                  />
                </Form.Item>
              </div>
            )}
          </div>

          <div className="hrms-pred-actionbar">
            <Text type="secondary" className="hrms-pred-action-tip">
              {history?.sourceCount
                ? `将基于 ${history.sourceCount} 个数据来源、${history.dayCount} 天历史数据测算`
                : '尚未配置当前行业的数据接入，配置后即可开始测算'}
            </Text>
            <Button
              type="primary"
              icon={<CalculatorOutlined />}
              loading={calculating}
              disabled={!history?.sourceCount}
              onClick={() => void onCalculate()}
            >
              开始测算
            </Button>
          </div>
        </Form>
      </div>

      {result ? (
        <>
          <div className="hrms-stat-grid">
            <Card className="hrms-stat-card">
              <Statistic
                title={
                  activeIndustry === 'ecommerce'
                    ? '预估接待量'
                    : `预估${result.workloadLabel || copy.workloadLabel}`
                }
                value={
                  activeIndustry === 'ecommerce'
                    ? result.estimatedReception
                    : result.estimatedVolume ?? result.estimatedReception
                }
                suffix={activeIndustry === 'ecommerce' ? '人次' : copy.unit}
                valueStyle={{ color: '#0085d0' }}
              />
            </Card>
            <Card className="hrms-stat-card">
              <Statistic title="基础人力" value={result.baseManpower} suffix="人" />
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
            title={`${copy.label} · 本次测算的实际计算逻辑与 95% 置信区间`}
          >
            <div className="hrms-calculation-summary">
              {renderSummaryLines()}
              <div className="hrms-calculation-line">
                <Space size={4}>
                  <Text strong>95% 置信区间</Text>
                  <HelpTip
                    title={
                      <div>
                        <div>该区间反映历史每日业务量波动对预测结果的影响，不代表业务结果必然落在区间内。</div>
                        <div style={{ marginTop: 6 }}>
                          历史数据越稳定、有效天数越多，区间通常越窄；大促、活动、渠道结构变化会使实际需求偏离历史区间。
                        </div>
                        <div style={{ marginTop: 6 }}>
                          建议部署人数已叠加弹性缓冲，排班时仍需结合班次覆盖、休息与峰值时段。
                        </div>
                      </div>
                    }
                  />
                </Space>
                <code>
                  {numberText(
                    activeIndustry === 'ecommerce'
                      ? result.estimatedReception
                      : result.estimatedVolume ?? result.estimatedReception,
                  )}{' '}
                  ± 1.96 × {numberText(confidenceStddev, 2)} × √{result.capacityDays} ={' '}
                  {numberText(result.confidence95.low)} ～ {numberText(result.confidence95.high)}
                </code>
                <Text type="secondary">
                  历史每日业务量标准差约 {numberText(confidenceStddev, 2)}；误差边界为 ±
                  {numberText(result.confidence95.margin)}。
                </Text>
              </div>
            </div>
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
                  { label: '整体计算过程', value: 'process' },
                  ...(activeIndustry === 'ecommerce'
                    ? [
                        { label: '品牌维度明细', value: 'brand' },
                        { label: '店铺维度明细', value: 'shop' },
                      ]
                    : [{ label: `${copy.groupLabel}明细`, value: 'groups' }]),
                  { label: '周期拆分', value: 'period' },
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
                      overflowX: 'auto',
                    }}
                  >
                    <Steps size="small" current={processStepsItems.length - 1} items={processStepsItems} />
                  </div>
                )}
                <Collapse
                  defaultActiveKey={result?.calculationSteps?.map((s) => s.id) ?? []}
                  items={
                    result?.calculationSteps?.map((step) => ({
                      key: step.id,
                      label: (
                        <Space>
                          <Text strong>{step.title}</Text>
                          {step.description && (
                            <Text type="secondary" style={{ fontSize: 12 }}>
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

            {detailSection === 'brand' && activeIndustry === 'ecommerce' && (
              <div>
                <div className="hrms-section-heading" style={{ padding: '0 0 12px 0' }}>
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

            {detailSection === 'shop' && activeIndustry === 'ecommerce' && (
              <div>
                {result.shops && result.shops.length > 0 ? (
                  <div>
                    <Space size={4} style={{ marginBottom: 12 }}>
                      <Text strong>按店铺 / 数据来源维度测算</Text>
                      <HelpTip title="按店铺 / 数据来源维度的测算结果，有助于了解各渠道的单独人力需求。" />
                    </Space>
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

            {detailSection === 'groups' && activeIndustry !== 'ecommerce' && (
              <div>
                {result.groups && result.groups.length > 0 ? (
                  <div>
                    <Space size={4} style={{ marginBottom: 12 }}>
                      <Text strong>按{result.groupLabel || copy.groupLabel}维度测算</Text>
                      <HelpTip title="按历史业务量占比拆分到各分组，再分别计算峰值坐席/基础人力与建议部署。" />
                    </Space>
                    <Table
                      rowKey="group"
                      columns={groupColumns}
                      dataSource={result.groups}
                      pagination={false}
                      scroll={{ x: 1150 }}
                      size="middle"
                    />
                  </div>
                ) : (
                  <Empty description="暂无分组维度数据" />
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
                        title: '历史占比',
                        dataIndex: 'sharePercent',
                        render: (value: number) => `${value}%`,
                      },
                      {
                        title:
                          activeIndustry === 'ecommerce'
                            ? '预估销售额'
                            : `预估${result.workloadLabel || copy.workloadLabel}`,
                        render: (_: unknown, row: HrmsPredictionResult['byPeriod'][number]) =>
                          activeIndustry === 'ecommerce'
                            ? `¥${numberText(row.estimatedSales)}`
                            : numberText(row.estimatedVolume ?? row.estimatedReception),
                      },
                      ...(activeIndustry === 'ecommerce'
                        ? [
                            {
                              title: '预估接待量',
                              dataIndex: 'estimatedReception',
                              render: (value: number) => numberText(value),
                            },
                          ]
                        : []),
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
                          <Tag color="green" style={{ fontSize: 14, padding: '2px 10px' }}>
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
              {(result.formulas && result.formulas.length > 0
                ? result.formulas
                : Object.entries(result.formula).map(([key, value]) => ({
                    key,
                    label:
                      key === 'pathA'
                        ? '客单价法'
                        : key === 'pathB'
                          ? '接待比法'
                          : key === 'blend'
                            ? '融合权重'
                            : '人力公式',
                    value,
                  }))
              ).map((item) => (
                <div className="hrms-formula-item" key={item.key}>
                  <Text strong>{item.label}</Text>
                  <br />
                  <Text type="secondary">{item.value}</Text>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="hrms-pred-wait">
          {loading ? (
            <div style={{ padding: 36, textAlign: 'center' }}>
              <Spin />
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="填写上方测算条件后点击「开始测算」，即可查看人力测算结果与计算过程" />
          )}
        </div>
      )}

      <div className="hrms-pred-history">
        <div className="hrms-pred-history-head">
          <div>
            <Title level={5} style={{ margin: 0 }}>
              历史数据趋势
            </Title>
            <Text type="secondary">
              {history?.dateRange.start && history?.dateRange.end
                ? `${history.dateRange.start} 至 ${history.dateRange.end}${
                    history.totals?.volume !== undefined
                      ? ` · 累计${copy.workloadLabel} ${numberText(history.totals.volume)}`
                      : ''
                  }${history.totals?.handleTimeAvg !== null && history.totals?.handleTimeAvg !== undefined
                    ? ` · 平均处理时长（原值）${history.totals.handleTimeAvg}`
                    : ''}`
                : `当前${dimensionLabels[dimension]}无有效历史数据`}
            </Text>
          </div>
        </div>
        {history?.trend.length ? (
          <div className="hrms-chart">
            <ReactECharts option={chartOption} style={{ height: '100%' }} />
          </div>
        ) : (
          <div className="hrms-pred-history-empty">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" />
          </div>
        )}
      </div>
    </div>
  );
}
