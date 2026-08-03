import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Card,
  Col,
  List,
  Row,
  Space,
  Spin,
  Statistic,
  Tag,
  Typography,
  Empty,
  Avatar,
  Alert,
  Button,
} from 'antd';
import {
  ClockCircleOutlined,
  FileTextOutlined,
  CheckCircleOutlined,
  UserOutlined,
  ReloadOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import { biApi, dashboardApi } from '../api';
import type { Activity, DynamicRecord } from '../api';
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

interface Stats {
  total: number;
  todayNew: number;
  pending: number;
  assignedToMe: number;
  byStatus: Array<{ name: string; value: number }>;
}

const { Text } = Typography;

const METRIC_LABELS: Record<string, string> = {
  gmv: '成交额',
  orders: '订单量',
  impressions: '曝光量',
  clicks: '点击量',
  spend: '花费',
  conversions: '转化数',
  ctr: '点击率',
  cvr: '转化率',
  cpc: '单次点击成本',
  cpa: '单次转化成本',
  roas: 'ROAS',
  revenue: '收入',
  cost: '成本',
  profit: '利润',
};


export default function Dashboard() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [byStatus, setByStatus] = useState<Array<{ name: string; value: number }>>([]);
  const [byPriority, setByPriority] = useState<Array<{ name: string; value: number }>>([]);
  const [trend, setTrend] = useState<{ dates: string[]; values: number[] } | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [myTasks, setMyTasks] = useState<DynamicRecord[]>([]);
  const [dailyReport, setDailyReport] = useState<{
    shops: Array<{
      shopId: string;
      shopName: string;
      dashboards: Array<{
        dashboardType: string;
        dashboardName: string;
        kpis: Array<{ title: string; value: number; changePercent: number | null; changeStatus: string }>;
      }>;
    }>;
    generatedAt: string;
  } | null>(null);
  const [generatingReport, setGeneratingReport] = useState(false);

  const generateDailyReport = async () => {
    setGeneratingReport(true);
    try {
      const today = new Date();
      const endDate = today.toISOString().slice(0, 10);
      const startDate = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const shopsRes = await biApi.getShops({ limit: 100, offset: 0 });
      const shops = shopsRes.items || [];
      const dashboardTypes = [
        { type: 'operation', name: '运营看板' },
        { type: 'service', name: '客服看板' },
        { type: 'ad', name: '投放看板' },
      ];
      const reportShops = await Promise.all(
        shops.map(async (shop: any) => {
          const dashboards = await Promise.all(
            dashboardTypes.map(async (dt) => {
              try {
                const kpi = await biApi.getKpi({
                  shopId: shop.id,
                  dashboardType: dt.type,
                  periodType: 'daily',
                  startDate,
                  endDate,
                  metricFields: ['gmv', 'orders', 'impressions', 'clicks', 'spend', 'conversions'],
                });
                const metrics = kpi?.metrics || {};
                const kpis = Object.entries(metrics).map(([field, stat]: [string, any]) => ({
                  title: METRIC_LABELS[field] || field,
                  value: stat?.sum ?? 0,
                  changePercent: stat?.changePercent ?? null,
                  changeStatus: stat?.changeStatus ?? 'no_data',
                }));
                return { dashboardType: dt.type, dashboardName: dt.name, kpis };
              } catch {
                return { dashboardType: dt.type, dashboardName: dt.name, kpis: [] };
              }
            }),
          );
          return { shopId: shop.id, shopName: shop.name, dashboards };
        }),
      );
      setDailyReport({ shops: reportShops, generatedAt: new Date().toISOString() });
    } catch (e: any) {
      setError(e?.message ?? '生成日报失败');
    } finally {
      setGeneratingReport(false);
    }
  };

  const load = async () => {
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
      ]);
      const [s, status, priority, t, act, tasks] = results;
      if (s.status === 'fulfilled') setStats(s.value);
      if (status.status === 'fulfilled') setByStatus(status.value);
      if (priority.status === 'fulfilled') setByPriority(priority.value);
      if (t.status === 'fulfilled') setTrend(t.value);
      if (act.status === 'fulfilled') setActivities(act.value);
      if (tasks.status === 'fulfilled') setMyTasks(tasks.value);
      // 全部失败才报错，部分成功仍展示已有数据
      if (results.every((r) => r.status === 'rejected')) {
        const firstErr = results[0] as PromiseRejectedResult;
        setError(firstErr.reason?.message ?? '加载失败');
      }
    } catch (e: any) {
      setError(e?.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '60px 0' }}>
        <Spin size="large" tip="加载仪表盘..." />
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        type="error"
        message="加载失败"
        description={error}
        action={
          <Button size="small" onClick={load} icon={<ReloadOutlined />}>
            重试
          </Button>
        }
      />
    );
  }

  // 状态饼图配置
  const statusPieOption = {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, type: 'scroll' },
    series: [
      {
        type: 'pie',
        radius: ['40%', '70%'],
        avoidLabelOverlap: false,
        itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
        label: { show: false },
        emphasis: { label: { show: true, fontSize: 14, fontWeight: 'bold' } },
        data: byStatus.map((s) => ({
          name: STATUS_LABELS[s.name] ?? s.name,
          value: s.value,
        })),
      },
    ],
  };

  // 优先级柱状图
  const priorityBarOption = {
    tooltip: { trigger: 'axis' },
    grid: { left: 30, right: 20, top: 20, bottom: 30 },
    xAxis: {
      type: 'category',
      data: byPriority.map((p) => PRIORITY_LABELS[p.name] ?? p.name),
    },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      {
        type: 'bar',
        data: byPriority.map((p) => p.value),
        itemStyle: { color: '#1677ff', borderRadius: [4, 4, 0, 0] },
        barWidth: '40%',
      },
    ],
  };

  // 趋势线图
  const trendLineOption = {
    tooltip: { trigger: 'axis' },
    grid: { left: 30, right: 20, top: 20, bottom: 30 },
    xAxis: { type: 'category', data: trend?.dates ?? [], boundaryGap: false },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      {
        type: 'line',
        data: trend?.values ?? [],
        smooth: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 2, color: '#1677ff' },
        itemStyle: { color: '#1677ff' },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(22,119,255,0.25)' },
              { offset: 1, color: 'rgba(22,119,255,0)' },
            ],
          },
        },
      },
    ],
  };

  return (
    <div>
      {}
      <Row gutter={[16, 16]}>
        <Col xs={12} sm={12} md={6}>
          <Card>
            <Statistic
              title="工单总数"
              value={stats?.total ?? 0}
              prefix={<FileTextOutlined style={{ color: '#1677ff' }} />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={12} md={6}>
          <Card>
            <Statistic
              title="今日新增"
              value={stats?.todayNew ?? 0}
              prefix={<PlusOutlined style={{ color: '#52c41a' }} />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={12} md={6}>
          <Card>
            <Statistic
              title="待处理"
              value={stats?.pending ?? 0}
              prefix={<ClockCircleOutlined style={{ color: '#faad14' }} />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={12} md={6}>
          <Card>
            <Statistic
              title="分配给我"
              value={stats?.assignedToMe ?? 0}
              prefix={<UserOutlined style={{ color: '#722ed1' }} />}
            />
          </Card>
        </Col>
      </Row>

      {}
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} md={12}>
          <Card title="工单状态分布" size="small">
            {byStatus.length === 0 ? (
              <Empty description="暂无数据" />
            ) : (
              <ReactECharts option={statusPieOption} style={{ height: 300 }} />
            )}
          </Card>
        </Col>
        <Col xs={24} md={12}>
          <Card title="工单优先级" size="small">
            {byPriority.length === 0 ? (
              <Empty description="暂无数据" />
            ) : (
              <ReactECharts option={priorityBarOption} style={{ height: 300 }} />
            )}
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24}>
          <Card title="近 30 天创建趋势" size="small">
            <ReactECharts option={trendLineOption} style={{ height: 280 }} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24}>
          <Card
            size="small"
            title="数据日报"
            extra={
              <Space>
                {dailyReport && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    生成于 {new Date(dailyReport.generatedAt).toLocaleString('zh-CN')}
                  </Text>
                )}
                <Button
                  type="primary"
                  size="small"
                  icon={<FileTextOutlined />}
                  loading={generatingReport}
                  onClick={generateDailyReport}
                >
                  {dailyReport ? '重新生成' : '生成日报'}
                </Button>
                {dailyReport && (
                  <Button size="small" onClick={() => setDailyReport(null)}>关闭</Button>
                )}
              </Space>
            }
          >
            {dailyReport ? (
              <Row gutter={[16, 16]}>
                {dailyReport.shops.map((shop) => (
                  <Col xs={24} lg={12} key={shop.shopId}>
                    <Card
                      type="inner"
                      size="small"
                      title={shop.shopName}
                      style={{ marginBottom: 8 }}
                    >
                      {shop.dashboards.map((db) => (
                        <div key={db.dashboardType} style={{ marginBottom: 12 }}>
                          <Text strong style={{ fontSize: 13, color: '#1677ff' }}>{db.dashboardName}</Text>
                          {db.kpis.length === 0 ? (
                            <Text type="secondary" style={{ marginLeft: 12 }}>暂无数据</Text>
                          ) : (
                            <Row gutter={8} style={{ marginTop: 4 }}>
                              {db.kpis.map((kpi, i) => (
                                <Col span={6} key={i}>
                                  <Statistic
                                    title={kpi.title}
                                    value={kpi.value}
                                    precision={Number.isInteger(kpi.value) ? 0 : 2}
                                    valueStyle={{
                                      fontSize: 16,
                                      color: kpi.changeStatus === 'up' ? '#3f8600' : kpi.changeStatus === 'down' ? '#cf1322' : undefined,
                                    }}
                                    suffix={
                                      kpi.changePercent != null ? (
                                        <span style={{ fontSize: 11 }}>
                                          {kpi.changePercent >= 0 ? '↑' : '↓'}{Math.abs(kpi.changePercent).toFixed(1)}%
                                        </span>
                                      ) : null
                                    }
                                  />
                                </Col>
                              ))}
                            </Row>
                          )}
                        </div>
                      ))}
                    </Card>
                  </Col>
                ))}
              </Row>
            ) : (
              <Empty description="点击「生成日报」按钮生成数据总结" />
            )}
          </Card>
        </Col>
      </Row>

      {}
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} md={12}>
          <Card
            title="我的待办"
            size="small"
            extra={
              <Link to="/tickets">
                <Button type="link" size="small">
                  查看全部
                </Button>
              </Link>
            }
          >
            {myTasks.length === 0 ? (
              <Empty description="暂无待办" />
            ) : (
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
                        title={
                          <Link to={`/tickets/${item.id}`} style={{ fontSize: 13 }}>
                            {item.name}
                          </Link>
                        }
                        description={
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <Tag color={STATUS_COLORS[status] ?? 'default'}>
                              {STATUS_LABELS[status] ?? status}
                            </Tag>
                            <Tag color={PRIORITY_COLORS[priority] ?? 'default'}>
                              {PRIORITY_LABELS[priority] ?? priority}
                            </Tag>
                            <span style={{ fontSize: 12, color: '#999' }}>
                              更新于 {fromNow(item.updatedAt)}
                            </span>
                          </div>
                        }
                      />
                    </List.Item>
                  );
                }}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} md={12}>
          <Card title="最近活动" size="small">
            {activities.length === 0 ? (
              <Empty description="暂无活动" />
            ) : (
              <List
                dataSource={activities.slice(0, 10)}
                renderItem={(item) => (
                  <List.Item>
                    <List.Item.Meta
                      avatar={
                        <Avatar
                          size="small"
                          style={{ backgroundColor: getAvatarColor(item.user?.id) }}
                        >
                          {getAvatarText(fullName(item.user))}
                        </Avatar>
                      }
                      title={<span style={{ fontSize: 13 }}>{item.description}</span>}
                      description={
                        <span style={{ fontSize: 12, color: '#999' }}>
                          {fullName(item.user)} · {fromNow(item.createdAt)}
                        </span>
                      }
                    />
                  </List.Item>
                )}
              />
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
