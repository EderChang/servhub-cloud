import { Component, useState, useEffect, useCallback, useMemo, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Segmented, Spin, Empty, Button, Space, message, Modal, Table, Popconfirm, Dropdown, Popover, InputNumber, Tooltip } from 'antd';
import {
  AppstoreOutlined,
  CheckCircleFilled,
  DownloadOutlined,
  DownOutlined,
  FundOutlined,
  LineChartOutlined,
  PictureOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  MoreOutlined,
  PlusOutlined,
  SettingOutlined,
  UploadOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import DashboardHeader, { DashboardType } from './DashboardHeader';
import FilterBar, { PeriodType } from './FilterBar';
import UploadModal from './UploadModal';
import DashboardGrid, {
  appendDashboardWidget,
  WIDGET_TYPE_OPTIONS,
  type DashboardWidgetConfig,
  type WidgetConfig,
} from './DashboardGrid';
import KpiCard from './KpiCard';
import LineChart from './LineChart';
import BarChart from './BarChart';
import PieChart from './PieChart';
import DataTable from './DataTable';
import SummaryCard from './SummaryCard';
import type { SummaryInput, SummaryMode } from '../summaryAnalysis';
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
import {
  calculateKpiChange,
  getKpiConfigs,
  getPrimaryMetric,
  resolveKpiConfigs,
  resolveKpiMetricField,
  subjectLabelOf,
} from '../kpiConfig';
import { formatTableValue, isNumericTableValue, pickDetailFieldKeys, resolvePercentMode } from '../tableFormat';
import { buildColumnSorter, normalizeColumnSettings } from '../columnSettings';
import ColumnSettingsEditor from './ColumnSettingsEditor';
import { evaluateKpiFormula, extractFormulaFields } from '../formula';
import { formatKpiValue, formatKpiValueText } from '../valueFormat';
import { exportDashboardSnapshot, exportDashboardPng } from '../snapshotExport';
import { ANALYSIS_KPI_FIELDS_EVENT, readAnalysisKpiFields } from '../analysisState';
import { biCacheKey, clearBiRequestCache, requestWithCache } from '../requestCache';
import AnalysisView from '../AnalysisView';

import { tenantKey } from '../../../utils/tenantStorage';

const autoRefreshKey = () => tenantKey('bi:auto-refresh-seconds');
/** 前端触发「自动同步」的最小间隔，避免来回切页面反复调用 */
const AUTO_SYNC_FRONTEND_GAP = 10 * 60 * 1000;
const AUTO_REFRESH_CHOICES = [0, 30, 60, 300, 600];
function readAutoRefreshSeconds(): number {
  const saved = Number(window.localStorage.getItem(autoRefreshKey()));
  return AUTO_REFRESH_CHOICES.includes(saved) ? saved : 60;
}

export type BiViewMode = 'canvas' | 'analysis';

/**
 * 公式类 KPI 必须自己取数：
 * 全局 KPI 汇总只按预设指标字段向后端请求（getKpi 的 metricFields），
 * 公式可以引用任意字段，用全局结果算公式会因为「字段不在 metrics 里」而恒定失败。
 */
function isFormulaKpi(widget: DashboardWidgetConfig): boolean {
  return widget.type === 'kpi' && widget.config?.metricCalcType === 'formula';
}

/**
 * 公式类 KPI 的取数字段：
 * 优先只请求公式真正引用到的字段；解析不出来时退回全部数值字段，
 * 让后端 inferNumericFields 兜底，避免因为字段名写法差异漏算。
 */
function formulaMetricFields(widget: DashboardWidgetConfig, fields: FilterField[]): string[] {
  const formula = String(widget.config?.formula ?? '');
  const labels: Record<string, string> = {};
  for (const field of fields) {
    if (field.value && field.label) labels[field.value] = field.label;
  }
  const referenced = extractFormulaFields(formula, fields.map((field) => ({ value: field.value, label: field.label })), labels);
  if (referenced.length > 0) return referenced;
  const metricFields = fields.filter((field) => field.role === 'metric' && field.value).map((field) => field.value);
  if (metricFields.length > 0) return metricFields;
  return widget.config?.metricField ? [widget.config.metricField] : [];
}

interface DashboardViewProps {
  dashboardType: DashboardType;
  definition?: BiDashboardDefinition;
  headerExtra?: ReactNode;
  viewMode?: BiViewMode;
  onViewModeChange?: (mode: BiViewMode) => void;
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
    config: lw.config,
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

function isValidDateRange(value: [Dayjs, Dayjs] | null): value is [Dayjs, Dayjs] {
  return Boolean(
    value &&
    dayjs.isDayjs(value[0]) &&
    dayjs.isDayjs(value[1]) &&
    value[0].isValid() &&
    value[1].isValid(),
  );
}

function getTableScrollHeight(widgetRows: number): number {
  const widgetPixelHeight = widgetRows * 40 + Math.max(0, widgetRows - 1) * 4;
  return Math.max(160, Math.floor(widgetPixelHeight - 184));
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
  // 数据总结：默认零配置可用，跟随筛选条件自动重算
  widgets.push({
    id: 'summary1',
    type: 'summary',
    title: '数据总结',
    x: 0,
    y: 29,
    w: 48,
    h: 14,
    config: { summaryMode: 'local', summaryFocus: 'overview' },
  });

  return widgets;
}

export default function DashboardView({ dashboardType, definition, headerExtra, viewMode = 'canvas', onViewModeChange }: DashboardViewProps) {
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
  const [anomalyData, setAnomalyData] = useState<any>(null);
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
  const widgetScopeRef = useRef('');
  const lastAutoSyncRef = useRef(0);
  // 数据管理弹窗
  const [datasetModalOpen, setDatasetModalOpen] = useState(false);
  const [datasets, setDatasets] = useState<any[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  // 全局数据集选择（不传则汇总全部数据集）
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');

  // 分析视图切换趋势指标时要按新指标重查，这里把公共查询参数固化下来，
  // 让子组件复用同一套口径（店铺/日期/筛选/数据集/项目）。
  const analysisTrendBaseParams = useMemo<Record<string, unknown>>(() => ({
    shopId: queryShopId,
    dashboardType,
    periodType,
    startDate: effectiveDateRange[0].format('YYYY-MM-DD'),
    endDate: effectiveDateRange[1].format('YYYY-MM-DD'),
    filters: queryFilters.length > 0 ? queryFilters : undefined,
    ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
    ...(activeProjectId ? { projectId: activeProjectId } : {}),
  }), [queryShopId, dashboardType, periodType, effectiveDateRange, queryFilters, selectedDatasetId, activeProjectId]);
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

  // 组件内部开关（如「AI 增强」）改动配置后同样落库，刷新页面仍保持用户选择
  const updateWidgetConfig = useCallback((widgetId: string, patch: Partial<WidgetConfig>) => {
    const next = widgets.map((widget) =>
      widget.id === widgetId
        ? { ...widget, config: { ...(widget.config ?? {}), ...patch } }
        : widget,
    );
    handleWidgetsChange(next);
  }, [widgets, handleWidgetsChange]);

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
        setAvailableFields((current) => {
          const next = res.fields.map((field) => ({ ...field, value: field.field }));
          // 内容没变就保留原引用，避免下游（取数 effect）因为数组换了个壳而重复请求
          const signature = (list: FilterField[]) => list
            .map((field) => `${field.value}:${field.type ?? ''}:${field.fieldType ?? ''}`)
            .join('|');
          return signature(current) === signature(next) ? current : next;
        });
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

  // 数据源发生变化（自动同步 / 手动上传）：本地内存缓存与会话缓存一起失效
  const invalidateDashboardCache = useCallback(() => {
    clearBiRequestCache();
    try {
      Object.keys(sessionStorage)
        .filter((key) => key.startsWith('dash_'))
        .forEach((key) => sessionStorage.removeItem(key));
    } catch { /* 忽略存储异常 */ }
  }, []);

  const loadData = useCallback(async (opts?: { skipCache?: boolean; silent?: boolean }) => {
    if (!selectedShopId) return;
    const requestId = ++dataRequestIdRef.current;
    const skipCache = opts?.skipCache ?? false;
    // silent：后台静默刷新，保留现有图表数据、不显示加载遮罩
    const silent = opts?.silent ?? false;

    // 同一会话内：用上一次的数据立刻占位渲染（先出画面），
    // 随后走接口级缓存决定是否真的发请求——缓存命中就不再打扰后端。
    let hasPlaceholder = false;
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
        if ((cached.data as any).anomaly) setAnomalyData((cached.data as any).anomaly);
        hasPlaceholder = true;
      }
    }

    if (!silent && !hasPlaceholder) setLoading(true);
    // 切换看板类型时清除旧数据，防止上一个看板的 KPI/趋势数据残留显示
    if (skipCache && !silent) {
      setKpiData(null);
      setTrendData(null);
      setSubjectList([]);
      setDetailRecords([]);
      setDetailTotal(0);
    }
    try {
      const metaParams: Record<string, any> = {
        shopId: queryShopId,
        dashboardType,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      };
      const metaRes = await requestWithCache(
        biCacheKey('meta', metaParams),
        () => biApi.getMeta(metaParams),
        { force: skipCache },
      ).catch(() => null);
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

      // 只传当前看板真实存在的指标字段，实现看板间数据隔离；
      // 分析视图里用户自定义的 KPI 指标字段也要带上，否则接口不会返回这些指标。
      // 指标以数据集实际字段为准（预设电商指标只用于继承标题），避免非电商数据拿不到指标。
      const kpiConfigs = resolveKpiConfigs(dashboardType, definition, availableFields);
      const presetMetricFields = Array.from(new Set([
        ...kpiConfigs.flatMap((c) => [c.field, ...c.aliases]),
        ...readAnalysisKpiFields(dashboardType),
      ]));
      const kpiRes = await requestWithCache(
        biCacheKey('kpi', { ...params, metricFields: presetMetricFields }),
        () => biApi.getKpi({
          ...params,
          metricFields: presetMetricFields.length > 0 ? presetMetricFields : undefined,
        }),
        { force: skipCache },
      ).catch(() => null);
      const primaryConfig = kpiConfigs[0];
      const metricField = kpiRes
        ? resolveKpiMetricField(kpiRes.metrics ?? {}, primaryConfig)
        : getPrimaryMetric(dashboardType, definition);

      const [trendRes, subjectRes, detailRes, anomalyRes] = await Promise.all([
        requestWithCache(
          biCacheKey('trend', { ...params, metricField }),
          () => biApi.getTrend({ ...params, metricField }),
          { force: skipCache },
        ).catch(() => null),
        requestWithCache(
          biCacheKey('subjectList', { ...params, limit: 10, offset: 0 }),
          () => biApi.getSubjectList({ ...params, limit: 10, offset: 0 }),
          { force: skipCache },
        ).catch(() => null),
        requestWithCache(
          biCacheKey('detail', {
            ...params,
            limit: detailPageSize,
            offset: (detailPage - 1) * detailPageSize,
          }),
          () => biApi.getDetailRecords({
            ...params,
            limit: detailPageSize,
            offset: (detailPage - 1) * detailPageSize,
          }),
          { force: skipCache },
        ).catch(() => null),
        // 异常波动：画布/分析视图共用同一套后端计算，避免前端重复实现
        requestWithCache(
          biCacheKey('anomalies', { ...params, threshold: 25 }),
          () => biApi.getAnomalies({ ...params, threshold: 25 }),
          { force: skipCache },
        ).catch(() => null),
      ]);

      if (requestId !== dataRequestIdRef.current) return;
      if (kpiRes) setKpiData(kpiRes as BiKpiSummary);
      if (trendRes) setTrendData(trendRes as BiTrendData);
      if (subjectRes) setSubjectList(subjectRes?.items || []);
      if (detailRes) {
        setDetailRecords(detailRes?.items || []);
        setDetailTotal(detailRes?.total || 0);
      }
      setAnomalyData(anomalyRes ?? null);
      // 写入本地缓存
      writeCache(buildCacheKey('main'), {
        kpi: kpiRes ?? null,
        trend: trendRes ?? null,
        subjects: subjectRes?.items || [],
        detail: detailRes?.items || [],
        detailTotal: detailRes?.total || 0,
        meta: metaRes ?? null,
        anomaly: anomalyRes ?? null,
      });
      setLastUpdatedAt(Date.now());
    } catch (e) {
      console.error('加载数据失败', e);
    } finally {
      if (requestId === dataRequestIdRef.current) setLoading(false);
    }
  }, [queryShopId, dashboardType, definition, periodType, dateRange, queryFilters, selectedDatasetId, detailPage, detailPageSize, buildCacheKey, readCache, writeCache, activeProjectId, availableFields]);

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
    window.localStorage.setItem(autoRefreshKey(), String(autoRefreshSeconds));
    if (!autoRefreshSeconds) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshRef.current(true);
    }, autoRefreshSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSeconds]);

  // 打开看板 / 切回页面时：自动同步已过期的数据源，不必再手动点「同步」。
  // 后端按最小间隔（默认 30 分钟）判断是否真的去拉飞书，这里只负责触发。
  useEffect(() => {
    if (!selectedShopId) return undefined;
    let cancelled = false;

    const runAutoSync = async () => {
      lastAutoSyncRef.current = Date.now();
      try {
        const result = await biApi.syncStaleApiSources({ shopId: queryShopId, dashboardType });
        if (cancelled || !result?.synced) return;
        // 数据换了 → 旧缓存全部失效
        invalidateDashboardCache();
        const names = result.items.filter((item) => item.synced).map((item) => item.name).join('、');
        message.success(`已自动同步数据源：${names}`);
        refreshRef.current(true);
      } catch {
        // 自动同步失败不打扰用户：页面继续用已有数据展示
      }
    };

    void runAutoSync();
    const handleVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastAutoSyncRef.current < AUTO_SYNC_FRONTEND_GAP) return;
      void runAutoSync();
    };
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [selectedShopId, queryShopId, dashboardType, invalidateDashboardCache]);

  // 从其它标签页/上传弹窗切回时立即同步一次
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshRef.current(true);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 分析视图改了 KPI 指标字段后，需要重新取一次数（新字段不在上次请求里）
  useEffect(() => {
    const handleKpiFieldsChange = () => refreshRef.current(true);
    window.addEventListener(ANALYSIS_KPI_FIELDS_EVENT, handleKpiFieldsChange);
    return () => window.removeEventListener(ANALYSIS_KPI_FIELDS_EVENT, handleKpiFieldsChange);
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
      widgetScopeRef.current = '';
      setWidgetDataCache({});
      return;
    }
    // 切换看板类型时清除旧的组件数据缓存；其余情况保留上一次的数据，
    // 这样切回视图时不会先白一下再重画。
    const widgetScope = `${selectedShopId ?? ''}|${dashboardType}`;
    if (widgetScopeRef.current !== widgetScope) {
      widgetScopeRef.current = widgetScope;
      setWidgetDataCache({});
    }
    const globalMetricField = getPrimaryMetric(dashboardType, definition);
    const globalKpiFields = new Set(getKpiConfigs(dashboardType, definition).flatMap((c) => [c.field, ...c.aliases]));
    const widgetsNeedData = widgets.filter(
      (w) =>
        // 数据总结直接复用全局筛选后的聚合结果，不需要单独取数
        w.type !== 'summary' && (
        // 公式类 KPI 一律单独取数（公式可引用任意指标字段）
        isFormulaKpi(w) ||
        // 固定近 7 天（T-1）的折线图：日期范围与全局不同，必须单独取数
        Boolean(w.config?.fixedLast7Days) ||
        (w.config?.filters && w.config.filters.length > 0) ||
        Boolean(w.config?.groupField) ||
        (w.type === 'pie' && Boolean(w.config?.metricField)) ||
        ((w.type === 'kpi' || w.type === 'line' || w.type === 'bar' || w.type === 'horizontalBar' || w.type === 'area' || w.type === 'stackedBar') &&
          w.config?.metricField &&
          !globalKpiFields.has(w.config.metricField))),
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
              // 公式类 KPI：按公式引用的字段取数，而不是退化成某一个预设指标
              const kpiMetricFields = isFormulaKpi(widget)
                ? formulaMetricFields(widget, availableFields)
                : widget.config?.metricField
                  ? [widget.config.metricField]
                  : [kpiConfig.field, ...kpiConfig.aliases];
              const kpiRes = await requestWithCache(
                biCacheKey('kpi', { ...params, metricFields: kpiMetricFields }),
                () => biApi.getKpi({
                  ...params,
                  metricFields: kpiMetricFields,
                }),
              );
              cache[widget.id] = { kpi: kpiRes };
            } else if (widget.type === 'line' || widget.type === 'bar' || widget.type === 'horizontalBar' || widget.type === 'area' || widget.type === 'stackedBar') {
              const metricFieldOverride = widget.config?.metricField || metricField;
              const groupField = widget.config?.groupField;
              // 固定近 7 天（T-1）：日期范围与粒度脱离全局筛选，始终按日
              const fixed7 = widget.type === 'line' && Boolean(widget.config?.fixedLast7Days);
              const trendParams: Record<string, any> = {
                ...params,
                metricField: metricFieldOverride,
                groupField,
              };
              if (fixed7) {
                trendParams.periodType = 'daily';
                trendParams.endDate = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
                trendParams.startDate = dayjs().subtract(7, 'day').format('YYYY-MM-DD');
              }
              const res = await requestWithCache(
                biCacheKey('trend', trendParams),
                () => biApi.getTrend(trendParams),
              );
              cache[widget.id] = { trend: res };
            } else if (widget.type === 'pie') {
              const field = widget.config?.metricField || metricField;
              const dimension = widget.config?.groupField || '__bi_agent';
              const analyzeParams = {
                ...params, shopId: queryShopId, dashboardType,
                dimensions: [dimension],
                metrics: [{ field, aggregation: availableFields.find((item) => item.value === field)?.recommendedAggregation ?? 'sum', alias: '__metric' }],
                orderBy: '__metric', orderDir: 'desc', limit: 200,
              };
              const res = await requestWithCache(
                biCacheKey('analyze', analyzeParams),
                () => biApi.analyze(analyzeParams as any),
              );
              cache[widget.id] = { subjects: res.rows.map((row) => ({
                subjectName: String((row.__dimensionLabels as Record<string, unknown> | undefined)?.[dimension] ?? row[dimension]),
                metrics: { [field]: row.__metric },
              })) };
            } else if (widget.type === 'table') {
              const tablePagination = widgetTablePagination[widget.id] ?? { page: 1, pageSize: 20 };
              // 表头排序交给后端做，否则只排当前这一页，翻页后顺序又乱了
              const subjectNameLabel = `${subjectLabelOf(dashboardType)}名称`;
              const subjectKeyLabel = `${subjectLabelOf(dashboardType)}ID`;
              const sortKeyConfig = widget.config?.sortKey;
              const sortOrderConfig = widget.config?.sortOrder;
              const sortBy = sortKeyConfig
                ? sortKeyConfig === '日期'
                  ? 'recordDate'
                  : sortKeyConfig === subjectNameLabel
                    ? 'subjectName'
                    : sortKeyConfig === subjectKeyLabel
                      ? 'subjectKey'
                      : sortKeyConfig
                : undefined;
              const sortOrder = sortOrderConfig === 'ascend'
                ? 'asc'
                : sortOrderConfig === 'descend'
                  ? 'desc'
                  : undefined;
              const detailParams = {
                ...params,
                limit: tablePagination.pageSize,
                offset: (tablePagination.page - 1) * tablePagination.pageSize,
                ...(sortBy && sortOrder ? { sortBy, sortOrder } : {}),
              };
              const res = await requestWithCache(
                biCacheKey('detail', detailParams),
                () => biApi.getDetailRecords(detailParams),
              );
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
    // 数据源换了：所有旧结果都不能再复用
    invalidateDashboardCache();
    if (dateRange) {
      // 上传后用服务端最新日期重新锚定周期，避免继续查询旧日期范围。
      setDateRange(null);
    } else {
      void loadData({ skipCache: true });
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
      exportDashboardSnapshot(
        dashboardPageRef.current,
        definition?.name || (dashboardType === 'service' ? '客服数据看板' : '运营数据看板'),
        `${dashboardType}_snapshot`,
      );
      message.success('看板快照已导出');
    } catch (error) {
      console.error('导出看板快照失败', error);
      message.error('导出快照失败');
    }
  };

  const handleExportPng = async () => {
    if (!selectedShopId || widgets.length === 0) {
      message.warning('看板尚未加载完成');
      return;
    }
    try {
      await exportDashboardPng(
        dashboardPageRef.current,
        definition?.name || (dashboardType === 'service' ? '客服数据看板' : '运营数据看板'),
        `${dashboardType}_snapshot`,
      );
      message.success('看板快照 PNG 已导出');
    } catch (error) {
      console.error('导出看板 PNG 失败', error);
      message.error('导出 PNG 失败');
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

  /**
   * 数据总结的输入：只取「当前筛选条件下真正渲染出来的数据」，
   * 与 KPI / 趋势 / 排行 / 明细表格共用同一份 state，筛选一变结论就跟着变。
   */
  const summaryInput = useMemo<SummaryInput>(() => {
    const labelByField = new Map(availableFields.map((field) => [field.value, field.label]));
    const metrics: SummaryInput['metrics'] = Object.entries(kpiData?.metrics ?? {})
      .filter(([, value]) => value && typeof value === 'object')
      .slice(0, 8)
      .map(([key, value]) => {
        const raw = value as Record<string, unknown>;
        const numeric = (field: string) => {
          const parsed = Number(raw[field]);
          return Number.isFinite(parsed) ? parsed : 0;
        };
        const changeRaw = raw.changePercent;
        return {
          key,
          label: labelByField.get(key) || key,
          value: numeric('sum'),
          avg: numeric('avg'),
          count: numeric('count'),
          changePercent: changeRaw === null || changeRaw === undefined
            ? null
            : (Number.isFinite(Number(changeRaw)) ? Number(changeRaw) : null),
          changeStatus: (raw.changeStatus as SummaryInput['metrics'][number]['changeStatus']) ?? 'no_data',
        };
      });

    const trend: SummaryInput['trend'] = trendData
      ? {
          metricField: trendData.metricField,
          categories: trendData.categories ?? [],
          series: (trendData.series ?? []).map((series) => ({
            name: series.name,
            data: (series.data ?? []).map((value) => (Number.isFinite(Number(value)) ? Number(value) : 0)),
          })),
        }
      : null;

    const subjects: SummaryInput['subjects'] = (Array.isArray(subjectList) ? subjectList : [])
      .slice(0, 10)
      .map((subject: any) => {
        const rawMetric = Object.values(subject?.metrics ?? {})[0] as any;
        const value = typeof rawMetric === 'number'
          ? rawMetric
          : Number(rawMetric?.sum ?? rawMetric?.value ?? subject?.totalCount ?? 0) || 0;
        return {
          name: subject?.subjectName || subject?.subjectKey || '未知',
          value: Number.isFinite(Number(value)) ? Number(value) : 0,
        };
      });

    const anomalies: SummaryInput['anomalies'] = (anomalyData?.anomalies ?? []).map((item: any) => ({
      date: String(item.date ?? ''),
      field: String(item.field ?? ''),
      direction: item.direction === 'up' ? 'up' as const : 'down' as const,
      changePercent: Number(item.changePercent) || 0,
      subjectName: item.subjectName ?? undefined,
    }));

    const filters: SummaryInput['scope']['filters'] = queryFilters.map((filter) => ({
      label: filter.field === '__bi_shopName'
        ? '店铺'
        : filter.field === '__bi_agentName'
          ? '客服'
          : (labelByField.get(filter.field) || filter.field),
      operator: filter.operator,
      value: Array.isArray(filter.value) ? filter.value.join('、') : String(filter.value ?? ''),
    }));

    const datasetName = datasets.find((dataset: any) => dataset.id === selectedDatasetId)?.name;
    const projectName = projects.find((project) => project.id === selectedProjectId)?.name;
    const shopName = selectedShopId === '__all__' || !selectedShopId ? undefined : selectedShopId;

    return {
      scope: {
        dashboardName: definition?.name || (dashboardType === 'service' ? '客服看板' : '运营看板'),
        periodLabel: periodType === 'daily' ? '按日' : periodType === 'weekly' ? '按周' : '按月',
        dateRange: {
          start: effectiveDateRange[0].format('YYYY-MM-DD'),
          end: effectiveDateRange[1].format('YYYY-MM-DD'),
        },
        projectName,
        shopName,
        datasetName,
        filters,
      },
      metrics,
      trend,
      subjects,
      anomalies,
      hasSpendNoConversion: Boolean(anomalyData?.hasSpendNoConversion),
      rowCount: detailTotal,
      subjectCount: Number(metaInfo?.subjectCount) || 0,
      focus: 'overview',
    };
  }, [
    availableFields, kpiData, trendData, subjectList, anomalyData, detailTotal, metaInfo,
    queryFilters, datasets, selectedDatasetId, projects, selectedProjectId, selectedShopId,
    definition, dashboardType, periodType, effectiveDateRange,
  ]);

  const renderWidgetContent = (widget: DashboardWidgetConfig) => {
    const kpiConfigs = getKpiConfigs(dashboardType, definition);
    const globalKpiFields = new Set(kpiConfigs.flatMap((c) => [c.field, ...c.aliases]));
    const hasWidgetFilters = widget.config?.filters && widget.config.filters.length > 0;
    // 只有 metricField 不在预设字段中时才算"自定义"，否则使用全局 kpiData
    const hasCustomMetric = (widget.type === 'kpi' || widget.type === 'line' || widget.type === 'bar' || widget.type === 'horizontalBar' || widget.type === 'area' || widget.type === 'stackedBar')
      && widget.config?.metricField
      && !globalKpiFields.has(widget.config.metricField);
    const usesWidgetCache = widget.type !== 'summary' && (isFormulaKpi(widget) || hasWidgetFilters || hasCustomMetric || Boolean(widget.config?.groupField) || Boolean(widget.config?.fixedLast7Days) || (widget.type === 'pie' && Boolean(widget.config?.metricField)));
    const widgetCache = usesWidgetCache ? widgetDataCache[widget.id] : null;
    // 组件自身筛选或自定义指标加载中
    const widgetLoading = usesWidgetCache && !widgetCache;

    switch (widget.type) {
      case 'kpi': {
        const kpiIdx = widgets.findIndex((w) => w.id === widget.id);
        const config = kpiConfigs[kpiIdx] || kpiConfigs[0];
        // 公式类 KPI 只用自己取回的指标，不能回退到全局 KPI（全局只含预设字段，会算出错的比值）
        const metricsSource = isFormulaKpi(widget)
          ? (widgetCache?.kpi?.metrics ?? {})
          : (widgetCache?.kpi?.metrics ?? kpiData?.metrics ?? {});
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
        let formulaError: string | null = null;
        let comparison = {
          changePercent: metric?.changePercent ?? null,
          changeStatus: metric?.changeStatus ?? 'no_data' as 'up' | 'down' | 'no_data',
        };
        if (calcType === 'formula' && formula) {
          try {
            const fieldLabelMap: Record<string, string> = {};
            for (const f of availableFields) {
              if (f.value && f.label) fieldLabelMap[f.value] = f.label;
            }
            const current = evaluateKpiFormula({
              formula,
              metrics: metricsSource as Record<string, any>,
              fieldLabels: fieldLabelMap,
              valueKey: 'sum',
            });
            displayValue = current.value;
            displayLabel = '公式';
            // 当期/上期都有实体数据才计算环比，避免「0 比 0」算出 100%
            const hasCurrentData = current.referencedFields.length > 0
              && current.referencedFields.every((field) => Number((metricsSource as any)[field]?.count) > 0);
            const hasPreviousData = current.referencedFields.length > 0
              && current.referencedFields.every((field) => Number((metricsSource as any)[field]?.prevCount) > 0);
            if (hasCurrentData && hasPreviousData) {
              const previous = evaluateKpiFormula({
                formula,
                metrics: metricsSource as Record<string, any>,
                fieldLabels: fieldLabelMap,
                valueKey: 'prevSum',
              });
              comparison = calculateKpiChange(displayValue, previous.value);
            } else {
              comparison = calculateKpiChange(displayValue, undefined);
            }
          } catch (e: any) {
            // 计算失败不再静默显示 0：卡片显示「—」，并把原因放进提示，方便自查字段名
            formulaError = e?.message || String(e);
            console.warn('[BI] 公式计算失败:', formulaError, 'formula=', formula);
            displayValue = NaN;
            comparison = { changePercent: null, changeStatus: 'no_data' };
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

        const valueIsNumber = Number.isFinite(displayValue);
        // 未配置显示格式时沿用旧的小数位判断，保证存量卡片外观不变
        const autoPrecision = calcType === 'count' || Number.isInteger(displayValue)
          ? 0
          // 公式多为比率，小数位少于 4 位会把 0.898 显示成 0.9，失去区分度
          : calcType === 'formula' && displayValue !== 0 && Math.abs(displayValue) < 1
            ? 4
            : 2;
        // 百分比指标默认按百分比显示（1 → 100%），用户显式选过格式则以用户为准
        const metricFieldMeta = availableFields.find((item) => item.value === metricField);
        const metricPercentMode = resolvePercentMode({
          fieldType: metricFieldMeta?.fieldType,
          label: metricFieldMeta?.label ?? metricField,
          numericStats: metricFieldMeta?.numericStats,
          values: [],
        });
        const formatConfig = {
          valueFormat: widget.config?.valueFormat ?? (metricPercentMode
            ? (metricPercentMode === 'ratio' ? 'percent' : 'percentRaw')
            : undefined),
          valueDecimals: widget.config?.valueDecimals ?? null,
          valuePrefix: widget.config?.valuePrefix,
          valueSuffix: widget.config?.valueSuffix,
        };
        const display = valueIsNumber
          ? formatKpiValue(displayValue, formatConfig, autoPrecision)
          : { value: '—' as const, precision: undefined, prefix: undefined, suffix: undefined };
        const avgText = typeof metric?.avg === 'number'
          ? formatKpiValueText(metric.avg, formatConfig, autoPrecision)
          : undefined;
        return (
          <KpiCard
            title={widget.title}
            value={display.value}
            changePercent={comparison.changePercent}
            changeStatus={comparison.changeStatus}
            avg={avgText}
            count={metric?.count}
            loading={widgetLoading || loading}
            color={widget.config?.color || config?.color || '#1677ff'}
            precision={display.precision}
            valuePrefix={display.prefix}
            valueSuffix={display.suffix}
            subLabel={displayLabel}
            description={
              formulaError
                ? `公式计算失败：${formulaError}`
                : calcType === 'formula'
                  ? `公式：${formula}`
                  : `当前指标字段：${metricField}`
            }
          />
        );
      }
      case 'summary': {
        // 每个总结组件可以有自己的重点方向与引擎，数据主体仍来自同一份筛选结果
        const widgetSummaryInput: SummaryInput = {
          ...summaryInput,
          focus: (widget.config?.summaryFocus as SummaryInput['focus']) ?? 'overview',
        };
        return (
          <SummaryCard
            title={widget.title}
            input={widgetSummaryInput}
            mode={(widget.config?.summaryMode as SummaryMode) ?? 'local'}
            loading={loading}
            onModeChange={(mode) => updateWidgetConfig(widget.id, { summaryMode: mode })}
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
            showDataLabels={Boolean(widget.config?.showDataLabels)}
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
            showDataLabels={Boolean(widget.config?.showDataLabels)}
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
            showDataLabels={Boolean(widget.config?.showDataLabels)}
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
            showDataLabels={Boolean(widget.config?.showDataLabels)}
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
            showDataLabels={Boolean(widget.config?.showDataLabels)}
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
        return <PieChart title={widget.title} data={pieData} showDataLabels={Boolean(widget.config?.showDataLabels)} loading={widgetLoading || loading} />;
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

        const subjectNameLabel = `${subjectLabelOf(dashboardType)}名称`;
        const subjectKeyLabel = `${subjectLabelOf(dashboardType)}ID`;
        const hasSubjectName = detailSource.some((record: any) => record?.subjectName);
        const hasSubjectKey = detailSource.some((record: any) => record?.subjectKey);
        const baseLabelKeys = [
          '日期',
          ...(hasSubjectName ? [subjectNameLabel] : []),
          ...(hasSubjectKey ? [subjectKeyLabel] : []),
        ];

        // 拍平成一行一行的扁平对象：列配置、排序都以「列名」为准，逻辑更简单
        const tableRows = detailSource.map((record: any, index: number) => {
          const row: Record<string, unknown> = { ...(record?.data ?? {}) };
          row['日期'] = record?.recordDate ?? '';
          if (hasSubjectName) row[subjectNameLabel] = record?.subjectName ?? '';
          if (hasSubjectKey) row[subjectKeyLabel] = record?.subjectKey ?? '';
          row.__rowKey = record?.id ?? `row-${index}`;
          row.__record = record;
          return row;
        });

        const savedSettings = widget.config?.columnSettings;
        const legacyVisible = widget.config?.visibleFields;
        const explicitKeys = [
          ...(savedSettings ?? []).filter((item) => item.visible).map((item) => item.key),
          ...(legacyVisible ?? []),
        ];
        // 默认规则算出来的干净列（过滤内部字段 / 关联 JSON / 与基础列重复的列）
        const cleanFieldKeys = pickDetailFieldKeys(tableRows, { baseKeys: baseLabelKeys })
          .filter((key) => !['date', '日期', '统计日期'].includes(key.trim().toLowerCase()));
        // 用户在「列设置」里显式打开的字段（含 __bi_ 内部字段）也要出现在候选里
        const extraFieldKeys = Array.from(new Set(explicitKeys)).filter(
          (key) => !baseLabelKeys.includes(key)
            && !cleanFieldKeys.includes(key)
            && tableRows.some((row) => key in row),
        );
        const allColumnKeys = Array.from(new Set([...baseLabelKeys, ...cleanFieldKeys, ...extraFieldKeys]));
        const columnSettings = normalizeColumnSettings(allColumnKeys, savedSettings);
        if (!savedSettings?.length && legacyVisible?.length) {
          // 兼容旧的「显示字段」配置：基础列始终展示，数据列按勾选过滤
          for (const item of columnSettings) {
            if (!baseLabelKeys.includes(item.key)) item.visible = legacyVisible.includes(item.key);
          }
        }
        const visibleColumnKeys = columnSettings
          .filter((item) => item.visible && allColumnKeys.includes(item.key))
          .map((item) => item.key);
        const columnLabelOf = (key: string) => (
          availableFields.find((field) => field.value === key)?.label || key.replace(/^__bi_/, '')
        );
        const sortKey = widget.config?.sortKey;
        const sortOrder = widget.config?.sortOrder ?? undefined;

        const patchConfig = (patch: Record<string, unknown>) => {
          const next = widgets.map((item) => (
            item.id === widget.id ? { ...item, config: { ...item.config, ...patch } } : item
          ));
          handleWidgetsChange(next);
        };

        const manualColumnWidth = widget.config?.tableColumnWidth;
        const manualRowHeight = widget.config?.tableRowHeight;
        // 列 key → 表头 sorter 的 columnKey（数值列是「字段_value」），点击表头时用它回写配置
        const sorterKeyMap: Record<string, string> = {};

        // 百分比列：字段映射里标了 percent 的按百分比渲染，避免 1 显示成 1 而不是 100%
        const percentModes = new Map<string, 'ratio' | 'raw'>();
        for (const key of visibleColumnKeys) {
          if (baseLabelKeys.includes(key)) continue;
          const field = availableFields.find((item) => item.value === key);
          const mode = resolvePercentMode({
            values: tableRows.map((row) => (row as any)[key]),
            fieldType: field?.fieldType,
            label: field?.label ?? columnLabelOf(key),
            numericStats: field?.numericStats,
          });
          if (mode) percentModes.set(key, mode);
        }

        const buildColumn = (key: string, isBase: boolean) => {
          const numeric = isBase
            ? false
            : tableRows.some((row) => isNumericTableValue((row as any)[key]));
          const sorter = buildColumnSorter<Record<string, unknown>>((row) => row[key]);
          const currentSort = sortKey === key ? (sortOrder as 'ascend' | 'descend') : undefined;
          const percent = isBase ? undefined : percentModes.get(key);
          const valueWidth = manualColumnWidth ?? 96;
          if (!numeric) {
            sorterKeyMap[key] = key;
            return {
              title: isBase ? key : columnLabelOf(key),
              key,
              dataIndex: key,
              width: manualColumnWidth ?? (isBase ? (key === '日期' ? 110 : 140) : 120),
              align: 'center' as const,
              sorter,
              sortOrder: currentSort,
              render: (val: unknown) => formatTableValue(val, { percent }),
            };
          }
          sorterKeyMap[`${key}_value`] = key;
          return {
            title: isBase ? key : columnLabelOf(key),
            key,
            align: 'center' as const,
            children: [
              {
                title: '值',
                dataIndex: key,
                key: `${key}_value`,
                width: valueWidth,
                align: 'right' as const,
                sorter,
                sortOrder: currentSort,
                render: (val: unknown) => {
                  if (val === null || val === undefined || val === '') return '-';
                  return (
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatTableValue(val, { percent })}
                    </span>
                  );
                },
              },
              {
                title: '环比',
                key: `${key}_compare`,
                width: manualColumnWidth ? Math.max(72, Math.round(manualColumnWidth * 0.8)) : 84,
                align: 'right' as const,
                render: (_: unknown, row: any) => {
                  const compareInfo = row?.__record?.compare?.[key];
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
          };
        };

        const allColumns = visibleColumnKeys.map((key) => buildColumn(key, baseLabelKeys.includes(key)));

        return (
          <DataTable
            title={`${widget.title}${totalCount ? ` (共 ${totalCount} 条)` : ''}`}
            toolbar={(
              <Popover
                trigger="click"
                placement="bottomRight"
                content={(
                  <div className="bi-table-config-pop">
                    <div className="bi-table-size-block">
                      <div className="bi-table-size-title">表格尺寸</div>
                      <div className="bi-table-size-row">
                        <span className="bi-table-size-label">行高</span>
                        <InputNumber
                          size="small"
                          min={24}
                          max={160}
                          step={2}
                          value={widget.config?.tableRowHeight ?? null}
                          placeholder="自动"
                          onChange={(value) => patchConfig({ tableRowHeight: typeof value === 'number' ? value : undefined })}
                        />
                        <span className="bi-table-size-unit">px</span>
                      </div>
                      <div className="bi-table-size-row">
                        <span className="bi-table-size-label">列宽</span>
                        <InputNumber
                          size="small"
                          min={60}
                          max={600}
                          step={10}
                          value={widget.config?.tableColumnWidth ?? null}
                          placeholder="自动"
                          onChange={(value) => patchConfig({ tableColumnWidth: typeof value === 'number' ? value : undefined })}
                        />
                        <span className="bi-table-size-unit">px</span>
                      </div>
                      <Tooltip title="恢复各列默认宽度与默认行高">
                        <Button
                          size="small"
                          type="link"
                          disabled={!widget.config?.tableRowHeight && !widget.config?.tableColumnWidth}
                          onClick={() => patchConfig({ tableRowHeight: undefined, tableColumnWidth: undefined })}
                        >
                          恢复自动
                        </Button>
                      </Tooltip>
                    </div>
                    <ColumnSettingsEditor
                      columns={columnSettings}
                      labelOf={(key) => columnLabelOf(key)}
                      onChange={(next) => patchConfig({ columnSettings: next, visibleFields: undefined })}
                      sortKey={sortKey}
                      sortOrder={sortOrder ?? null}
                      onSortChange={(key, order) => patchConfig({ sortKey: key, sortOrder: order ?? undefined })}
                    />
                  </div>
                )}
              >
                <Button size="small" type="text" icon={<SettingOutlined />}>
                  列设置
                </Button>
              </Popover>
            )}
            columns={allColumns}
            dataSource={tableRows as any}
            rowKey="__rowKey"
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
            rowHeight={manualRowHeight}
            onSorterChange={(columnKey, order) => {
              const nextKey = columnKey ? sorterKeyMap[columnKey] : undefined;
              const nextOrder = order ?? null;
              if ((nextKey ?? null) === (sortKey ?? null) && nextOrder === (sortOrder ?? null)) return;
              patchConfig({ sortKey: nextKey, sortOrder: order ?? undefined });
              // 排序口径变了，回到第一页
              if (usesWidgetCache) {
                setWidgetTablePagination((current) => ({
                  ...current,
                  [widget.id]: {
                    ...(current[widget.id] ?? { page: 1, pageSize: tablePagination.pageSize }),
                    page: 1,
                  },
                }));
              } else {
                setDetailPage(1);
              }
            }}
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
  // 老布局里没有总结组件时给一个显式入口，不静默改写用户保存过的布局
  const addSummaryAction = allowCustomLayout && !widgets.some((widget) => widget.type === 'summary')
    ? (
      <Tooltip title="添加数据总结组件：无需 AI 即可自动分析当前筛选后的数据">
        <Button
          icon={<FileTextOutlined />}
          onClick={() => handleWidgetsChange(appendDashboardWidget(widgets, 'summary'))}
        >
          数据总结
        </Button>
      </Tooltip>
    )
    : null;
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
            label: '导出看板快照（HTML）',
            disabled: !selectedShopId,
            onClick: handleExportSnapshot,
          },
          {
            key: 'snapshot-png',
            icon: <PictureOutlined />,
            label: '导出看板快照（PNG 图片）',
            disabled: !selectedShopId,
            onClick: handleExportPng,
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

      {/* 分析视图需要完整字段画像（含数值指标）来生成 KPI / 趋势 / 结构分布，
          不能传 dimensionFilterFields——那份只保留维度字段，会让指标全部回落到预设电商口径。 */}
      {viewMode === 'analysis' ? (
        <AnalysisView
          dashboardType={dashboardType}
          definition={definition}
          loading={loading}
          lastUpdatedAt={lastUpdatedAt}
          kpiData={kpiData}
          trendData={trendData}
          subjectList={subjectList}
          anomalyData={anomalyData}
          metaInfo={metaInfo}
          detailRecords={detailRecords}
          detailTotal={detailTotal}
          detailPage={detailPage}
          detailPageSize={detailPageSize}
          availableFields={availableFields}
          periodLabel={periodLabel}
          trendBaseParams={analysisTrendBaseParams}
          activeFilters={activeFilters}
          selectedShopId={selectedShopId}
          selectedProjectId={selectedProjectId}
          selectedDatasetId={selectedDatasetId}
          onDetailPageChange={(page, pageSize) => { setDetailPage(page); setDetailPageSize(pageSize); }}
        />
      ) : (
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
            {addSummaryAction && (
              <div className="bi-analysis-add">{addSummaryAction}</div>
            )}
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
      )}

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
