import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table, Tag } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type SlaAnalysisResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import { formatMinutes, percent, priorityLabel, safeText, statusLabel, typeLabel } from '../utils';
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
  low: '#059669',
  medium: '#1677ff',
  high: '#d97706',
  urgent: '#dc2626',
};

export default function SlaPanel({ queryParams, refreshKey }: SlaPanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';
  const [data, setData] = useState<SlaAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 分页受控状态（保证每页条数生效）
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // 列宽管理（用于拖拽调整）
  const [colWidths, setColWidths] = useState<Record<string, number>>({
    ticketId: 130,
    ticketName: 220,
    priority: 88,
    type: 96,
    createdAt: 158,
    dueDate: 158,
    responseMins: 100,
    resolveMins: 100,
    slaTarget: 132,
    status: 92,
  });
  const draggingRef = useRef<{ key: string; startX: number; startWidth: number } | null>(null);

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
          itemStyle: { color: '#059669' },
          data: rows.map((r) => r.compliant),
        },
        {
          name: '超时',
          type: 'bar',
          stack: 'total',
          itemStyle: { color: '#dc2626' },
          data: rows.map((r) => r.total - r.compliant),
        },
        {
          name: '达标率',
          type: 'line',
          yAxisIndex: 0,
          symbolSize: 8,
          lineStyle: { type: 'dashed', color: '#7c3aed' },
          itemStyle: { color: '#7c3aed' },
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

  // ==============================================
  // 列宽拖拽相关（必须放在所有条件 return 之前，否则违反 Hooks 规则 → React #310）
  // ==============================================
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const delta = e.clientX - draggingRef.current.startX;
      const nextWidth = Math.max(60, draggingRef.current.startWidth + delta);
      setColWidths((prev) => ({ ...prev, [draggingRef.current!.key]: nextWidth }));
    };
    const handleMouseUp = () => {
      draggingRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  const handleResizeStart = (key: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = colWidths[key] ?? 120;
    draggingRef.current = { key, startX, startWidth };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const ResizeHandle = ({ colKey }: { colKey: string }) => (
    <div
      onMouseDown={(e) => handleResizeStart(colKey, e)}
      title="拖拽调整列宽"
      style={{
        position: 'absolute',
        right: -4,
        top: 0,
        bottom: 0,
        width: 8,
        cursor: 'col-resize',
        zIndex: 2,
        userSelect: 'none',
      }}
    />
  );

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
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          工单号
          <ResizeHandle colKey="ticketId" />
        </span>
      ),
      dataIndex: 'ticketId',
      width: colWidths.ticketId,
      ellipsis: { showTitle: true },
      render: (v: unknown) => safeText(v),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          工单名称
          <ResizeHandle colKey="ticketName" />
        </span>
      ),
      dataIndex: 'ticketName',
      width: colWidths.ticketName,
      ellipsis: { showTitle: true },
      render: (v: unknown) => safeText(v),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          优先级
          <ResizeHandle colKey="priority" />
        </span>
      ),
      dataIndex: 'priority',
      width: colWidths.priority,
      render: (v: string, row: SlaAnalysisResult['overdueTickets'][number]) => (
        <span style={{ display: 'inline-block', maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          <Tag color={PRIORITY_COLORS[v] ?? 'default'} style={{ margin: 0 }}>
            {safeText(row.priorityLabel ?? priorityLabel(v))}
          </Tag>
        </span>
      ),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          类型
          <ResizeHandle colKey="type" />
        </span>
      ),
      dataIndex: 'type',
      width: colWidths.type,
      ellipsis: { showTitle: true },
      render: (v: string, row: SlaAnalysisResult['overdueTickets'][number]) =>
        safeText(row.typeLabel ?? typeLabel(v)),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          创建时间
          <ResizeHandle colKey="createdAt" />
        </span>
      ),
      dataIndex: 'createdAt',
      width: colWidths.createdAt,
      ellipsis: { showTitle: true },
      render: (v: unknown) => safeText(v),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          截止时间
          <ResizeHandle colKey="dueDate" />
        </span>
      ),
      dataIndex: 'dueDate',
      width: colWidths.dueDate,
      ellipsis: { showTitle: true },
      render: (v?: string) => safeText(v ?? '-'),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          响应时长
          <ResizeHandle colKey="responseMins" />
        </span>
      ),
      dataIndex: 'responseMins',
      width: colWidths.responseMins,
      ellipsis: { showTitle: true },
      render: (v?: number) => safeText(formatMinutes(v)),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          解决时长
          <ResizeHandle colKey="resolveMins" />
        </span>
      ),
      dataIndex: 'resolveMins',
      width: colWidths.resolveMins,
      ellipsis: { showTitle: true },
      render: (v?: number) => safeText(formatMinutes(v)),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          SLA 目标
          <ResizeHandle colKey="slaTarget" />
        </span>
      ),
      width: colWidths.slaTarget,
      ellipsis: { showTitle: true },
      render: (_: unknown, row: SlaAnalysisResult['overdueTickets'][number]) =>
        safeText(`响应${row.responseTarget}m / 解决${row.resolveTarget}m`),
    },
    {
      title: (
        <span style={{ position: 'relative', paddingRight: 8 }}>
          状态
          <ResizeHandle colKey="status" />
        </span>
      ),
      dataIndex: 'status',
      width: colWidths.status,
      ellipsis: { showTitle: true },
      render: (v: string, row: SlaAnalysisResult['overdueTickets'][number]) =>
        safeText(row.statusLabel ?? statusLabel(v)),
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
          pagination={{
            current: page,
            pageSize,
            showSizeChanger: true,
            pageSizeOptions: ['5', '10', '20', '50', '100'],
            showTotal: (total) => `共 ${total} 条`,
            onChange: (p, ps) => {
              setPage(p);
              setPageSize(ps);
            },
          }}
          scroll={{ x: Object.values(colWidths).reduce((s, w) => s + w, 0) + 80 }}
          tableLayout="fixed"
        />
      </Card>
    </div>
  );
}
