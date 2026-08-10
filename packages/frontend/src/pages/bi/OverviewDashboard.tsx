import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  message,
} from 'antd';
import {
  DownloadOutlined,
  PictureOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import DashboardHeader from './components/DashboardHeader';
import DashboardGrid, { type DashboardWidgetConfig } from './components/DashboardGrid';
import KpiCard from './components/KpiCard';
import LineChart from './components/LineChart';
import BarChart from './components/BarChart';
import PieChart from './components/PieChart';
import {
  biApi,
  type BiOverviewRecord,
  type BiOverviewSummary,
} from '../../api';
import { useAuthStore } from '../../stores/auth';

const { RangePicker } = DatePicker;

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
  recordTrend: { categories: [], series: [] },
  options: { dashboards: [], shops: [] },
  generatedAt: '',
};

const DEFAULT_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'overview-records', type: 'kpi', title: '数据记录', x: 0, y: 0, w: 12, h: 5, config: { metricField: 'recordCount' } },
  { id: 'overview-subjects', type: 'kpi', title: '业务主体', x: 12, y: 0, w: 12, h: 5, config: { metricField: 'subjectCount' } },
  { id: 'overview-dashboards', type: 'kpi', title: '看板数量', x: 24, y: 0, w: 12, h: 5, config: { metricField: 'dashboardCount' } },
  { id: 'overview-shops', type: 'kpi', title: '店铺数量', x: 36, y: 0, w: 12, h: 5, config: { metricField: 'shopCount' } },
  { id: 'overview-trend', type: 'line', title: '跨看板记录趋势', x: 0, y: 5, w: 24, h: 10, config: { metricField: 'recordCount', groupField: 'dashboardName' } },
  { id: 'overview-pie', type: 'pie', title: '看板记录分布', x: 24, y: 5, w: 12, h: 10, config: { metricField: 'recordCount', groupField: 'dashboardName' } },
  { id: 'overview-bar', type: 'bar', title: '看板数据量排行', x: 36, y: 5, w: 12, h: 10, config: { metricField: 'recordCount', groupField: 'dashboardName' } },
  {
    id: 'overview-table',
    type: 'table',
    title: '跨看板数据明细',
    x: 0,
    y: 15,
    w: 48,
    h: 14,
    config: { visibleFields: ['gmv', 'orders', 'clicks', 'impressions', 'conversions'] },
  },
];

const TOTAL_LABELS: Record<keyof BiOverviewSummary['totals'], string> = {
  datasetCount: '数据集数量',
  recordCount: '数据记录数',
  subjectCount: '业务主体数',
  dashboardCount: '看板数量',
  shopCount: '店铺数量',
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
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function createDashboardSnapshot(root: HTMLElement) {
  const clone = root.cloneNode(true) as HTMLElement;
  const originalCanvases = root.querySelectorAll('canvas');
  const clonedCanvases = clone.querySelectorAll('canvas');
  originalCanvases.forEach((canvas, index) => {
    try {
      const image = document.createElement('img');
      image.src = canvas.toDataURL('image/png');
      image.style.cssText = canvas.getAttribute('style') || 'width:100%;height:100%';
      clonedCanvases[index]?.replaceWith(image);
    } catch {
      // 某些浏览器禁止读取受污染画布；保留原画布容器。
    }
  });
  clone.querySelectorAll('.widget-actions,.widget-drag-handle,.widget-resize-handle,.overview-edit-actions').forEach((node) => node.remove());
  const styles = Array.from(document.styleSheets).map((sheet) => {
    try { return Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n'); } catch { return ''; }
  }).join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>数据纵览快照</title><style>${styles}\n*{box-sizing:border-box}html,body{margin:0;max-width:100%;overflow-x:hidden;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}.snapshot-root{width:100%;max-width:1440px;margin:0 auto;padding:16px;background:#f5f5f5;overflow:hidden}.snapshot-root img,.snapshot-root svg,.snapshot-root canvas{max-width:100%!important}.snapshot-root .dashboard-grid{min-width:0!important;max-width:100%!important}.snapshot-root .dashboard-widget-shell{min-width:0!important;max-width:100%!important}.snapshot-root .ant-table-wrapper{max-width:100%;overflow:auto}.snapshot-root .ant-table-cell{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}@media(max-width:900px){.snapshot-root{padding:10px}.snapshot-root .dashboard-grid{display:block!important;height:auto!important}.snapshot-root .dashboard-widget-shell{position:relative!important;inset:auto!important;width:100%!important;height:auto!important;min-height:260px;margin-bottom:12px}}</style></head><body><main class="snapshot-root">${clone.outerHTML}</main></body></html>`;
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
  const [summary, setSummary] = useState<BiOverviewSummary>(EMPTY_SUMMARY);
  const [records, setRecords] = useState<BiOverviewRecord[]>([]);
  const [recordFields, setRecordFields] = useState<string[]>([]);
  const [recordFieldTypes, setRecordFieldTypes] = useState<Record<string, 'string' | 'number' | 'date' | 'boolean'>>({});
  const [recordTotal, setRecordTotal] = useState(0);
  const [recordPage, setRecordPage] = useState(1);
  const [recordPageSize, setRecordPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [recordLoading, setRecordLoading] = useState(false);
  const [widgets, setWidgets] = useState<DashboardWidgetConfig[]>(DEFAULT_WIDGETS);
  const [layoutLoaded, setLayoutLoaded] = useState(false);
  const snapshotRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<number>();
  const recordRequestIdRef = useRef(0);
  const layoutRequestIdRef = useRef(0);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canCustomize = hasPermission('BiDashboard', 'update');
  const canExport = hasPermission('BiDashboard', 'export');
  const layoutScope = useMemo(() => (
    shopId && dashboardType !== 'all'
      ? { shopId, dashboardType }
      : null
  ), [dashboardType, shopId]);

  const baseParams = useMemo(() => ({
    dashboardType,
    shopId,
    startDate: dateRange?.[0].format('YYYY-MM-DD'),
    endDate: dateRange?.[1].format('YYYY-MM-DD'),
    search: search || undefined,
  }), [dashboardType, shopId, dateRange, search]);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const result = await biApi.getOverviewSummary(baseParams);
      setSummary({
        ...EMPTY_SUMMARY,
        ...result,
        totals: { ...EMPTY_SUMMARY.totals, ...(result?.totals ?? {}) },
        dateRange: { ...EMPTY_SUMMARY.dateRange, ...(result?.dateRange ?? {}) },
        dashboardDistribution: result?.dashboardDistribution ?? [],
        dashboardCards: result?.dashboardCards ?? [],
        recordTrend: result?.recordTrend ?? EMPTY_SUMMARY.recordTrend,
        options: {
          dashboards: result?.options?.dashboards ?? [],
          shops: result?.options?.shops ?? [],
        },
      });
    } catch (error) {
      console.error('加载数据纵览失败', error);
      message.error('数据纵览加载失败');
    } finally {
      setLoading(false);
    }
  }, [baseParams]);

  const loadRecords = useCallback(async () => {
    const requestId = ++recordRequestIdRef.current;
    setRecordLoading(true);
    try {
      const result = await biApi.getOverviewRecords({
        ...baseParams,
        page: recordPage,
        pageSize: recordPageSize,
      });
      if (requestId !== recordRequestIdRef.current) return;
      setRecords(result.items ?? []);
      setRecordFields(result.fields ?? []);
      setRecordFieldTypes(result.fieldTypes ?? {});
      setRecordTotal(result.total ?? 0);
    } catch (error) {
      console.error('加载纵览明细失败', error);
      message.error('数据明细加载失败');
    } finally {
      if (requestId === recordRequestIdRef.current) setRecordLoading(false);
    }
  }, [baseParams, recordPage, recordPageSize]);

  const refresh = useCallback(async () => {
    await Promise.all([loadSummary(), loadRecords()]);
  }, [loadRecords, loadSummary]);

  useEffect(() => { void loadSummary(); }, [loadSummary]);
  useEffect(() => { void loadRecords(); }, [loadRecords]);

  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(recordTotal / recordPageSize));
    if (recordPage > totalPages) setRecordPage(totalPages);
  }, [recordPage, recordPageSize, recordTotal]);

  useEffect(() => {
    const requestId = ++layoutRequestIdRef.current;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    setLayoutLoaded(false);
    if (!layoutScope) {
      setWidgets(DEFAULT_WIDGETS);
      setLayoutLoaded(true);
      return;
    }
    void biApi.getOverviewLayout(layoutScope).then((result) => {
      if (requestId !== layoutRequestIdRef.current) return;
      setWidgets(
        Array.isArray(result.widgets) && result.widgets.length
          ? result.widgets as DashboardWidgetConfig[]
          : DEFAULT_WIDGETS,
      );
    }).catch(() => {
      if (requestId === layoutRequestIdRef.current) setWidgets(DEFAULT_WIDGETS);
    }).finally(() => {
      if (requestId === layoutRequestIdRef.current) setLayoutLoaded(true);
    });
  }, [layoutScope]);

  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
  }, []);

  const handleWidgetsChange = useCallback((next: DashboardWidgetConfig[]) => {
    setWidgets(next);
    if (!layoutLoaded || !canCustomize || !layoutScope) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void biApi.updateOverviewLayout(next, layoutScope)
        .catch(() => message.error('数据纵览布局保存失败'));
    }, 400);
  }, [canCustomize, layoutLoaded, layoutScope]);

  const metricOptions = useMemo(() => {
    const options = Object.entries(TOTAL_LABELS).map(([value, label]) => ({ value, label, type: 'number' as const }));
    for (const dashboard of summary.dashboardCards) {
      for (const card of dashboard.cards) {
        options.push({
          value: `card:${dashboard.key}:${card.field}`,
          label: `${dashboard.name} / ${card.title}`,
          type: 'number',
        });
      }
    }
    return options;
  }, [summary.dashboardCards]);

  const availableFields = useMemo(() => [
    ...metricOptions,
    { value: 'dashboardName', label: '看板', type: 'string' as const },
    { value: 'shopName', label: '店铺', type: 'string' as const },
    { value: 'subjectName', label: '主体', type: 'string' as const },
    ...recordFields.map((field) => ({
      value: field,
      label: field,
      type: recordFieldTypes[field] === 'number' ? 'number' as const : 'string' as const,
    })),
  ], [metricOptions, recordFieldTypes, recordFields]);

  const getMetric = useCallback((field?: string) => {
    if (!field) return { value: summary.totals.recordCount, avg: undefined, count: summary.totals.recordCount, changePercent: null, changeStatus: 'no_data' as const };
    if (field in summary.totals) {
      const value = summary.totals[field as keyof BiOverviewSummary['totals']];
      return { value, avg: undefined, count: value, changePercent: null, changeStatus: 'no_data' as const };
    }
    if (!field.startsWith('card:') && dashboardType !== 'all') {
      const card = summary.dashboardCards
        .find((item) => item.key === dashboardType)
        ?.cards.find((item) => item.field === field);
      if (card) {
        return {
          value: card.value,
          avg: card.avg,
          count: card.count,
          changePercent: card.changePercent,
          changeStatus: card.changeStatus,
        };
      }
    }
    const [, dashboardKey, metricField] = field.split(':');
    const card = summary.dashboardCards.find((item) => item.key === dashboardKey)?.cards.find((item) => item.field === metricField);
    return card
      ? { value: card.value, avg: card.avg, count: card.count, changePercent: card.changePercent, changeStatus: card.changeStatus }
      : { value: 0, avg: undefined, count: 0, changePercent: null, changeStatus: 'no_data' as const };
  }, [dashboardType, summary]);

  const getDistribution = useCallback((metricField?: string) => {
    if (metricField?.startsWith('card:')) {
      const [, , field] = metricField.split(':');
      return summary.dashboardCards.map((dashboard) => ({
        name: dashboard.name,
        value: dashboard.cards.find((card) => card.field === field)?.value ?? 0,
      })).filter((item) => item.value !== 0);
    }
    const key = metricField === 'datasetCount' ? 'datasetCount' : 'recordCount';
    return summary.dashboardDistribution.map((item) => ({ name: item.name, value: item[key] }));
  }, [summary.dashboardCards, summary.dashboardDistribution]);

  const recordColumns = useMemo<ColumnsType<BiOverviewRecord>>(() => {
    const visible = widgets.find((widget) => widget.type === 'table')?.config?.visibleFields;
    const visibleFields = Array.isArray(visible) ? visible : [];
    const fixed: ColumnsType<BiOverviewRecord> = [
      { title: '看板', dataIndex: 'dashboardName', width: 120, fixed: 'left', render: (value) => <Tag color="cyan">{value}</Tag> },
      { title: '店铺', dataIndex: 'shopName', width: 130, fixed: 'left', ellipsis: true },
      { title: '日期', dataIndex: 'recordDate', width: 108 },
      { title: '主体', dataIndex: 'subjectName', width: 140, ellipsis: true, render: displayValue },
    ];
    const fields = visibleFields.length ? recordFields.filter((field) => visibleFields.includes(field)) : recordFields;
    return [
      ...fixed,
      ...fields.map((field) => ({
        title: field,
        key: `data.${field}`,
        width: 140,
        ellipsis: true,
        render: (_: unknown, item: BiOverviewRecord) => displayValue(item.data[field]),
      })),
    ];
  }, [recordFields, widgets]);

  const renderWidget = useCallback((widget: DashboardWidgetConfig) => {
    const metricField = widget.config?.metricField;
    if (widget.type === 'kpi') {
      const metric = getMetric(metricField);
      const calcType = widget.config?.metricCalcType || 'sum';
      const value = calcType === 'avg' ? metric.avg ?? metric.value : calcType === 'count' ? metric.count : metric.value;
      const color = typeof widget.config?.color === 'string' ? widget.config.color : '#1677ff';
      return (
        <KpiCard
          title={widget.title}
          value={value}
          avg={metric.avg}
          count={metric.count}
          changePercent={metric.changePercent}
          changeStatus={metric.changeStatus}
          color={color}
          precision={Number.isInteger(value) ? 0 : 2}
          subLabel={calcType === 'avg' ? '平均' : calcType === 'count' ? '计数' : '汇总'}
          loading={loading}
        />
      );
    }
    if (widget.type === 'line') {
      return (
        <LineChart
          title={widget.title}
          categories={summary.recordTrend.categories}
          series={summary.recordTrend.series.map((item) => ({ name: item.name, data: item.data }))}
          loading={loading}
        />
      );
    }
    const distribution = getDistribution(metricField);
    if (widget.type === 'bar') {
      return (
        <BarChart
          title={widget.title}
          categories={distribution.map((item) => item.name)}
          series={[{ name: widget.title, data: distribution.map((item) => item.value) }]}
          loading={loading}
        />
      );
    }
    if (widget.type === 'pie') {
      return <PieChart title={widget.title} data={distribution} loading={loading} />;
    }
    if (widget.type === 'table') {
      const widgetHeight = Math.max(180, widget.h * 40 - 126);
      return (
        <Card title={`${widget.title}（共 ${recordTotal.toLocaleString('zh-CN')} 条）`} size="small" style={{ height: '100%' }} styles={{ body: { padding: 0 } }}>
          <Table
            rowKey="id"
            size="small"
            sticky
            loading={recordLoading}
            columns={recordColumns}
            dataSource={records}
            scroll={{ x: 'max-content', y: widgetHeight }}
            pagination={{
              current: recordPage,
              pageSize: recordPageSize,
              total: recordTotal,
              size: 'small',
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (total) => `共 ${total} 条`,
              onChange: (page, size) => {
                const nextPageSize = Number(size) || recordPageSize;
                setRecordPage(nextPageSize !== recordPageSize ? 1 : page);
                setRecordPageSize(nextPageSize);
              },
            }}
          />
        </Card>
      );
    }
    return <Empty description="未知组件类型" />;
  }, [getDistribution, getMetric, loading, recordColumns, recordLoading, recordPage, recordPageSize, recordTotal, records, summary.recordTrend]);

  const exportData = async () => {
    try {
      const blob = await biApi.exportOverview(baseParams);
      downloadBlob(blob, `bi_overview_${dayjs().format('YYYYMMDD_HHmmss')}.xlsx`);
      message.success('数据纵览已导出');
    } catch {
      message.error('数据纵览导出失败');
    }
  };

  const exportSnapshot = () => {
    if (!snapshotRef.current) return;
    try {
      const html = createDashboardSnapshot(snapshotRef.current);
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `bi_overview_snapshot_${dayjs().format('YYYYMMDD_HHmmss')}.html`);
      message.success('数据纵览快照已生成');
    } catch {
      message.error('快照生成失败');
    }
  };

  return (
    <div className="bi-dashboard-page" style={{ minWidth: 0, minHeight: '100%', padding: '0 2px 2px' }}>
      <div ref={snapshotRef} style={{ minWidth: 0 }}>
        <DashboardHeader
          dashboardType="overview"
          dashboardName="数据纵览"
          dashboardColor="#13c2c2"
          dateRange={dateRange ? [dateRange[0].format('YYYY-MM-DD'), dateRange[1].format('YYYY-MM-DD')] : undefined}
          entityCount={summary.totals.subjectCount}
          dataSource={`${summary.totals.datasetCount} 个数据集 / ${summary.totals.shopCount} 个店铺`}
          generateTime={summary.generatedAt ? dayjs(summary.generatedAt).format('YYYY-MM-DD HH:mm:ss') : undefined}
        />

        <Card size="small" style={{ marginBottom: 8 }} styles={{ body: { padding: 8 } }} className="overview-edit-actions">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Space size={[8, 8]} wrap>
              <Select
                aria-label="看板分类"
                value={dashboardType}
                style={{ width: 160 }}
                onChange={(value) => { setDashboardType(value); setRecordPage(1); }}
                options={[
                  { value: 'all', label: '全部看板' },
                  ...summary.options.dashboards.map((item) => ({ value: item.key, label: item.name })),
                ]}
              />
              <Select
                aria-label="店铺"
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="全部店铺"
                value={shopId}
                style={{ width: 170 }}
                onChange={(value) => { setShopId(value); setRecordPage(1); }}
                options={summary.options.shops.map((item) => ({ value: item.id, label: `${item.name} · ${item.platform}` }))}
              />
              <RangePicker
                value={dateRange}
                allowClear
                onChange={(value) => {
                  setDateRange(value?.[0] && value?.[1] ? [value[0], value[1]] : null);
                  setRecordPage(1);
                }}
              />
              <Input.Search
                allowClear
                value={searchInput}
                prefix={<SearchOutlined />}
                placeholder="搜索主体、分组或字段值"
                style={{ width: 260 }}
                onChange={(event) => setSearchInput(event.target.value)}
                onSearch={(value) => { setSearch(value.trim()); setRecordPage(1); }}
              />
            </Space>
            <Space size="small">
              <Button icon={<PictureOutlined />} onClick={exportSnapshot} disabled={!canExport}>看板快照</Button>
              <Button icon={<DownloadOutlined />} onClick={exportData} disabled={!canExport}>导出数据</Button>
              <Button icon={<ReloadOutlined />} onClick={() => void refresh()} loading={loading || recordLoading}>刷新</Button>
            </Space>
          </div>
        </Card>

        {!layoutLoaded ? (
          <div style={{ minHeight: 360, display: 'grid', placeItems: 'center' }}><Spin size="large" /></div>
        ) : (
          <DashboardGrid
            widgets={widgets}
            onChange={handleWidgetsChange}
            renderWidget={renderWidget}
            availableFields={availableFields}
            editable={canCustomize && Boolean(layoutScope)}
          />
        )}
      </div>
    </div>
  );
}
