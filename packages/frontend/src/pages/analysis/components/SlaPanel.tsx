import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table, Tag } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type SlaAnalysisResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import { formatMinutes, percent, priorityLabel, statusLabel, typeLabel } from '../utils';
import {
  resolveKpiDisplayColor,
  useKpiSettings,
  type KpiCatalogItem,
} from '../kpiCatalog';

interface SlaPanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

const PRIORITY_COLORS: Record<string, string> = {
  low: '#52c41a',
  medium: '#1677ff',
  high: '#faad14',
  urgent: '#f5222d',
};

export default function SlaPanel({ queryParams, refreshKey }: SlaPanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';
  const [data, setData] = useState<SlaAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kpiSettings = useKpiSettings('sla', refreshKey);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    analysisApi
      .getSla(queryParams)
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
      total: data?.total ?? null,
      compliant: data?.compliant ?? null,
      overdue: data?.overdue ?? null,
      'compliance-rate': data?.complianceRate ?? null,
      'avg-response-mins': data?.avgResponseMins ?? null,
      'avg-resolve-mins': data?.avgResolveMins ?? null,
    };
  }, [data]);

  const formatKpiValue = (item: KpiCatalogItem): { value: string | number; sub?: string } => {
    switch (item.id) {
      case 'total':
        return { value: data?.total ?? 0, sub: 'SLA 覆盖工单总数' };
      case 'compliant':
        return { value: data?.compliant ?? 0, sub: '全阶段均达标的工单' };
      case 'overdue':
        return { value: data?.overdue ?? 0, sub: '任一阶段超时的工单' };
      case 'compliance-rate':
        return {
          value: percent(data?.complianceRate ?? 0),
          sub: `达标 ${data?.compliant ?? 0} / 总计 ${data?.total ?? 0}`,
        };
      case 'avg-response-mins':
        return {
          value: formatMinutes(data?.avgResponseMins),
          sub: 'SLA 响应阶段平均时长',
        };
      case 'avg-resolve-mins':
        return {
          value: formatMinutes(data?.avgResolveMins),
          sub: 'SLA 解决阶段平均时长',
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

  const priorityBarOption = useMemo(() => {
    const rows = data?.byPriority ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { data: ['达标', '超时'], top: 0 },
      grid: { left: 48, right: 16, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.priorityLabel ?? priorityLabel(r.priority)),
        axisLabel: { fontSize: 11 },
      },
      yAxis: { type: 'value', name: '工单数' },
      series: [
        {
          name: '达标',
          type: 'bar',
          stack: 'total',
          itemStyle: { color: '#52c41a' },
          data: rows.map((r) => r.compliant),
        },
        {
          name: '超时',
          type: 'bar',
          stack: 'total',
          itemStyle: { color: '#f5222d' },
          data: rows.map((r) => r.total - r.compliant),
        },
        {
          name: '达标率',
          type: 'line',
          yAxisIndex: 0,
          symbolSize: 8,
          lineStyle: { type: 'dashed', color: '#722ed1' },
          itemStyle: { color: '#722ed1' },
          data: rows.map((r) => r.rate),
        },
      ],
    };
  }, [data]);

  const typePieOption = useMemo(() => {
    const rows = data?.byType ?? [];
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, type: 'scroll' },
      series: [
        {
          type: 'pie',
          radius: ['40%', '70%'],
          itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
          label: { show: false },
          emphasis: { label: { show: true, fontWeight: 'bold' } },
          data: rows.map((r) => ({ name: r.typeLabel ?? typeLabel(r.type), value: r.total })),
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

  const overdueColumns = [
    { title: '工单号', dataIndex: 'ticketId', width: 120, ellipsis: true },
    { title: '工单名称', dataIndex: 'ticketName', ellipsis: true, minWidth: 120 },
    {
      title: '优先级',
      dataIndex: 'priority',
      width: 80,
      render: (v: string, row: SlaAnalysisResult['overdueTickets'][number]) => (
        <Tag color={PRIORITY_COLORS[v] ?? 'default'}>{row.priorityLabel ?? priorityLabel(v)}</Tag>
      ),
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 90,
      ellipsis: true,
      render: (v: string, row: SlaAnalysisResult['overdueTickets'][number]) =>
        row.typeLabel ?? typeLabel(v),
    },
    { title: '创建时间', dataIndex: 'createdAt', width: 145, ellipsis: true },
    {
      title: '截止时间',
      dataIndex: 'dueDate',
      width: 145,
      ellipsis: true,
      render: (v?: string) => v ?? '-',
    },
    {
      title: '响应时长',
      dataIndex: 'responseMins',
      width: 90,
      render: (v?: number) => formatMinutes(v),
    },
    {
      title: '解决时长',
      dataIndex: 'resolveMins',
      width: 90,
      render: (v?: number) => formatMinutes(v),
    },
    {
      title: 'SLA 目标',
      width: 120,
      render: (_: unknown, row: SlaAnalysisResult['overdueTickets'][number]) =>
        `响应${row.responseTarget}m/解决${row.resolveTarget}m`,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (v: string, row: SlaAnalysisResult['overdueTickets'][number]) =>
        row.statusLabel ?? statusLabel(v),
    },
  ];

  return (
    <div style={{ paddingTop: 12 }}>
      <Row gutter={[12, 12]}>
        {displayKpis.map((kpi) => (
          <Col xs={12} md={6} key={kpi.id}>
            <Card size="small" style={{ borderTop: `3px solid ${kpi.color}` }}>
              <div style={{ color: 'var(--ant-color-text-secondary)', fontSize: 13 }}>
                {kpi.title}
              </div>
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
        <Col xs={24} lg={14}>
          <Card title="按优先级达标分布" size="small" styles={{ body: { padding: 8, height: 320 } }}>
            <ReactECharts
              option={priorityBarOption}
              theme={chartTheme}
              notMerge
              lazyUpdate
              style={{ width: '100%', height: 300 }}
            />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card title="按类型工单占比" size="small" styles={{ body: { padding: 8, height: 320 } }}>
            <ReactECharts
              option={typePieOption}
              theme={chartTheme}
              notMerge
              lazyUpdate
              style={{ width: '100%', height: 300 }}
            />
          </Card>
        </Col>
      </Row>

      <Card title={`超时工单列表 (${data.overdueTickets.length})`} size="small" style={{ marginTop: 12 }}>
        <Table
          rowKey="ticketId"
          size="small"
          columns={overdueColumns}
          dataSource={data.overdueTickets}
          pagination={{ pageSize: 10, showSizeChanger: true }}
          scroll={{ x: 'max-content' }}
        />
      </Card>
    </div>
  );
}
