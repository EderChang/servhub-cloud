import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin } from 'antd';
import ReactECharts from 'echarts-for-react';
import {
  analysisApi,
  type AnalysisQueryParams,
  type DurationAnalysisResult,
  type SliceAnalysisResult,
  type SlaAnalysisResult,
  type TimeSeriesResult,
} from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import {
  formatMinutes,
  percent,
  priorityLabel,
  typeLabel,
} from '../utils';

interface OverviewPanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

interface KpiItem {
  title: string;
  value: string | number;
  sub?: string;
  color: string;
}

const PRIORITY_COLORS: Record<string, string> = {
  low: '#8c8c8c',
  medium: '#1677ff',
  high: '#faad14',
  urgent: '#f5222d',
};
const TYPE_COLORS = ['#1677ff', '#52c41a', '#faad14', '#722ed1', '#13c2c2', '#eb2f96'];
const STATUS_COLORS = ['#1677ff', '#52c41a', '#faad14', '#8c8c8c', '#f5222d', '#722ed1'];

export default function OverviewPanel({ queryParams, refreshKey }: OverviewPanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';

  const [sla, setSla] = useState<SlaAnalysisResult | null>(null);
  const [duration, setDuration] = useState<DurationAnalysisResult | null>(null);
  const [timeSeries, setTimeSeries] = useState<TimeSeriesResult | null>(null);
  const [statusSlice, setStatusSlice] = useState<SliceAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const sliceParams: Record<string, string> = {
      ...(queryParams as Record<string, string>),
      groupBy: 'status',
      metricField: 'count',
      metricCalcType: 'count',
    };
    Promise.allSettled([
      analysisApi.getSla(queryParams),
      analysisApi.getDuration(queryParams),
      analysisApi.getTimeSeries({ ...queryParams, granularity: 'daily' }),
      analysisApi.getSlice(sliceParams),
    ])
      .then((results) => {
        if (!active) return;
        const [slaRes, durRes, tsRes, sliceRes] = results;
        if (slaRes.status === 'fulfilled') setSla(slaRes.value);
        if (durRes.status === 'fulfilled') setDuration(durRes.value);
        if (tsRes.status === 'fulfilled') setTimeSeries(tsRes.value);
        if (sliceRes.status === 'fulfilled') setStatusSlice(sliceRes.value);
        const firstError = results.find((r) => r.status === 'rejected');
        if (firstError && firstError.status === 'rejected') {
          const reason = firstError.reason;
          setError(reason instanceof Error ? reason.message : '加载失败');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queryParams, refreshKey]);

  // ====== KPI 卡片 ======
  const backlog = timeSeries?.series?.[timeSeries.series.length - 1]?.backlog ?? 0;
  const totalCreated = timeSeries?.series?.reduce((s, r) => s + r.created, 0) ?? 0;
  const totalResolved = timeSeries?.series?.reduce((s, r) => s + r.resolved, 0) ?? 0;
  const resolveRate = totalCreated > 0 ? (totalResolved / totalCreated) * 100 : 0;

  const kpis: KpiItem[] = [
    {
      title: 'SLA 达标率',
      value: percent(sla?.complianceRate ?? 0),
      sub: `达标 ${sla?.compliant ?? 0} / 超时 ${sla?.overdue ?? 0} / 总计 ${sla?.total ?? 0}`,
      color: '#52c41a',
    },
    {
      title: '平均响应时长',
      value: formatMinutes(duration?.avgResponseMins),
      sub: `中位数 ${formatMinutes(duration?.medianResponseMins)}`,
      color: '#1677ff',
    },
    {
      title: '平均闭环时长',
      value: formatMinutes(duration?.avgClosureMins),
      sub: `中位数 ${formatMinutes(duration?.medianClosureMins)}`,
      color: '#722ed1',
    },
    {
      title: '当前积压量',
      value: backlog,
      sub: `新增 ${totalCreated} / 解决 ${totalResolved} · 解决率 ${percent(resolveRate)}`,
      color: '#faad14',
    },
  ];

  // ====== 趋势图 ======
  const trendOption = useMemo(() => {
    const rows = timeSeries?.series ?? [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['新增', '解决', '积压'], top: 0 },
      grid: { left: 48, right: 48, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: rows.map((r) => r.timestamp),
        axisLabel: { fontSize: 11 },
      },
      yAxis: { type: 'value', name: '工单数' },
      series: [
        {
          name: '新增',
          type: 'line',
          smooth: true,
          showSymbol: false,
          areaStyle: { opacity: 0.08 },
          itemStyle: { color: '#1677ff' },
          data: rows.map((r) => r.created),
        },
        {
          name: '解决',
          type: 'line',
          smooth: true,
          showSymbol: false,
          areaStyle: { opacity: 0.08 },
          itemStyle: { color: '#52c41a' },
          data: rows.map((r) => r.resolved),
        },
        {
          name: '积压',
          type: 'line',
          smooth: true,
          showSymbol: false,
          itemStyle: { color: '#faad14' },
          data: rows.map((r) => r.backlog),
        },
      ],
    };
  }, [timeSeries]);

  // ====== 优先级分布饼图 ======
  const priorityOption = useMemo(() => {
    const groups = sla?.byPriority ?? [];
    const data = groups.map((g) => ({
      name: g.priorityLabel ?? priorityLabel(g.priority),
      value: g.total,
      itemStyle: { color: PRIORITY_COLORS[g.priority] },
    }));
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, type: 'scroll' },
      series: [
        {
          type: 'pie',
          radius: ['38%', '62%'],
          center: ['50%', '42%'],
          avoidLabelOverlap: true,
          label: { show: true, formatter: '{b}\n{d}%', fontSize: 11 },
          labelLine: { length: 8, length2: 8 },
          data,
        },
      ],
    };
  }, [sla]);

  // ====== 工单类型分布饼图 ======
  const typeOption = useMemo(() => {
    const groups = sla?.byType ?? [];
    const data = groups.map((g, i) => ({
      name: g.typeLabel ?? typeLabel(g.type),
      value: g.total,
      itemStyle: { color: TYPE_COLORS[i % TYPE_COLORS.length] },
    }));
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, type: 'scroll' },
      series: [
        {
          type: 'pie',
          radius: ['38%', '62%'],
          center: ['50%', '42%'],
          avoidLabelOverlap: true,
          label: { show: true, formatter: '{b}\n{d}%', fontSize: 11 },
          labelLine: { length: 8, length2: 8 },
          data,
        },
      ],
    };
  }, [sla]);

  // ====== 状态分布饼图 ======
  const statusOption = useMemo(() => {
    const groups = statusSlice?.groups ?? [];
    const data = groups.map((g, i) => ({
      name: g.label,
      value: g.count,
      itemStyle: { color: STATUS_COLORS[i % STATUS_COLORS.length] },
    }));
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, type: 'scroll' },
      series: [
        {
          type: 'pie',
          radius: ['38%', '62%'],
          center: ['50%', '42%'],
          avoidLabelOverlap: true,
          label: { show: true, formatter: '{b}\n{d}%', fontSize: 11 },
          labelLine: { length: 8, length2: 8 },
          data,
        },
      ],
    };
  }, [statusSlice]);

  // ====== 时长分布柱状图 ======
  const durationDistOption = useMemo(() => {
    const rows = duration?.distribution ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { data: ['响应工单数', '解决工单数'], top: 0 },
      grid: { left: 48, right: 16, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.range),
        axisLabel: { fontSize: 11 },
      },
      yAxis: { type: 'value', name: '工单数' },
      series: [
        {
          name: '响应工单数',
          type: 'bar',
          itemStyle: { color: '#1677ff', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 32,
          data: rows.map((r) => r.responseCount),
        },
        {
          name: '解决工单数',
          type: 'bar',
          itemStyle: { color: '#52c41a', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 32,
          data: rows.map((r) => r.resolveCount),
        },
      ],
    };
  }, [duration]);

  // ====== SLA 各优先级达标率 ======
  const slaByPriorityOption = useMemo(() => {
    const groups = sla?.byPriority ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: Array<{ name: string; value: number; seriesName: string }>) => {
          const p = params[0];
          if (!p) return '';
          const g = groups.find((x) => priorityLabel(x.priority) === p.name);
          if (!g) return `${p.name}: ${p.value}%`;
          return `${p.name}<br/>达标率: ${p.value}%<br/>达标: ${g.compliant} / 总计: ${g.total}`;
        },
      },
      grid: { left: 48, right: 16, top: 16, bottom: 32 },
      xAxis: {
        type: 'category',
        data: groups.map((g) => g.priorityLabel ?? priorityLabel(g.priority)),
        axisLabel: { fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        name: '达标率(%)',
        max: 100,
        axisLabel: { formatter: '{value}%' },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 48,
          data: groups.map((g) => ({
            value: Number((g.rate ?? 0).toFixed(1)),
            itemStyle: { color: PRIORITY_COLORS[g.priority] ?? '#1677ff', borderRadius: [4, 4, 0, 0] },
          })),
          label: { show: true, position: 'top', formatter: '{c}%', fontSize: 11 },
        },
      ],
    };
  }, [sla]);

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
  if (!sla && !duration && !timeSeries) {
    return <Empty description="暂无数据" style={{ padding: 48 }} />;
  }

  const chartHeight = 260;
  const hasTrend = (timeSeries?.series?.length ?? 0) > 0;
  const hasPriority = (sla?.byPriority?.length ?? 0) > 0;
  const hasType = (sla?.byType?.length ?? 0) > 0;
  const hasStatus = (statusSlice?.groups?.length ?? 0) > 0;
  const hasDurationDist = (duration?.distribution?.length ?? 0) > 0;

  return (
    <div style={{ paddingTop: 12 }}>
      {/* KPI 卡片 */}
      <Row gutter={[12, 12]}>
        {kpis.map((kpi) => (
          <Col xs={12} md={6} key={kpi.title}>
            <Card size="small" style={{ borderTop: `3px solid ${kpi.color}` }}>
              <div style={{ color: 'var(--ant-color-text-secondary)', fontSize: 13 }}>{kpi.title}</div>
              <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{kpi.value}</div>
              {kpi.sub && (
                <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)', marginTop: 4 }}>
                  {kpi.sub}
                </div>
              )}
            </Card>
          </Col>
        ))}
      </Row>

      {/* 工单趋势图 */}
      <Card title="工单趋势" size="small" styles={{ body: { padding: 8 } }} style={{ marginTop: 12 }}>
        {hasTrend ? (
          <ReactECharts
            option={trendOption}
            theme={chartTheme}
            notMerge
            lazyUpdate
            style={{ width: '100%', height: 300 }}
          />
        ) : (
          <Empty description="暂无时序数据" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 32 }} />
        )}
      </Card>

      {/* 分布图: 优先级 / 类型 / 状态 */}
      <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
        <Col xs={24} lg={8}>
          <Card title="优先级分布" size="small" styles={{ body: { padding: 8 } }}>
            {hasPriority ? (
              <ReactECharts
                option={priorityOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: chartHeight }}
              />
            ) : (
              <Empty description="暂无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 32 }} />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="工单类型分布" size="small" styles={{ body: { padding: 8 } }}>
            {hasType ? (
              <ReactECharts
                option={typeOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: chartHeight }}
              />
            ) : (
              <Empty description="暂无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 32 }} />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="状态分布" size="small" styles={{ body: { padding: 8 } }}>
            {hasStatus ? (
              <ReactECharts
                option={statusOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: chartHeight }}
              />
            ) : (
              <Empty description="暂无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 32 }} />
            )}
          </Card>
        </Col>
      </Row>

      {/* 时长分布 + SLA 各优先级达标率 */}
      <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
        <Col xs={24} lg={12}>
          <Card title="处理时长分布" size="small" styles={{ body: { padding: 8 } }}>
            {hasDurationDist ? (
              <ReactECharts
                option={durationDistOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: chartHeight }}
              />
            ) : (
              <Empty description="暂无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 32 }} />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="各优先级 SLA 达标率" size="small" styles={{ body: { padding: 8 } }}>
            {hasPriority ? (
              <ReactECharts
                option={slaByPriorityOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: chartHeight }}
              />
            ) : (
              <Empty description="暂无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 32 }} />
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
