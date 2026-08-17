import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table, Tabs } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type FlowAnalysisResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import { formatMinutes, percent, statusLabel } from '../utils';
import ErrorBoundary from '../../../components/ErrorBoundary';

interface FlowPanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
  viewMode?: "all" | "employee";
}

export default function FlowPanel({ queryParams, refreshKey, viewMode = "all" }: FlowPanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';
  const [data, setData] = useState<FlowAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSub, setActiveSub] = useState('agent');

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

  const stageOption = useMemo(() => {
    const rows = data?.stageDwell ?? [];
    const stageText = (stage: string, label?: string) =>
      label ?? stage.split('->').map((s) => statusLabel(s)).join(' → ');
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 60, right: 16, top: 16, bottom: 60 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => stageText(r.stage, r.stageLabel)),
        axisLabel: { fontSize: 11, rotate: 30, interval: 0 },
      },
      yAxis: { type: 'value', name: '分钟' },
      series: [
        {
          type: 'bar',
          itemStyle: { color: '#722ed1', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 40,
          data: rows.map((r) => r.avgMins),
        },
      ],
    };
  }, [data]);

  if (loading) {
    return (
      <ErrorBoundary>
        <div style={{ padding: 48, textAlign: 'center' }}>
          <Spin />
        </div>
      </ErrorBoundary>
    );
  }
  if (error) {
    return (
      <ErrorBoundary>
        <Alert type="error" message={error} showIcon style={{ margin: 16 }} />
      </ErrorBoundary>
    );
  }
  if (!data) {
    return (
      <ErrorBoundary>
        <Empty description="暂无数据" style={{ padding: 48 }} />
      </ErrorBoundary>
    );
  }

  const agentColumns = [
    { title: '处理人', dataIndex: 'userName' },
    { title: '分配数', dataIndex: 'assigned', width: 90 },
    { title: '解决数', dataIndex: 'resolved', width: 90 },
    {
      title: '平均响应',
      dataIndex: 'avgResponseMins',
      width: 110,
      render: (v: number) => formatMinutes(v),
    },
    {
      title: '平均解决',
      dataIndex: 'avgResolveMins',
      width: 110,
      render: (v: number) => formatMinutes(v),
    },
    {
      title: '利用率',
      dataIndex: 'utilization',
      width: 100,
      render: (v: number) => percent(v),
    },
  ];

  const transferColumns = [
    { title: '源团队', dataIndex: 'fromTeam' },
    { title: '目标团队', dataIndex: 'toTeam' },
    { title: '工单数', dataIndex: 'count', width: 100 },
    {
      title: '平均停留',
      dataIndex: 'avgStayMins',
      width: 120,
      render: (v: number) => formatMinutes(v),
    },
  ];

  const stageColumns = [
    {
      title: '环节',
      dataIndex: 'stage',
      render: (v: string, row: FlowAnalysisResult['stageDwell'][number]) =>
        row?.stageLabel ?? (v ?? '').split('->').map((s) => statusLabel(s)).join(' → '),
    },
    {
      title: '平均停留',
      dataIndex: 'avgMins',
      render: (v: number) => formatMinutes(v),
    },
    {
      title: '最大停留',
      dataIndex: 'maxMins',
      render: (v: number) => formatMinutes(v),
    },
    { title: '工单数', dataIndex: 'count' },
  ];

  if (viewMode === "employee" && data) {
    const agentList = Array.isArray(data.agentEfficiency) ? data.agentEfficiency : [];
    const topAgents = [...agentList].sort((a, b) => b.resolved - a.resolved).slice(0, 3);
    const avgResolve =
      agentList.length > 0
        ? agentList.reduce((sum, a) => sum + a.avgResolveMins, 0) / agentList.length
        : 0;
    const kpiCards = [
      { title: "在岗人数", value: agentList.length, color: "#1677ff" },
      { title: "累计已解决", value: agentList.reduce((s, a) => s + a.resolved, 0), color: "#52c41a" },
      { title: "人均解决时长", value: formatMinutes(avgResolve), color: "#722ed1" },
      { title: "优秀员工", value: topAgents.map((a) => a.userName).filter(Boolean).join(" / ") || "-", color: "#fa8c16" },
    ];
    return (
      <ErrorBoundary>
        <div style={{ paddingTop: 12 }}>
          {/* KPI 卡片：两行布局（标题在上、数值在下），避免内容截断 */}
          <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
            {kpiCards.map((kpi) => (
              <Col xs={12} sm={8} md={6} key={kpi.title}>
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
      </ErrorBoundary>
    );
  }
  const agentList = Array.isArray(data.agentEfficiency) ? data.agentEfficiency : [];
  const transferList = Array.isArray(data.crossTeamTransfers) ? data.crossTeamTransfers : [];
  const stageList = Array.isArray(data.stageDwell) ? data.stageDwell : [];

  return (
    <ErrorBoundary>
      <div style={{ paddingTop: 12 }}>
        <Tabs
          activeKey={activeSub}
          onChange={setActiveSub}
          items={[
            {
              key: 'agent',
              label: '人员效率',
              children: (
                <Card title="客服人员效率" size="small">
                  <Table
                    rowKey="userId"
                    size="small"
                    columns={agentColumns}
                    dataSource={agentList}
                    pagination={{ pageSize: 10 }}
                  />
                </Card>
              ),
            },
            {
              key: 'transfer',
              label: '跨部门流转',
              children: (
                <Card title="跨部门流转记录" size="small">
                  <Table
                    rowKey={(r) => `${r.fromTeam}-${r.toTeam}`}
                    size="small"
                    columns={transferColumns}
                    dataSource={transferList}
                    pagination={{ pageSize: 10 }}
                  />
                </Card>
              ),
            },
            {
              key: 'stage',
              label: '环节停留',
              children: (
                <Row gutter={[12, 12]}>
                  <Col xs={24} lg={14}>
                    <Card title="各环节平均停留时长" size="small" styles={{ body: { padding: 8 } }}>
                      <ReactECharts
                        option={stageOption}
                        theme={chartTheme}
                        notMerge
                        lazyUpdate
                        style={{ width: '100%', height: 320 }}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} lg={10}>
                    <Card title="环节停留明细" size="small">
                      <Table
                        rowKey="stage"
                        size="small"
                        columns={stageColumns}
                        dataSource={stageList}
                        pagination={false}
                      />
                    </Card>
                  </Col>
                </Row>
              ),
            },
          ]}
        />
      </div>
    </ErrorBoundary>
  );
}
