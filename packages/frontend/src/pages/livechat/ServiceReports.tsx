import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Col,
  DatePicker,
  Dropdown,
  Empty,
  Input,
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
import {
  chatReportApi,
  type ChatReportAgent,
  type ChatReportResult,
  type ChatReportSessionItem,
  type ChatReportSessionResult,
} from '../../api/reports';
import { useThemeStore } from '../../stores/theme';
import { useChartTheme } from '../../utils/chartTheme';
import { livechatApi, type ChatOverview } from '../../api/livechat';

const { RangePicker } = DatePicker;

interface ServiceReportsProps {
  from?: string;
  to?: string;
  agentId?: string;
  embedded?: boolean;
}

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  waiting: { text: '排队中', color: 'orange' },
  serving: { text: '接待中', color: 'blue' },
  closed: { text: '已结束', color: 'green' },
};

const CLOSED_BY_LABEL: Record<string, string> = {
  agent: '坐席关闭',
  visitor: '访客关闭',
  system: '系统关闭',
};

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

function fmtWait(seconds: number): string {
  return seconds ? fmtDuration(seconds) : '即时接入';
}

function fmtTime(value: string | null): string {
  return value ? dayjs(value).format('MM-DD HH:mm:ss') : '—';
}

function toCsv(rows: Array<Record<string, unknown>>, headers: Array<[string, string]>): string {
  const head = headers.map(([, label]) => `"${label}"`).join(',');
  const body = rows
    .map((row) => headers.map(([key]) => `"${String(row[key] ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  return `\ufeff${head}\n${body}`;
}

function downloadCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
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

  const [dmStatus, setDmStatus] = useState<string | undefined>(undefined);
  const [dmRating, setDmRating] = useState<string | undefined>(undefined);
  const [dmKeyword, setDmKeyword] = useState('');
  const [dmPage, setDmPage] = useState(1);
  const [dmPageSize, setDmPageSize] = useState(20);
  const [dmData, setDmData] = useState<ChatReportSessionResult | null>(null);
  const [dmLoading, setDmLoading] = useState(false);
  const [overview, setOverview] = useState<ChatOverview | null>(null);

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

  const dmQuery = useMemo(
    () => ({
      ...query,
      status: dmStatus,
      rating: dmRating,
      keyword: dmKeyword.trim() || undefined,
      page: dmPage,
      pageSize: dmPageSize,
    }),
    [query, dmStatus, dmRating, dmKeyword, dmPage, dmPageSize],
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

  useEffect(() => {
    let active = true;
    setDmLoading(true);
    chatReportApi
      .sessions(dmQuery)
      .then((res) => {
        if (active) setDmData(res);
      })
      .catch(() => {
        if (active) setDmData({ total: 0, page: 1, pageSize: dmPageSize, items: [] });
      })
      .finally(() => {
        if (active) setDmLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dmQuery, dmPageSize, refreshKey]);

  useEffect(() => {
    setDmPage(1);
  }, [dmStatus, dmRating, dmKeyword, range, scope]);

  // 实时概览（原接待台顶部统计条迁移至此）：登录坐席打开看板即可掌握当前排队与在线情况
  useEffect(() => {
    let active = true;
    livechatApi
      .overview()
      .then((res) => {
        if (active) setOverview(res);
      })
      .catch(() => {
        if (active) setOverview(null);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const summary = data?.summary;
  const daily = data?.daily ?? [];
  const hourly = data?.hourly ?? [];
  const agents = data?.agents ?? [];
  const ratingDist = data?.ratingDist ?? [];
  const subjects = data?.subjects ?? [];
  const sources = data?.sources ?? [];

  const kpis = [
    { label: '咨询会话', value: summary?.sessions ?? 0, hint: `消息 ${summary?.messages ?? 0} 条` },
    { label: '已结束', value: summary?.closed ?? 0, hint: `结束率 ${summary?.closeRate ?? 0}%` },
    {
      label: '1 分钟首响率',
      value: `${summary?.slaRate ?? 0}%`,
      hint: `均值 ${summary ? fmtDuration(summary.avgResponseSec) : '—'}`,
    },
    { label: '平均排队', value: summary ? fmtDuration(summary.avgWaitSec) : '—', hint: '访客等待接入' },
    { label: '平均会话时长', value: summary ? fmtDuration(summary.avgDurationSec) : '—', hint: '接起到结束' },
    {
      label: '满意度',
      value: summary?.avgRating ? `${summary.avgRating} ★` : '暂无',
      hint: summary?.ratingCount ? `${summary.ratingCount} 条评价` : '本期无评价',
    },
    {
      label: '工单转化率',
      value: `${summary?.ticketRate ?? 0}%`,
      hint: `生成 ${summary?.tickets ?? 0} 单`,
    },
    {
      label: '未接入结束',
      value: summary?.unanswered ?? 0,
      hint: `访客放弃 ${summary?.abandoned ?? 0}`,
    },
  ];

  const agentOptions = useMemo(
    () => [
      { value: 'all', label: '全部坐席' },
      ...agents.map((item) => ({ value: item.agentId, label: item.name })),
    ],
    [agents],
  );

  const axisColor = themeMode === 'dark' ? '#8b95a1' : '#7b8592';
  const splitColor = themeMode === 'dark' ? 'rgba(255,255,255,0.08)' : '#eef1f4';

  const trendOption = useMemo(
    () => ({
      animation: false,
      grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis' },
      legend: { data: ['咨询会话', '平均首响(分钟)', '平均排队(分钟)'], top: 0, textStyle: { color: axisColor } },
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
        {
          name: '平均排队(分钟)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          itemStyle: { color: '#fa8c16' },
          label: { show: true, position: 'bottom', color: axisColor, fontSize: 11, offset: [0, -4] },
          data: daily.map((item) => fmtShort(item.avgWaitSec)),
        },
      ],
    }),
    [axisColor, daily, splitColor],
  );

  const hourlyOption = useMemo(
    () => ({
      animation: false,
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
    }),
    [axisColor, hourly, splitColor],
  );

  const ratingOption = useMemo(
    () => ({
      animation: false,
      tooltip: { trigger: 'item', formatter: '{b}：{c} 条（{d}%）' },
      legend: { top: 0, right: 0, textStyle: { color: axisColor }, itemWidth: 10, itemHeight: 10 },
      series: [
        {
          type: 'pie',
          radius: ['42%', '64%'],
          center: ['46%', '56%'],
          itemStyle: { borderColor: themeMode === 'dark' ? '#1b1c1f' : '#fff', borderWidth: 2 },
          label: { color: axisColor, fontSize: 11, formatter: '{c} 条' },
          labelLine: { length: 8, length2: 6 },
          data: ratingDist
            .filter((item) => item.count > 0)
            .map((item) => ({ name: `${item.star} 星`, value: item.count })),
          color: ['#f5222d', '#fa8c16', '#fadb14', '#52c41a', '#1677ff'],
        },
      ],
    }),
    [axisColor, ratingDist, themeMode],
  );

  const rankOption = useMemo(() => {
    const item = (name: string, list: Array<{ name: string; sessions: number }>, color: string) => ({
      animation: false,
      grid: { left: 8, right: 40, top: 16, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'value', axisLabel: { color: axisColor }, splitLine: { lineStyle: { color: splitColor } } },
      yAxis: {
        type: 'category',
        inverse: true,
        data: list.map((row) => row.name),
        axisLabel: { color: axisColor, fontSize: 11, width: 76, overflow: 'truncate' },
        axisLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name,
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color, borderRadius: [0, 3, 3, 0] },
          label: { show: true, position: 'right', color: axisColor, fontSize: 11 },
          data: list.map((row) => row.sessions),
        },
      ],
    });
    return {
      subject: item('会话数', subjects, '#1677ff'),
      source: item('会话数', sources, '#0085d0'),
    };
  }, [axisColor, sources, splitColor, subjects]);

  const agentColumns = [
    {
      title: '坐席',
      dataIndex: 'name',
      width: 130,
      fixed: 'left' as const,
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
    { title: '会话数', dataIndex: 'sessions', width: 72, align: 'right' as const, sorter: (a: ChatReportAgent, b: ChatReportAgent) => a.sessions - b.sessions },
    { title: '已结束', dataIndex: 'closed', width: 72, align: 'right' as const },
    {
      title: '结束率',
      dataIndex: 'closeRate',
      width: 68,
      align: 'right' as const,
      render: (value: number) => `${value}%`,
    },
    { title: '接待中', dataIndex: 'serving', width: 68, align: 'right' as const },
    {
      title: '首响达标',
      dataIndex: 'slaRate',
      width: 84,
      align: 'right' as const,
      render: (value: number) => `${value}%`,
    },
    {
      title: '平均首响',
      dataIndex: 'avgResponseSec',
      width: 88,
      align: 'right' as const,
      render: (value: number) => fmtDuration(value),
    },
    {
      title: '平均排队',
      dataIndex: 'avgWaitSec',
      width: 88,
      align: 'right' as const,
      render: (value: number) => fmtDuration(value),
    },
    {
      title: '平均时长',
      dataIndex: 'avgDurationSec',
      width: 88,
      align: 'right' as const,
      render: (value: number) => fmtDuration(value),
    },
    {
      title: '消息(人均)',
      dataIndex: 'messages',
      width: 96,
      align: 'right' as const,
      render: (value: number, record: { avgMessages: number }) => `${value}（${record.avgMessages}）`,
    },
    {
      title: '满意度',
      dataIndex: 'avgRating',
      width: 92,
      align: 'right' as const,
      render: (value: number, record: { ratingCount: number }) =>
        value ? `${value} ★（${record.ratingCount}）` : '—',
    },
    { title: '工单数', dataIndex: 'tickets', width: 66, align: 'right' as const },
  ];

  const detailColumns = [
    { title: '发起时间', dataIndex: 'queuedAt', width: 132, fixed: 'left' as const, render: (value: string) => fmtTime(value) },
    {
      title: '客户',
      dataIndex: 'customerName',
      width: 150,
      fixed: 'left' as const,
      render: (value: string, record: ChatReportSessionItem) => (
        <div style={{ lineHeight: 1.35 }}>
          <div>{value || '匿名访客'}</div>
          {record.customerPhone ? (
            <div style={{ fontSize: 11, color: '#8b95a1' }}>{record.customerPhone}</div>
          ) : null}
        </div>
      ),
    },
    { title: '公司', dataIndex: 'customerCompany', width: 130, ellipsis: true, render: (value: string) => value || '—' },
    { title: '坐席', dataIndex: 'agentName', width: 132 },
    { title: '咨询主题', dataIndex: 'subject', width: 120, ellipsis: true, render: (value: string) => value || '—' },
    {
      title: '状态',
      dataIndex: 'status',
      width: 92,
      render: (value: string) => {
        const meta = STATUS_LABEL[value] ?? { text: value, color: 'default' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '接入时间', dataIndex: 'acceptedAt', width: 132, render: (value: string | null) => fmtTime(value) },
    {
      title: '排队等待',
      dataIndex: 'waitSec',
      width: 96,
      align: 'right' as const,
      render: (value: number) => fmtWait(value),
    },
    {
      title: '首响时长',
      dataIndex: 'responseSec',
      width: 96,
      align: 'right' as const,
      render: (value: number) => (value ? fmtDuration(value) : '未回复'),
    },
    {
      title: '会话时长',
      dataIndex: 'durationSec',
      width: 96,
      align: 'right' as const,
      render: (value: number) => fmtDuration(value),
    },
    { title: '消息数', dataIndex: 'messageCount', width: 84, align: 'right' as const },
    {
      title: '满意度',
      dataIndex: 'rating',
      width: 92,
      align: 'right' as const,
      render: (value: number | null, record: ChatReportSessionItem) => (
        <span title={record.ratingComment || undefined}>{value ? `${value} ★` : '—'}</span>
      ),
    },
    { title: '工单号', dataIndex: 'ticketNumber', width: 132, render: (value: string) => value || '—' },
    {
      title: '结束方式',
      dataIndex: 'closedByType',
      width: 110,
      render: (value: string, record: ChatReportSessionItem) => (
        <span title={record.closedReason || undefined}>{CLOSED_BY_LABEL[value] ?? (value ? value : '—')}</span>
      ),
    },
    { title: '结束时间', dataIndex: 'closedAt', width: 132, render: (value: string | null) => fmtTime(value) },
    { title: '来源页面', dataIndex: 'sourceHost', width: 150, ellipsis: true, render: (value: string) => value || '—' },
  ];

  const exportAgents = () => {
    if (!agents.length) {
      message.warning('当前区间没有可导出的坐席数据');
      return;
    }
    downloadCsv(
      toCsv(
        agents.map((item) => ({
          name: item.name,
          online: item.online ? '在线' : '离线',
          sessions: item.sessions,
          closed: item.closed,
          serving: item.serving,
          closeRate: `${item.closeRate}%`,
          slaRate: `${item.slaRate}%`,
          avgResponse: fmtDuration(item.avgResponseSec),
          avgWait: fmtDuration(item.avgWaitSec),
          avgDuration: fmtDuration(item.avgDurationSec),
          messages: item.messages,
          avgMessages: item.avgMessages,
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
          ['slaRate', '1分钟首响率'],
          ['avgResponse', '平均首响'],
          ['avgWait', '平均排队'],
          ['avgDuration', '平均时长'],
          ['messages', '消息数'],
          ['avgMessages', '人均消息'],
          ['rating', '满意度'],
          ['ratingCount', '评价数'],
          ['tickets', '工单数'],
        ],
      ),
      `在线客服坐席绩效_${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`,
    );
  };

  const exportSummary = () => {
    if (!data) {
      message.warning('报表尚未加载完成');
      return;
    }
    downloadCsv(
      toCsv(
        daily.map((item) => ({
          date: item.date,
          sessions: item.sessions,
          closed: item.closed,
          closeRate: `${item.closeRate}%`,
          tickets: item.tickets,
          avgWait: fmtDuration(item.avgWaitSec),
          avgResponse: fmtDuration(item.avgResponseSec),
          rating: item.avgRating || '',
          ratingCount: item.ratingCount,
        })),
        [
          ['date', '日期'],
          ['sessions', '会话数'],
          ['closed', '已结束'],
          ['closeRate', '结束率'],
          ['tickets', '工单数'],
          ['avgWait', '平均排队'],
          ['avgResponse', '平均首响'],
          ['rating', '满意度'],
          ['ratingCount', '评价数'],
        ],
      ),
      `在线客服每日汇总_${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`,
    );
  };

  const exportDetails = async () => {
    try {
      message.loading({ content: '正在导出数据明细…', key: 'report-export', duration: 0 });
      const pageSize = 200;
      const rows: ChatReportSessionItem[] = [];
      let page = 1;
      let total = 0;
      for (let guard = 0; guard < 50; guard += 1) {
        const res = await chatReportApi.sessions({ ...dmQuery, page, pageSize });
        total = res.total;
        rows.push(...res.items);
        if (rows.length >= total || res.items.length === 0) break;
        page += 1;
      }
      if (!rows.length) {
        message.warning({ content: '当前筛选条件下没有数据', key: 'report-export' });
        return;
      }
      downloadCsv(
        toCsv(
          rows.map((item) => ({
            queuedAt: fmtTime(item.queuedAt),
            customerName: item.customerName || '匿名访客',
            customerPhone: item.customerPhone,
            customerCompany: item.customerCompany,
            agentName: item.agentName,
            subject: item.subject,
            status: STATUS_LABEL[item.status]?.text ?? item.status,
            acceptedAt: fmtTime(item.acceptedAt),
            wait: fmtDuration(item.waitSec),
            response: item.responseSec ? fmtDuration(item.responseSec) : '未回复',
            duration: fmtDuration(item.durationSec),
            messages: item.messageCount,
            rating: item.rating ?? '',
            ratingComment: item.ratingComment,
            ticketNumber: item.ticketNumber,
            closedBy: CLOSED_BY_LABEL[item.closedByType] ?? item.closedByType,
            closedReason: item.closedReason,
            closedAt: fmtTime(item.closedAt),
            sourceHost: item.sourceHost,
          })),
          [
            ['queuedAt', '发起时间'],
            ['customerName', '客户'],
            ['customerPhone', '手机号'],
            ['customerCompany', '公司'],
            ['agentName', '坐席'],
            ['subject', '咨询主题'],
            ['status', '状态'],
            ['acceptedAt', '接入时间'],
            ['wait', '排队等待'],
            ['response', '首响时长'],
            ['duration', '会话时长'],
            ['messages', '消息数'],
            ['rating', '满意度'],
            ['ratingComment', '评价内容'],
            ['ticketNumber', '工单号'],
            ['closedBy', '结束方式'],
            ['closedReason', '结束原因'],
            ['closedAt', '结束时间'],
            ['sourceHost', '来源页面'],
          ],
        ),
        `在线客服数据明细_${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`,
      );
      message.success({ content: `已导出 ${rows.length} 条明细`, key: 'report-export' });
    } catch (err) {
      message.error({
        content: err instanceof Error ? err.message : '导出失败',
        key: 'report-export',
      });
    }
  };

  const realtimeKpis = overview
    ? [
        { label: '待接入', value: String(overview.waiting), hint: '公共排队池' },
        { label: '我的接待', value: String(overview.servingMine), hint: `上限 ${overview.myMaxSessions} 个` },
        { label: '今日已结束', value: String(overview.closedToday), hint: `今日新进 ${overview.newToday}` },
        { label: '平均首响', value: overview.avgResponseSec ? fmtDuration(overview.avgResponseSec) : '—', hint: '近 7 天' },
        { label: '满意度', value: overview.satisfaction ? `${overview.satisfaction} ★` : '暂无', hint: overview.ratingCount ? `${overview.ratingCount} 条评价` : '还没有评价' },
        { label: '在线客服', value: String(overview.onlineAgents), hint: '5 分钟内活跃' },
      ]
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!embedded && overview ? (
        <Card size="small" title="实时概览">
          <Row gutter={[12, 12]}>
            {realtimeKpis.map((kpi) => (
              <Col key={kpi.label} xs={12} md={4}>
                <div style={{ border: '1px solid var(--servhub-border, #e5e7eb)', borderRadius: 8, padding: '8px 12px' }}>
                  <div style={{ fontSize: 12, color: 'var(--servhub-text-secondary, #8a94a3)' }}>{kpi.label}</div>
                  <div style={{ fontSize: 22, fontWeight: 600, lineHeight: '30px' }}>{kpi.value}</div>
                  <div style={{ fontSize: 11, color: 'var(--servhub-text-secondary, #8a94a3)' }}>{kpi.hint}</div>
                </div>
              </Col>
            ))}
          </Row>
        </Card>
      ) : null}
      {!embedded ? (
        <Space wrap>
          <RangePicker
            value={range}
            allowClear={false}
            onChange={(value) => {
              if (value?.[0] && value?.[1]) setRange([value[0], value[1]]);
            }}
          />
          <Select style={{ width: 160 }} value={scope} options={agentOptions} onChange={setScope} />
          <Button icon={<ReloadOutlined />} onClick={() => setRefreshKey((key) => key + 1)} loading={loading}>
            刷新
          </Button>
          <Dropdown
            menu={{
              items: [
                { key: 'summary', label: '导出每日汇总' },
                { key: 'agents', label: '导出坐席绩效' },
                { key: 'details', label: '导出数据明细' },
              ],
              onClick: ({ key }) => {
                if (key === 'summary') exportSummary();
                if (key === 'agents') exportAgents();
                if (key === 'details') void exportDetails();
              },
            }}
          >
            <Button icon={<DownloadOutlined />}>导出</Button>
          </Dropdown>
        </Space>
      ) : null}

      {error ? <Empty description={error} /> : null}

      <Spin spinning={loading}>
        <Row gutter={[8, 8]}>
          {kpis.map((item) => (
            <Col key={item.label} xs={12} sm={12} md={6} xl={6} xxl={6}>
              <Card size="small" styles={{ body: { padding: '8px 10px' } }}>
                <div style={{ fontSize: 12, color: '#7b8592' }}>{item.label}</div>
                <div style={{ fontSize: 18, fontWeight: 600, lineHeight: 1.35 }}>{item.value}</div>
                <div style={{ fontSize: 11, color: '#9aa4ae' }}>{item.hint}</div>
              </Card>
            </Col>
          ))}
        </Row>

        <Row gutter={[8, 8]} style={{ marginTop: 4 }}>
          <Col xs={24} lg={16}>
            <Card size="small" title="会话量与服务水平趋势">
              {daily.length ? (
                <ReactECharts theme={chartTheme} option={trendOption} style={{ height: 250 }} notMerge lazyUpdate />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="所选区间没有会话" />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card size="small" title="满意度分布">
              {ratingDist.some((item) => item.count > 0) ? (
                <ReactECharts theme={chartTheme} option={ratingOption} style={{ height: 250 }} notMerge lazyUpdate />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本期没有评价" style={{ marginTop: 40 }} />
              )}
            </Card>
          </Col>
        </Row>

        <Row gutter={[8, 8]} style={{ marginTop: 4 }}>
          <Col xs={24} lg={10}>
            <Card size="small" title="24 小时咨询分布">
              {hourly.some((value) => value > 0) ? (
                <ReactECharts theme={chartTheme} option={hourlyOption} style={{ height: 230 }} notMerge lazyUpdate />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" style={{ marginTop: 44 }} />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={7}>
            <Card size="small" title="咨询主题分布">
              {subjects.length ? (
                <ReactECharts
                  theme={chartTheme}
                  option={rankOption.subject}
                  style={{ height: 230 }}
                  notMerge
                  lazyUpdate
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" style={{ marginTop: 44 }} />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={7}>
            <Card size="small" title="来源页面分布">
              {sources.length ? (
                <ReactECharts theme={chartTheme} option={rankOption.source} style={{ height: 230 }} notMerge lazyUpdate />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" style={{ marginTop: 44 }} />
              )}
            </Card>
          </Col>
        </Row>

        <Card size="small" title="坐席绩效" style={{ marginTop: 4 }}>
          <Table
            size="small"
            rowKey="agentId"
            columns={agentColumns}
            dataSource={agents}
            pagination={false}
            scroll={{ x: 1002 }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="所选区间没有坐席接待记录" /> }}
          />
        </Card>

        <Card
          size="small"
          title="数据明细"
          style={{ marginTop: 4 }}
          extra={
            <Space wrap size={8}>
              <Select
                size="small"
                style={{ width: 110 }}
                allowClear
                placeholder="全部状态"
                value={dmStatus}
                onChange={(value) => setDmStatus(value)}
                options={[
                  { value: 'waiting', label: '排队中' },
                  { value: 'serving', label: '接待中' },
                  { value: 'closed', label: '已结束' },
                ]}
              />
              <Select
                size="small"
                style={{ width: 110 }}
                allowClear
                placeholder="全部满意度"
                value={dmRating}
                onChange={(value) => setDmRating(value)}
                options={[1, 2, 3, 4, 5].map((star) => ({ value: String(star), label: `${star} 星` }))}
              />
              <Input.Search
                size="small"
                allowClear
                style={{ width: 190 }}
                placeholder="客户 / 手机 / 主题 / 工单号"
                defaultValue={dmKeyword}
                onSearch={(value) => setDmKeyword(value)}
              />
              <Button size="small" icon={<DownloadOutlined />} onClick={() => void exportDetails()} />
            </Space>
          }
        >
          <Table
            size="small"
            rowKey="id"
            loading={dmLoading}
            columns={detailColumns}
            dataSource={dmData?.items ?? []}
            scroll={{ x: 1900 }}
            pagination={{
              current: dmPage,
              pageSize: dmPageSize,
              total: dmData?.total ?? 0,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50, 100],
              showTotal: (total) => `共 ${total} 条`,
              onChange: (page, size) => {
                setDmPage(page);
                setDmPageSize(size);
              },
            }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的会话记录" /> }}
          />
        </Card>
      </Spin>
    </div>
  );
}
