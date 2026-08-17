import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table } from 'antd';
import {
  analysisApi,
  type AnalysisQueryParams,
  type FlowAnalysisResult,
} from '../../../api/analysis';
import { formatMinutes, percent, safeText } from '../utils';
import {
  resolveKpiDisplayColor,
  useKpiSettings,
  type KpiCatalogItem,
} from '../kpiCatalog';

interface EmployeePanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

export default function EmployeePanel({ queryParams, refreshKey }: EmployeePanelProps) {
  const [data, setData] = useState<FlowAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kpiSettings = useKpiSettings('employee', refreshKey);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    analysisApi
      .getFlow(queryParams)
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

  const agentList = Array.isArray(data?.agentEfficiency) ? data.agentEfficiency : [];

  const derived = useMemo(() => {
    const headcount = agentList.length;
    const totalResolved = agentList.reduce((s, a) => s + a.resolved, 0);
    const totalAssigned = agentList.reduce((s, a) => s + a.assigned, 0);
    const avgResolveMinutes =
      agentList.length > 0
        ? agentList.reduce((s, a) => s + a.avgResolveMins, 0) / agentList.length
        : 0;
    const avgResponseMinutes =
      agentList.length > 0
        ? agentList.reduce((s, a) => s + a.avgResponseMins, 0) / agentList.length
        : 0;
    const avgUtilizationPercent =
      agentList.length > 0
        ? agentList.reduce((s, a) => s + (a.utilization ?? 0), 0) / agentList.length
        : 0;
    const assignedPerHead = headcount > 0 ? totalAssigned / headcount : 0;
    const topAgents = [...agentList].sort((a, b) => b.resolved - a.resolved).slice(0, 3);
    const topPerformerName = topAgents.map((a) => a.userName).filter(Boolean).join(' / ') || '-';
    const topPerformerValue = topAgents.length > 0 ? topAgents[0].resolved : 0;
    return {
      headcount,
      totalResolved,
      avgResolveMinutes,
      avgResponseMinutes,
      avgUtilizationPercent,
      assignedPerHead,
      topPerformerName,
      topPerformerValue,
    };
  }, [agentList]);

  const kpiNumericValues = useMemo<Record<string, number | null>>(() => {
    return {
      headcount: derived.headcount,
      'total-resolved': derived.totalResolved,
      'avg-resolve-minutes': Number.isFinite(derived.avgResolveMinutes) ? derived.avgResolveMinutes : null,
      'avg-response-minutes': Number.isFinite(derived.avgResponseMinutes) ? derived.avgResponseMinutes : null,
      'avg-utilization-percent': Number.isFinite(derived.avgUtilizationPercent) ? derived.avgUtilizationPercent : null,
      'assigned-per-head': Number.isFinite(derived.assignedPerHead) ? derived.assignedPerHead : null,
      'top-performer': derived.topPerformerValue,
    };
  }, [derived]);

  const formatKpiValue = (item: KpiCatalogItem): { value: string | number; sub?: string } => {
    switch (item.id) {
      case 'headcount':
        return {
          value: derived.headcount,
          sub: '有处理记录的在岗员工数',
        };
      case 'total-resolved':
        return {
          value: derived.totalResolved,
          sub: `人均 ${(derived.headcount > 0 ? derived.totalResolved / derived.headcount : 0).toFixed(1)} 单`,
        };
      case 'avg-resolve-minutes':
        return {
          value: formatMinutes(derived.avgResolveMinutes),
          sub: '所有员工解决时长的平均值',
        };
      case 'avg-response-minutes':
        return {
          value: formatMinutes(derived.avgResponseMinutes),
          sub: '所有员工响应时长的平均值',
        };
      case 'avg-utilization-percent':
        return {
          value: percent(derived.avgUtilizationPercent),
          sub: '员工工时利用率平均值',
        };
      case 'assigned-per-head':
        return {
          value: Number(derived.assignedPerHead.toFixed(1)),
          sub: `总分配 ${agentList.reduce((s, a) => s + a.assigned, 0)} 单`,
        };
      case 'top-performer':
        return {
          value: derived.topPerformerName,
          sub: `最佳解决 ${derived.topPerformerValue} 单`,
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
  }, [kpiSettings, kpiNumericValues, derived]);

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

  const agentColumns = [
    {
      title: '处理人',
      dataIndex: 'userName',
      render: (v: unknown) => safeText(v),
    },
    {
      title: '分配数',
      dataIndex: 'assigned',
      width: 90,
      render: (v: unknown) => safeText(v),
    },
    {
      title: '解决数',
      dataIndex: 'resolved',
      width: 90,
      render: (v: unknown) => safeText(v),
    },
    {
      title: '平均响应',
      dataIndex: 'avgResponseMins',
      width: 110,
      render: (v: number) => safeText(formatMinutes(v)),
    },
    {
      title: '平均解决',
      dataIndex: 'avgResolveMins',
      width: 110,
      render: (v: number) => safeText(formatMinutes(v)),
    },
    {
      title: '利用率',
      dataIndex: 'utilization',
      width: 100,
      render: (v: number) => safeText(percent(v)),
    },
  ];

  return (
    <div style={{ paddingTop: 12 }}>
      {/* KPI 卡片：两行布局（标题在上、数值+副标题在下），避免内容截断 */}
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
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
      <Card title="全员效率排行" size="small">
        <Table
          rowKey="userId"
          size="small"
          columns={agentColumns}
          dataSource={agentList}
          pagination={{ pageSize: 12 }}
        />
      </Card>
    </div>
  );
}
