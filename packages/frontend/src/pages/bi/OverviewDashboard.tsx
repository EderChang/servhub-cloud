import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Col,
  ConfigProvider,
  DatePicker,
  Empty,
  Input,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  AppstoreOutlined,
  ReloadOutlined,
  SearchOutlined,
  ShopOutlined,
  TableOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import KpiCard from './components/KpiCard';

import {
  biApi,
  type BiOverviewRecord,
  type BiOverviewSummary,
} from '../../api';

const { RangePicker } = DatePicker;
const { Title, Text } = Typography;

const AGGREGATION_LABELS: Record<string, string> = {
  sum: '求和',
  avg: '平均',
  count: '计数',
  max: '最大值',
  min: '最小值',
};

const EMPTY_SUMMARY: BiOverviewSummary = {
  totals: {
    datasetCount: 0,
    recordCount: 0,
    subjectCount: 0,
    dashboardCount: 0,
    shopCount: 0,
  },
  dateRange: { start: null, end: null },
  dashboardDistribution: [],
  dashboardCards: [],
  options: { dashboards: [], shops: [] },
  generatedAt: '',
};

function displayValue(value: unknown): string | number {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) return value.map(displayValue).join('、');
  if (typeof value === 'object') {
    const objectValue = value as Record<string, unknown>;
    if ('result' in objectValue) return displayValue(objectValue.result);
    if (typeof objectValue.text === 'string') return objectValue.text;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export default function OverviewDashboard() {
  const [dashboardType, setDashboardType] = useState('all');
  const [shopId, setShopId] = useState<string>();
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>([
    dayjs().subtract(29, 'day').startOf('day'),
    dayjs().endOf('day'),
  ]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const [summary, setSummary] = useState<BiOverviewSummary>(EMPTY_SUMMARY);
  const [records, setRecords] = useState<BiOverviewRecord[]>([]);
  const [recordFields, setRecordFields] = useState<string[]>([]);
  const [recordTotal, setRecordTotal] = useState(0);
  const [recordPage, setRecordPage] = useState(1);
  const [recordPageSize, setRecordPageSize] = useState(20);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [recordLoading, setRecordLoading] = useState(false);

  const baseParams = useMemo(() => ({
    dashboardType,
    shopId,
    startDate: dateRange?.[0].format('YYYY-MM-DD'),
    endDate: dateRange?.[1].format('YYYY-MM-DD'),
    search: search || undefined,
  }), [dashboardType, shopId, dateRange, search]);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const result = await biApi.getOverviewSummary(baseParams);
      // Keep the overview usable while an older backend is being restarted or
      // when a partially populated response is returned during migration.
      setSummary({
        ...EMPTY_SUMMARY,
        ...result,
        totals: { ...EMPTY_SUMMARY.totals, ...(result?.totals ?? {}) },
        dateRange: { ...EMPTY_SUMMARY.dateRange, ...(result?.dateRange ?? {}) },
        dashboardDistribution: result?.dashboardDistribution ?? [],
        dashboardCards: result?.dashboardCards ?? [],
        options: {
          ...EMPTY_SUMMARY.options,
          ...(result?.options ?? {}),
          dashboards: result?.options?.dashboards ?? [],
          shops: result?.options?.shops ?? [],
        },
      });
    } catch (error) {
      console.error('加载数据纵览汇总失败', error);
      message.error('数据纵览汇总加载失败');
    } finally {
      setSummaryLoading(false);
    }
  }, [baseParams]);

  const loadRecords = useCallback(async () => {
    setRecordLoading(true);
    try {
      const result = await biApi.getOverviewRecords({
        ...baseParams,
        page: recordPage,
        pageSize: recordPageSize,
      });
      setRecords(result.items ?? []);
      setRecordFields(result.fields ?? []);
      setRecordTotal(result.total ?? 0);
    } catch (error) {
      console.error('加载纵览明细失败', error);
      message.error('数据明细加载失败');
    } finally {
      setRecordLoading(false);
    }
  }, [baseParams, recordPage, recordPageSize]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, refreshKey]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords, refreshKey]);

  const resetPages = () => {
    setRecordPage(1);
  };

  const applySearch = (value: string) => {
    setSearch(value.trim());
    resetPages();
  };

  const recordColumns = useMemo<ColumnsType<BiOverviewRecord>>(() => [
    {
      title: '看板',
      dataIndex: 'dashboardName',
      key: 'dashboardName',
      width: 130,
      fixed: 'left',
      align: 'center',
      render: (value: string) => <Tag color="cyan">{value}</Tag>,
    },
    {
      title: '店铺',
      dataIndex: 'shopName',
      key: 'shopName',
      width: 140,
      fixed: 'left',
      ellipsis: true,
      align: 'center',
    },
    { title: '日期', dataIndex: 'recordDate', key: 'recordDate', width: 110, align: 'center' },
    { title: '主体', dataIndex: 'subjectName', key: 'subjectName', width: 150, ellipsis: true, align: 'center', render: displayValue },
    { title: '主体标识', dataIndex: 'subjectKey', key: 'subjectKey', width: 140, ellipsis: true, align: 'center', render: displayValue },
    { title: '分组', dataIndex: 'groupKey', key: 'groupKey', width: 130, ellipsis: true, align: 'center', render: displayValue },
    ...recordFields.map((field) => ({
      title: field,
      key: `data.${field}`,
      width: 150,
      ellipsis: true,
      align: 'center' as const,
      render: (_: unknown, item: BiOverviewRecord) => displayValue(item.data[field]),
    })),
  ], [recordFields]);

  const totalRecords = summary.totals.recordCount;
  const visibleDashboardCards = (summary.dashboardCards ?? []).filter((item) =>
    dashboardType === 'all' || item.key === dashboardType
  );

  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>数据纵览</Title>
        <Text type="secondary">统一查看所有业务看板的核心指标与数据明细</Text>
      </div>

      <div style={{ background: '#fff', border: '1px solid #f0f0f0', borderRadius: 6, padding: 16, marginBottom: 16 }}>
        <Space size={[12, 12]} wrap>
          <Select
            aria-label="看板分类"
            value={dashboardType}
            style={{ width: 180 }}
            onChange={(value) => { setDashboardType(value); resetPages(); }}
            options={[
              { value: 'all', label: '全部看板' },
              ...(summary.options?.dashboards ?? []).map((item) => ({ value: item.key, label: item.name })),
            ]}
          />
          <Select
            aria-label="店铺"
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部店铺"
            value={shopId}
            style={{ width: 180 }}
            onChange={(value) => { setShopId(value); resetPages(); }}
            options={(summary.options?.shops ?? []).map((item) => ({
              value: item.id,
              label: `${item.name} · ${item.platform}`,
            }))}
          />
          <RangePicker
            value={dateRange}
            allowClear
            onChange={(value) => {
              setDateRange(value && value[0] && value[1] ? [value[0], value[1]] : null);
              resetPages();
            }}
          />
          <Input.Search
            allowClear
            value={searchInput}
            prefix={<SearchOutlined />}
            placeholder="搜索主体、分组或字段值"
            style={{ width: 300 }}
            onChange={(event) => setSearchInput(event.target.value)}
            onSearch={applySearch}
          />
          <Button icon={<ReloadOutlined />} onClick={() => setRefreshKey((value) => value + 1)}>
            刷新
          </Button>
        </Space>
      </div>

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={8}>
          <Card size="small" loading={summaryLoading}>
            <Statistic title="数据记录" value={summary.totals.recordCount} prefix={<TableOutlined />} />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small" loading={summaryLoading}>
            <Statistic title="业务主体" value={summary.totals.subjectCount} prefix={<TeamOutlined />} />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small" loading={summaryLoading}>
            <Statistic
              title="覆盖范围"
              value={summary.totals.dashboardCount}
              suffix={`看板 / ${summary.totals.shopCount} 店铺`}
              prefix={<AppstoreOutlined />}
            />
          </Card>
        </Col>
      </Row>

      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
          <Text strong><AppstoreOutlined /> 看板数据卡片</Text>
          <Text type="secondary">
            {dashboardType === 'all' ? '按看板分类展示' : '当前看板指标'}
          </Text>
        </div>
        {visibleDashboardCards.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前条件下暂无指标卡片" />
        ) : (
          visibleDashboardCards.map((dashboard) => (
            <div key={dashboard.key} style={{ marginBottom: 16 }}>
              {dashboardType === 'all' && (
                <Space size={8} style={{ marginBottom: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: dashboard.color, display: 'inline-block' }} />
                  <Text>{dashboard.name}</Text>
                </Space>
              )}
              <Row gutter={[12, 12]}>
                {dashboard.cards.map((card) => (
                  <Col xs={24} sm={12} lg={6} key={`${dashboard.key}-${card.field}`}>
                    <KpiCard
                      title={card.title}
                      value={card.value}
                      avg={card.avg}
                      count={card.count}
                      changePercent={card.changePercent}
                      changeStatus={card.changeStatus}
                      color={card.color}
                      precision={Number.isInteger(card.value) ? 0 : 2}
                      subLabel={AGGREGATION_LABELS[card.aggregation] ?? '求和'}
                      description={`字段：${card.field}；计算：${AGGREGATION_LABELS[card.aggregation] ?? '求和'}`}
                      loading={summaryLoading}
                    />
                  </Col>
                ))}
              </Row>
            </div>
          ))
        )}
      </div>

      <div style={{ background: '#fff', border: '1px solid #f0f0f0', borderRadius: 6, padding: 16, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
          <Text strong>看板分类分布</Text>
          <Text type="secondary">
            数据范围：{summary.dateRange.start || '-'} 至 {summary.dateRange.end || '-'}
          </Text>
        </div>
        {(summary.dashboardDistribution ?? []).length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前条件下暂无数据" />
        ) : (
          <Row gutter={[20, 12]}>
            {(summary.dashboardDistribution ?? []).map((item) => (
              <Col xs={24} md={12} key={item.key}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 4 }}>
                  <Space size={8}>
                    <span style={{ width: 8, height: 8, borderRadius: 2, background: item.color, display: 'inline-block' }} />
                    <Text>{item.name}</Text>
                  </Space>
                  <Text type="secondary">
                    {item.recordCount.toLocaleString('zh-CN')} 条记录
                  </Text>
                </div>
                <Progress
                  percent={totalRecords > 0 ? Math.round((item.recordCount / totalRecords) * 100) : 0}
                  showInfo={false}
                  strokeColor={item.color}
                  trailColor="#f0f0f0"
                  size="small"
                />
              </Col>
            ))}
          </Row>
        )}
      </div>

      <div style={{ background: '#fff', border: '1px solid #f0f0f0', borderRadius: 6, padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <Text strong><ShopOutlined /> 跨看板数据明细</Text>
          <Text type="secondary">共 {recordTotal.toLocaleString('zh-CN')} 条</Text>
        </div>
        <ConfigProvider
          theme={{
            components: {
              Table: {
                headerBg: '#e7edf4',
                headerColor: '#26384d',
                headerSplitColor: '#cbd5e1',
                rowHoverBg: '#f5f8fb',
              },
            },
          }}
        >
          <Table
            className="bi-overview-detail-table"
            rowKey="id"
            size="small"
            sticky
            loading={recordLoading}
            columns={recordColumns}
            dataSource={records}
            scroll={{ x: 'max-content', y: 520 }}
            pagination={{
              current: recordPage,
              pageSize: recordPageSize,
              total: recordTotal,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (total) => `共 ${total} 条记录`,
              onChange: (page, size) => {
                setRecordPage(page);
                setRecordPageSize(size);
              },
            }}
          />
        </ConfigProvider>
      </div>
    </div>
  );
}
