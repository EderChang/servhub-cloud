import { Component, useState, useEffect, useCallback, useMemo, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Spin, Empty, Button, Space, message, Modal, Table, Popconfirm, Dropdown } from 'antd';
import {
  AppstoreOutlined,
  CheckCircleFilled,
  DownloadOutlined,
  DownOutlined,
  PictureOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  MoreOutlined,
  PlusOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import DashboardHeader, { DashboardType } from './DashboardHeader';
import FilterBar, { PeriodType } from './FilterBar';
import UploadModal from './UploadModal';
import DashboardGrid, {
  appendDashboardWidget,
  WIDGET_TYPE_OPTIONS,
  type DashboardWidgetConfig,
} from './DashboardGrid';
import KpiCard from './KpiCard';
import LineChart from './LineChart';
import BarChart from './BarChart';
import PieChart from './PieChart';
import DataTable from './DataTable';
import type { FilterCondition, FilterField } from './FieldFilter';
import {
  biApi,
  type BiDashboardDefinition,
  type BiKpiSummary,
  type BiTrendData,
  type BiShop,
  type BiProjectOverviewItem,
} from '../../../api';
import ServhubSelect from '../../../components/ServhubSelect';
import { useAuthStore } from '../../../stores/auth';

const AUTO_REFRESH_STORAGE_KEY = 'bi:auto-refresh-seconds';
const AUTO_REFRESH_CHOICES = [0, 30, 60, 300, 600];
function readAutoRefreshSeconds(): number {
  const saved = Number(window.localStorage.getItem(AUTO_REFRESH_STORAGE_KEY));
  return AUTO_REFRESH_CHOICES.includes(saved) ? saved : 60;
}

interface DashboardViewProps {
  dashboardType: DashboardType;
  definition?: BiDashboardDefinition;
  headerExtra?: ReactNode;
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
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '-';
    return Number.isInteger(value) ? value : Number(value.toFixed(4));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const isPercent = trimmed.endsWith('%');
    const normalized = trimmed.replace(/[,，\s]/g, '').replace(/%$/, '');
    if (/[.eE]/.test(normalized) && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(normalized)) {
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) {
        const rounded = Number(parsed.toFixed(4));
        return isPercent ? `${rounded}%` : rounded;
      }
      return '-';
    }
    return value;
  }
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

interface KpiConfig {
  title: string;
  field: string;
  aliases: string[];
  color: string;
  aggregation: 'sum' | 'avg' | 'count' | 'max' | 'min';
}

// 同一业务指标在不同平台导出文件里经常使用不同字段名。
const KPI_CONFIGS: Record<string, KpiConfig[]> = {
  operation: [
    { title: '总成交金额', field: 'gmv', aliases: ['销售额', '成交金额', '支付金额', '净销售额', '下单金额'], color: '#1677ff', aggregation: 'sum' },
    { title: '成交订单', field: 'orders', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数', '销售量'], color: '#52c41a', aggregation: 'sum' },
    { title: '展现量', field: 'impressions', aliases: ['展现量', '浏览量', '商品浏览量'], color: '#722ed1', aggregation: 'sum' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '访客数', '商品访客数'], color: '#fa8c16', aggregation: 'sum' },
  ],
  service: [
    { title: '成交订单', field: 'orders', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数'], color: '#52c41a', aggregation: 'sum' },
    { title: '总成交金额', field: 'gmv', aliases: ['销售额', '成交金额', '支付金额', '净销售额'], color: '#1677ff', aggregation: 'sum' },
    { title: '转化数', field: 'conversions', aliases: ['转化数', '销售人数', '支付买家数'], color: '#722ed1', aggregation: 'sum' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '访客数', '咨询人数'], color: '#fa8c16', aggregation: 'sum' },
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
    aggregation: metric.aggregation ?? 'sum',
  }));
  if (configured.length) return configured.slice(0, 4);
  return [{
    title: definition?.primaryMetric || '指标值',
    field: definition?.primaryMetric || 'value',
    aliases: [],
    color: definition?.color || '#1677ff',
    aggregation: 'sum',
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

// 维度口径：运营看板以店铺为维度，客服看板以客服为维度
export function subjectLabelOf(dashboardType: DashboardType): string {
  if (dashboardType === 'operation') return '店铺';
  if (dashboardType === 'service') return '客服';
  return '主体';
}

function buildDefaultWidgets(
  dashboardType: DashboardType,
  definition?: BiDashboardDefinition,
): DashboardWidgetConfig[] {
  const kpiConfigs = getKpiConfigs(dashboardType, definition);
  const subjectLabel = subjectLabelOf(dashboardType);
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
      config: {
        metricCalcType: kpi.aggregation,
        color: kpi.color,
      },
    });
  });

  // 趋势图占左半边，饼图和柱状图占右半边
  widgets.push({ id: 'line1', type: 'line', title: '趋势分析', x: 0, y: 5, w: 24, h: 10 });
  widgets.push({ id: 'pie1', type: 'pie', title: `${subjectLabel}分布`, x: 24, y: 5, w: 12, h: 10 });
  widgets.push({ id: 'bar1', type: 'bar', title: `${subjectLabel}排行`, x: 36, y: 5, w: 12, h: 10 });
  // 数据表格占满整行
  widgets.push({ id: 'table1', type: 'table', title: '明细数据', x: 0, y: 15, w: 48, h: 14 });

  return widgets;
}

export default function DashboardView({ dashboardType, definition, headerExtra }: DashboardViewProps) {
  const dashboardPageRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  // 自动刷新：默认 1 分钟，可切换为 30 秒 / 5 分钟 / 关闭
  const [autoRefreshSeconds, setAutoRefreshSeconds] = useState<number>(readAutoRefreshSeconds);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadContextLocked, setUploadContextLocked] = useState(false);
  const [periodType, setPeriodType] = useState<PeriodType>('daily');
  // 日期范围默认留空，查询时按最近 7 天；用户选择后按所选区间
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  // 日期范围默认留空：未选择日期时按最近 7 天查询，筛选栏保持空白占位
  const effectiveDateRange = useMemo<[Dayjs, Dayjs]>(
    () => (isValidDateRange(dateRange) ? dateRange : [dayjs().subtract(6, 'day'), dayjs()]),
    [dateRange],
  );
  const [shops, setShops] = useState<BiShop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState<string>('__all__');
  // 店铺名称来自上传表格的店铺列（数据字段），这里保存该项目下出现过的店铺值
  const [dataShopOptions, setDataShopOptions] = useState<Array<{ value: string; label: string }>>([]);
  // 项目模式：BI 中心以项目组织，项目下挂多个店铺，数据仍按店铺维度上传
  const [projects, setProjects] = useState<BiProjectOverviewItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [widgets, setWidgets] = useState<DashboardWidgetConfig[]>(() =>
    buildDefaultWidgets(dashboardType, definition),
  );
  const [currentLayoutId, setCurrentLayoutId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [kpiData, setKpiData] = useState<BiKpiSummary | null>(null);
  const [trendData, setTrendData] = useState<BiTrendData | null>(null);
  const [subjectList, setSubjectList] = useState<any[]>([]);
  const [metaInfo, setMetaInfo] = useState<any>(null);
  const [activeFilters, setActiveFilters] = useState<FilterCondition[]>([]);
  // 客服看板以客服为维度：客服名称来自表格列（或「维度映射」指定的列）
  const [selectedAgent, setSelectedAgent] = useState('');
  const [agentOptions, setAgentOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [availableFields, setAvailableFields] = useState<FilterField[]>([]);
  // 字段筛选器只列维度字段（日期、店铺、客服、项目等），指标字段不参与条件筛选
  const dimensionFilterFields = useMemo(
    () => availableFields.filter((field) => field.role !== 'metric'),
    [availableFields],
  );
  const [schemaRevision, setSchemaRevision] = useState(0);
  // 项目模式下仅展示该项目下的店铺；项目尚未挂店铺时退回全部店铺（后端按项目过滤记录）
  const projectShops = useMemo(
    () => (selectedProjectId ? shops.filter((shop) => shop.projectId === selectedProjectId) : []),
    [shops, selectedProjectId],
  );
  // 布局必须挂在真实的承载店铺（BiShop 主键）上：店铺选择器里的值是数据里的店铺名，
  // 只用于查询过滤，不能当作布局所属店铺，否则保存布局会触发外键错误。
  const layoutShopId = useMemo(() => {
    if (!selectedProjectId) return shops[0]?.id ?? '';
    return (projectShops.find((shop) => shop.autoCreated) ?? projectShops[0])?.id ?? '';
  }, [selectedProjectId, projectShops, shops]);
  const activeProjectId = selectedProjectId || undefined;
  // 店铺是数据维度，查询一律以「全部店铺」为范围，具体店铺通过筛选条件收敛
  const queryShopId = '__all__';
  const queryFilters = useMemo(() => {
    const withoutShop = activeFilters.filter((filter) => filter.field !== '__bi_shopName');
    const scoped = !selectedShopId || selectedShopId === '__all__'
      ? withoutShop
      : [
          ...withoutShop,
          { field: '__bi_shopName', operator: 'eq', value: selectedShopId } as FilterCondition,
        ];
    // 客服看板：按客服维度收敛（运营看板以店铺为维度，不需要客服条件）
    if (dashboardType !== 'service' || !selectedAgent) return scoped;
    return [
      ...scoped.filter((filter) => filter.field !== '__bi_agentName'),
      { field: '__bi_agentName', operator: 'eq', value: selectedAgent } as FilterCondition,
    ];
  }, [activeFilters, selectedShopId, selectedAgent, dashboardType]);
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
  const loadFilterOptions = useCallback(async (field: string, search: string) => {
    const result = await biApi.getFilterOptions({
      shopId: queryShopId,
      dashboardType,
      field,
      search,
      ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
      ...(activeProjectId ? { projectId: activeProjectId } : {}),
    });
    return result.options;
  }, [queryShopId, dashboardType, selectedDatasetId, activeProjectId]);

  // 本地草稿布局：项目/店铺尚未落库时（例如刚上传数据）也能先添加组件并保留
  const localLayoutKey = useMemo(
    () => `bi:layout:${dashboardType}:${selectedProjectId || 'all'}`,
    [dashboardType, selectedProjectId],
  );
  const readLocalWidgets = useCallback((): DashboardWidgetConfig[] | null => {
    try {
      const raw = window.localStorage.getItem(localLayoutKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  }, [localLayoutKey]);

  // 加载布局
  const layoutRequestRef = useRef(0);
  const loadLayout = useCallback(async (shopId: string, type: DashboardType) => {
    const requestId = ++layoutRequestRef.current;
    setCurrentLayoutId(null);
    try {
      const layout = await biApi.getDefaultLayout({ shopId, dashboardType: type, scope: selectedProjectId ? 'shop' : 'all' });
      if (requestId !== layoutRequestRef.current) return;
      if (layout && layout.widgets && Array.isArray(layout.widgets) && layout.widgets.length > 0) {
        const dashboardWidgets = layout.widgets.map(layoutWidgetToDashboardWidget);
        setWidgets(dashboardWidgets);
        // 管理员模板（无归属账号）只读继承：用户一旦调整就另存为自己的布局，不污染模板
        setCurrentLayoutId(layout.userId ? layout.id : null);
      } else {
        setWidgets(buildDefaultWidgets(type, definition));
        setCurrentLayoutId(null);
      }
    } catch {
      if (requestId !== layoutRequestRef.current) return;
      setWidgets(buildDefaultWidgets(type, definition));
      setCurrentLayoutId(null);
    }
  }, [definition, selectedProjectId]);

  // 保存布局（DashboardGrid 已在拖拽/调整结束时才触发 onChange，无需防抖）
  const saveLayout = useCallback(async (newWidgets: DashboardWidgetConfig[]) => {
    if (!layoutShopId) {
      // 没有可承载布局的店铺时退化为本地保存，避免“点了添加组件却没反应”
      try {
        window.localStorage.setItem(localLayoutKey, JSON.stringify(newWidgets));
      } catch {
        message.error('布局保存失败：本地存储不可用');
      }
      return;
    }
    setSaving(true);
    try {
      const layoutWidgets = newWidgets.map(dashboardWidgetToLayoutWidget);
      if (currentLayoutId) {
        await biApi.updateLayout(currentLayoutId, { widgets: layoutWidgets });
      } else {
        const created = await biApi.createLayout({
          shopId: layoutShopId,
          dashboardType,
          name: `${dashboardType} 默认布局`,
          widgets: layoutWidgets,
          layout: selectedProjectId ? undefined : { scope: 'all' },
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
  }, [layoutShopId, currentLayoutId, dashboardType, selectedProjectId, localLayoutKey]);

  const handleWidgetsChange = useCallback((newWidgets: DashboardWidgetConfig[]) => {
    setWidgets(newWidgets);
    saveLayout(newWidgets);
  }, [saveLayout]);

  // 管理员把当前布局下发为全局模板：其他账号未做过个性化时默认继承，调整后各自另存
  const handlePublishTemplate = useCallback(async () => {
    if (!layoutShopId) {
      message.warning('当前没有可承载模板的店铺');
      return;
    }
    if (widgets.length === 0) {
      message.warning('当前看板还没有组件，无法下发');
      return;
    }
    try {
      await biApi.publishLayoutTemplate({
        shopId: layoutShopId,
        dashboardType,
        name: `${dashboardType} 管理模板`,
        layout: selectedProjectId ? undefined : { scope: 'all' },
        widgets: widgets.map(dashboardWidgetToLayoutWidget),
      });
      message.success('已下发为全局模板，未自定义过布局的账号默认使用该配置');
    } catch {
      message.error('下发失败，请重试');
    }
  }, [layoutShopId, dashboardType, selectedProjectId, widgets]);

  // 切换看板版本时加载对应布局
  useEffect(() => {
    if (layoutShopId) {
      loadLayout(layoutShopId, dashboardType);
    } else {
      setWidgets(readLocalWidgets() ?? buildDefaultWidgets(dashboardType, definition));
    }
  }, [dashboardType, definition, layoutShopId, loadLayout, readLocalWidgets]);

  // 只在挂载时加载一次店铺列表（系统店铺仅承载布局等配置，真实店铺维度来自数据）
  useEffect(() => {
    biApi
      .getShops({ pageSize: 200, page: 1 })
      .then((res) => {
        setShops(res.items || []);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  // 项目下出现过的店铺（来自上传表格的店铺列）
  const loadDataShopOptions = useCallback(async () => {
    try {
      const res = await biApi.getShopOptions({
        dashboardType,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      });
      setDataShopOptions(res.options || []);
    } catch {
      setDataShopOptions([]);
    }
  }, [dashboardType, activeProjectId]);

  useEffect(() => {
    void loadDataShopOptions();
  }, [loadDataShopOptions, schemaRevision]);

  // 客服看板：客服维度选项（客服名称取自表格列或「维度映射」指定的列）
  const loadAgentOptions = useCallback(async () => {
    if (dashboardType !== 'service') {
      setAgentOptions([]);
      return;
    }
    try {
      const res = await biApi.getFilterOptions({
        shopId: '__all__',
        dashboardType,
        field: '__bi_agentName',
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      });
      setAgentOptions(res.options || []);
    } catch {
      setAgentOptions([]);
    }
  }, [dashboardType, selectedDatasetId, activeProjectId]);

  useEffect(() => {
    void loadAgentOptions();
  }, [loadAgentOptions, schemaRevision]);

  useEffect(() => {
    if (dashboardType !== 'service') setSelectedAgent('');
  }, [dashboardType]);

  // 加载项目列表（项目模式：项目下挂多个店铺）
  useEffect(() => {
    biApi
      .getProjectOverview()
      .then((res) => {
        const items = Array.isArray(res) ? res : [];
        setProjects(items);
      })
      .catch(() => {
        setProjects([]);
      });
  }, []);

  // 切换项目：重置店铺/数据集/筛选，默认按项目内全部店铺汇总
  const handleProjectChange = useCallback((value: string) => {
    setSelectedProjectId(value);
    setSelectedDatasetId('');
    setActiveFilters([]);
    setDateRange(null);
    setDetailPage(1);
    setWidgetTablePagination({});
    setSelectedShopId('__all__');
    setSelectedAgent('');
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
      .getDatasets({
        shopId: queryShopId,
        dashboardType,
        pageSize: 200,
        page: 1,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      })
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
  }, [queryShopId, dashboardType, activeProjectId]);

  // Global filters and card filters share the same data profile.
  useEffect(() => {
    if (!selectedShopId) {
      setAvailableFields([]);
      return;
    }
    const fieldFetchParams: any = { shopId: queryShopId, dashboardType };
    if (selectedDatasetId) fieldFetchParams.datasetId = selectedDatasetId;
    if (activeProjectId) fieldFetchParams.projectId = activeProjectId;
    let cancelled = false;
    setAvailableFields([]);
    biApi
      .getAnalysisSchema(fieldFetchParams)
      .then((res) => {
        if (cancelled) return;
        setAvailableFields(res.fields.map((field) => ({ ...field, value: field.field })));
      })
      .catch(() => {
        if (cancelled) return;
        // 加载失败时使用内置字段
        setAvailableFields([
          { value: 'subjectKey', label: '主体ID', type: 'string' },
          { value: 'subjectName', label: '主体名称', type: 'string' },
          { value: 'groupKey', label: '分组', type: 'string' },
        ]);
      });
    return () => { cancelled = true; };
  }, [queryShopId, dashboardType, selectedDatasetId, schemaRevision, activeProjectId]);

  // 本地看板数据缓存（sessionStorage，5分钟有效期）
  const DASHBOARD_CACHE_TTL = 5 * 60 * 1000; // 5分钟
  const buildCacheKey = useCallback((suffix: string) => {
    const startDate = effectiveDateRange[0].format('YYYY-MM-DD');
    const endDate = effectiveDateRange[1].format('YYYY-MM-DD');
    const filterKey = activeFilters.length > 0 ? JSON.stringify(activeFilters) : 'none';
    return `dash_${selectedProjectId || 'allproj'}_${selectedShopId}_${dashboardType}_${periodType}_${startDate}_${endDate}_${selectedDatasetId || 'all'}_${filterKey}_p${detailPage}_s${detailPageSize}_${suffix}`;
  }, [selectedProjectId, selectedShopId, dashboardType, periodType, dateRange, activeFilters, selectedDatasetId, detailPage, detailPageSize]);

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

  const loadData = useCallback(async (opts?: { skipCache?: boolean; silent?: boolean }) => {
    if (!selectedShopId) return;
    const requestId = ++dataRequestIdRef.current;
    const skipCache = opts?.skipCache ?? false;
    // silent：后台静默刷新，保留现有图表数据、不显示加载遮罩
    const silent = opts?.silent ?? false;

    // 尝试从缓存恢复（非手动刷新时）
    if (!skipCache) {
      const cached = readCache<{ kpi: BiKpiSummary | null; trend: BiTrendData | null; subjects: any[]; detail: any[]; detailTotal: number; meta: any }>(buildCacheKey('main'));
      if (cached) {
        if (requestId !== dataRequestIdRef.current) return;
        setKpiData(cached.data.kpi);
        setTrendData(cached.data.trend);
        setSubjectList(cached.data.subjects);
        setDetailRecords(cached.data.detail);
        setDetailTotal(cached.data.detailTotal);
        if (cached.data.meta) setMetaInfo(cached.data.meta);
        setLoading(false);
        // 后台静默刷新
        setTimeout(() => loadData({ skipCache: true }), 100);
        return;
      }
    }

    if (!silent) setLoading(true);
    // 切换看板类型时清除旧数据，防止上一个看板的 KPI/趋势数据残留显示
    if (skipCache && !silent) {
      setKpiData(null);
      setTrendData(null);
      setSubjectList([]);
      setDetailRecords([]);
      setDetailTotal(0);
    }
    try {
      const metaRes = await biApi.getMeta({
        shopId: queryShopId,
        dashboardType,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      }).catch(() => null);
      if (metaRes) {
        setMetaInfo(metaRes);
      }
      // 未选日期时按最近 7 天查询，不再自动回填为整月
      const startDate = effectiveDateRange[0].format('YYYY-MM-DD');
      const endDate = effectiveDateRange[1].format('YYYY-MM-DD');
      const params: Record<string, any> = {
        shopId: queryShopId,
        dashboardType,
        periodType,
        startDate,
        endDate,
        filters: queryFilters.length > 0 ? queryFilters : undefined,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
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

      const [trendRes, subjectRes, detailRes] = await Promise.all([
        biApi.getTrend({ ...params, metricField }).catch(() => null),
        biApi.getSubjectList({ ...params, limit: 10, offset: 0 }).catch(() => null),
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
      });
      setLastUpdatedAt(Date.now());
    } catch (e) {
      console.error('加载数据失败', e);
    } finally {
      if (requestId === dataRequestIdRef.current) setLoading(false);
    }
  }, [queryShopId, dashboardType, definition, periodType, dateRange, queryFilters, selectedDatasetId, detailPage, detailPageSize, buildCacheKey, readCache, writeCache, activeProjectId]);

  // 统一刷新入口：主数据 + 组件数据 + 店铺/客服候选一起更新
  const refreshDashboard = useCallback((silent = false) => {
    setSchemaRevision((current) => current + 1);
    void loadData({ skipCache: true, silent });
  }, [loadData]);

  // 用 ref 持有最新的刷新函数，避免定时器因依赖变化被反复重建
  const refreshRef = useRef(refreshDashboard);
  useEffect(() => {
    refreshRef.current = refreshDashboard;
  }, [refreshDashboard]);

  // 自动刷新：仅在页面可见时轮询，避免后台标签页空跑请求
  useEffect(() => {
    window.localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, String(autoRefreshSeconds));
    if (!autoRefreshSeconds) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshRef.current(true);
    }, autoRefreshSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSeconds]);

  // 从其它标签页/上传弹窗切回时立即同步一次
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshRef.current(true);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 查询条件变化后，旧页码可能已超出新结果范围；所有明细表回到第一页。
  useEffect(() => {
    setDetailPage(1);
    setWidgetTablePagination({});
  }, [selectedShopId, dashboardType, periodType, dateRange, activeFilters, selectedDatasetId, selectedProjectId]);

  // 后端返回的总数变化后收敛页码，避免筛选后仍显示不存在的页。
  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(detailTotal / detailPageSize));
    if (detailPage > totalPages) setDetailPage(totalPages);
  }, [detailPage, detailPageSize, detailTotal]);

  const handlePeriodTypeChange = useCallback((nextPeriodType: PeriodType) => {
    const metaEndDate = metaInfo?.dateRange?.end;
    const currentRange = effectiveDateRange;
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
        Boolean(w.config?.groupField) ||
        (w.type === 'pie' && Boolean(w.config?.metricField)) ||
        ((w.type === 'kpi' || w.type === 'line' || w.type === 'bar' || w.type === 'horizontalBar' || w.type === 'area' || w.type === 'stackedBar') &&
          w.config?.metricField &&
          !globalKpiFields.has(w.config.metricField)),
    );
    if (widgetsNeedData.length === 0) {
      setWidgetDataCache({});
      return;
    }

    const validDateRange = effectiveDateRange;
    const startDate = validDateRange?.[0].format('YYYY-MM-DD');
    const endDate = validDateRange?.[1].format('YYYY-MM-DD');
    const metricField = getPrimaryMetric(dashboardType, definition);

    let cancelled = false;
    (async () => {
      const cache: Record<string, any> = {};
      await Promise.all(
        widgetsNeedData.map(async (widget) => {
          const combinedFilters = [...queryFilters, ...(widget.config?.filters ?? [])];
          const params: Record<string, any> = {
            shopId: queryShopId,
            dashboardType,
            periodType,
            startDate,
            endDate,
            filters: combinedFilters,
          };
          // 使用全局数据集选择
          if (selectedDatasetId) params.datasetId = selectedDatasetId;
          // 项目模式：只统计所选项目下店铺的数据
          if (activeProjectId) params.projectId = activeProjectId;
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
            } else if (widget.type === 'line' || widget.type === 'bar' || widget.type === 'horizontalBar' || widget.type === 'area' || widget.type === 'stackedBar') {
              const metricFieldOverride = widget.config?.metricField || metricField;
              const groupField = widget.config?.groupField;
              const res = await biApi.getTrend({
                ...params,
                metricField: metricFieldOverride,
                groupField,
              });
              cache[widget.id] = { trend: res };
            } else if (widget.type === 'pie') {
              const field = widget.config?.metricField || metricField;
              const dimension = widget.config?.groupField || '__bi_agent';
              const res = await biApi.analyze({
                ...params, shopId: queryShopId, dashboardType,
                dimensions: [dimension],
                metrics: [{ field, aggregation: availableFields.find((item) => item.value === field)?.recommendedAggregation ?? 'sum', alias: '__metric' }],
                orderBy: '__metric', orderDir: 'desc', limit: 200,
              });
              cache[widget.id] = { subjects: res.rows.map((row) => ({
                subjectName: String((row.__dimensionLabels as Record<string, unknown> | undefined)?.[dimension] ?? row[dimension]),
                metrics: { [field]: row.__metric },
              })) };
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
  }, [widgets, queryShopId, dashboardType, definition, periodType, dateRange, queryFilters, selectedDatasetId, widgetTablePagination, schemaRevision, availableFields, activeProjectId]);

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
    setSchemaRevision((current) => current + 1);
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
        shopId: queryShopId,
        dashboardType,
        format: 'xlsx',
        startDate: effectiveDateRange[0].format('YYYY-MM-DD'),
        endDate: effectiveDateRange[1].format('YYYY-MM-DD'),
        filters: queryFilters.length > 0 ? queryFilters : undefined,
        datasetId: selectedDatasetId || undefined,
        projectId: activeProjectId,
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
      const source = dashboardPageRef.current;
      if (!source) throw new Error('看板页面尚未渲染');
      const clone = source.cloneNode(true) as HTMLElement;

      const sourceCanvases = Array.from(source.querySelectorAll('canvas'));
      const clonedCanvases = Array.from(clone.querySelectorAll('canvas'));
      sourceCanvases.forEach((canvas, index) => {
        const clonedCanvas = clonedCanvases[index];
        if (!clonedCanvas) return;
        try {
          const image = document.createElement('img');
          image.src = canvas.toDataURL('image/png');
          image.alt = '数据图表';
          image.style.cssText = clonedCanvas.getAttribute('style') || 'width:100%;height:100%;object-fit:contain;';
          image.style.maxWidth = '100%';
          clonedCanvas.replaceWith(image);
        } catch {
          clonedCanvas.remove();
        }
      });

      const sourceInputs = Array.from(source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'));
      const clonedInputs = Array.from(clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'));
      sourceInputs.forEach((input, index) => {
        const clonedInput = clonedInputs[index];
        if (clonedInput) {
          clonedInput.value = input.value;
          clonedInput.setAttribute('value', input.value);
        }
      });
      clone.querySelectorAll('.widget-actions, .widget-drag-handle, .widget-resize-handle')
        .forEach((element) => element.remove());
      clone.setAttribute('data-snapshot', 'true');
      clone.style.width = `${Math.ceil(source.getBoundingClientRect().width)}px`;

      const documentStyles = Array.from(document.styleSheets).map((sheet) => {
        try {
          return Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n');
        } catch {
          return '';
        }
      }).join('\n');
      const theme = document.documentElement.getAttribute('data-theme') || 'light';
      const html = `<!doctype html>
<html lang="zh-CN" data-theme="${snapshotEscape(theme)}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${snapshotEscape(definition?.name || (dashboardType === 'service' ? '客服数据看板' : '运营数据看板'))}</title>
<style>
${documentStyles}
html,body{margin:0;min-width:${Math.ceil(source.getBoundingClientRect().width)}px;background:#f0f2f5;overflow:auto}
body{padding:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.bi-dashboard-page{min-height:0!important;margin:0 auto;animation:none!important}
.bi-dashboard-page::before{display:none!important}
.dashboard-widget-shell{animation:none!important}
button,.ant-segmented,.ant-select,.ant-picker,.ant-radio-group{pointer-events:none!important}
</style>
</head>
<body>${clone.outerHTML}</body>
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
    } catch (error) {
      console.error('导出看板快照失败', error);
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
          if (id === selectedDatasetId) setSelectedDatasetId('');
          setSchemaRevision((current) => current + 1);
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
    if (!selectedShopId || selectedShopId === '__all__') return;
    Modal.confirm({
      title: '清空所有数据',
      icon: <ExclamationCircleOutlined />,
      content: (
        <div>
          <p>确定要清空当前店铺（{currentShopLabel}）的所有看板数据吗？</p>
          <p style={{ color: '#ff4d4f', marginBottom: 0 }}>此操作将删除所有数据集及关联数据，且不可恢复！</p>
        </div>
      ),
      okText: '确认清空',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        if (!selectedShopId || selectedShopId === '__all__') return;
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
          setSelectedDatasetId('');
          setSchemaRevision((current) => current + 1);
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
    const hasCustomMetric = (widget.type === 'kpi' || widget.type === 'line' || widget.type === 'bar' || widget.type === 'horizontalBar' || widget.type === 'area' || widget.type === 'stackedBar')
      && widget.config?.metricField
      && !globalKpiFields.has(widget.config.metricField);
    const usesWidgetCache = hasWidgetFilters || hasCustomMetric || Boolean(widget.config?.groupField) || (widget.type === 'pie' && Boolean(widget.config?.metricField));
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
        const calcType = widget.config?.metricCalcType || metric?.recommendedAggregation || config?.aggregation || 'sum';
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
              const metricEntries = Object.entries(metricsSource)
                .sort(([left], [right]) => right.length - left.length);
              for (const [field, stats] of metricEntries) {
                const re = new RegExp(field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
                const value = (stats as any)?.[valueKey] ?? 0;
                expr = expr.replace(re, `(${value})`);
              }
              if (!/^[\d+\-*/().\s]+$/.test(expr)) {
                throw new Error('公式包含不支持的字符或未知字段');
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
      case 'horizontalBar': {
        const trendSource = widgetCache?.trend ?? trendData;
        return (
          <BarChart
            title={widget.title}
            categories={trendSource?.categories || []}
            series={trendSource?.series || []}
            horizontal={true}
            loading={widgetLoading || loading}
          />
        );
      }
      case 'area': {
        const trendSource = widgetCache?.trend ?? trendData;
        return (
          <LineChart
            title={widget.title}
            categories={trendSource?.categories || []}
            series={trendSource?.series || []}
            area={true}
            loading={widgetLoading || loading}
          />
        );
      }
      case 'stackedBar': {
        const trendSource = widgetCache?.trend ?? trendData;
        return (
          <BarChart
            title={widget.title}
            categories={trendSource?.categories || []}
            series={trendSource?.series || []}
            stacked={true}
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
            title: `${subjectLabelOf(dashboardType)}名称`,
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
            title: `${subjectLabelOf(dashboardType)}ID`,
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

  // 店铺来自上传表格的店铺列，选项由数据动态汇总
  const shopOptions = dataShopOptions;
  const projectOptions = [
    { value: '', label: '全部项目（跨项目汇总）' },
    ...projects.map((project) => ({
      value: project.id,
      label: `${project.name}（${project.shopCount} 店铺 / ${project.datasetCount} 数据集）`,
    })),
  ];
  const analysisShopOptions = [
    {
      value: '__all__',
      label: selectedProjectId ? '项目内全部店铺（汇总）' : '全部店铺（跨项目汇总）',
    },
    ...shopOptions,
  ];
  const currentShopLabel = selectedShopId === '__all__'
    ? (selectedProjectId ? '项目内全部店铺' : '全部店铺')
    : selectedShopId;
  const currentProject = projects.find((project) => project.id === selectedProjectId);
  const allowCustomLayout = true;
  // 仅超级管理员可以把当前布局下发为全局模板
  const isAdmin = useAuthStore((state) => state.hasRole('admin'));

  const addWidgetAction = allowCustomLayout ? (
    <Dropdown
      menu={{
        items: WIDGET_TYPE_OPTIONS.map((option) => ({
          key: option.type,
          icon: option.icon,
          label: option.label,
          onClick: () => handleWidgetsChange(appendDashboardWidget(widgets, option.type)),
        })),
      }}
      placement="bottomRight"
    >
      <Button icon={<PlusOutlined />}>添加组件</Button>
    </Dropdown>
  ) : null;
  const selectedDataset = datasets.find((dataset) => dataset.id === selectedDatasetId);
  const periodLabel = periodType === 'daily' ? '按日' : periodType === 'weekly' ? '按周' : '按月';
  const dataOperationAction = (
    <Dropdown
      menu={{
        items: [
          {
            key: 'datasets',
            icon: <DatabaseOutlined />,
            label: '数据集管理',
            disabled: !selectedShopId,
            onClick: handleOpenDatasetManager,
          },
          { type: 'divider' as const },
          {
            key: 'snapshot',
            icon: <PictureOutlined />,
            label: '导出看板快照',
            disabled: !selectedShopId,
            onClick: handleExportSnapshot,
          },
          {
            key: 'export',
            icon: <DownloadOutlined />,
            label: '导出明细数据',
            disabled: !selectedShopId,
            onClick: handleExport,
          },
          { type: 'divider' as const },
          ...(isAdmin
            ? [{
              key: 'publish-template',
              icon: <UploadOutlined />,
              label: '下发为全局看板模板',
              disabled: !layoutShopId,
              onClick: handlePublishTemplate,
            }]
            : []),
          {
            key: 'clear',
            icon: <DeleteOutlined />,
            label: '清空当前店铺数据',
            danger: true,
            disabled: !selectedShopId || selectedShopId === '__all__',
            onClick: handleClearAllData,
          },
        ],
      }}
      placement="bottomRight"
    >
      <Button icon={<MoreOutlined />}>
        数据操作 <DownOutlined className="bi-action-chevron" />
      </Button>
    </Dropdown>
  );

  return (
    <div ref={dashboardPageRef} className="bi-dashboard-page">
      <DashboardHeader
        dashboardType={dashboardType}
        dashboardName={definition?.name ? `${definition.name}数据看板` : undefined}
        dashboardColor={definition?.color}
        extra={headerExtra}
      />

      <FilterBar
        periodType={periodType}
        onPeriodTypeChange={handlePeriodTypeChange}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        projects={projectOptions}
        selectedProject={selectedProjectId}
        onProjectChange={handleProjectChange}
        shops={analysisShopOptions}
        selectedShop={selectedShopId}
        onShopChange={(value) => { setSelectedShopId(value); setSelectedAgent(''); setSelectedDatasetId(''); setActiveFilters([]); setDateRange(null); }}
        agents={dashboardType === 'service' ? agentOptions : []}
        selectedAgent={selectedAgent}
        onAgentChange={(value) => setSelectedAgent(value)}
        datasetOptions={datasets.map((d) => ({ value: d.id, label: `${d.name || d.id} (${d.rowCount ?? 0} 条)` }))}
        selectedDataset={selectedDatasetId || ''}
        onDatasetChange={(val) => setSelectedDatasetId(val || '')}
        onUploadClick={() => {
          setUploadContextLocked(false);
          setUploadModalOpen(true);
        }}
        onRefresh={() => refreshDashboard(false)}
        autoRefreshSeconds={autoRefreshSeconds}
        onAutoRefreshChange={setAutoRefreshSeconds}
        lastUpdatedAt={lastUpdatedAt}
        loading={loading}
        filterFields={dimensionFilterFields}
        loadFilterOptions={loadFilterOptions}
        activeFilters={activeFilters}
        onFiltersChange={setActiveFilters}
        extraActions={dataOperationAction}
      />

      <section className="bi-analysis-workspace" aria-label="可视化分析画布">
        <div className="bi-analysis-heading">
          <div className="bi-analysis-heading-copy">
            <span className="bi-analysis-eyebrow">VISUAL ANALYSIS</span>
            <h2>经营概览</h2>
            <p>
              {currentProject ? `${currentProject.name} · ` : ''}
              {selectedShopId === '__all__'
                ? (currentProject ? '项目内全部店铺' : '全部店铺')
                : currentShopLabel} · {selectedDataset?.name || '全部数据集汇总'} · {periodLabel}分析
              {activeFilters.length > 0 ? ` · ${activeFilters.length} 个筛选条件` : ''}
            </p>
          </div>
          <div className="bi-analysis-statuses">
            <span className="bi-analysis-status">
              <CheckCircleFilled />
              {allowCustomLayout ? (saving ? '正在保存布局' : '布局已同步') : '标准布局'}
            </span>
            <span className="bi-analysis-widget-count">
              <AppstoreOutlined /> {widgets.length} 个分析组件
            </span>
            {allowCustomLayout && (
              <div className="bi-analysis-add">{addWidgetAction}</div>
            )}
          </div>
        </div>

        {!selectedShopId ? (
          <div className="bi-dashboard-empty">
            <Empty description="请选择一个项目查看数据" />
          </div>
        ) : (
          <Spin spinning={loading}>
            {projects.length === 0 && (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message="尚未创建项目"
                description="当前按全部店铺汇总展示。创建项目后可把店铺与数据归属到具体项目。"
              />
            )}
            <DashboardGrid
              widgets={widgets}
              onChange={handleWidgetsChange}
              renderWidget={renderWidget}
              availableFields={availableFields}
              loadFilterOptions={loadFilterOptions}
              editable={allowCustomLayout}
              showAddButton={false}
            />
          </Spin>
        )}
      </section>

      <UploadModal
        open={uploadModalOpen}
        onCancel={() => setUploadModalOpen(false)}
        onSuccess={handleUploadSuccess}
        projects={projectOptions.filter((option) => option.value !== '')}
        defaultProjectId={selectedProjectId}
        lockContext={uploadContextLocked}
        dashboardOptions={[
          { value: 'operation', label: '运营看板' },
          { value: 'service', label: '客服看板' },
          ...(definition && !['operation', 'service'].includes(definition.key)
            ? [{ value: definition.key, label: definition.name }]
            : []),
        ]}
      />

      <Modal
        className="bi-dataset-modal"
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
