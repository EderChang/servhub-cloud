import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  message,
} from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import dayjs, { type Dayjs } from 'dayjs';
import { chatReportApi, type ChatReportResult } from '../../api/reports';
import { useThemeStore } from '../../stores/theme';
import { useChartTheme } from '../../utils/chartTheme';

const { RangePicker } = DatePicker;

interface ServiceReportsProps {
  from?: string;
  to?: string;
  agentId?: string;
  embedded?: boolean;
}

function fmtDuration(seconds: number): string {
  if (!seconds) return '—';
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

function fmtShort(seconds: number): string {
  if (!seconds) return '0';
  return (seconds / 60).toFixed(1);
}

function toCsv(rows: Array<Record<string, unknown>>, headers: Array<[string, string]>): string {
  const head = headers.map(([, label]) => `"${label}"`).join(',');
  const body = rows
    .map((row) => headers.map(([key]) => `"${String(row[key] ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  return `\ufeff${head}\n${body}`;
}

export default function ServiceReports({ from, to, agentId, embedded }: ServiceReportsProps) {
  const chartTheme = useChartTheme();
  const themeMode = useThemeStore((state) => state.mode);
  const initialRange = (): [Dayjs, Dayjs] => {
    const start = from && dayjs(from).isValid() ? dayjs(from).startOf('day') : null;
    const end = to && dayjs(to).isValid() ? dayjs(to).endOf('day') : null;
    if (start && end) return [start, end];
    return [dayjs().subtract(6, 'day').startOf('day'), dayjs().endOf('day')];
  };
  const [range, setRange] = useState<[Dayjs, Dayjs]>(initialRange);
  const [scope, setScope] = useState<string>(agentId ?? 'all');
  const [data, setData] = useState<ChatReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (from && dayjs(from).isValid() && to && dayjs(to).isValid()) {
      setRange([dayjs(from), dayjs(to)]);
    }
  }, [from, to]);

  useEffect(() => {
    if (agentId) setScope(agentId);
  }, [agentId]);

  const query = useMemo(
    () => ({
      from: range[0].startOf('day').toISOString(),
      to: range[1].endOf('day').toISOString(),
      agentId: scope === 'all' ? undefined : scope,
    }),
    [range, scope],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    chatReportApi
      .get(query)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : '报表加载失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, refreshKey]);

  const summary = data?.summary;
  const daily = data?.daily ?? [];
  const hourly = data?.hourly ?? [];
  const agents = data?.agents ?? [];

  const kpis = [
    { label: '咨询会话', value: summary?.sessions ?? 0, hint: '所选区间内发起' },
    { label: '已结束', value: summary?.closed ?? 0, hint: `结束率 ${summary?.closeRate ?? 0}%` },
    { label: '平均首响', value: summary ? fmtDuration(summary.avgResponseSec) : '—', hint: '接起到首次回复' },
    { label: '平均会话时长', value: summary ? fmtDuration(summary.avgDurationSec) : '—', hint: '接起到结束' },
    {
      label: '满意度',
      value: summary?.avgRating ? `${summary.avgRating} ★` : '暂无',
      hint: summary?.ratingCount ? `${summary.ratingCount} 条评价` : '本期无评价',
    },
    { label: '生成工单', value: summary?.tickets ?? 0, hint: `转化率 ${summary?.ticketRate ?? 0}%` },
  ];

  const agentOptions = useMemo(
    () => [
      { value: 'all', label: '全部坐席' },
      ...agents.map((item) => ({ value: item.agentId, label: item.name })),
    ],
    [agents],
  );

  const trendOption = useMemo(() => {
    const axisColor = themeMode === 'dark' ? '#8b95a1' : '#7b8592';
    const splitColor = themeMode === 'dark' ? 'rgba(255,255,255,0.08)' : '#eef1f4';
    return {
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis' },
      legend: { data: ['咨询会话', '平均首响(分钟)'], top: 0, textStyle: { color: axisColor } },
      xAxis: {
        type: 'category',
        data: daily.map((item) => item.date.slice(5)),
        axisLabel: { color: axisColor },
        axisLine: { lineStyle: { color: splitColor } },
      },
      yAxis: [
        {
          type: 'value',
          name: '会话数',
          nameTextStyle: { color: axisColor },
          axisLabel: { color: axisColor },
          splitLine: { lineStyle: { color: splitColor } },
        },
        {
          type: 'value',
          name: '分钟',
          nameTextStyle: { color: axisColor },
          axisLabel: { color: axisColor },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: '咨询会话',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: '#1677ff', borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'inside', color: '#fff', fontSize: 11 },
          data: daily.map((item) => item.sessions),
        },
        {
          name: '平均首响(分钟)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          itemStyle: { color: '#21a366' },
          label: { show: true, position: 'top', color: axisColor, fontSize: 11, offset: [0, 4] },
          data: daily.map((item) => fmtShort(item.avgResponseSec)),
        },
      ],
    };
  }, [daily, themeMode]);

  const hourlyOption = useMemo(() => {
    const axisColor = themeMode === 'dark' ? '#8b95a1' : '#7b8592';
    const splitColor = themeMode === 'dark' ? 'rgba(255,255,255,0.08)' : '#eef1f4';
    return {
      grid: { left: 8, right: 8, top: 24, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis' },
      xAxis: {
        type: 'category',
        data: Array.from({ length: 24 }, (_, index) => `${String(index).padStart(2, '0')}:00`),
        axisLabel: { color: axisColor, fontSize: 10, interval: 1 },
        axisLine: { lineStyle: { color: splitColor } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: axisColor },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#0085d0', borderRadius: [2, 2, 0, 0] },
          label: { show: true, position: 'top', color: axisColor, fontSize: 10 },
          data: hourly,
        },
      ],
    };
  }, [hourly, themeMode]);

  const columns = [
    {
      title: '坐席',
      dataIndex: 'name',
      render: (value: string, record: { online: boolean }) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: record.online ? '#21a366' : '#c2c8d0',
              display: 'inline-block',
            }}
          />
          {value}
        </span>
      ),
    },
    { title: '会话数', dataIndex: 'sessions', align: 'right' as const },
    { title: '已结束', dataIndex: 'closed', align: 'right' as const },
    {
      title: '结束率',
      dataIndex: 'closeRate',
      align: 'right' as const,
      render: (value: number) => `${value}%`,
    },
    {
      title: '平均首响',
      dataIndex: 'avgResponseSec',
      align: 'right' as const,
      render: (value: number) => fmtDuration(value),
    },
    {
      title: '平均时长',
      dataIndex: 'avgDurationSec',
      align: 'right' as const,
      render: (value: number) => fmtDuration(value),
    },
    {
      title: '满意度',
      dataIndex: 'avgRating',
      align: 'right' as const,
      render: (value: number, record: { ratingCount: number }) =>
        value ? `${value} ★（${record.ratingCount}）` : '—',
    },
    { title: '工单数', dataIndex: 'tickets', align: 'right' as const },
  ];

  const handleExport = () => {
    if (!agents.length) {
      message.warning('当前区间没有可导出的坐席数据');
      return;
    }
    const csv = toCsv(
      agents.map((item) => ({
        name: item.name,
        online: item.online ? '在线' : '离线',
        sessions: item.sessions,
        closed: item.closed,
        serving: item.serving,
        closeRate: `${item.closeRate}%`,
        avgResponse: fmtDuration(item.avgResponseSec),
        avgDuration: fmtDuration(item.avgDurationSec),
        rating: item.avgRating || '',
        ratingCount: item.ratingCount,
        tickets: item.tickets,
      })),
      [
        ['name', '坐席'],
        ['online', '当前状态'],
        ['sessions', '会话数'],
        ['closed', '已结束'],
        ['serving', '接待中'],
        ['closeRate', '结束率'],
        ['avgResponse', '平均首响'],
        ['avgDuration', '平均时长'],
        ['rating', '满意度'],
        ['ratingCount', '评价数'],
        ['tickets', '工单数'],
      ],
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `在线客服报表_${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!embedded ? (
        <Space wrap>
          <RangePicker
            value={range}
            allowClear={false}
            onChange={(value) => {
              if (value?.[0] && value?.[1]) setRange([value[0], value[1]]);
            }}
          />
          <Select
            style={{ width: 160 }}
            value={scope}
            options={agentOptions}
            onChange={setScope}
          />
          <Button icon={<ReloadOutlined />} onClick={() => setRefreshKey((key) => key + 1)} loading={loading}>
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} onClick={handleExport}>
            导出
          </Button>
        </Space>
      ) : null}

      {error ? <Empty description={error} /> : null}

      <Spin spinning={loading}>
        <Row gutter={[8, 8]}>
          {kpis.map((item) => (
            <Col key={item.label} xs={12} sm={8} md={4}>
              <Card size="small" styles={{ body: { padding: '10px 12px' } }}>
                <div style={{ fontSize: 12, color: '#7b8592' }}>{item.label}</div>
                <div style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.4 }}>{item.value}</div>
                <div style={{ fontSize: 11, color: '#9aa4ae' }}>{item.hint}</div>
              </Card>
            </Col>
          ))}
        </Row>

        <Row gutter={[8, 8]} style={{ marginTop: 4 }}>
          <Col xs={24} lg={14}>
            <Card size="small" title="会话量与首响趋势">
              {daily.length ? (
                <ReactECharts
                  theme={chartTheme}
                  option={trendOption}
                  style={{ height: 260 }}
                  notMerge
                  lazyUpdate
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="所选区间没有会话" />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={10}>
            <Card size="small" title="24 小时咨询分布">
              {daily.length ? (
                <ReactECharts theme={chartTheme} option={hourlyOption} style={{ height: 260 }} notMerge lazyUpdate />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />
              )}
            </Card>
          </Col>
        </Row>

        <Card size="small" title="坐席绩效" style={{ marginTop: 4 }}>
          <Table
            size="small"
            rowKey="agentId"
            columns={columns}
            dataSource={agents}
            pagination={false}
            scroll={{ x: 760 }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="所选区间没有坐席接待记录" /> }}
          />
        </Card>
      </Spin>
    </div>
  );
}
