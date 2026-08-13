import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Row, Spin, Table, Tabs } from 'antd';
import ReactECharts from 'echarts-for-react';
import { analysisApi, type AnalysisQueryParams, type FlowAnalysisResult } from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import { formatMinutes, percent, statusLabel } from '../utils';

interface FlowPanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

export default function FlowPanel({ queryParams, refreshKey }: FlowPanelProps) {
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
    const stageText = (stage: string) =>
      stage
        .split('->')
        .map((s) => statusLabel(s))
        .join(' → ');
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 60, right: 16, top: 16, bottom: 60 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => stageText(r.stage)),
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
      render: (v: string) =>
        v
          .split('->')
          .map((s) => statusLabel(s))
          .join(' → '),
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

  return (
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
                  dataSource={data.agentEfficiency}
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
                  dataSource={data.crossTeamTransfers}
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
                      dataSource={data.stageDwell}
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
  );
}
