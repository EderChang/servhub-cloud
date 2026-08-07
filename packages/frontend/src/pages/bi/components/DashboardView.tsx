import { Component, useState, useEffect, useCallback, useMemo, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Spin, Empty, Row, Col, Button, Space, message, Modal, Table, Popconfirm, Select } from 'antd';
import {
  WarningOutlined,
  InfoCircleOutlined,
  DownloadOutlined,
  PictureOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import DashboardHeader, { DashboardType } from './DashboardHeader';
import FilterBar, { PeriodType } from './FilterBar';
import UploadModal from './UploadModal';
import DashboardGrid, { DashboardWidgetConfig } from './DashboardGrid';
import KpiCard from './KpiCard';
import LineChart from './LineChart';
import BarChart from './BarChart';
import PieChart from './PieChart';
import DataTable from './DataTable';
import type { FilterCondition } from './FieldFilter';
import {
  biApi,
  type BiDashboardDefinition,
  type BiKpiSummary,
  type BiTrendData,
  type BiShop,
} from '../../../api';

interface DashboardViewProps {
  dashboardType: DashboardType;
  definition?: BiDashboardDefinition;
}

class DashboardWidgetBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('数据看板组件渲染失败', error, info);
  }

  componentDidUpdate(previous: { resetKey: string }) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <Alert
          type="warning"
          showIcon
          message="该数据卡片暂时无法显示"
          description="数据格式发生变化，请刷新看板或重新配置该卡片。其他卡片仍可继续使用。"
        />
      );
    }
    return this.props.children;
  }
}

function DashboardWidgetRenderer({
  widget,
  renderContent,
}: {
  widget: DashboardWidgetConfig;
  renderContent: (widget: DashboardWidgetConfig) => ReactNode;
}) {
  return <>{renderContent(widget)}</>;
}

// 后端 LayoutWidget -> 前端 DashboardWidgetConfig
function layoutWidgetToDashboardWidget(lw: any): DashboardWidgetConfig {
  return {
    id: lw.id,
    type: lw.widgetType || lw.type,
    title: lw.title,
    x: lw.position?.x ?? lw.x ?? 0,
    y: lw.position?.y ?? lw.y ?? 0,
    w: lw.position?.w ?? lw.w ?? 1,
    h: lw.position?.h ?? lw.h ?? 1,
    config: lw.config || lw.config,
  };
}

// 前端 DashboardWidgetConfig -> 后端 LayoutWidget
function dashboardWidgetToLayoutWidget(dw: DashboardWidgetConfig): any {
  return {
    id: dw.id,
    title: dw.title,
    widgetType: dw.type,
    position: { x: dw.x, y: dw.y, w: dw.w, h: dw.h },
    config: dw.config || {},
  };
}

function getPeriodDateRange(anchorDate: Dayjs, periodType: PeriodType): [Dayjs, Dayjs] {
  const anchor = anchorDate.endOf('day');
  if (periodType === 'daily') {
    return [anchor.subtract(29, 'day').startOf('day'), anchor];
  }
  if (periodType === 'weekly') {
    const daysSinceMonday = (anchor.day() + 6) % 7;
    const weekStart = anchor.subtract(daysSinceMonday, 'day').startOf('day');
    return [weekStart, weekStart.add(6, 'day').endOf('day')];
  }
  return [anchor.startOf('month'), anchor.endOf('month')];
}

function calculateKpiChange(currentValue: number, previousValue: number | undefined) {
  if (!Number.isFinite(currentValue) || previousValue === undefined || !Number.isFinite(previousValue) || previousValue === 0) {
    return {
      changePercent: null,
      changeStatus: 'no_data' as const,
    };
  }
  const changePercent = ((currentValue - previousValue) / previousValue) * 100;
  return {
    changePercent,
    changeStatus: changePercent >= 0 ? 'up' as const : 'down' as const,
  };
}

function isValidDateRange(value: [Dayjs, Dayjs] | null): value is [Dayjs, Dayjs] {
  return Boolean(
    value &&
    dayjs.isDayjs(value[0]) &&
    dayjs.isDayjs(value[1]) &&
    value[0].isValid() &&
    value[1].isValid(),
  );
}

function formatTableValue(value: unknown): string | number {
  if (value == null || value === '') return '-';
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value instanceof Date) return dayjs(value).format('YYYY-MM-DD HH:mm:ss');

  if (typeof value === 'object') {
    const cellObject = value as Record<string, unknown>;
    if ('result' in cellObject) return formatTableValue(cellObject.result);
    if (Array.isArray(cellObject.richText)) {
      return cellObject.richText
        .map((part) => (
          part && typeof part === 'object' && 'text' in part
            ? String((part as Record<string, unknown>).text ?? '')
            : String(part ?? '')
        ))
        .join('');
    }
    if (typeof cellObject.text === 'string') return cellObject.text;
    try {
      return JSON.stringify(cellObject);
    } catch {
      return String(cellObject);
    }
  }

  return String(value);
}

function isNumericTableValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'string') return false;
  const cleaned = value.replace(/[,，\s]/g, '').replace(/%$/, '');
  return cleaned !== '' && Number.isFinite(Number(cleaned));
}

function getTableScrollHeight(widgetRows: number): number {
  const widgetPixelHeight = widgetRows * 40 + Math.max(0, widgetRows - 1) * 4;
  return Math.max(160, Math.floor(widgetPixelHeight - 184));
}

function snapshotEscape(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char] || char));
}

const SNAPSHOT_COLORS = ['#1677ff', '#52c41a', '#faad14', '#722ed1', '#13c2c2'];

function snapshotChartSvg(
  type: 'line' | 'bar',
  categories: string[],
  series: Array<{ name: string; data: number[] }>,
): string {
  const width = 900;
  const height = 300;
  const left = 52;
  const right = 20;
  const top = 34;
  const bottom = 42;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const values = series.flatMap((item) => item.data.map(Number)).filter(Number.isFinite);
  const max = Math.max(1, ...values);
  const x = (index: number) => left + (categories.length <= 1 ? plotWidth / 2 : (index / (categories.length - 1)) * plotWidth);
  const y = (value: number) => top + plotHeight - (Math.max(0, value) / max) * plotHeight;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const lineY = top + plotHeight * (1 - ratio);
    return `<line x1="${left}" y1="${lineY}" x2="${width - right}" y2="${lineY}" stroke="#e5e7eb"/><text x="${left - 8}" y="${lineY + 4}" text-anchor="end" fill="#8c8c8c" font-size="11">${Math.round(max * ratio).toLocaleString()}</text>`;
  }).join('');
  const labels = categories.map((label, index) => {
    const show = categories.length <= 12 || index % Math.ceil(categories.length / 12) === 0 || index === categories.length - 1;
    return show ? `<text x="${x(index)}" y="${height - 14}" text-anchor="middle" fill="#8c8c8c" font-size="10">${snapshotEscape(label)}</text>` : '';
  }).join('');
  const legends = series.map((item, index) => `<g transform="translate(${left + index * 150},12)"><rect width="10" height="10" fill="${SNAPSHOT_COLORS[index % SNAPSHOT_COLORS.length]}"/><text x="16" y="10" fill="#595959" font-size="11">${snapshotEscape(item.name)}</text></g>`).join('');
  let marks = '';
  if (type === 'line') {
    marks = series.map((item, seriesIndex) => {
      const points = item.data.map((value, index) => `${x(index)},${y(Number(value))}`).join(' ');
      const dots = item.data.map((value, index) => `<circle cx="${x(index)}" cy="${y(Number(value))}" r="2.5" fill="${SNAPSHOT_COLORS[seriesIndex % SNAPSHOT_COLORS.length]}"/>`).join('');
      return `<polyline fill="none" stroke="${SNAPSHOT_COLORS[seriesIndex % SNAPSHOT_COLORS.length]}" stroke-width="2.5" points="${points}"/>${dots}`;
    }).join('');
  } else {
    const groupWidth = categories.length ? plotWidth / categories.length : plotWidth;
    const barWidth = Math.max(2, Math.min(24, groupWidth / Math.max(1, series.length) - 4));
    marks = series.map((item, seriesIndex) => item.data.map((value, index) => {
      const barX = left + index * groupWidth + 3 + seriesIndex * (barWidth + 2);
      const barY = y(Number(value));
      return `<rect x="${barX}" y="${barY}" width="${barWidth}" height="${top + plotHeight - barY}" rx="3" fill="${SNAPSHOT_COLORS[seriesIndex % SNAPSHOT_COLORS.length]}"/>`;
    }).join('')).join('');
  }
  return `<svg class="snapshot-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img">${grid}${marks}${labels}${legends}</svg>`;
}

function snapshotPieSvg(items: Array<{ name: string; value: number }>): string {
  const total = items.reduce((sum, item) => sum + Math.max(0, Number(item.value) || 0), 0);
  if (!total) return '<div class="snapshot-empty">暂无数据</div>';
  const cx = 150;
  const cy = 140;
  const radius = 92;
  let angle = -Math.PI / 2;
  const paths = items.slice(0, 8).map((item, index) => {
    const value = Math.max(0, Number(item.value) || 0);
    const next = angle + (value / total) * Math.PI * 2;
    const largeArc = next - angle > Math.PI ? 1 : 0;
    const x1 = cx + radius * Math.cos(angle);
    const y1 = cy + radius * Math.sin(angle);
    const x2 = cx + radius * Math.cos(next);
    const y2 = cy + radius * Math.sin(next);
    const path = `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z" fill="${SNAPSHOT_COLORS[index % SNAPSHOT_COLORS.length]}" stroke="#fff" stroke-width="2"><title>${snapshotEscape(item.name)}: ${value}</title></path>`;
    angle = next;
    return path;
  }).join('');
  const legend = items.slice(0, 8).map((item, index) => `<div><i style="background:${SNAPSHOT_COLORS[index % SNAPSHOT_COLORS.length]}"></i>${snapshotEscape(item.name)}：${Number(item.value || 0).toLocaleString()}</div>`).join('');
  return `<div class="snapshot-pie"><svg viewBox="0 0 300 280" preserveAspectRatio="xMidYMid meet">${paths}</svg><div class="snapshot-legend">${legend}</div></div>`;
}

interface KpiConfig {
  title: string;
  field: string;
  aliases: string[];
  color: string;
}

// 同一业务指标在不同平台导出文件里经常使用不同字段名。
const KPI_CONFIGS: Record<string, KpiConfig[]> = {
  operation: [
    { title: '总成交金额', field: 'gmv', aliases: ['销售额', '成交金额', '支付金额', '净销售额', '下单金额'], color: '#1677ff' },
    { title: '成交订单', field: 'orders', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数', '销售量'], color: '#52c41a' },
    { title: '展现量', field: 'impressions', aliases: ['展现量', '浏览量', '商品浏览量'], color: '#722ed1' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '访客数', '商品访客数'], color: '#fa8c16' },
  ],
  service: [
    { title: '成交订单', field: 'orders', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数'], color: '#52c41a' },
    { title: '总成交金额', field: 'gmv', aliases: ['销售额', '成交金额', '支付金额', '净销售额'], color: '#1677ff' },
    { title: '转化数', field: 'conversions', aliases: ['转化数', '销售人数', '支付买家数'], color: '#722ed1' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '访客数', '咨询人数'], color: '#fa8c16' },
  ],
  ad: [
    { title: '总花费', field: 'spend', aliases: ['花费', '消耗', '推广花费', '全站推广花费'], color: '#722ed1' },
    { title: '总成交金额', field: 'gmv', aliases: ['成交金额', '销售额', '支付金额'], color: '#1677ff' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '点击数', '访客数'], color: '#fa8c16' },
    { title: '展现量', field: 'impressions', aliases: ['展现量', '曝光量', '浏览量'], color: '#52c41a' },
  ],
};

function resolveKpiMetricField(
  metrics: Record<string, any>,
  config: KpiConfig,
  explicitField?: string,
): string {
  if (explicitField) return explicitField;

  const metricKeys = Object.keys(metrics);
  const candidates = [config.field, ...config.aliases];
  const findCandidate = (requireCurrentData: boolean) => {
    for (const candidate of candidates) {
      const key = metricKeys.find((metricKey) => metricKey.toLowerCase() === candidate.toLowerCase());
      if (!key) continue;
      if (!requireCurrentData || Number(metrics[key]?.count) > 0) return key;
    }
    return undefined;
  };

  return findCandidate(true) ?? findCandidate(false) ?? config.field;
}

// 各版本看板的主指标字段（用于趋势图）
const PRIMARY_METRIC: Record<string, string> = {
  operation: 'gmv',
  service: 'orders',
  ad: 'spend',
};

function getKpiConfigs(
  dashboardType: DashboardType,
  definition?: BiDashboardDefinition,
): KpiConfig[] {
  const preset = KPI_CONFIGS[dashboardType];
  if (preset?.length) return preset;
  const configured = (definition?.metrics ?? []).map((metric, index) => ({
    title: metric.title || metric.field,
    field: metric.field,
    aliases: metric.aliases ?? [],
    color: metric.color || ['#1677ff', '#52c41a', '#722ed1', '#fa8c16'][index % 4],
  }));
  if (configured.length) return configured.slice(0, 4);
  return [{
    title: definition?.primaryMetric || '指标值',
    field: definition?.primaryMetric || 'value',
    aliases: [],
    color: definition?.color || '#1677ff',
  }];
}

function getPrimaryMetric(
  dashboardType: DashboardType,
  definition?: BiDashboardDefinition,
) {
  return PRIMARY_METRIC[dashboardType]
    || definition?.primaryMetric
    || getKpiConfigs(dashboardType, definition)[0].field;
}

function buildDefaultWidgets(
  dashboardType: DashboardType,
  definition?: BiDashboardDefinition,
): DashboardWidgetConfig[] {
  const kpiConfigs = getKpiConfigs(dashboardType, definition);
  const widgets: DashboardWidgetConfig[] = [];

  // 4 个 KPI 卡片，每个 12 列宽，排成一行
  kpiConfigs.forEach((kpi, i) => {
    widgets.push({
      id: `kpi${i + 1}`,
      type: 'kpi',
      title: kpi.title,
      x: i * 12,
      y: 0,
      w: 12,
      h: 5,
    });
  });

  // 趋势图占左半边，饼图和柱状图占右半边
  widgets.push({ id: 'line1', type: 'line', title: '趋势分析', x: 0, y: 5, w: 24, h: 10 });
  widgets.push({ id: 'pie1', type: 'pie', title: '主体分布', x: 24, y: 5, w: 12, h: 10 });
  widgets.push({ id: 'bar1', type: 'bar', title: '主体排行', x: 36, y: 5, w: 12, h: 10 });
  // 数据表格占满整行
  widgets.push({ id: 'table1', type: 'table', title: '明细数据', x: 0, y: 15, w: 48, h: 14 });

  return widgets;
}

export default function DashboardView({ dashboardType, definition }: DashboardViewProps) {
  const [loading, setLoading] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadContextLocked, setUploadContextLocked] = useState(false);
  const [periodType, setPeriodType] = useState<PeriodType>('daily');
  // 默认不限制日期范围，展示全部数据；用户可通过筛选器缩小范围
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [shops, setShops] = useState<BiShop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState<string>('');
  const [widgets, setWidgets] = useState<DashboardWidgetConfig[]>(() =>
    buildDefaultWidgets(dashboardType, definition),
  );
  const [currentLayoutId, setCurrentLayoutId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [kpiData, setKpiData] = useState<BiKpiSummary | null>(null);
  const [trendData, setTrendData] = useState<BiTrendData | null>(null);
  const [subjectList, setSubjectList] = useState<any[]>([]);
  const [hasWarning, setHasWarning] = useState(false);
  const [metaInfo, setMetaInfo] = useState<any>(null);
  const [activeFilters, setActiveFilters] = useState<FilterCondition[]>([]);
  const [availableFields, setAvailableFields] = useState<
    Array<{ value: string; label: string; type?: 'number' | 'string' }>
  >([]);
  const [widgetDataCache, setWidgetDataCache] = useState<Record<string, any>>({});
  // 全局明细数据（用于默认表格组件）
  const [detailRecords, setDetailRecords] = useState<any[]>([]);
  const [detailTotal, setDetailTotal] = useState(0);
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = useState(20);
  const [widgetTablePagination, setWidgetTablePagination] = useState<Record<string, { page: number; pageSize: number }>>({});
  const dataRequestIdRef = useRef(0);
  // 数据管理弹窗
  const [datasetModalOpen, setDatasetModalOpen] = useState(false);
  const [datasets, setDatasets] = useState<any[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  // 全局数据集选择（不传则汇总全部数据集）
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');

  // 加载布局
  const loadLayout = useCallback(async (shopId: string, type: DashboardType) => {
    try {
      const layout = await biApi.getDefaultLayout({ shopId, dashboardType: type });
      if (layout && layout.widgets && Array.isArray(layout.widgets) && layout.widgets.length > 0) {
        const dashboardWidgets = layout.widgets.map(layoutWidgetToDashboardWidget);
        setWidgets(dashboardWidgets);
        setCurrentLayoutId(layout.id);
      } else {
        setWidgets(buildDefaultWidgets(type, definition));
        setCurrentLayoutId(null);
      }
    } catch {
      setWidgets(buildDefaultWidgets(type, definition));
      setCurrentLayoutId(null);
    }
  }, [definition]);

  // 保存布局（DashboardGrid 已在拖拽/调整结束时才触发 onChange，无需防抖）
  const saveLayout = useCallback(async (newWidgets: DashboardWidgetConfig[]) => {
    if (!selectedShopId) return;
    setSaving(true);
    try {
      const layoutWidgets = newWidgets.map(dashboardWidgetToLayoutWidget);
      if (currentLayoutId) {
        await biApi.updateLayout(currentLayoutId, { widgets: layoutWidgets });
      } else {
        const created = await biApi.createLayout({
          shopId: selectedShopId,
          dashboardType,
          name: `${dashboardType} 默认布局`,
          widgets: layoutWidgets,
          isDefault: true,
        });
        if (created && created.id) {
          setCurrentLayoutId(created.id);
        }
      }
    } catch {
      message.error('布局保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }, [selectedShopId, currentLayoutId, dashboardType]);

  const handleWidgetsChange = useCallback((newWidgets: DashboardWidgetConfig[]) => {
    setWidgets(newWidgets);
    saveLayout(newWidgets);
  }, [saveLayout]);

  // 切换看板版本时加载对应布局
  useEffect(() => {
    if (selectedShopId) {
      loadLayout(selectedShopId, dashboardType);
    } else {
      setWidgets(buildDefaultWidgets(dashboardType, definition));
    }
  }, [dashboardType, definition, selectedShopId, loadLayout]);

  // 只在挂载时加载一次店铺列表
  useEffect(() => {
    biApi
      .getShops({ limit: 100, offset: 0 })
      .then((res) => {
        const items = res.items || [];
        setShops(items);
        if (items.length > 0) {
          setSelectedShopId(items[0].id);
          setSelectedDatasetId('');
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  // 加载当前店铺+看板的数据集列表（供全局选择器和卡片选择器使用）
  useEffect(() => {
    if (!selectedShopId) {
      setDatasets([]);
      setSelectedDatasetId('');
      return;
    }
    setDatasetsLoading(true);
    biApi
      .getDatasets({ shopId: selectedShopId, dashboardType, limit: 200, offset: 0 })
      .then((res) => {
        const items = res?.items || [];
        setDatasets(items);
        // 如果上次选的 datasetId 不在新列表里，清空
        if (selectedDatasetId && !items.some((d: any) => d.id === selectedDatasetId)) {
          setSelectedDatasetId('');
        }
      })
      .catch(() => {
        setDatasets([]);
      })
      .finally(() => setDatasetsLoading(false));
  }, [selectedShopId, dashboardType]);

  // 加载字段映射，构建可用字段列表
  useEffect(() => {
    if (!selectedShopId) {
      setAvailableFields([]);
      return;
    }
    const fieldFetchParams: any = { shopId: selectedShopId, dashboardType };
    if (selectedDatasetId) fieldFetchParams.datasetId = selectedDatasetId;
    biApi
      .getFieldMappings(fieldFetchParams)
      .then((res) => {
        const arr = Array.isArray(res) ? res : ((res as any)?.items ?? []);
        const fields = arr.map((fm: any) => ({
          value: fm.targetField,
          label: fm.targetField,
          type: fm.fieldType === 'number' ? 'number' : 'string',
        }));
        // 内置字段
        const builtinFields = [
          { value: 'subjectKey', label: '主体ID', type: 'string' },
          { value: 'subjectName', label: '主体名称', type: 'string' },
          { value: 'groupKey', label: '分组', type: 'string' },
        ];
        setAvailableFields([...builtinFields, ...fields]);
      })
      .catch(() => {
        // 加载失败时使用内置字段
        setAvailableFields([
          { value: 'subjectKey', label: '主体ID', type: 'string' },
          { value: 'subjectName', label: '主体名称', type: 'string' },
          { value: 'groupKey', label: '分组', type: 'string' },
        ]);
      });
  }, [selectedShopId, dashboardType, selectedDatasetId]);

  // 本地看板数据缓存（sessionStorage，5分钟有效期）
  const DASHBOARD_CACHE_TTL = 5 * 60 * 1000; // 5分钟
  const buildCacheKey = useCallback((suffix: string) => {
    const validDateRange = isValidDateRange(dateRange) ? dateRange : null;
    const startDate = validDateRange?.[0].format('YYYY-MM-DD') ?? 'none';
    const endDate = validDateRange?.[1].format('YYYY-MM-DD') ?? 'none';
    const filterKey = activeFilters.length > 0 ? JSON.stringify(activeFilters) : 'none';
    return `dash_${selectedShopId}_${dashboardType}_${periodType}_${startDate}_${endDate}_${selectedDatasetId || 'all'}_${filterKey}_p${detailPage}_s${detailPageSize}_${suffix}`;
  }, [selectedShopId, dashboardType, periodType, dateRange, activeFilters, selectedDatasetId, detailPage, detailPageSize]);

  const readCache = useCallback(<T,>(key: string): { data: T; ts: number } | null => {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.ts || Date.now() - parsed.ts > DASHBOARD_CACHE_TTL) return null;
      return parsed;
    } catch { return null; }
  }, []);

  const writeCache = useCallback((key: string, data: unknown) => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ data, ts: Date.now() }));
    } catch { /* sessionStorage 满了就跳过 */ }
  }, []);

  const loadData = useCallback(async (opts?: { skipCache?: boolean }) => {
    if (!selectedShopId) return;
    const requestId = ++dataRequestIdRef.current;
    const skipCache = opts?.skipCache ?? false;

    // 尝试从缓存恢复（非手动刷新时）
    if (!skipCache) {
      const cached = readCache<{ kpi: BiKpiSummary | null; trend: BiTrendData | null; subjects: any[]; detail: any[]; detailTotal: number; meta: any; hasWarning: boolean }>(buildCacheKey('main'));
      if (cached) {
        if (requestId !== dataRequestIdRef.current) return;
        setKpiData(cached.data.kpi);
        setTrendData(cached.data.trend);
        setSubjectList(cached.data.subjects);
        setDetailRecords(cached.data.detail);
        setDetailTotal(cached.data.detailTotal);
        if (cached.data.meta) setMetaInfo(cached.data.meta);
        setHasWarning(cached.data.hasWarning);
        setLoading(false);
        // 后台静默刷新
        setTimeout(() => loadData({ skipCache: true }), 100);
        return;
      }
    }

    setLoading(true);
    // 切换看板类型时清除旧数据，防止上一个看板的 KPI/趋势数据残留显示
    if (skipCache) {
      setKpiData(null);
      setTrendData(null);
      setSubjectList([]);
      setDetailRecords([]);
      setDetailTotal(0);
    }
    try {
      const metaRes = await biApi.getMeta({
        shopId: selectedShopId,
        dashboardType,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
      }).catch(() => null);
      if (metaRes) {
        setMetaInfo(metaRes);
      }
      const validDateRange = isValidDateRange(dateRange) ? dateRange : null;
      const metaEndDate = metaRes?.dateRange?.end ? dayjs(metaRes.dateRange.end) : null;
      if (!validDateRange && metaEndDate?.isValid()) {
        setDateRange(getPeriodDateRange(metaEndDate, periodType));
        return;
      }

      const startDate = validDateRange?.[0].format('YYYY-MM-DD');
      const endDate = validDateRange?.[1].format('YYYY-MM-DD');
      const params: Record<string, any> = {
        shopId: selectedShopId,
        dashboardType,
        periodType,
        startDate,
        endDate,
        filters: activeFilters.length > 0 ? activeFilters : undefined,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
      };

      // 只传当前看板预设的指标字段，实现看板间数据隔离
      const kpiConfigs = getKpiConfigs(dashboardType, definition);
      const presetMetricFields = kpiConfigs.flatMap((c) => [c.field, ...c.aliases]);
      const kpiRes = await biApi.getKpi({
        ...params,
        metricFields: presetMetricFields.length > 0 ? presetMetricFields : undefined,
      }).catch(() => null);
      const primaryConfig = kpiConfigs[0];
      const metricField = kpiRes
        ? resolveKpiMetricField(kpiRes.metrics ?? {}, primaryConfig)
        : getPrimaryMetric(dashboardType, definition);

      const [trendRes, subjectRes, anomalyRes, detailRes] = await Promise.all([
        biApi.getTrend({ ...params, metricField }).catch(() => null),
        biApi.getSubjectList({ ...params, limit: 10, offset: 0 }).catch(() => null),
        biApi.getAnomalies(params).catch(() => null),
        biApi.getDetailRecords({
          ...params,
          limit: detailPageSize,
          offset: (detailPage - 1) * detailPageSize,
        }).catch(() => null),
      ]);

      if (requestId !== dataRequestIdRef.current) return;
      if (kpiRes) setKpiData(kpiRes as BiKpiSummary);
      if (trendRes) setTrendData(trendRes as BiTrendData);
      if (subjectRes) setSubjectList(subjectRes?.items || []);
      // 真实判断是否存在花费>0无成交的异常
      if (anomalyRes) setHasWarning((anomalyRes as any)?.hasSpendNoConversion ?? false);
      if (detailRes) {
        setDetailRecords(detailRes?.items || []);
        setDetailTotal(detailRes?.total || 0);
      }
      // 写入本地缓存
      writeCache(buildCacheKey('main'), {
        kpi: kpiRes ?? null,
        trend: trendRes ?? null,
        subjects: subjectRes?.items || [],
        detail: detailRes?.items || [],
        detailTotal: detailRes?.total || 0,
        meta: metaRes ?? null,
        hasWarning: (anomalyRes as any)?.hasSpendNoConversion ?? false,
      });
    } catch (e) {
      console.error('加载数据失败', e);
    } finally {
      if (requestId === dataRequestIdRef.current) setLoading(false);
    }
  }, [selectedShopId, dashboardType, definition, periodType, dateRange, activeFilters, selectedDatasetId, detailPage, detailPageSize, buildCacheKey, readCache, writeCache]);

  // 查询条件变化后，旧页码可能已超出新结果范围；所有明细表回到第一页。
  useEffect(() => {
    setDetailPage(1);
    setWidgetTablePagination({});
  }, [selectedShopId, dashboardType, periodType, dateRange, activeFilters, selectedDatasetId]);

  // 后端返回的总数变化后收敛页码，避免筛选后仍显示不存在的页。
  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(detailTotal / detailPageSize));
    if (detailPage > totalPages) setDetailPage(totalPages);
  }, [detailPage, detailPageSize, detailTotal]);

  const handlePeriodTypeChange = useCallback((nextPeriodType: PeriodType) => {
    const metaEndDate = metaInfo?.dateRange?.end;
    const currentRange = isValidDateRange(dateRange) ? dateRange : null;
    const parsedMetaEndDate = metaEndDate ? dayjs(metaEndDate) : null;
    const anchorDate = currentRange?.[1] ?? (parsedMetaEndDate?.isValid() ? parsedMetaEndDate : null);
    setPeriodType(nextPeriodType);
    setDetailPage(1);
    if (anchorDate) {
      setDateRange(getPeriodDateRange(anchorDate, nextPeriodType));
    }
  }, [dateRange, metaInfo]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // 加载有自定义筛选条件的组件数据 (合并全局筛选 + 组件筛选)
  useEffect(() => {
    if (!selectedShopId) {
      setWidgetDataCache({});
      return;
    }
    // 切换看板类型时清除旧的组件数据缓存
    setWidgetDataCache({});
    const globalMetricField = getPrimaryMetric(dashboardType, definition);
    const globalKpiFields = new Set(getKpiConfigs(dashboardType, definition).flatMap((c) => [c.field, ...c.aliases]));
    const widgetsNeedData = widgets.filter(
      (w) =>
        (w.config?.filters && w.config.filters.length > 0) ||
        ((w.type === 'kpi' || w.type === 'line' || w.type === 'bar') &&
          w.config?.metricField &&
          !globalKpiFields.has(w.config.metricField)),
    );
    if (widgetsNeedData.length === 0) {
      setWidgetDataCache({});
      return;
    }

    const validDateRange = isValidDateRange(dateRange) ? dateRange : null;
    const startDate = validDateRange?.[0].format('YYYY-MM-DD');
    const endDate = validDateRange?.[1].format('YYYY-MM-DD');
    const metricField = getPrimaryMetric(dashboardType, definition);

    let cancelled = false;
    (async () => {
      const cache: Record<string, any> = {};
      await Promise.all(
        widgetsNeedData.map(async (widget) => {
          const combinedFilters = [...activeFilters, ...(widget.config?.filters ?? [])];
          const params: Record<string, any> = {
            shopId: selectedShopId,
            dashboardType,
            periodType,
            startDate,
            endDate,
            filters: combinedFilters,
          };
          // 使用全局数据集选择
          if (selectedDatasetId) params.datasetId = selectedDatasetId;
          try {
            if (widget.type === 'kpi') {
              const kpiConfigs = getKpiConfigs(dashboardType, definition);
              const kpiIdx = widgets.findIndex((w) => w.id === widget.id);
              const kpiConfig = kpiConfigs[kpiIdx] || kpiConfigs[0];
              const res = await biApi.getKpi({
                ...params,
                metricFields: widget.config?.metricField
                  ? [widget.config.metricField]
                  : [kpiConfig.field, ...kpiConfig.aliases],
              });
              cache[widget.id] = { kpi: res };
            } else if (widget.type === 'line' || widget.type === 'bar') {
              const metricFieldOverride = widget.config?.metricField || metricField;
              const groupField = widget.config?.groupField;
              const res = await biApi.getTrend({
                ...params,
                metricField: metricFieldOverride,
                groupField,
              });
              cache[widget.id] = { trend: res };
            } else if (widget.type === 'pie') {
              const res = await biApi.getSubjectList({
                ...params,
                limit: 5,
                offset: 0,
              });
              cache[widget.id] = { subjects: res?.items || [] };
            } else if (widget.type === 'table') {
              const tablePagination = widgetTablePagination[widget.id] ?? { page: 1, pageSize: 20 };
              const res = await biApi.getDetailRecords({
                ...params,
                limit: tablePagination.pageSize,
                offset: (tablePagination.page - 1) * tablePagination.pageSize,
              });
              cache[widget.id] = { detail: res?.items || [], detailTotal: res?.total || 0 };
            }
          } catch {
            cache[widget.id] = { error: true };
          }
        }),
      );
      if (!cancelled) setWidgetDataCache(cache);
    })();

    return () => {
      cancelled = true;
    };
  }, [widgets, selectedShopId, dashboardType, definition, periodType, dateRange, activeFilters, selectedDatasetId, widgetTablePagination]);

  useEffect(() => {
    setWidgetTablePagination((current) => {
      let changed = false;
      const next = { ...current };
      for (const [widgetId, pagination] of Object.entries(current)) {
        const total = widgetDataCache[widgetId]?.detailTotal;
        if (!Number.isFinite(total)) continue;
        const totalPages = Math.max(1, Math.ceil(total / pagination.pageSize));
        if (pagination.page > totalPages) {
          next[widgetId] = { ...pagination, page: totalPages };
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [widgetDataCache]);

  const handleUploadSuccess = () => {
    if (dateRange) {
      // 上传后用服务端最新日期重新锚定周期，避免继续查询旧日期范围。
      setDateRange(null);
    } else {
      void loadData();
    }
    message.success('数据上传成功，已刷新看板');
  };

  const handleExport = async () => {
    if (!selectedShopId) {
      message.warning('请先选择店铺');
      return;
    }
    try {
      const blob = await biApi.exportData({
        shopId: selectedShopId,
        dashboardType,
        format: 'xlsx',
        startDate: isValidDateRange(dateRange) ? dateRange[0].format('YYYY-MM-DD') : undefined,
        endDate: isValidDateRange(dateRange) ? dateRange[1].format('YYYY-MM-DD') : undefined,
        filters: activeFilters.length > 0 ? activeFilters : undefined,
      });
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${dashboardType}_export_${dayjs().format('YYYYMMDD')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch {
      message.error('导出失败');
    }
  };

  const handleExportSnapshot = async () => {
    if (!selectedShopId || widgets.length === 0) {
      message.warning('看板尚未加载完成');
      return;
    }
    try {
      const widgetsHtml = widgets.map((widget) => {
        let content = '<div class="snapshot-empty">暂无数据</div>';
        if (widget.type === 'kpi') {
          const config = getKpiConfigs(dashboardType, definition)[widgets.findIndex((item) => item.id === widget.id)] || getKpiConfigs(dashboardType, definition)[0];
          const metric = (kpiData?.metrics || {})[resolveKpiMetricField(kpiData?.metrics || {}, config)] as any;
          content = `<div class="snapshot-kpi-value">${snapshotEscape(metric?.sum ?? 0)}</div><div class="snapshot-kpi-meta">较上期：${metric?.changePercent == null ? '—' : `${metric.changePercent >= 0 ? '+' : ''}${Number(metric.changePercent).toFixed(1)}%`}</div>`;
        } else if (widget.type === 'line' || widget.type === 'bar') {
          const trend = widgetDataCache[widget.id]?.trend || trendData;
          content = snapshotChartSvg(widget.type, trend?.categories || [], trend?.series || []);
        } else if (widget.type === 'pie') {
          const source = widgetDataCache[widget.id]?.subjects || subjectList;
          content = snapshotPieSvg(source.slice(0, 8).map((item: any) => ({ name: item.subjectName || item.subjectKey || '未知', value: Number(item.totalCount || Object.values(item.metrics || {})[0] || 0) })));
        } else if (widget.type === 'table') {
          const rows = detailRecords.slice(0, 100);
          const keys = Array.from(new Set(rows.flatMap((row: any) => Object.keys(row.data || {})))).slice(0, 12);
          content = `<div class="snapshot-table-wrap"><table><thead><tr><th>日期</th>${keys.map((key) => `<th>${snapshotEscape(key)}</th>`).join('')}</tr></thead><tbody>${rows.map((row: any) => `<tr><td>${snapshotEscape(row.recordDate)}</td>${keys.map((key) => `<td>${snapshotEscape(row.data?.[key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        }
        const gridX = Math.max(0, Math.round((Number(widget.x) || 0) * 2));
        const gridY = Math.max(0, Math.round((Number(widget.y) || 0) * 2));
        const gridWidth = Math.max(1, Math.round((Number(widget.w) || 1) * 2));
        const gridHeight = Math.max(1, Math.round((Number(widget.h) || 1) * 2));
        return `<section class="snapshot-widget" style="grid-column:${gridX + 1} / span ${gridWidth}; grid-row:${gridY + 1} / span ${gridHeight}"><h2>${snapshotEscape(widget.title)}</h2><div class="snapshot-widget-body">${content}</div></section>`;
      }).join('');
      const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${snapshotEscape(definition?.name || `${dashboardType} 数据看板`)}</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;max-width:100%;overflow-x:hidden;background:#f0f2f5;color:#1f2937;font-family:"PingFang SC","Microsoft YaHei",sans-serif}
.snapshot-page{width:100%;max-width:1400px;margin:0 auto;padding:24px;overflow:hidden}
.snapshot-grid{display:grid;grid-template-columns:repeat(96,minmax(0,1fr));grid-auto-rows:18px;gap:4px;width:100%;min-width:0}
.snapshot-widget{min-width:0;max-width:100%;padding:16px;background:#fff;border:1px solid #e5e7eb;border-radius:10px;display:flex;flex-direction:column;overflow:hidden;min-height:0}
.snapshot-widget h2{flex-shrink:0;margin:0 0 12px;border-left:3px solid #1677ff;padding-left:10px;font-size:16px;color:#374151}
.snapshot-widget-body{flex:1;min-width:0;min-height:0;overflow:hidden;position:relative}
.snapshot-chart{display:block;width:100%;height:100%}
.snapshot-kpi-value{font-size:32px;font-weight:600;margin-top:28px}
.snapshot-kpi-meta{margin-top:18px;color:#8c8c8c;font-size:13px}
.snapshot-empty{padding:48px;text-align:center;color:#9ca3af}
.snapshot-pie{display:flex;align-items:center;justify-content:center;width:100%;height:100%;gap:18px}
.snapshot-pie svg{flex-shrink:1;max-width:52%;max-height:100%;width:auto;height:auto}
.snapshot-legend{min-width:0;font-size:12px;line-height:2;overflow:hidden}
.snapshot-legend div{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.snapshot-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
.snapshot-table-wrap{width:100%;max-width:100%;height:100%;overflow:auto}
table{width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;font-size:12px}
th,td{max-width:220px;padding:8px 10px;border-bottom:1px solid #edf0f2;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
th{background:#f8fafc;color:#4b5563;position:sticky;top:0}
@media(max-width:900px){.snapshot-page{padding:12px}.snapshot-grid{display:block}.snapshot-widget{min-height:260px;margin-bottom:12px}.snapshot-widget[style]{grid-column:auto!important;grid-row:auto!important}}
</style>
</head>
<body><main class="snapshot-page"><div class="snapshot-grid">${widgetsHtml}</div></main></body>
</html>`;
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${dashboardType}_snapshot_${dayjs().format('YYYYMMDD_HHmmss')}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      message.success('看板快照已导出');
    } catch {
      message.error('导出快照失败');
    }
  };

  const handleOpenDatasetManager = async () => {
    setDatasetModalOpen(true);
    setDatasetsLoading(true);
    try {
      const res = await biApi.getDatasets({ shopId: selectedShopId, dashboardType });
      setDatasets(res?.items || []);
    } catch {
      message.error('加载数据集失败');
    } finally {
      setDatasetsLoading(false);
    }
  };

  const handleDeleteDataset = async (id: string) => {
    Modal.confirm({
      title: '确认删除数据集',
      icon: <ExclamationCircleOutlined />,
      content: '删除数据集将同时删除其中所有数据记录，此操作不可恢复。',
      okText: '确认删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await biApi.deleteDataset(id);
          message.success('数据集已删除');
          handleOpenDatasetManager();
          loadData();
        } catch {
          message.error('删除失败');
        }
      },
    });
  };

  const handleClearAllData = () => {
    Modal.confirm({
      title: '清空所有数据',
      icon: <ExclamationCircleOutlined />,
      content: (
        <div>
          <p>确定要清空当前店铺（{shops.find((s) => s.id === selectedShopId)?.name}）的所有看板数据吗？</p>
          <p style={{ color: '#ff4d4f', marginBottom: 0 }}>此操作将删除所有数据集及关联数据，且不可恢复！</p>
        </div>
      ),
      okText: '确认清空',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        if (!selectedShopId) return;
        try {
          const res = await biApi.getDatasets({ shopId: selectedShopId, dashboardType });
          const items = res?.items || [];
          if (items.length === 0) {
            message.info('暂无数据可清空');
            return;
          }
          await Promise.all(items.map((d: any) => biApi.deleteDataset(d.id)));
          message.success(`已清空 ${items.length} 个数据集`);
          setDatasetModalOpen(false);
          loadData();
        } catch {
          message.error('清空失败');
        }
      },
    });
  };

  const renderWidgetContent = (widget: DashboardWidgetConfig) => {
    const kpiConfigs = getKpiConfigs(dashboardType, definition);
    const globalKpiFields = new Set(kpiConfigs.flatMap((c) => [c.field, ...c.aliases]));
    const hasWidgetFilters = widget.config?.filters && widget.config.filters.length > 0;
    // 只有 metricField 不在预设字段中时才算"自定义"，否则使用全局 kpiData
    const hasCustomMetric = (widget.type === 'kpi' || widget.type === 'line' || widget.type === 'bar')
      && widget.config?.metricField
      && !globalKpiFields.has(widget.config.metricField);
    const usesWidgetCache = hasWidgetFilters || hasCustomMetric;
    const widgetCache = usesWidgetCache ? widgetDataCache[widget.id] : null;
    // 组件自身筛选或自定义指标加载中
    const widgetLoading = usesWidgetCache && !widgetCache;

    switch (widget.type) {
      case 'kpi': {
        const kpiIdx = widgets.findIndex((w) => w.id === widget.id);
        const config = kpiConfigs[kpiIdx] || kpiConfigs[0];
        const metricsSource = widgetCache?.kpi?.metrics ?? kpiData?.metrics ?? {};
        const metricField = resolveKpiMetricField(
          metricsSource,
          config,
          widget.config?.metricField,
        );
        const metric = metricsSource[metricField] as any;
        const calcType = widget.config?.metricCalcType || 'sum';
        const formula = widget.config?.formula;

        let displayValue: number = 0;
        let displayLabel = '';
        let comparison = {
          changePercent: metric?.changePercent ?? null,
          changeStatus: metric?.changeStatus ?? 'no_data' as 'up' | 'down' | 'no_data',
        };
        if (calcType === 'formula' && formula && metricsSource) {
          try {
            const referencedMetrics = Object.entries(metricsSource).filter(([field]) => {
              const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              return new RegExp(`\\b${escapedField}\\b`).test(formula);
            });
            const evaluateFormula = (valueKey: 'sum' | 'prevSum') => {
              let expr = formula.replace(/^=/, '').trim();
              for (const [field, stats] of Object.entries(metricsSource)) {
                const re = new RegExp(`\\b${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
                const value = (stats as any)?.[valueKey] ?? 0;
                expr = expr.replace(re, `(${value})`);
              }
              return Number(Function(`"use strict"; return (${expr})`)());
            };
            displayValue = evaluateFormula('sum');
            const hasCurrentData = referencedMetrics.length > 0 &&
              referencedMetrics.every(([, stats]) => Number((stats as any)?.count) > 0);
            const hasPreviousData = referencedMetrics.length > 0 &&
              referencedMetrics.every(([, stats]) => Number((stats as any)?.prevCount) > 0);
            comparison = hasCurrentData && hasPreviousData
              ? calculateKpiChange(displayValue, evaluateFormula('prevSum'))
              : calculateKpiChange(displayValue, undefined);
            displayLabel = '公式';
          } catch {
            displayValue = 0;
            comparison = calculateKpiChange(displayValue, undefined);
          }
        } else if (metric) {
          displayValue = metric[calcType] ?? metric.sum ?? 0;
          displayLabel = calcType === 'sum' ? '合计' : calcType === 'avg' ? '均值' : calcType === 'count' ? '计数' : calcType === 'max' ? '最大' : '最小';
          const previousValueKey = calcType === 'sum'
            ? 'prevSum'
            : calcType === 'avg'
              ? 'prevAvg'
              : calcType === 'count'
                ? 'prevCount'
                : calcType === 'max'
                  ? 'prevMax'
                  : 'prevMin';
          if (calcType === 'sum') {
            comparison = {
              changePercent: metric.changePercent ?? null,
              changeStatus: metric.changeStatus ?? 'no_data',
            };
          } else {
            const hasCurrentData = Number(metric.count) > 0;
            const hasPreviousData = Number(metric.prevCount) > 0;
            comparison = hasCurrentData && hasPreviousData
              ? calculateKpiChange(displayValue, metric[previousValueKey])
              : calculateKpiChange(displayValue, undefined);
          }
        }

        return (
          <KpiCard
            title={widget.title}
            value={displayValue}
            changePercent={comparison.changePercent}
            changeStatus={comparison.changeStatus}
            avg={metric?.avg}
            count={metric?.count}
            loading={widgetLoading || loading}
            color={widget.config?.color || config?.color || '#1677ff'}
            precision={calcType === 'count' || Number.isInteger(displayValue) ? 0 : 2}
            subLabel={displayLabel}
            description={`当前指标字段：${metricField}`}
          />
        );
      }
      case 'line': {
        const trendSource = widgetCache?.trend ?? trendData;
        return (
          <LineChart
            title={widget.title}
            categories={trendSource?.categories || []}
            series={trendSource?.series || []}
            loading={widgetLoading || loading}
          />
        );
      }
      case 'bar': {
        const trendSource = widgetCache?.trend ?? trendData;
        return (
          <BarChart
            title={widget.title}
            categories={trendSource?.categories || []}
            series={trendSource?.series || []}
            loading={widgetLoading || loading}
          />
        );
      }
      case 'pie': {
        const rawSubjectSource = widgetCache?.subjects ?? subjectList;
        const subjectSource = Array.isArray(rawSubjectSource) ? rawSubjectSource : [];
        const pieData = subjectSource.slice(0, 5).map((s: any) => ({
          name: s.subjectName || s.subjectKey || '未知',
          value: s.metrics
            ? Object.values(s.metrics)[0] as number
            : s.totalCount,
        }));
        return <PieChart title={widget.title} data={pieData} loading={widgetLoading || loading} />;
      }
      case 'table': {
        const rawDetailSource = widgetCache?.detail ?? detailRecords;
        const detailSource = Array.isArray(rawDetailSource) ? rawDetailSource : [];
        const totalCount = widgetCache?.detailTotal ?? detailTotal;
        const tablePagination = usesWidgetCache
          ? (widgetTablePagination[widget.id] ?? { page: 1, pageSize: 20 })
          : { page: detailPage, pageSize: detailPageSize };
        const totalPages = Math.max(1, Math.ceil(totalCount / tablePagination.pageSize));
        const currentPage = Math.min(tablePagination.page, totalPages);

        const baseColumns: any[] = [];
        baseColumns.push({
          title: '日期',
          key: 'recordDate',
          align: 'center' as const,
          children: [
            {
              title: '值',
              dataIndex: 'recordDate',
              key: 'recordDate_value',
              width: 110,
              align: 'center' as const,
              render: (val: unknown) => formatTableValue(val),
            },
          ],
        });
        if (detailSource.some((r: any) => r.subjectName)) {
          baseColumns.push({
            title: '主体名称',
            key: 'subjectName',
            align: 'center' as const,
            children: [
              {
                title: '值',
                dataIndex: 'subjectName',
                key: 'subjectName_value',
                width: 140,
                align: 'center' as const,
                render: (val: unknown) => formatTableValue(val),
              },
            ],
          });
        }
        if (detailSource.some((r: any) => r.subjectKey)) {
          baseColumns.push({
            title: '主体ID',
            key: 'subjectKey',
            align: 'center' as const,
            children: [
              {
                title: '值',
                dataIndex: 'subjectKey',
                key: 'subjectKey_value',
                width: 120,
                align: 'center' as const,
                render: (val: unknown) => formatTableValue(val),
              },
            ],
          });
        }

        const dataColumns: any[] = [];
        const visibleFields = widget.config?.visibleFields;
        if (detailSource.length > 0) {
          const fieldKeys = Array.from(
            new Set<string>(
              detailSource.flatMap((record: any) => Object.keys(record?.data ?? {})),
            ),
          ).filter((key) => {
            if (['recordDate', 'subjectKey', 'subjectName', 'groupKey'].includes(key)) return false;
            if (['date', '日期', '统计日期'].includes(key.trim().toLowerCase())) return false;
            if (visibleFields && visibleFields.length > 0 && !visibleFields.includes(key)) return false;
            return true;
          });

          for (const key of fieldKeys) {
            const isNumeric = detailSource.some((record: any) =>
              isNumericTableValue(record?.data?.[key]),
            );

            if (isNumeric) {
              dataColumns.push({
                title: key,
                key,
                align: 'center' as const,
                children: [
                  {
                    title: '值',
                    dataIndex: ['data', key],
                    key: `${key}_value`,
                    width: 90,
                    align: 'right' as const,
                    render: (val: any) => {
                      if (val === null || val === undefined || val === '') return '-';
                      return (
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatTableValue(val)}
                        </span>
                      );
                    },
                  },
                  {
                    title: '环比',
                    key: `${key}_compare`,
                    width: 80,
                    align: 'right' as const,
                    render: (_: any, record: any) => {
                      const compareInfo = record.compare?.[key];
                      const compareValue = Number(compareInfo?.value);
                      if (!compareInfo || compareInfo.status === 'no_data' || compareInfo.status === 'none' || !Number.isFinite(compareValue)) {
                        return <span style={{ color: '#8c8c8c', fontSize: 12 }}>暂无上期</span>;
                      }
                      const isUp = compareInfo.status === 'up';
                      return (
                        <span
                          style={{
                            color: isUp ? '#3f8600' : '#cf1322',
                            fontWeight: 500,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {isUp ? '+' : ''}{compareValue.toFixed(1)}%
                        </span>
                      );
                    },
                  },
                ],
              });
            } else {
              dataColumns.push({
                title: key,
                key,
                align: 'center' as const,
                children: [
                  {
                    title: '值',
                    dataIndex: ['data', key],
                    key: `${key}_value`,
                    width: 120,
                    align: 'center' as const,
                    render: (val: unknown) => formatTableValue(val),
                  },
                ],
              });
            }
          }
        }

        const allColumns = [...baseColumns, ...dataColumns];

        return (
          <DataTable
            title={`${widget.title}${totalCount ? ` (共 ${totalCount} 条)` : ''}`}
            columns={allColumns}
            dataSource={detailSource as any}
            rowKey="id"
            pagination={{
              current: currentPage,
              pageSize: tablePagination.pageSize,
              total: totalCount,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (total) => `共 ${total} 条`,
              onChange: (page, size) => {
                const nextPageSize = Number(size) || tablePagination.pageSize;
                const nextPage = nextPageSize !== tablePagination.pageSize ? 1 : page;
                if (usesWidgetCache) {
                  setWidgetTablePagination((current) => ({
                    ...current,
                    [widget.id]: { page: nextPage, pageSize: nextPageSize },
                  }));
                } else {
                  setDetailPage(nextPage);
                  setDetailPageSize(nextPageSize);
                }
              },
            }}
            loading={widgetLoading || loading}
            height={getTableScrollHeight(widget.h)}
          />
        );
      }
      default:
        return <Empty description="未知组件类型" />;
    }
  };

  const renderWidget = (widget: DashboardWidgetConfig) => (
    <DashboardWidgetBoundary
      resetKey={`${widget.id}:${widget.type}:${selectedShopId}:${selectedDatasetId}:${loading}`}
    >
      <DashboardWidgetRenderer widget={widget} renderContent={renderWidgetContent} />
    </DashboardWidgetBoundary>
  );

  const shopOptions = shops.map((s) => ({ value: s.id, label: s.name }));
  const currentShop = shops.find((s) => s.id === selectedShopId);
  const allowCustomLayout = currentShop?.config?.allowCustomDashboardLayout !== false;

  const validDateRange = isValidDateRange(dateRange) ? dateRange : null;
  const dateRangeStr = validDateRange
    ? `${validDateRange[0].format('YYYY-MM-DD')} ~ ${validDateRange[1].format('YYYY-MM-DD')}`
    : '未选择';

  return (
    <div className="bi-dashboard-page" style={{ padding: 16, minHeight: '100%' }}>
      <DashboardHeader
        dashboardType={dashboardType}
        dashboardName={definition?.name ? `${definition.name}数据看板` : undefined}
        dashboardColor={definition?.color}
        dateRange={
          validDateRange
            ? [validDateRange[0].format('YYYY-MM-DD'), validDateRange[1].format('YYYY-MM-DD')]
            : undefined
        }
        entityCount={metaInfo?.subjectCount || 0}
        dataSource={
          metaInfo?.dataSourceInfo?.datasetCount
            ? `${metaInfo.dataSourceInfo.datasetCount} 个数据集`
            : '暂无数据'
        }
        generateTime={metaInfo?.generatedAt}
      />

      {dashboardType === 'ad' && hasWarning && (
        <Alert
          icon={<WarningOutlined />}
          message="存在花费 > 0 但无成交的投放数据，请检查异常投放计划"
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
        />
      )}

      <Alert
        icon={<InfoCircleOutlined />}
        message="环比：日比前日（区间汇总比上一等长区间） · 周比上一自然周 · 月比上一自然月"
        description={`当前数据范围：${dateRangeStr}`}
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
      />

      {}
        {datasets.length > 0 && (
          <div style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: '#595959', fontSize: 12 }}>数据集：</span>
            <Select
              allowClear
              style={{ minWidth: 220 }}
              placeholder="全部数据集（汇总）"
              showSearch
              optionFilterProp="label"
              value={selectedDatasetId || undefined}
              onChange={(val) => {
                setSelectedDatasetId(val || '');
              }}
              options={datasets.map((d) => ({
                value: d.id,
                label: `${d.name || d.id} (${d.rowCount ?? 0} 条)`,
              }))}
            />
          </div>
        )}
      <FilterBar
        periodType={periodType}
        onPeriodTypeChange={handlePeriodTypeChange}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        shops={shopOptions}
        selectedShop={selectedShopId}
        onShopChange={setSelectedShopId}
        onUploadClick={() => {
          setUploadContextLocked(false);
          setUploadModalOpen(true);
        }}
        onRefresh={() => loadData({ skipCache: true })}
        loading={loading}
        filterFields={availableFields}
        activeFilters={activeFilters}
        onFiltersChange={setActiveFilters}
        extraActions={
          <Space size="small">
            <Button
              icon={<DeleteOutlined />}
              onClick={handleOpenDatasetManager}
              disabled={!selectedShopId}
            >
              数据管理
            </Button>
            <Button
              danger
              icon={<ExclamationCircleOutlined />}
              onClick={handleClearAllData}
              disabled={!selectedShopId}
            >
              清空数据
            </Button>
            <Button
              icon={<PictureOutlined />}
              onClick={handleExportSnapshot}
              disabled={!selectedShopId}
            >
              看板快照
            </Button>
            <Button
              icon={<DownloadOutlined />}
              onClick={handleExport}
              disabled={!selectedShopId}
            >
              导出数据
            </Button>
          </Space>
        }
      />

      {shops.length === 0 ? (
        <Empty
          description="暂无店铺数据，请先在配置页面创建店铺"
          style={{ marginTop: 80 }}
        />
      ) : !selectedShopId ? (
        <Empty
          description="请选择一个店铺查看数据"
          style={{ marginTop: 80 }}
        />
      ) : (
        <Spin spinning={loading}>
          <Row gutter={[16, 16]}>
            <Col span={24}>
              <DashboardGrid
                widgets={widgets}
                onChange={handleWidgetsChange}
                renderWidget={renderWidget}
                availableFields={availableFields}
                editable={allowCustomLayout}
              />
            </Col>
          </Row>
        </Spin>
      )}

      <UploadModal
        open={uploadModalOpen}
        onCancel={() => setUploadModalOpen(false)}
        onSuccess={handleUploadSuccess}
        shops={shopOptions}
        defaultShopId={selectedShopId}
        defaultDashboardType={dashboardType}
        lockContext={uploadContextLocked}
        dashboardOptions={[
          { value: 'operation', label: '运营看板' },
          { value: 'service', label: '客服看板' },
          { value: 'ad', label: '投放看板' },
          ...(definition && !['operation', 'service', 'ad'].includes(definition.key)
            ? [{ value: definition.key, label: definition.name }]
            : []),
        ]}
      />

      <Modal
        title={
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <Space>
              <DatabaseOutlined />
              数据集管理
            </Space>
            <Button
              type="primary"
              size="small"
              icon={<PlusOutlined />}
              disabled={!selectedShopId}
              onClick={() => {
                setDatasetModalOpen(false);
                setUploadContextLocked(true);
                setUploadModalOpen(true);
              }}
            >
              新增数据集
            </Button>
          </div>
        }
        open={datasetModalOpen}
        onCancel={() => setDatasetModalOpen(false)}
        footer={null}
        width={720}
      >
        <Table
          dataSource={datasets}
          rowKey="id"
          loading={datasetsLoading}
          size="small"
          pagination={{ pageSize: 10, showSizeChanger: false }}
          columns={[
            { title: '数据集名称', dataIndex: 'name', key: 'name' },
            {
              title: '记录数',
              dataIndex: 'recordCount',
              key: 'recordCount',
              width: 100,
              align: 'right',
              render: (v: number, record: any) => (
                <span style={{ fontWeight: 500 }}>
                  {(v ?? record.rowCount ?? 0).toLocaleString()}
                </span>
              ),
            },
            {
              title: '创建时间',
              dataIndex: 'createdAt',
              key: 'createdAt',
              width: 160,
              render: (v: string) => v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '-',
            },
            {
              title: '操作',
              key: 'action',
              width: 80,
              align: 'center',
              render: (_: any, record: any) => (
                <Popconfirm
                  title="确认删除此数据集？"
                  description="删除后不可恢复"
                  okText="删除"
                  okType="danger"
                  cancelText="取消"
                  onConfirm={() => handleDeleteDataset(record.id)}
                >
                  <Button size="small" danger icon={<DeleteOutlined />}>
                    删除
                  </Button>
                </Popconfirm>
              ),
            },
          ]}
          locale={{ emptyText: '暂无数据集' }}
        />
        {datasets.length > 0 && (
          <div style={{ marginTop: 12, textAlign: 'right' }}>
            <Button
              danger
              icon={<ExclamationCircleOutlined />}
              onClick={handleClearAllData}
            >
              清空所有数据（{datasets.length} 个数据集）
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
