import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert,
  Button,
  Card,
  Empty,
  Space,
  Spin,
  Table,
  Typography,
  message,
  type TableColumnsType, } from 'antd';
import {
  ArrowLeftOutlined,
  ClearOutlined,
  DownloadOutlined,
  SelectOutlined,
} from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import {
  costComparisonApi,
  type CostComparisonCompareResult,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import ServhubSelect from '../../components/ServhubSelect';

const { Title, Paragraph, Text } = Typography;

type CompareRow = CostComparisonCompareResult['rows'][number] & { key: string };

function displayValue(metric: string, value: number | string | null) {
  if (value === null || value === undefined) return <Text type="secondary">—</Text>;
  if (typeof value === 'string') return value;
  if (metric === '客服总人数') return value.toLocaleString('zh-CN');
  return `¥ ${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function CostComparisonTrend() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hasPermission, hasRole } = useAuthStore();
  const [months, setMonths] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [data, setData] = useState<CostComparisonCompareResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [comparing, setComparing] = useState(false);
  const canExport = hasRole('admin') || hasPermission('CostComparison', 'export');

  useEffect(() => {
    let active = true;
    costComparisonApi.listAvailableMonths()
      .then((items) => {
        if (!active) return;
        setMonths(items);
        const requested = (searchParams.get('months') || '').split(',').filter((item) => items.includes(item));
        setSelected(requested.length > 0 ? requested : items.slice(0, 2));
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setSearchParams(selected.length ? { months: selected.join(',') } : {}, { replace: true });
    if (selected.length < 2) {
      setData(null);
      return;
    }
    setComparing(true);
    costComparisonApi.compare(selected)
      .then(setData)
      .finally(() => setComparing(false));
  }, [selected, setSearchParams]);

  const columns = useMemo<TableColumnsType<CompareRow>>(() => [
    {
      title: '对比指标',
      dataIndex: 'metric',
      key: 'metric',
      fixed: 'left',
      width: 190,
      render: (value) => <Text strong>{value}</Text>,
    },
    ...selected.map((month, index) => ({
      title: month,
      key: month,
      width: 210,
      render: (_: unknown, row: CompareRow) => displayValue(row.metric, row.values[index]),
    })),
  ], [selected]);

  const chartOption = useMemo(() => ({
    color: ['#1677ff', '#4096ff', '#ea580c'],
    tooltip: { trigger: 'axis' },
    legend: { data: ['自营团队年总', '外包团队年总', '人均差异率'], top: 0 },
    grid: { left: 72, right: 72, top: 48, bottom: 40 },
    xAxis: { type: 'category', data: data?.months ?? [] },
    yAxis: [
      { type: 'value', name: '年度成本（元）', axisLabel: { formatter: (value: number) => value.toLocaleString('zh-CN') } },
      { type: 'value', name: '差异率', axisLabel: { formatter: (value: number) => `${value}%` } },
    ],
    series: [
      { name: '自营团队年总', type: 'line', smooth: true, symbolSize: 8, data: data?.trends.selfAnnualTotal ?? [] },
      { name: '外包团队年总', type: 'line', smooth: true, symbolSize: 8, data: data?.trends.outsourceAnnualTotal ?? [] },
      { name: '人均差异率', type: 'line', yAxisIndex: 1, smooth: true, symbolSize: 8, data: data?.trends.diffRate.map((value) => value === null ? null : Number((value * 100).toFixed(2))) ?? [] },
    ],
  }), [data]);

  const exportCompare = async () => {
    if (selected.length < 2) return;
    const blob = await costComparisonApi.exportCompare(selected);
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `客服成本月份对比_${selected.join('_')}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    message.success('月份对比 Excel 已导出');
  };

  if (loading) {
    return <div style={{ minHeight: 420, display: 'grid', placeItems: 'center' }}><Spin size="large" tip="加载归档月份..."><span /></Spin></div>;
  }

  return (
    <div style={{ padding: '4px 2px 24px' }}>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <Title level={3} style={{ margin: 0 }}>月份成本对比</Title>
            <Paragraph type="secondary" style={{ margin: '6px 0 0' }}>每个月份取最近保存的一条测算记录进行横向比较。</Paragraph>
          </div>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/cost-comparison')}>返回成本测算中心</Button>
        </div>

        <Card>
          <Space wrap style={{ width: '100%' }}>
            <ServhubSelect
              mode="multiple"
              value={selected}
              onChange={setSelected}
              options={months.map((month) => ({ value: month, label: month }))}
              placeholder="请选择至少两个月份"
              maxTagCount="responsive"
              style={{ minWidth: 'min(360px, 100%)', flex: 1 }}
            />
            <Button icon={<SelectOutlined />} onClick={() => setSelected(months)}>全选</Button>
            <Button icon={<ClearOutlined />} onClick={() => setSelected([])}>清空</Button>
            {canExport && <Button type="primary" icon={<DownloadOutlined />} disabled={selected.length < 2} onClick={() => void exportCompare()}>导出对比 Excel</Button>}
          </Space>
        </Card>

        {months.length === 0 ? (
          <Card><Empty description="暂无已保存的月份测算，请先在成本测算中心保存记录" /></Card>
        ) : selected.length < 2 ? (
          <Alert type="info" showIcon message="请选择至少两个月份后进行对比" />
        ) : (
          <Spin spinning={comparing}>
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              {data && data.missingMonths.length > 0 && (
                <Alert type="warning" showIcon message={`以下月份暂无数据：${data.missingMonths.join('、')}`} />
              )}
              <Card title="对比明细">
                <Table<CompareRow>
                  rowKey="key"
                  pagination={false}
                  columns={columns}
                  dataSource={(data?.rows ?? []).map((row) => ({ ...row, key: row.metric }))}
                  scroll={{ x: 190 + selected.length * 210 }}
                />
              </Card>
              <Card title="年度成本与差异率趋势">
                {data ? <ReactECharts option={chartOption} style={{ height: 420 }} /> : <Empty />}
              </Card>
            </Space>
          </Spin>
        )}
      </Space>
    </div>
  );
}
