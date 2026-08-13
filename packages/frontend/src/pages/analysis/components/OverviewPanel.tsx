import { useEffect, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin } from 'antd';
import {
  analysisApi,
  type AnalysisQueryParams,
  type DurationAnalysisResult,
  type SlaAnalysisResult,
  type TimeSeriesResult,
} from '../../../api/analysis';
import { formatMinutes, percent } from '../utils';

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

export default function OverviewPanel({ queryParams, refreshKey }: OverviewPanelProps) {
  const [sla, setSla] = useState<SlaAnalysisResult | null>(null);
  const [duration, setDuration] = useState<DurationAnalysisResult | null>(null);
  const [timeSeries, setTimeSeries] = useState<TimeSeriesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.allSettled([
      analysisApi.getSla(queryParams),
      analysisApi.getDuration(queryParams),
      analysisApi.getTimeSeries({ ...queryParams, granularity: 'daily' }),
    ])
      .then((results) => {
        if (!active) return;
        const [slaRes, durRes, tsRes] = results;
        if (slaRes.status === 'fulfilled') setSla(slaRes.value);
        if (durRes.status === 'fulfilled') setDuration(durRes.value);
        if (tsRes.status === 'fulfilled') setTimeSeries(tsRes.value);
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

  const backlog = timeSeries?.series?.[timeSeries.series.length - 1]?.backlog ?? 0;
  const kpis: KpiItem[] = [
    {
      title: '达标率',
      value: percent(sla?.complianceRate ?? 0),
      sub: `达标 ${sla?.compliant ?? 0} / 总计 ${sla?.total ?? 0}`,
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
      sub: `新增 ${timeSeries?.series?.reduce((s, r) => s + r.created, 0) ?? 0} / 解决 ${
        timeSeries?.series?.reduce((s, r) => s + r.resolved, 0) ?? 0
      }`,
      color: '#faad14',
    },
  ];

  // 缩略图仅展示文本摘要，避免重复堆叠大型图表
  const slaSummary = sla
    ? [
        { label: '总工单数', value: sla.total },
        { label: '达标', value: sla.compliant },
        { label: '超时', value: sla.overdue },
        {
          label: '平均响应',
          value: formatMinutes(sla.avgResponseMins),
        },
        {
          label: '平均解决',
          value: formatMinutes(sla.avgResolveMins),
        },
      ]
    : [];

  const peakHour =
    timeSeries && timeSeries.peakHours.length > 0
      ? timeSeries.peakHours.slice().sort((a, b) => b.count - a.count)[0]
      : undefined;
  const tsSummary = timeSeries
    ? [
        { label: '记录数', value: timeSeries.series.length },
        {
          label: '峰值小时',
          value: peakHour ? `${String(peakHour.hour).padStart(2, '0')}:00` : '-',
        },
        { label: '峰值工单数', value: peakHour?.count ?? 0 },
        {
          label: '拥堵天数',
          value: timeSeries.congestionTrend.filter((r) => r.ratio > 1).length,
        },
      ]
    : [];

  return (
    <div style={{ paddingTop: 12 }}>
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

      <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
        <Col xs={24} lg={12}>
          <Card title="SLA 趋势摘要" size="small">
            {slaSummary.length === 0 ? (
              <Empty description="暂无 SLA 数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Row gutter={[8, 8]}>
                {slaSummary.map((item) => (
                  <Col span={8} key={item.label}>
                    <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                      {item.label}
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 600 }}>{item.value}</div>
                  </Col>
                ))}
              </Row>
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="时序负载摘要" size="small">
            {tsSummary.length === 0 ? (
              <Empty description="暂无时序数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Row gutter={[8, 8]}>
                {tsSummary.map((item) => (
                  <Col span={8} key={item.label}>
                    <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                      {item.label}
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 600 }}>{item.value}</div>
                  </Col>
                ))}
              </Row>
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
