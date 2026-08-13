import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type DurationAnalysisResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import { formatMinutes, priorityLabel } from '../utils';

interface DurationPanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

export default function DurationPanel({ queryParams, refreshKey }: DurationPanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';
  const [data, setData] = useState<DurationAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    analysisApi
      .getDuration(queryParams)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : '加载失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queryParams, refreshKey]);

  const distributionOption = useMemo(() => {
    const rows = data?.distribution ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { data: ['响应时长', '解决时长'], top: 0 },
      grid: { left: 48, right: 16, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.range),
        axisLabel: { fontSize: 11 },
      },
      yAxis: { type: 'value', name: '工单数' },
      series: [
        {
          name: '响应时长',
          type: 'bar',
          itemStyle: { color: '#1677ff', borderRadius: [4, 4, 0, 0] },
          data: rows.map((r) => r.responseCount),
        },
        {
          name: '解决时长',
          type: 'bar',
          itemStyle: { color: '#faad14', borderRadius: [4, 4, 0, 0] },
          data: rows.map((r) => r.resolveCount),
        },
      ],
    };
  }, [data]);

  if (loading) {
    return (
      <div style={{ padding: 48, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }
  if (error) {
    return <Alert type="error" message={error} showIcon style={{ margin: 16 }} />;
  }
  if (!data) {
    return <Empty description="暂无数据" style={{ padding: 48 }} />;
  }

  const kpiCards = [
    {
      title: '平均响应时长',
      value: formatMinutes(data.avgResponseMins),
      sub: `中位数 ${formatMinutes(data.medianResponseMins)}`,
      color: '#1677ff',
    },
    {
      title: '平均处理时长',
      value: formatMinutes(data.avgProcessingMins),
      sub: `中位数 ${formatMinutes(data.medianProcessingMins)}`,
      color: '#13c2c2',
    },
    {
      title: '平均闭环时长',
      value: formatMinutes(data.avgClosureMins),
      sub: `中位数 ${formatMinutes(data.medianClosureMins)}`,
      color: '#722ed1',
    },
  ];

  const columns = [
    {
      title: '优先级',
      dataIndex: 'priority',
      render: (v: string, row: DurationAnalysisResult['byPriority'][number]) =>
        row.priorityLabel ?? priorityLabel(v),
    },
    { title: '平均响应时长', dataIndex: 'avgResponseMins', render: (v: number) => formatMinutes(v) },
    { title: '平均处理时长', dataIndex: 'avgProcessingMins', render: (v: number) => formatMinutes(v) },
    { title: '平均闭环时长', dataIndex: 'avgClosureMins', render: (v: number) => formatMinutes(v) },
  ];

  return (
    <div style={{ paddingTop: 12 }}>
      <Row gutter={[12, 12]}>
        {kpiCards.map((kpi) => (
          <Col xs={24} md={8} key={kpi.title}>
            <Card size="small" style={{ borderTop: `3px solid ${kpi.color}` }}>
              <div style={{ color: 'var(--ant-color-text-secondary)', fontSize: 13 }}>
                {kpi.title}
              </div>
              <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{kpi.value}</div>
              <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)', marginTop: 4 }}>
                {kpi.sub}
              </div>
            </Card>
          </Col>
        ))}
      </Row>

      <Card title="时长分布" size="small" style={{ marginTop: 12 }} styles={{ body: { padding: 8 } }}>
        <ReactECharts
          option={distributionOption}
          theme={chartTheme}
          notMerge
          lazyUpdate
          style={{ width: '100%', height: 320 }}
        />
      </Card>

      <Card title="按优先级时长对比" size="small" style={{ marginTop: 12 }}>
        <Table
          rowKey="priority"
          size="small"
          columns={columns}
          dataSource={data.byPriority}
          pagination={false}
        />
      </Card>
    </div>
  );
}
