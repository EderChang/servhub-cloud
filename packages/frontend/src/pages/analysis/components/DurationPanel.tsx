import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type DurationAnalysisResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import { formatMinutes, priorityLabel, safeText } from '../utils';
import {
  resolveKpiDisplayColor,
  useKpiSettings,
  type KpiCatalogItem,
} from '../kpiCatalog';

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

  const kpiSettings = useKpiSettings('duration', refreshKey);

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

  const kpiNumericValues = useMemo<Record<string, number | null>>(() => {
    return {
      'avg-response': data?.avgResponseMins ?? null,
      'avg-processing': data?.avgProcessingMins ?? null,
      'avg-closure': data?.avgClosureMins ?? null,
      'median-response': data?.medianResponseMins ?? null,
      'median-processing': data?.medianProcessingMins ?? null,
      'median-closure': data?.medianClosureMins ?? null,
    };
  }, [data]);

  const formatKpiValue = (item: KpiCatalogItem): { value: string | number; sub?: string } => {
    switch (item.id) {
      case 'avg-response':
        return {
          value: formatMinutes(data?.avgResponseMins),
          sub: `中位数 ${formatMinutes(data?.medianResponseMins)}`,
        };
      case 'avg-processing':
        return {
          value: formatMinutes(data?.avgProcessingMins),
          sub: `中位数 ${formatMinutes(data?.medianProcessingMins)}`,
        };
      case 'avg-closure':
        return {
          value: formatMinutes(data?.avgClosureMins),
          sub: `中位数 ${formatMinutes(data?.medianClosureMins)}`,
        };
      case 'median-response':
        return {
          value: formatMinutes(data?.medianResponseMins),
          sub: `均值 ${formatMinutes(data?.avgResponseMins)}`,
        };
      case 'median-processing':
        return {
          value: formatMinutes(data?.medianProcessingMins),
          sub: `均值 ${formatMinutes(data?.avgProcessingMins)}`,
        };
      case 'median-closure':
        return {
          value: formatMinutes(data?.medianClosureMins),
          sub: `均值 ${formatMinutes(data?.avgClosureMins)}`,
        };
      default:
        return { value: '-' };
    }
  };

  const displayKpis = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      value: string | number;
      sub?: string;
      color: string;
    }> = [];
    kpiSettings.kpiOrder.forEach((id) => {
      if (!kpiSettings.selectedKpis.includes(id)) return;
      const item = kpiSettings.catalogMap[id];
      if (!item) return;
      const numeric = kpiNumericValues[id];
      const threshold = kpiSettings.thresholds[id];
      const color = resolveKpiDisplayColor(
        numeric,
        threshold,
        item.direction,
        item.defaultColor,
      );
      const { value, sub } = formatKpiValue(item);
      list.push({ id, title: item.title, value, sub, color });
    });
    return list;
  }, [kpiSettings, kpiNumericValues, data]);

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

  const columns = [
    {
      title: '优先级',
      dataIndex: 'priority',
      render: (v: string, row: DurationAnalysisResult['byPriority'][number]) =>
        safeText(row.priorityLabel ?? priorityLabel(v)),
    },
    {
      title: '平均响应时长',
      dataIndex: 'avgResponseMins',
      render: (v: number) => safeText(formatMinutes(v)),
    },
    {
      title: '平均处理时长',
      dataIndex: 'avgProcessingMins',
      render: (v: number) => safeText(formatMinutes(v)),
    },
    {
      title: '平均闭环时长',
      dataIndex: 'avgClosureMins',
      render: (v: number) => safeText(formatMinutes(v)),
    },
  ];

  return (
    <div style={{ paddingTop: 12 }}>
      {/* KPI 卡片：两行布局（标题在上、数值+副标题在下），避免内容截断 */}
      <Row gutter={[12, 12]}>
        {displayKpis.map((kpi) => (
          <Col xs={12} sm={8} md={6} key={kpi.id}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                minHeight: 72,
                padding: '10px 14px',
                background: 'var(--servhub-card, #fff)',
                border: '1px solid var(--servhub-border, #ebebeb)',
                borderRadius: 8,
                borderLeft: `4px solid ${kpi.color}`,
                minWidth: 0,
              }}
            >
              <div
                style={{
                  fontSize: 13,
                  color: 'var(--servhub-muted-foreground, #7f8d9f)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  lineHeight: '20px',
                }}
                title={kpi.title}
              >
                {kpi.title}
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <div
                  style={{
                    fontSize: 24,
                    fontWeight: 700,
                    lineHeight: '32px',
                    color: 'var(--servhub-foreground, rgba(0,0,0,0.88))',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    flex: '0 1 auto',
                    minWidth: 0,
                  }}
                  title={kpi.value == null ? '' : String(kpi.value)}
                >
                  {kpi.value == null ? '-' : typeof kpi.value === 'object' ? JSON.stringify(kpi.value) : kpi.value}
                </div>
                {kpi.sub && (
                  <div
                    style={{
                      fontSize: 12,
                      lineHeight: '18px',
                      color: 'var(--servhub-muted-foreground, #949494)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      flex: '1 1 auto',
                      minWidth: 0,
                      textAlign: 'right',
                    }}
                    title={typeof kpi.sub === 'object' ? JSON.stringify(kpi.sub) : String(kpi.sub)}
                  >
                    {typeof kpi.sub === 'object' ? JSON.stringify(kpi.sub) : kpi.sub}
                  </div>
                )}
              </div>
            </div>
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
