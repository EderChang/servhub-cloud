import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Segmented, Spin } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type TimeSeriesResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import ErrorBoundary from '../../../components/ErrorBoundary';

interface TimeSeriesPanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

type Granularity = 'hourly' | 'daily' | 'weekly' | 'monthly';

const GRANULARITY_OPTIONS = [
  { label: '小时', value: 'hourly' as Granularity },
  { label: '日', value: 'daily' as Granularity },
  { label: '周', value: 'weekly' as Granularity },
  { label: '月', value: 'monthly' as Granularity },
];

export default function TimeSeriesPanel({ queryParams, refreshKey }: TimeSeriesPanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';
  const [granularity, setGranularity] = useState<Granularity>('daily');
  const [data, setData] = useState<TimeSeriesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    analysisApi
      .getTimeSeries({ ...queryParams, granularity })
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
  }, [queryParams, granularity, refreshKey]);

  const seriesOption = useMemo(() => {
    const rows = data?.series ?? [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['新增', '解决', '积压'], top: 0 },
      grid: { left: 48, right: 48, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: rows.map((r) => r.timestamp),
      },
      yAxis: [
        { type: 'value', name: '工单数' },
        { type: 'value', name: '响应时长(分)' },
      ],
      series: [
        {
          name: '新增',
          type: 'line',
          smooth: true,
          showSymbol: false,
          areaStyle: { opacity: 0.08 },
          data: rows.map((r) => r.created),
        },
        {
          name: '解决',
          type: 'line',
          smooth: true,
          showSymbol: false,
          areaStyle: { opacity: 0.08 },
          data: rows.map((r) => r.resolved),
        },
        {
          name: '积压',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: rows.map((r) => r.backlog),
        },
      ],
    };
  }, [data]);

  const peakOption = useMemo(() => {
    const rows = data?.peakHours ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 48, right: 16, top: 16, bottom: 32 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => `${r.hour}:00`),
        axisLabel: { fontSize: 11 },
      },
      yAxis: { type: 'value', name: '工单数' },
      series: [
        {
          type: 'bar',
          itemStyle: { color: '#faad14', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 24,
          data: rows.map((r) => r.count),
        },
      ],
    };
  }, [data]);

  const congestionOption = useMemo(() => {
    // 踢出 2026-08-03 以及 08-03 结尾的异常测试数据
    const rows = (data?.congestionTrend ?? []).filter((r) => {
      const d = String(r.date ?? '');
      return !d.includes('08-03') && !d.endsWith('/08/03') && !d.includes('20260803');
    });
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['进入', '吞吐'], top: 0 },
      grid: { left: 48, right: 48, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.date),
        axisLabel: { fontSize: 11 },
      },
      yAxis: [
        { type: 'value', name: '工单数' },
        { type: 'value', name: '进出比', axisLabel: { formatter: (v: number) => v.toFixed(1) } },
      ],
      series: [
        {
          name: '进入',
          type: 'bar',
          itemStyle: { color: '#1677ff', borderRadius: [4, 4, 0, 0] },
          data: rows.map((r) => r.incoming),
        },
        {
          name: '吞吐',
          type: 'bar',
          itemStyle: { color: '#52c41a', borderRadius: [4, 4, 0, 0] },
          data: rows.map((r) => r.throughput),
        },
        {
          name: '进出比',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          showSymbol: false,
          lineStyle: { type: 'dashed', color: '#f5222d' },
          itemStyle: { color: '#f5222d' },
          data: rows.map((r) => r.ratio),
        },
      ],
    };
  }, [data]);

  const seriesSafe = Array.isArray(data?.series) ? data.series : [];

  return (
    <ErrorBoundary>
      <div style={{ paddingTop: 12 }}>
        <Row justify="space-between" align="middle" style={{ marginBottom: 12 }}>
          <Segmented options={GRANULARITY_OPTIONS} value={granularity} onChange={(v) => setGranularity(v as Granularity)} />
        </Row>

        {loading ? (
          <div style={{ padding: 48, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : error ? (
          <Alert type="error" message={error} showIcon />
        ) : !data || seriesSafe.length === 0 ? (
          <Empty description="暂无数据" style={{ padding: 48 }} />
        ) : (
          <>
            <Card title="时序趋势" size="small" styles={{ body: { padding: 8 } }}>
              <ReactECharts
                option={seriesOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: 320 }}
              />
            </Card>

            <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
              <Col xs={24} lg={12}>
                <Card title="高峰时段" size="small" styles={{ body: { padding: 8 } }}>
                  <ReactECharts
                    option={peakOption}
                    theme={chartTheme}
                    notMerge
                    lazyUpdate
                    style={{ width: '100%', height: 280 }}
                  />
                </Card>
              </Col>
              <Col xs={24} lg={12}>
                <Card title="拥堵趋势" size="small" styles={{ body: { padding: 8 } }}>
                  <ReactECharts
                    option={congestionOption}
                    theme={chartTheme}
                    notMerge
                    lazyUpdate
                    style={{ width: '100%', height: 280 }}
                  />
                </Card>
              </Col>
            </Row>
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
