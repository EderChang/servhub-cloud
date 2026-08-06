import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Empty,
  List,
  Modal,
  Space,
  Spin,
  Statistic,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  BarChartOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  FileTextOutlined,
  FundOutlined,
  HistoryOutlined,
  PieChartOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
  UnorderedListOutlined,
  UndoOutlined,
  UserOutlined,
  DatabaseOutlined,
  ShopOutlined,
} from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import { biApi, dashboardApi } from '../api';
import type { Activity, BiOverviewSummary, DynamicRecord } from '../api';
import DashboardGrid, {
  type DashboardWidgetConfig,
  type DashboardWidgetTemplate,
} from './bi/components/DashboardGrid';
import {
  fromNow,
  fullName,
  getAvatarColor,
  getAvatarText,
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
} from '../utils';
import { useAuthStore } from '../stores/auth';

interface Stats {
  total: number;
  todayNew: number;
  pending: number;
  assignedToMe: number;
  byStatus: Array<{ name: string; value: number }>;
}

type HomeWidgetSource =
  | 'total'
  | 'todayNew'
  | 'pending'
  | 'assignedToMe'
  | 'status'
  | 'priority'
  | 'trend'
  | 'tasks'
  | 'activities'
  | 'biRecords'
  | 'biSubjects'
  | 'biShops'
  | 'biDashboards'
  | 'biTrend'
  | 'biDistribution';

const { Text, Title } = Typography;

const DEFAULT_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'home-total', type: 'kpi', title: '工单总数', x: 0, y: 0, w: 12, h: 5, config: { source: 'total' } },
  { id: 'home-today', type: 'kpi', title: '今日新增', x: 12, y: 0, w: 12, h: 5, config: { source: 'todayNew' } },
  { id: 'home-pending', type: 'kpi', title: '待处理', x: 24, y: 0, w: 12, h: 5, config: { source: 'pending' } },
  { id: 'home-assigned', type: 'kpi', title: '分配给我', x: 36, y: 0, w: 12, h: 5, config: { source: 'assignedToMe' } },
  { id: 'home-status', type: 'pie', title: '工单状态分布', x: 0, y: 5, w: 24, h: 10, config: { source: 'status' } },
  { id: 'home-priority', type: 'bar', title: '工单优先级', x: 24, y: 5, w: 24, h: 10, config: { source: 'priority' } },
  { id: 'home-trend', type: 'line', title: '近 30 天创建趋势', x: 0, y: 15, w: 48, h: 9, config: { source: 'trend' } },
  { id: 'home-bi-records', type: 'kpi', title: '看板数据记录', x: 0, y: 24, w: 12, h: 5, config: { source: 'biRecords' } },
  { id: 'home-bi-subjects', type: 'kpi', title: '业务主体', x: 12, y: 24, w: 12, h: 5, config: { source: 'biSubjects' } },
  { id: 'home-bi-shops', type: 'kpi', title: '经营店铺', x: 24, y: 24, w: 12, h: 5, config: { source: 'biShops' } },
  { id: 'home-bi-dashboards', type: 'kpi', title: '数据看板', x: 36, y: 24, w: 12, h: 5, config: { source: 'biDashboards' } },
  { id: 'home-bi-trend', type: 'line', title: '电商数据记录趋势', x: 0, y: 29, w: 30, h: 10, config: { source: 'biTrend' } },
  { id: 'home-bi-distribution', type: 'pie', title: '看板数据分布', x: 30, y: 29, w: 18, h: 10, config: { source: 'biDistribution' } },
  { id: 'home-tasks', type: 'table', title: '我的待办', x: 0, y: 39, w: 24, h: 12, config: { source: 'tasks' } },
  { id: 'home-activities', type: 'table', title: '最近活动', x: 24, y: 39, w: 24, h: 12, config: { source: 'activities' } },
];

const WIDGET_TEMPLATES: DashboardWidgetTemplate[] = [
  { key: 'total', label: '工单总数', icon: <FileTextOutlined />, type: 'kpi', title: '工单总数', w: 12, h: 5, config: { source: 'total' } },
  { key: 'todayNew', label: '今日新增', icon: <PlusOutlined />, type: 'kpi', title: '今日新增', w: 12, h: 5, config: { source: 'todayNew' } },
  { key: 'pending', label: '待处理', icon: <ClockCircleOutlined />, type: 'kpi', title: '待处理', w: 12, h: 5, config: { source: 'pending' } },
  { key: 'assignedToMe', label: '分配给我', icon: <UserOutlined />, type: 'kpi', title: '分配给我', w: 12, h: 5, config: { source: 'assignedToMe' } },
  { key: 'status', label: '工单状态分布', icon: <PieChartOutlined />, type: 'pie', title: '工单状态分布', w: 24, h: 10, config: { source: 'status' } },
  { key: 'priority', label: '工单优先级', icon: <BarChartOutlined />, type: 'bar', title: '工单优先级', w: 24, h: 10, config: { source: 'priority' } },
  { key: 'trend', label: '创建趋势', icon: <FundOutlined />, type: 'line', title: '近 30 天创建趋势', w: 48, h: 9, config: { source: 'trend' } },
  { key: 'tasks', label: '我的待办', icon: <UnorderedListOutlined />, type: 'table', title: '我的待办', w: 24, h: 12, config: { source: 'tasks' } },
  { key: 'activities', label: '最近活动', icon: <HistoryOutlined />, type: 'table', title: '最近活动', w: 24, h: 12, config: { source: 'activities' } },
  { key: 'biRecords', label: '看板数据记录', icon: <DatabaseOutlined />, type: 'kpi', title: '看板数据记录', w: 12, h: 5, config: { source: 'biRecords' } },
  { key: 'biSubjects', label: '业务主体', icon: <FundOutlined />, type: 'kpi', title: '业务主体', w: 12, h: 5, config: { source: 'biSubjects' } },
  { key: 'biShops', label: '经营店铺', icon: <ShopOutlined />, type: 'kpi', title: '经营店铺', w: 12, h: 5, config: { source: 'biShops' } },
  { key: 'biDashboards', label: '数据看板数量', icon: <BarChartOutlined />, type: 'kpi', title: '数据看板', w: 12, h: 5, config: { source: 'biDashboards' } },
  { key: 'biTrend', label: '电商数据趋势', icon: <FundOutlined />, type: 'line', title: '电商数据记录趋势', w: 30, h: 10, config: { source: 'biTrend' } },
  { key: 'biDistribution', label: '看板数据分布', icon: <PieChartOutlined />, type: 'pie', title: '看板数据分布', w: 18, h: 10, config: { source: 'biDistribution' } },
];

function isBiWidget(widget: DashboardWidgetConfig) {
  return String(widget.config?.source ?? '').startsWith('bi');
}

function cloneDefaultWidgets(includeBi = true) {
  return DEFAULT_WIDGETS.filter((widget) => includeBi || !isBiWidget(widget)).map((widget) => ({
    ...widget,
    config: { ...widget.config },
  }));
}

export default function Dashboard() {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canReadBi = hasPermission('BiDashboard', 'read');
  const [loading, setLoading] = useState(true);
  const [layoutLoaded, setLayoutLoaded] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [byStatus, setByStatus] = useState<Array<{ name: string; value: number }>>([]);
  const [byPriority, setByPriority] = useState<Array<{ name: string; value: number }>>([]);
  const [trend, setTrend] = useState<{ dates: string[]; values: number[] } | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [myTasks, setMyTasks] = useState<DynamicRecord[]>([]);
  const [biSummary, setBiSummary] = useState<BiOverviewSummary | null>(null);
  const [widgets, setWidgets] = useState<DashboardWidgetConfig[]>(() => cloneDefaultWidgets(canReadBi));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const results = await Promise.allSettled([
        dashboardApi.stats(),
        dashboardApi.ticketsByStatus(),
        dashboardApi.ticketsByPriority(),
        dashboardApi.ticketsTrend(),
        dashboardApi.recentActivities(10),
        dashboardApi.myTasks(),
        dashboardApi.getLayout(),
        canReadBi ? biApi.getOverviewSummary() : Promise.resolve(null),
      ]);
      const [statsResult, statusResult, priorityResult, trendResult, activityResult, taskResult, layoutResult, biResult] = results;
      if (statsResult.status === 'fulfilled') setStats(statsResult.value);
      if (statusResult.status === 'fulfilled') setByStatus(statusResult.value);
      if (priorityResult.status === 'fulfilled') setByPriority(priorityResult.value);
      if (trendResult.status === 'fulfilled') setTrend(trendResult.value);
      if (activityResult.status === 'fulfilled') setActivities(activityResult.value);
      if (taskResult.status === 'fulfilled') setMyTasks(taskResult.value);
      if (layoutResult.status === 'fulfilled') {
        setWidgets(
          layoutResult.value.customized
            ? layoutResult.value.widgets as DashboardWidgetConfig[]
            : cloneDefaultWidgets(canReadBi),
        );
      } else {
        setWidgets(cloneDefaultWidgets(canReadBi));
      }
      setLayoutLoaded(true);
      if (biResult.status === 'fulfilled') setBiSummary(biResult.value);

      if (results.slice(0, 6).every((result) => result.status === 'rejected')) {
        const firstError = results[0] as PromiseRejectedResult;
        setError(firstError.reason?.message ?? '加载失败');
      }
    } catch (caught) {
      const currentError = caught as { message?: string };
      setError(currentError.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  }, [canReadBi]);

  useEffect(() => {
    void load();
  }, [load]);

  const statusPieOption = useMemo(() => ({
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, type: 'scroll' },
    series: [{
      type: 'pie',
      radius: ['40%', '70%'],
      itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
      label: { show: false },
      emphasis: { label: { show: true, fontSize: 14, fontWeight: 'bold' } },
      data: byStatus.map((item) => ({
        name: STATUS_LABELS[item.name] ?? item.name,
        value: item.value,
      })),
    }],
  }), [byStatus]);

  const priorityBarOption = useMemo(() => ({
    tooltip: { trigger: 'axis' },
    grid: { left: 30, right: 20, top: 20, bottom: 30 },
    xAxis: {
      type: 'category',
      data: byPriority.map((item) => PRIORITY_LABELS[item.name] ?? item.name),
    },
    yAxis: { type: 'value', minInterval: 1 },
    series: [{
      type: 'bar',
      data: byPriority.map((item) => item.value),
      itemStyle: { color: '#1677ff', borderRadius: [4, 4, 0, 0] },
      barWidth: '40%',
    }],
  }), [byPriority]);

  const trendLineOption = useMemo(() => ({
    tooltip: { trigger: 'axis' },
    grid: { left: 30, right: 20, top: 20, bottom: 30 },
    xAxis: { type: 'category', data: trend?.dates ?? [], boundaryGap: false },
    yAxis: { type: 'value', minInterval: 1 },
    series: [{
      type: 'line',
      data: trend?.values ?? [],
      smooth: true,
      symbol: 'circle',
      symbolSize: 6,
      lineStyle: { width: 2, color: '#1677ff' },
      itemStyle: { color: '#1677ff' },
      areaStyle: {
        color: {
          type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [
            { offset: 0, color: 'rgba(22,119,255,0.25)' },
            { offset: 1, color: 'rgba(22,119,255,0)' },
          ],
        },
      },
    }],
  }), [trend]);

  const biTrendOption = useMemo(() => ({
    color: biSummary?.recordTrend.series.map((item) => item.color) ?? ['#1677ff'],
    tooltip: { trigger: 'axis', axisPointer: { type: 'line' } },
    legend: { top: 0, type: 'scroll' },
    grid: { left: 42, right: 18, top: 42, bottom: 30 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: biSummary?.recordTrend.categories ?? [],
      axisLine: { lineStyle: { color: '#d9d9d9' } },
    },
    yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { type: 'dashed', color: '#eef2f7' } } },
    series: (biSummary?.recordTrend.series ?? []).map((item) => ({
      name: item.name,
      type: 'line',
      data: item.data,
      smooth: true,
      symbol: 'none',
      lineStyle: { width: 2.5 },
      areaStyle: { opacity: 0.08 },
    })),
  }), [biSummary]);

  const biDistributionOption = useMemo(() => ({
    tooltip: { trigger: 'item', formatter: '{b}<br/>{c} 条 · {d}%' },
    legend: { bottom: 0, type: 'scroll' },
    series: [{
      type: 'pie',
      radius: ['48%', '72%'],
      center: ['50%', '43%'],
      label: { show: false },
      itemStyle: { borderColor: '#fff', borderWidth: 3, borderRadius: 8 },
      data: (biSummary?.dashboardDistribution ?? []).map((item) => ({
        name: item.name,
        value: item.recordCount,
        itemStyle: { color: item.color },
      })),
    }],
  }), [biSummary]);

  const saveWidgets = useCallback(async (nextWidgets: DashboardWidgetConfig[]) => {
    setWidgets(nextWidgets);
    setSavingLayout(true);
    try {
      await dashboardApi.updateLayout(nextWidgets);
    } catch {
      message.error('仪表盘布局保存失败，请稍后重试');
    } finally {
      setSavingLayout(false);
    }
  }, []);

  const resetLayout = useCallback(() => {
    Modal.confirm({
      title: '恢复默认仪表盘？',
      content: '当前的组件顺序、大小和显示设置将恢复为系统默认。',
      okText: '恢复默认',
      cancelText: '取消',
      onOk: () => saveWidgets(cloneDefaultWidgets(canReadBi)),
    });
  }, [canReadBi, saveWidgets]);

  const renderWidget = useCallback((widget: DashboardWidgetConfig) => {
    const source = widget.config?.source as HomeWidgetSource | undefined;
    const kpiConfig: Partial<Record<HomeWidgetSource, {
      value: number;
      icon: React.ReactNode;
      color: string;
    }>> = {
      total: { value: stats?.total ?? 0, icon: <FileTextOutlined />, color: '#1677ff' },
      todayNew: { value: stats?.todayNew ?? 0, icon: <PlusOutlined />, color: '#52c41a' },
      pending: { value: stats?.pending ?? 0, icon: <ClockCircleOutlined />, color: '#faad14' },
      assignedToMe: { value: stats?.assignedToMe ?? 0, icon: <UserOutlined />, color: '#722ed1' },
      biRecords: { value: biSummary?.totals.recordCount ?? 0, icon: <DatabaseOutlined />, color: '#13c2c2' },
      biSubjects: { value: biSummary?.totals.subjectCount ?? 0, icon: <FundOutlined />, color: '#2f54eb' },
      biShops: { value: biSummary?.totals.shopCount ?? 0, icon: <ShopOutlined />, color: '#fa8c16' },
      biDashboards: { value: biSummary?.totals.dashboardCount ?? 0, icon: <BarChartOutlined />, color: '#eb2f96' },
    };
    const kpi = source ? kpiConfig[source] : undefined;
    if (kpi) {
      return (
        <Card
          style={{ height: '100%' }}
          styles={{ body: { height: '100%', display: 'flex', alignItems: 'center' } }}
        >
          <Statistic
            title={widget.title}
            value={kpi.value}
            prefix={<span style={{ color: kpi.color }}>{kpi.icon}</span>}
          />
        </Card>
      );
    }

    if (source === 'status' || source === 'priority' || source === 'trend') {
      const empty = source === 'status'
        ? byStatus.length === 0
        : source === 'priority'
          ? byPriority.length === 0
          : !trend?.dates.length;
      const option = source === 'status'
        ? statusPieOption
        : source === 'priority'
          ? priorityBarOption
          : trendLineOption;
      return (
        <Card
          title={widget.title}
          size="small"
          style={{ height: '100%' }}
          styles={{ body: { height: 'calc(100% - 39px)', padding: 10 } }}
        >
          {empty ? (
            <Empty description="暂无数据" style={{ paddingTop: 30 }} />
          ) : (
            <ReactECharts option={option} style={{ height: '100%', minHeight: 160 }} />
          )}
        </Card>
      );
    }

    if (source === 'biTrend' || source === 'biDistribution') {
      const empty = source === 'biTrend'
        ? !(biSummary?.recordTrend.categories.length && biSummary.recordTrend.series.length)
        : !(biSummary?.dashboardDistribution.some((item) => item.recordCount > 0));
      return (
        <Card
          className="bi-visual-card"
          title={widget.title}
          size="small"
          style={{ height: '100%' }}
          extra={<Link to="/bi/overview">进入数据纵览</Link>}
          styles={{ body: { height: 'calc(100% - 39px)', padding: 10 } }}
        >
          {empty ? (
            <Empty description={canReadBi ? '暂无数据看板数据' : '暂无数据看板访问权限'} style={{ paddingTop: 30 }} />
          ) : (
            <ReactECharts
              option={source === 'biTrend' ? biTrendOption : biDistributionOption}
              style={{ height: '100%', minHeight: 160 }}
            />
          )}
        </Card>
      );
    }

    if (source === 'tasks') {
      return (
        <Card
          title={widget.title}
          size="small"
          style={{ height: '100%' }}
          extra={<Link to="/tickets">查看全部</Link>}
          styles={{ body: { height: 'calc(100% - 39px)', overflow: 'auto' } }}
        >
          {myTasks.length === 0 ? <Empty description="暂无待办" /> : (
            <List
              dataSource={myTasks.slice(0, 10)}
              renderItem={(item) => {
                const data = (item.data ?? {}) as Record<string, unknown>;
                const status = String(data.status ?? 'unknown');
                const priority = String(data.priority ?? 'normal');
                return (
                  <List.Item>
                    <List.Item.Meta
                      avatar={<FileTextOutlined style={{ color: '#1677ff', fontSize: 18 }} />}
                      title={<Link to={`/tickets/${item.id}`}>{item.name}</Link>}
                      description={
                        <Space size={4} wrap>
                          <Tag color={STATUS_COLORS[status] ?? 'default'}>{STATUS_LABELS[status] ?? status}</Tag>
                          <Tag color={PRIORITY_COLORS[priority] ?? 'default'}>{PRIORITY_LABELS[priority] ?? priority}</Tag>
                          <Text type="secondary">更新于 {fromNow(item.updatedAt)}</Text>
                        </Space>
                      }
                    />
                  </List.Item>
                );
              }}
            />
          )}
        </Card>
      );
    }

    if (source === 'activities') {
      return (
        <Card
          title={widget.title}
          size="small"
          style={{ height: '100%' }}
          styles={{ body: { height: 'calc(100% - 39px)', overflow: 'auto' } }}
        >
          {activities.length === 0 ? <Empty description="暂无活动" /> : (
            <List
              dataSource={activities.slice(0, 10)}
              renderItem={(item) => (
                <List.Item>
                  <List.Item.Meta
                    avatar={
                      <Avatar size="small" style={{ backgroundColor: getAvatarColor(item.user?.id) }}>
                        {getAvatarText(fullName(item.user))}
                      </Avatar>
                    }
                    title={item.description}
                    description={<Text type="secondary">{fullName(item.user)} · {fromNow(item.createdAt)}</Text>}
                  />
                </List.Item>
              )}
            />
          )}
        </Card>
      );
    }

    return <Card style={{ height: '100%' }}><Empty description="未知组件" /></Card>;
  }, [activities, biDistributionOption, biSummary, biTrendOption, byPriority.length, byStatus.length, canReadBi, myTasks, priorityBarOption, stats, statusPieOption, trend, trendLineOption]);

  if (loading) {
    return <div style={{ textAlign: 'center', padding: '60px 0' }}><Spin size="large" tip="加载仪表盘..." /></div>;
  }

  if (error) {
    return (
      <Alert
        type="error"
        message="加载失败"
        description={error}
        action={<Button size="small" onClick={() => void load()} icon={<ReloadOutlined />}>重试</Button>}
      />
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 16 }}>
        <div>
          <Title level={3} style={{ margin: 0 }}>仪表盘</Title>
          <Text type="secondary">
            {customizing ? '可拖拽组件、调整大小、修改标题或增删模块' : '工单运营、个人待办与电商数据看板综合概览'}
          </Text>
        </div>
        <Space wrap>
          {savingLayout && <Text type="secondary">正在保存…</Text>}
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
          {customizing && <Button icon={<UndoOutlined />} onClick={resetLayout}>恢复默认</Button>}
          <Button
            type={customizing ? 'primary' : 'default'}
            icon={customizing ? <CheckOutlined /> : <SettingOutlined />}
            onClick={() => setCustomizing((value) => !value)}
          >
            {customizing ? '完成自定义' : '自定义仪表盘'}
          </Button>
        </Space>
      </div>

      {!layoutLoaded ? (
        <div style={{ textAlign: 'center', padding: 60 }}><Spin /></div>
      ) : (
        <DashboardGrid
          widgets={widgets}
          onChange={(nextWidgets) => void saveWidgets(nextWidgets)}
          renderWidget={renderWidget}
          editable={customizing}
          widgetTemplates={canReadBi ? WIDGET_TEMPLATES : WIDGET_TEMPLATES.filter((template) => !String(template.config?.source ?? '').startsWith('bi'))}
          showDataConfiguration={false}
        />
      )}
    </div>
  );
}
