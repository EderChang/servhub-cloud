import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Upload,
  message,
} from 'antd';
import {
  AppstoreOutlined,
  ArrowDownOutlined,
  ArrowLeftOutlined,
  ArrowUpOutlined,
  CheckCircleFilled,
  CustomerServiceOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DownOutlined,
  ExportOutlined,
  FundOutlined,
  ImportOutlined,
  InfoCircleOutlined,
  MoreOutlined,
  SettingOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import dayjs, { Dayjs } from 'dayjs';
import FilterBar, { type PeriodType } from './components/FilterBar';
import UploadModal from './components/UploadModal';
import DashboardHeader from './components/DashboardHeader';
import KpiCard from './components/KpiCard';
import LineChart from './components/LineChart';
import BarChart from './components/BarChart';
import PieChart from './components/PieChart';
import ServhubSelect from '../../components/ServhubSelect';
import type { FilterCondition, FilterField } from './components/FieldFilter';
import { biApi } from '../../api';
import {
  getKpiConfigs,
  getPrimaryMetric,
  resolveKpiMetricField,
  subjectLabelOf,
} from './kpiConfig';
import { formatTableValue, isNumericTableValue } from './tableFormat';
import { exportDashboardSnapshot } from './snapshotExport';
import './bi-center-v2.css';

type V2DashboardType = 'operation' | 'service';

const AUTO_REFRESH_STORAGE_KEY = 'bi:auto-refresh-seconds';
const VIEWS_STORAGE_KEY = 'bi:v2:views';
const ACTIVE_VIEW_KEY = 'bi:v2:active-view';

type PanelKey = 'kpi' | 'trend' | 'structure' | 'rank' | 'anomaly' | 'detail';

interface PanelSetting {
  key: PanelKey;
  visible: boolean;
}

interface SavedView {
  id: string;
  name: string;
  dashboardType: V2DashboardType;
  panels: PanelSetting[];
  trendMetric: string;
  trendChartType: 'line' | 'area' | 'bar';
  groupField: string;
  pieMetric: string;
  rankMetric: string;
  anomalyThreshold: number;
  createdAt: string;
}

const PANEL_META: Record<PanelKey, { title: string; hint: string }> = {
  kpi: { title: '核心指标', hint: '与经典看板同一套指标口径' },
  trend: { title: '趋势分析', hint: '按统计粒度对比上期变化' },
  structure: { title: '结构分布', hint: '按主体维度看贡献占比' },
  rank: { title: '主体排行', hint: '按当前指标降序排列' },
  anomaly: { title: '异常波动', hint: '按日环比识别异常数据' },
  detail: { title: '明细数据', hint: '当前筛选范围下的原始记录' },
};

const DEFAULT_PANELS: PanelSetting[] = [
  { key: 'kpi', visible: true },
  { key: 'trend', visible: true },
  { key: 'structure', visible: true },
  { key: 'rank', visible: true },
  { key: 'anomaly', visible: true },
  { key: 'detail', visible: true },
];

const PANEL_TYPE_OPTIONS = [
  { value: 'line', label: '折线' },
  { value: 'area', label: '面积' },
  { value: 'bar', label: '柱状' },
];

const ANOMALY_THRESHOLD_OPTIONS = [
  { value: 10, label: '波动 ≥ 10%' },
  { value: 25, label: '波动 ≥ 25%' },
  { value: 50, label: '波动 ≥ 50%' },
];

function readAutoRefreshSeconds(): number {
  const raw = window.localStorage.getItem(AUTO_REFRESH_STORAGE_KEY);
  const parsed = Number(raw);
  return [0, 30, 60, 300, 600].includes(parsed) ? parsed : 60;
}

function readViews(): SavedView[] {
  try {
    const raw = window.localStorage.getItem(VIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string');
  } catch {
    return [];
  }
}

function writeViews(views: SavedView[]) {
  try {
    window.localStorage.setItem(VIEWS_STORAGE_KEY, JSON.stringify(views));
  } catch {
    message.warning('自定义视图保存失败：本地存储不可用');
  }
}

function readActiveViewId(dashboardType: string): string | null {
  try {
    return window.localStorage.getItem(`${ACTIVE_VIEW_KEY}:${dashboardType}`);
  } catch { return null; }
}

function writeActiveViewId(dashboardType: string, id: string) {
  try {
    window.localStorage.setItem(`${ACTIVE_VIEW_KEY}:${dashboardType}`, id);
  } catch { /* 忽略 */ }
}

function isV2DashboardType(value: string | null): value is V2DashboardType {
  return value === 'operation' || value === 'service';
}

/** 从所有主体的 metrics 里遍历找字段（大小写不敏感），避免第一个主体没有该字段时退回错误；空数组或空对象时直接返回 preferred */
function pickMetricKey(subjects: any[] | null | undefined, preferred: string): string {
  const list = Array.isArray(subjects) ? subjects : [];
  if (list.length === 0) return preferred;
  const target = String(preferred || '').toLowerCase();
  // 优先精确命中
  for (const subject of list) {
    const metrics = subject?.metrics ?? {};
    if (target && Object.prototype.hasOwnProperty.call(metrics, preferred)) return preferred;
  }
  // 遍历所有 metrics 按大小写不敏感匹配
  for (const subject of list) {
    const metrics = subject?.metrics ?? {};
    for (const key of Object.keys(metrics)) {
      if (key.toLowerCase() === target) return key;
    }
  }
  // 兜底：第一个主体的第一个 metric key
  const first = list[0];
  const keys = Object.keys(first?.metrics ?? {});
  return keys[0] || preferred;
}

/** 把后端 detail records 拍平：把 record.data 里的字段展开到顶层，去掉 __bi_ 前缀的内部字段 */
function flattenDetailRecord(record: any): Record<string, unknown> {
  const data = record?.data ?? {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('__bi_')) continue;
    if (key === 'data') continue;
    result[key] = value;
  }
  // recordDate 和 subject 字段如果不在 data 里，补一下
  if (record?.recordDate) result['日期'] = record.recordDate;
  if (record?.subjectName) result['主体名称'] = record.subjectName;
  if (record?.subjectKey) result['主体ID'] = record.subjectKey;
  if (record?.groupKey) result['分组'] = record.groupKey;
  if (record?.id) result['原始ID'] = record.id;
  return result;
}

export default function BiCenterV2() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [definitions, setDefinitions] = useState<any[] | null>(null);
  const [periodType, setPeriodType] = useState<PeriodType>('daily');
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedShopId, setSelectedShopId] = useState('__all__');
  const [selectedAgent, setSelectedAgent] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [activeFilters, setActiveFilters] = useState<FilterCondition[]>([]);
  const [autoRefreshSeconds, setAutoRefreshSeconds] = useState<number>(readAutoRefreshSeconds);

  const [projects, setProjects] = useState<any[]>([]);
  const [shopOptions, setShopOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [agentOptions, setAgentOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [datasets, setDatasets] = useState<any[]>([]);
  const [availableFields, setAvailableFields] = useState<FilterField[]>([]);
  const [schema, setSchema] = useState<any>(null);
  const [schemaRevision, setSchemaRevision] = useState(0);

  const [kpiData, setKpiData] = useState<any>(null);
  const [trendData, setTrendData] = useState<any>(null);
  const [subjectList, setSubjectList] = useState<any[]>([]);
  const [anomalyData, setAnomalyData] = useState<any>(null);
  const [metaInfo, setMetaInfo] = useState<any>(null);
  const [detailRecords, setDetailRecords] = useState<any[]>([]);
  const [detailTotal, setDetailTotal] = useState(0);
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const requestIdRef = useRef(0);

  const [panels, setPanels] = useState<PanelSetting[]>(DEFAULT_PANELS);
  const [viewDrawerOpen, setViewDrawerOpen] = useState(false);
  const [customViewModalOpen, setCustomViewModalOpen] = useState(false);
  const [customViewName, setCustomViewName] = useState('');
  const [customViews, setCustomViews] = useState<SavedView[]>([]);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [datasetModalOpen, setDatasetModalOpen] = useState(false);

  const [trendMetric, setTrendMetric] = useState('');
  const [trendChartType, setTrendChartType] = useState<'line' | 'area' | 'bar'>('line');
  const [groupField, setGroupField] = useState('');
  const [pieMetric, setPieMetric] = useState('');
  const [rankMetric, setRankMetric] = useState('');
  const [anomalyThreshold, setAnomalyThreshold] = useState(25);

  const [sourceModal, setSourceModal] = useState<{
    title: string;
    logic: string;
    api: string;
    rows: Array<[string, string]>;
    params: Record<string, unknown>;
  } | null>(null);

  // ── 看板版本：与经典版共用同一份看板定义，停用的看板不再出现 ──
  useEffect(() => {
    void biApi
      .getDashboardDefinitions()
      .then((items) => setDefinitions(items || []))
      .catch(() => setDefinitions([]));
  }, []);

  const dashboardOptions = useMemo(() => {
    const preset = [
      { value: 'operation', label: <span><FundOutlined /> 运营面板</span> },
      { value: 'service', label: <span><CustomerServiceOutlined /> 客服面板</span> },
    ];
    if (!definitions) return preset;
    return preset.filter((option) => definitions.some((item) => item.key === option.value && item.isActive));
  }, [definitions]);

  const requestedView = searchParams.get('view');
  const dashboardType: V2DashboardType = (
    isV2DashboardType(requestedView) && (!definitions || dashboardOptions.some((option) => option.value === requestedView))
      ? requestedView
      : (dashboardOptions[0]?.value as V2DashboardType) || 'operation'
  );

  const handleDashboardChange = (value: string | number) => {
    const nextType = String(value);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('view', nextType);
    setSearchParams(nextParams, { replace: true });
  };

  // 切换看板版本时清空局部指标选择，避免沿用上一个看板的字段；同时加载该看板类型的已保存视图
  useEffect(() => {
    setTrendMetric('');
    setPieMetric('');
    setRankMetric('');
    setGroupField('');
    setSelectedAgent('');
    setActiveFilters([]);
    setDateRange(null);
    setDetailPage(1);
    const allViews = readViews();
    setCustomViews(allViews);
    const scoped = allViews.filter((view) => view.dashboardType === dashboardType);
    setActiveViewId(readActiveViewId(dashboardType) ?? scoped[0]?.id ?? null);
    if (scoped.length > 0) {
      const active = scoped.find((v) => v.id === (readActiveViewId(dashboardType) ?? scoped[0].id));
      if (active) {
        setPanels(active.panels);
        setTrendChartType(active.trendChartType);
        setAnomalyThreshold(active.anomalyThreshold);
        // metric 选择保留当前（等数据加载后再看），但把选择器的 state 清掉以避免跨看板残留
      }
    } else {
      setPanels(DEFAULT_PANELS);
      setTrendChartType('line');
      setAnomalyThreshold(25);
    }
  }, [dashboardType]);

  const definition = useMemo(
    () => definitions?.find((item) => item.key === dashboardType),
    [definitions, dashboardType],
  );
  const kpiConfigs = useMemo(() => getKpiConfigs(dashboardType, definition), [dashboardType, definition]);
  const primaryMetric = getPrimaryMetric(dashboardType, definition);
  const subjectLabel = subjectLabelOf(dashboardType);

  const effectiveDateRange = useMemo<[Dayjs, Dayjs]>(
    () => (dateRange && dateRange[0]?.isValid() && dateRange[1]?.isValid()
      ? dateRange
      : [dayjs().subtract(6, 'day'), dayjs()]),
    [dateRange],
  );

  const activeProjectId = selectedProjectId || undefined;
  const queryShopId = '__all__';

  const queryFilters = useMemo(() => {
    const withoutShop = activeFilters.filter((filter) => filter.field !== '__bi_shopName');
    const scoped = !selectedShopId || selectedShopId === '__all__'
      ? withoutShop
      : [
          ...withoutShop,
          { field: '__bi_shopName', operator: 'eq', value: selectedShopId } as FilterCondition,
        ];
    if (dashboardType !== 'service' || !selectedAgent) return scoped;
    return [
      ...scoped.filter((filter) => filter.field !== '__bi_agentName'),
      { field: '__bi_agentName', operator: 'eq', value: selectedAgent } as FilterCondition,
    ];
  }, [activeFilters, selectedShopId, selectedAgent, dashboardType]);

  // ── 候选数据：项目、店铺、客服、数据集、字段 ──
  useEffect(() => {
    biApi
      .getProjectOverview()
      .then((res) => setProjects(Array.isArray(res) ? res : []))
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    biApi
      .getShopOptions({
        dashboardType,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      })
      .then((res) => setShopOptions(res.options || []))
      .catch(() => setShopOptions([]));
  }, [dashboardType, activeProjectId, schemaRevision]);

  useEffect(() => {
    if (dashboardType !== 'service') {
      setAgentOptions([]);
      return;
    }
    biApi
      .getFilterOptions({
        shopId: '__all__',
        dashboardType,
        field: '__bi_agentName',
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      })
      .then((res) => setAgentOptions(res.options || []))
      .catch(() => setAgentOptions([]));
  }, [dashboardType, selectedDatasetId, activeProjectId, schemaRevision]);

  useEffect(() => {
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
        if (selectedDatasetId && !items.some((item: any) => String(item.id) === selectedDatasetId)) {
          setSelectedDatasetId('');
        }
      })
      .catch(() => setDatasets([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboardType, activeProjectId, schemaRevision]);

  useEffect(() => {
    let cancelled = false;
    setAvailableFields([]);
    biApi
      .getAnalysisSchema({
        shopId: queryShopId,
        dashboardType,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        setSchema(res);
        setAvailableFields((res.fields || []).map((field: any) => ({ ...field, value: field.field })));
      })
      .catch(() => {
        if (cancelled) return;
        setSchema(null);
        setAvailableFields([
          { value: 'subjectKey', label: '主体ID', type: 'string' },
          { value: 'subjectName', label: '主体名称', type: 'string' },
          { value: 'groupKey', label: '分组', type: 'string' },
        ]);
      });
    return () => { cancelled = true; };
  }, [dashboardType, selectedDatasetId, activeProjectId, schemaRevision]);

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
  }, [dashboardType, selectedDatasetId, activeProjectId]);

  // ── 主数据加载：KPI → 趋势 / 主体 / 异常 / 明细 ──
  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const requestId = ++requestIdRef.current;
    const silent = opts?.silent ?? false;
    if (!silent) setLoading(true);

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

    try {
      const metaRes = await biApi.getMeta({
        shopId: queryShopId,
        dashboardType,
        ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      }).catch(() => null);

      // 只请求当前看板预设指标，保持看板之间的数据隔离
      const presetMetricFields = kpiConfigs.flatMap((config) => [config.field, ...config.aliases]);
      const kpiRes = await biApi.getKpi({
        ...params,
        metricFields: presetMetricFields.length > 0 ? presetMetricFields : undefined,
      }).catch(() => null);
      const metricField = kpiRes
        ? resolveKpiMetricField(kpiRes.metrics ?? {}, kpiConfigs[0], trendMetric || undefined)
        : primaryMetric;

      const [trendRes, subjectRes, anomalyRes, detailRes] = await Promise.all([
        biApi.getTrend({
          ...params,
          metricField,
          ...(groupField ? { groupField } : {}),
        }).catch(() => null),
        biApi.getSubjectList({ ...params, limit: 20, offset: 0 }).catch(() => null),
        biApi.getAnomalies({ ...params, threshold: anomalyThreshold }).catch(() => null),
        biApi.getDetailRecords({
          ...params,
          limit: detailPageSize,
          offset: (detailPage - 1) * detailPageSize,
        }).catch(() => null),
      ]);

      if (requestId !== requestIdRef.current) return;
      if (metaRes) setMetaInfo(metaRes);
      setKpiData(kpiRes ?? null);
      setTrendData(trendRes ?? null);
      setSubjectList(subjectRes?.items || []);
      setAnomalyData(anomalyRes ?? null);
      setDetailRecords(detailRes?.items || []);
      setDetailTotal(detailRes?.total || 0);
      setLastUpdatedAt(Date.now());
    } catch (error) {
      console.error('新版 BI 看板加载失败', error);
      if (requestId === requestIdRef.current) message.error('数据加载失败，请稍后重试');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [
    dashboardType, effectiveDateRange, periodType, queryFilters, selectedDatasetId,
    activeProjectId, kpiConfigs, primaryMetric, trendMetric, groupField, anomalyThreshold,
    detailPage, detailPageSize,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const refresh = useCallback((silent = false) => {
    setSchemaRevision((current) => current + 1);
    void loadData({ silent });
  }, [loadData]);

  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);

  // 自动刷新：页面不可见时暂停，避免后台空跑
  useEffect(() => {
    window.localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, String(autoRefreshSeconds));
    if (!autoRefreshSeconds) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshRef.current(true);
    }, autoRefreshSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSeconds]);

  // 面板顺序/显隐调整：仅改内存态，等用户"保存自定义视图"时才持久化
  const updatePanels = (next: PanelSetting[]) => setPanels(next);

  const movePanel = (key: PanelKey, direction: -1 | 1) => {
    const index = panels.findIndex((panel) => panel.key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= panels.length) return;
    const next = [...panels];
    [next[index], next[target]] = [next[target], next[index]];
    updatePanels(next);
  };

  const togglePanel = (key: PanelKey, visible: boolean) => {
    updatePanels(panels.map((panel) => (panel.key === key ? { ...panel, visible } : panel)));
  };

  // ── 自定义视图：保存 / 加载 / 导入 / 导出 ──
  const buildCurrentView = useCallback((name: string): SavedView => ({
    id: `v_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    dashboardType,
    panels,
    trendMetric,
    trendChartType,
    groupField,
    pieMetric,
    rankMetric,
    anomalyThreshold,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
  }), [dashboardType, panels, trendMetric, trendChartType, groupField, pieMetric, rankMetric, anomalyThreshold]);

  const saveCurrentAsView = () => {
    const name = customViewName.trim() || `${dashboardType === 'service' ? '客服' : '运营'}看板·${dayjs().format('MM-DD')}`;
    const next = buildCurrentView(name);
    const allViews = [...customViews, next];
    setCustomViews(allViews);
    writeViews(allViews);
    setActiveViewId(next.id);
    writeActiveViewId(dashboardType, next.id);
    setCustomViewName('');
    setCustomViewModalOpen(false);
    message.success(`已保存自定义视图「${name}」`);
  };

  const applySavedView = (view: SavedView) => {
    setPanels(view.panels);
    setTrendChartType(view.trendChartType);
    setAnomalyThreshold(view.anomalyThreshold);
    setTrendMetric(view.trendMetric);
    setGroupField(view.groupField);
    setPieMetric(view.pieMetric);
    setRankMetric(view.rankMetric);
    setActiveViewId(view.id);
    writeActiveViewId(dashboardType, view.id);
    message.success(`已加载视图「${view.name}」`);
  };

  const deleteSavedView = (id: string) => {
    const allViews = customViews.filter((v) => v.id !== id);
    setCustomViews(allViews);
    writeViews(allViews);
    if (activeViewId === id) {
      setActiveViewId(null);
      writeActiveViewId(dashboardType, '');
    }
    message.success('视图已删除');
  };

  const exportViews = () => {
    const blob = new Blob([JSON.stringify(customViews, null, 2)], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob as unknown as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bi-v2-views_${dashboardType}_${dayjs().format('YYYYMMDD')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  const importViewsFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed)) throw new Error('文件格式不对');
        const valid = parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string');
        if (valid.length === 0) throw new Error('没有有效的视图数据');
        const merged = [...customViews.filter((v) => !valid.some((newView) => newView.id === v.id)), ...valid];
        setCustomViews(merged);
        writeViews(merged);
        message.success(`已导入 ${valid.length} 个自定义视图`);
      } catch (err) {
        message.error(`导入失败：${err instanceof Error ? err.message : '文件格式不对'}`);
      }
    };
    reader.readAsText(file);
    return false;
  };

  const handleProjectChange = (value: string) => {
    setSelectedProjectId(value);
    setSelectedDatasetId('');
    setSelectedShopId('__all__');
    setSelectedAgent('');
    setActiveFilters([]);
    setDateRange(null);
    setDetailPage(1);
  };

  const handleShopChange = (value: string) => {
    setSelectedShopId(value);
    setSelectedAgent('');
    setSelectedDatasetId('');
    setActiveFilters([]);
    setDateRange(null);
    setDetailPage(1);
  };

  const handleFiltersChange = (filters: FilterCondition[]) => {
    setActiveFilters(filters);
    setDetailPage(1);
  };

  const handlePeriodTypeChange = (value: PeriodType) => {
    setPeriodType(value);
    setDetailPage(1);
  };

  const handleUploadSuccess = () => {
    setSchemaRevision((current) => current + 1);
    if (dateRange) setDateRange(null);
    else void loadData({ silent: true });
    message.success('数据上传成功，已刷新看板');
  };

  // ── 数据操作：导出明细、导出快照、数据集管理 ──
  const handleExportDetail = async () => {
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

  const handleExportSnapshot = () => {
    try {
      exportDashboardSnapshot(
        document.querySelector('.bi-v2-page') as HTMLElement | null,
        definition?.name ? `${definition.name}数据看板` : 'BI 数据看板',
        `${dashboardType}_v2_snapshot`,
      );
      message.success('看板快照已导出');
    } catch (error) {
      console.error('导出看板快照失败', error);
      message.error('导出快照失败');
    }
  };

  const handleDeleteDataset = async (id: string) => {
    try {
      await biApi.deleteDataset(id);
      setDatasets((items) => items.filter((item) => String(item.id) !== id));
      if (selectedDatasetId === id) setSelectedDatasetId('');
      setSchemaRevision((current) => current + 1);
      message.success('数据集已删除');
    } catch {
      message.error('删除失败，请稍后重试');
    }
  };

  // ── 面板指标与维度选项 ──
  const metricOptions = useMemo(() => {
    const merged = [
      ...kpiConfigs.map((config) => ({ value: config.field, label: config.title })),
      ...availableFields
        .filter((field) => field.role === 'metric' || field.type === 'number')
        .map((field) => ({ value: field.value, label: field.label })),
    ];
    const seen = new Set<string>();
    return merged.filter((option) => {
      if (seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
  }, [availableFields, kpiConfigs]);

  const groupOptions = useMemo(() => ([
    { value: '', label: '不分组' },
    ...availableFields
      .filter((field) => field.role !== 'metric' && field.type !== 'date' && field.value !== 'recordDate')
      .map((field) => ({ value: field.value, label: field.label })),
  ]), [availableFields]);

  const dimensionFilterFields = useMemo(
    () => availableFields.filter((field) => field.role !== 'metric'),
    [availableFields],
  );

  const effectiveTrendMetric = trendMetric || (kpiData?.metrics
    ? resolveKpiMetricField(kpiData.metrics, kpiConfigs[0])
    : primaryMetric);
  const effectivePieMetric = pickMetricKey(subjectList, pieMetric || primaryMetric);
  const effectiveRankMetric = pickMetricKey(subjectList, rankMetric || primaryMetric);

  const metricLabel = useCallback((field: string) => (
    metricOptions.find((option) => option.value === field)?.label || field
  ), [metricOptions]);

  // 字段未出现在数据集结构里时（例如仅按别名命中），补一个默认项，避免下拉空白
  const withMetricFallback = useCallback((field: string) => (
    metricOptions.some((option) => option.value === field)
      ? metricOptions
      : [{ value: field, label: `默认指标（${field}）` }, ...metricOptions]
  ), [metricOptions]);

  const trendMetricOptions = withMetricFallback(effectiveTrendMetric);
  const pieMetricOptions = withMetricFallback(effectivePieMetric);
  const rankMetricOptions = withMetricFallback(effectiveRankMetric);

  const pieData = useMemo(() => (
    [...subjectList]
      .map((subject) => ({
        name: subject.subjectName || subject.subjectKey || '未命名',
        value: Number(subject.metrics?.[effectivePieMetric]?.sum ?? 0),
      }))
      .filter((item) => Number.isFinite(item.value) && item.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 8)
  ), [subjectList, effectivePieMetric]);

  const rankData = useMemo(() => {
    const rows = subjectList
      .map((subject) => ({
        name: subject.subjectName || subject.subjectKey || '未命名',
        value: Number(subject.metrics?.[effectiveRankMetric]?.sum ?? 0),
      }))
      .filter((item) => Number.isFinite(item.value))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
    return {
      categories: rows.map((row) => row.name),
      series: [{ name: metricLabel(effectiveRankMetric), data: rows.map((row) => row.value) }],
    };
  }, [subjectList, effectiveRankMetric, metricLabel]);

  const anomalyRows = useMemo(() => (anomalyData?.anomalies || []).slice(0, 50), [anomalyData]);

  // 明细数据列：先把 record.data 拍平再收集字段，去掉 __bi_ 内部字段，把长 JSON 字符串裁短
  const detailColumns = useMemo(() => {
    const flattened = detailRecords.map(flattenDetailRecord);
    const first = flattened[0];
    if (!first) return [];
    const preferredOrder = ['原始ID', '日期', '主体名称', '主体ID', '分组'];
    const keys = Object.keys(first).filter((key) => !key.startsWith('__bi_') && key !== 'data');
    keys.sort((a, b) => {
      const ia = preferredOrder.indexOf(a);
      const ib = preferredOrder.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });
    return keys.map((key) => {
      const sample = flattened.find((record) => record[key] != null)?.[key];
      const numeric = isNumericTableValue(sample) || typeof sample === 'number';
      const isDate = key === '日期' || key === 'recordDate' || key === 'date';
      const isSubject = key === '主体名称' || key === '主体ID';
      return {
        title: key === '主体名称' ? `${subjectLabel}名称` : key === '主体ID' ? `${subjectLabel}ID` : key,
        dataIndex: key,
        key,
        align: numeric ? 'right' as const : 'left' as const,
        width: isDate ? 110 : isSubject ? 160 : undefined,
        ellipsis: true,
        render: (value: unknown) => formatTableValue(value),
      };
    });
  }, [detailRecords, subjectLabel]);

  // 明细表格数据源：把 record.data 拍平，让上传表格里的字段直接成列
  const flattenedDetailRecords = useMemo(
    () => detailRecords.map((record) => flattenDetailRecord(record)),
    [detailRecords],
  );

  const projectOptions = [
    { value: '', label: '全部项目（跨项目汇总）' },
    ...projects.map((project) => ({
      value: project.id,
      label: `${project.name}（${project.shopCount} 店铺 / ${project.datasetCount} 数据集）`,
    })),
  ];

  const analysisShopOptions = [
    { value: '__all__', label: selectedProjectId ? '项目内全部店铺（汇总）' : '全部店铺（跨项目汇总）' },
    ...shopOptions,
  ];

  const currentProject = projects.find((project) => project.id === selectedProjectId);
  const periodLabel = periodType === 'daily' ? '按日' : periodType === 'weekly' ? '按周' : '按月';
  const dateLabel = `${effectiveDateRange[0].format('YYYY-MM-DD')} ~ ${effectiveDateRange[1].format('YYYY-MM-DD')}`;
  const datasetLabel = datasets.find((item) => String(item.id) === selectedDatasetId)?.name || '全部数据集汇总';
  const shopLabel = selectedShopId === '__all__'
    ? (selectedProjectId ? '项目内全部店铺' : '全部店铺')
    : selectedShopId;

  const openSource = (key: PanelKey) => {
    const meta = PANEL_META[key];
    const commonRows: Array<[string, string]> = [
      ['看板', definition?.name || dashboardType],
      ['项目', currentProject?.name || '全部项目'],
      ['数据店铺', shopLabel],
      ['数据集', datasetLabel],
      ['统计粒度', periodLabel],
      ['日期范围', dateLabel],
      ['筛选条件', activeFilters.length > 0 ? `${activeFilters.length} 个字段条件` : '无'],
      ['更新时间', lastUpdatedAt ? dayjs(lastUpdatedAt).format('YYYY-MM-DD HH:mm:ss') : '未加载'],
    ];
    const baseParams = {
      shopId: queryShopId,
      dashboardType,
      periodType,
      startDate: effectiveDateRange[0].format('YYYY-MM-DD'),
      endDate: effectiveDateRange[1].format('YYYY-MM-DD'),
      datasetId: selectedDatasetId || undefined,
      projectId: activeProjectId,
      filters: queryFilters.length > 0 ? queryFilters : undefined,
    };

    if (key === 'kpi') {
      setSourceModal({
        title: meta.title,
        logic: '指标值 = 选中指标在统计区间内的 SUM；环比 = 与上一个等长区间的 SUM 对比。指标字段沿用经典看板的同名口径，缺失字段自动按别名匹配。',
        api: 'GET /bi/data/kpi',
        rows: commonRows,
        params: { ...baseParams, metricFields: kpiConfigs.flatMap((config) => [config.field, ...config.aliases]) },
      });
      return;
    }
    if (key === 'trend') {
      setSourceModal({
        title: meta.title,
        logic: '按统计粒度聚合指标值形成时间序列；分组维度存在时按维度拆成多条曲线。',
        api: 'GET /bi/data/trend',
        rows: [...commonRows, ['指标', metricLabel(effectiveTrendMetric)], ['分组维度', groupOptions.find((option) => option.value === groupField)?.label || '不分组']],
        params: { ...baseParams, metricField: effectiveTrendMetric, groupField: groupField || undefined },
      });
      return;
    }
    if (key === 'structure' || key === 'rank') {
      setSourceModal({
        title: meta.title,
        logic: `按${subjectLabel}聚合指标值后排序，取 ${
          key === 'structure' ? '前 8 名计算占比' : '前 10 名展示排行'
        }。`,
        api: 'GET /bi/data/subjects',
        rows: [...commonRows, ['指标', metricLabel(key === 'structure' ? effectivePieMetric : effectiveRankMetric)]],
        params: { ...baseParams, limit: 20, offset: 0 },
      });
      return;
    }
    if (key === 'anomaly') {
      setSourceModal({
        title: meta.title,
        logic: '逐日计算指标环比，环比绝对值超过阈值即记录为异常，并保留主体与指标字段。',
        api: 'GET /bi/data/anomalies',
        rows: [...commonRows, ['波动阈值', `${anomalyThreshold}%`]],
        params: { ...baseParams, threshold: anomalyThreshold },
      });
      return;
    }
    if (key === 'detail') {
      setSourceModal({
        title: meta.title,
        logic: '按日期范围与筛选条件查询原始记录，按日期倒序分页返回，字段名称保持上传表格列名。',
        api: 'GET /bi/data/records',
        rows: [...commonRows, ['当前页', `${detailPage} / 每页 ${detailPageSize} 条`]],
        params: { ...baseParams, limit: detailPageSize, offset: (detailPage - 1) * detailPageSize },
      });
      return;
    }
    setSourceModal({
      title: meta.title,
      logic: '字段来自当前数据集的分析结构定义；完整性 = 非空值占比，新鲜度 = 最新数据日期距今天数。',
      api: 'GET /bi/data/schema',
      rows: commonRows,
      params: {
        shopId: queryShopId,
        dashboardType,
        datasetId: selectedDatasetId || undefined,
        projectId: activeProjectId,
      },
    });
  };

  const panelHead = (key: PanelKey) => (
    <div className="bi-v2-panel-head">
      <div className="bi-v2-panel-copy">
        <h3>{PANEL_META[key].title}</h3>
        <span>{PANEL_META[key].hint}</span>
      </div>
      <div className="bi-v2-panel-actions">
        <Tooltip title="查看数据来源与统计口径">
          <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)}>
            数据来源
          </Button>
        </Tooltip>
      </div>
    </div>
  );

  const dataOperationAction = (
    <Dropdown
      menu={{
        items: [
          {
            key: 'datasets',
            icon: <DatabaseOutlined />,
            label: '数据集管理',
            onClick: () => setDatasetModalOpen(true),
          },
          {
            key: 'export',
            icon: <DownloadOutlined />,
            label: '导出明细数据',
            onClick: handleExportDetail,
          },
          {
            key: 'snapshot',
            icon: <AppstoreOutlined />,
            label: '导出看板快照',
            onClick: handleExportSnapshot,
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

  const renderPanel = (key: PanelKey) => {
    if (key === 'kpi') {
      return (
        <section className="bi-v2-panel bi-v2-panel--kpi" key={key}>
          {panelHead(key)}
          <div className="bi-v2-kpi-grid">
            {kpiConfigs.map((config) => {
              const field = resolveKpiMetricField(kpiData?.metrics ?? {}, config);
              const metric = kpiData?.metrics?.[field];
              const value = Number(metric?.sum ?? 0);
              return (
                <KpiCard
                  key={`${config.title}-${field}`}
                  title={config.title}
                  value={value}
                  changePercent={metric?.changePercent ?? null}
                  changeStatus={metric?.changeStatus ?? 'no_data'}
                  avg={metric?.avg}
                  count={metric?.count}
                  loading={loading && !kpiData}
                  color={config.color}
                  precision={Number.isInteger(value) ? 0 : 2}
                  subLabel="合计"
                  description={`当前指标字段：${field}`}
                />
              );
            })}
          </div>
        </section>
      );
    }

    if (key === 'trend') {
      return (
        <section className="bi-v2-panel bi-v2-panel--trend" key={key}>
          <div className="bi-v2-panel-head">
            <div className="bi-v2-panel-copy">
              <h3>{PANEL_META[key].title}</h3>
              <span>{metricLabel(effectiveTrendMetric)} · {periodLabel} · {dateLabel}</span>
            </div>
            <div className="bi-v2-panel-actions">
              <ServhubSelect
                value={trendMetric || effectiveTrendMetric}
                onChange={(value?: string) => setTrendMetric(value || primaryMetric)}
                options={trendMetricOptions}
                style={{ width: 150 }}
              />
              <ServhubSelect
                value={groupField}
                onChange={(value?: string) => setGroupField(value || '')}
                options={groupOptions}
                style={{ width: 140 }}
              />
              <Segmented
                size="small"
                options={PANEL_TYPE_OPTIONS}
                value={trendChartType}
                onChange={(value) => setTrendChartType(value as 'line' | 'area' | 'bar')}
              />
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-chart-body">
            {trendChartType === 'bar' ? (
              <BarChart
                plain
                categories={trendData?.categories || []}
                series={trendData?.series || []}
                loading={loading}
              />
            ) : (
              <LineChart
                plain
                categories={trendData?.categories || []}
                series={trendData?.series || []}
                area={trendChartType === 'area'}
                showArea={trendChartType === 'area'}
                loading={loading}
              />
            )}
          </div>
        </section>
      );
    }

    if (key === 'structure') {
      return (
        <section className="bi-v2-panel bi-v2-panel--structure" key={key}>
          <div className="bi-v2-panel-head">
            <div className="bi-v2-panel-copy">
              <h3>{PANEL_META[key].title}</h3>
              <span>按{subjectLabel}占比 · {metricLabel(effectivePieMetric)}</span>
            </div>
            <div className="bi-v2-panel-actions">
              <ServhubSelect
                value={pieMetric || effectivePieMetric}
                onChange={(value?: string) => setPieMetric(value || primaryMetric)}
                options={pieMetricOptions}
                style={{ width: 130 }}
              />
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-chart-body">
            <PieChart plain data={pieData} loading={loading} />
          </div>
        </section>
      );
    }

    if (key === 'rank') {
      return (
        <section className="bi-v2-panel bi-v2-panel--rank" key={key}>
          <div className="bi-v2-panel-head">
            <div className="bi-v2-panel-copy">
              <h3>{PANEL_META[key].title}</h3>
              <span>按{metricLabel(effectiveRankMetric)}降序 Top 10</span>
            </div>
            <div className="bi-v2-panel-actions">
              <ServhubSelect
                value={rankMetric || effectiveRankMetric}
                onChange={(value?: string) => setRankMetric(value || primaryMetric)}
                options={rankMetricOptions}
                style={{ width: 130 }}
              />
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-chart-body">
            <BarChart plain horizontal categories={rankData.categories} series={rankData.series} loading={loading} />
          </div>
        </section>
      );
    }

    if (key === 'anomaly') {
      return (
        <section className="bi-v2-panel bi-v2-panel--anomaly" key={key}>
          <div className="bi-v2-panel-head">
            <div className="bi-v2-panel-copy">
              <h3>{PANEL_META[key].title}</h3>
              <span>按日环比 · 阈值 {anomalyThreshold}% · {anomalyRows.length} 条</span>
            </div>
            <div className="bi-v2-panel-actions">
              <ServhubSelect
                value={String(anomalyThreshold)}
                onChange={(value?: string) => setAnomalyThreshold(Number(value) || 25)}
                options={ANOMALY_THRESHOLD_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))}
                style={{ width: 130 }}
              />
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-table-body">
            {anomalyRows.length === 0 ? (
              <Empty
                description={loading ? '正在检测异常波动' : `所选区间没有超过 ${anomalyThreshold}% 的波动`}
                style={{ padding: '24px 0' }}
              />
            ) : (
              <Table
                size="small"
                rowKey={(row: any, index) => `${row.date}-${row.subjectKey}-${row.field}-${index}`}
                dataSource={anomalyRows}
                pagination={false}
                scroll={{ y: 250 }}
                columns={[
                  { title: '日期', dataIndex: 'date', width: 110 },
                  { title: subjectLabel, dataIndex: 'subjectName', width: 140, render: (value: unknown) => value || '全部' },
                  {
                    title: '指标',
                    dataIndex: 'field',
                    render: (value: string) => <Tag color="blue">{value}</Tag>,
                  },
                  {
                    title: '当前值',
                    dataIndex: 'currentValue',
                    align: 'right',
                    render: (value: number) => formatTableValue(Number(value?.toFixed?.(2) ?? value)),
                  },
                  {
                    title: '上期值',
                    dataIndex: 'previousValue',
                    align: 'right',
                    render: (value: number) => formatTableValue(Number(value?.toFixed?.(2) ?? value)),
                  },
                  {
                    title: '变化',
                    dataIndex: 'changePercent',
                    align: 'right',
                    render: (value: number, row: any) => (
                      <span className={row.direction === 'up' ? 'bi-v2-delta bi-v2-delta--up' : 'bi-v2-delta bi-v2-delta--down'}>
                        {row.direction === 'up' ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
                        {Number(value ?? 0).toFixed(1)}%
                      </span>
                    ),
                  },
                ]}
              />
            )}
          </div>
        </section>
      );
    }

    if (key === 'detail') {
      return (
        <section className="bi-v2-panel bi-v2-panel--detail" key={key}>
          <div className="bi-v2-panel-head">
            <div className="bi-v2-panel-copy">
              <h3>{PANEL_META[key].title}</h3>
              <span>共 {detailTotal} 条 · {dateLabel}</span>
            </div>
            <div className="bi-v2-panel-actions">
              <Button type="text" size="small" icon={<DownloadOutlined />} onClick={handleExportDetail}>
                导出
              </Button>
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-table-body">
            <Table
              size="small"
              rowKey={(row: any, index) => `${row['原始ID'] ?? row['日期'] ?? ''}-${index}`}
              loading={loading && flattenedDetailRecords.length === 0}
              dataSource={flattenedDetailRecords}
              columns={detailColumns as any}
              scroll={{ x: 'max-content', y: 360 }}
              pagination={{
                current: detailPage,
                pageSize: detailPageSize,
                total: detailTotal,
                showSizeChanger: true,
                pageSizeOptions: [10, 20, 50, 100],
                showTotal: (total) => `共 ${total} 条`,
                onChange: (page, pageSize) => {
                  setDetailPage(pageSize !== detailPageSize ? 1 : page);
                  setDetailPageSize(pageSize);
                },
              }}
            />
          </div>
        </section>
      );
    }

    const quality = schema?.quality;
    return (
      <section className="bi-v2-panel bi-v2-panel--quality" key={key}>
        {panelHead(key)}
        <div className="bi-v2-quality">
          {!quality ? (
            <Empty description={loading ? '正在检查数据质量' : '暂无数据质量信息'} style={{ padding: '12px 0' }} />
          ) : (
            <>
              <div className="bi-v2-quality-stats">
                <div className="bi-v2-quality-stat">
                  <span>数据完整性</span>
                  <strong>{Number(quality.completeness ?? 0).toFixed(1)}%</strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>记录总数</span>
                  <strong>{Number(quality.totalRows ?? 0).toLocaleString()}</strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>字段数</span>
                  <strong>{quality.fieldCount ?? 0}</strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>重复行</span>
                  <strong>{quality.duplicateRows ?? 0}</strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>最新数据</span>
                  <strong>{quality.newestRecordAt || '-'}</strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>数据新鲜度</span>
                  <strong>{quality.freshnessDays == null ? '-' : `${quality.freshnessDays} 天`}</strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>告警数量</span>
                  <strong className={Number(quality.warningCount) > 0 ? 'bi-v2-quality-warn' : ''}>
                    {quality.warningCount ?? 0}
                  </strong>
                </div>
                <div className="bi-v2-quality-stat">
                  <span>数据集</span>
                  <strong>{metaInfo?.dataSourceInfo?.datasetCount ?? datasets.length}</strong>
                </div>
              </div>
              {Array.isArray(quality.warnings) && quality.warnings.length > 0 ? (
                <ul className="bi-v2-quality-warnings">
                  {quality.warnings.map((warning: string, index: number) => (
                    <li key={`${warning}-${index}`}>
                      <WarningOutlined /> {warning}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="bi-v2-quality-ok"><CheckCircleFilled /> 未发现字段完整性或新鲜度问题</span>
              )}
            </>
          )}
        </div>
      </section>
    );
  };

  if (!definitions) {
    return <div className="bi-v2-loading">正在加载看板配置…</div>;
  }

  if (dashboardOptions.length === 0) {
    return (
      <Alert
        type="warning"
        showIcon
        style={{ margin: 24 }}
        message="运营面板与客服面板均已停用"
        description="请到「数据配置 - 看板实体」中启用需要的看板后刷新页面。"
      />
    );
  }

  const visiblePanels = panels.filter((panel) => panel.visible);
  const scopedViews = customViews.filter((view) => view.dashboardType === dashboardType);

  const headerExtra = (
    <Space size={8} wrap>
      <Segmented
        size="small"
        options={dashboardOptions}
        value={dashboardType}
        onChange={handleDashboardChange}
      />
      <Dropdown
        menu={{
          items: [
            { type: 'group', label: '自定义视图（保存在当前浏览器）' },
            ...(scopedViews.length === 0
              ? [{ key: 'none', disabled: true, label: '还没有保存的视图，先调整面板和指标后点"保存当前"' }]
              : scopedViews.map((view) => ({
                  key: view.id,
                  label: (
                    <Space size={6}>
                      <span>{view.name}</span>
                      {activeViewId === view.id ? <Tag color="blue">当前</Tag> : null}
                      <Popconfirm
                        title="删除自定义视图"
                        description={`删除「${view.name}」后不可恢复，确定继续？`}
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={(e) => { e?.stopPropagation(); e?.preventDefault(); deleteSavedView(view.id); }}
                      >
                        <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={(e) => e.stopPropagation()} />
                      </Popconfirm>
                    </Space>
                  ),
                  onClick: () => applySavedView(view),
                }))),
            { type: 'divider' },
            { key: 'save', icon: <ExportOutlined />, label: '保存当前为视图', onClick: () => setCustomViewModalOpen(true) },
            { key: 'export-all', icon: <DownloadOutlined />, label: '导出所有视图', onClick: exportViews },
          ],
        }}
        placement="bottomRight"
      >
        <Button icon={<AppstoreOutlined />}>
          自定义视图 {scopedViews.length > 0 ? `(${scopedViews.length})` : ''} <DownOutlined className="bi-action-chevron" />
        </Button>
      </Dropdown>
      <Button icon={<SettingOutlined />} onClick={() => setViewDrawerOpen(true)}>
        视图设置
      </Button>
      <Tooltip title="返回经典 BI 中心（布局拖拽、模板下发等）">
        <Button
          type="text"
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate(`/bi/commerce?view=${dashboardType}`)}
        >
          经典版
        </Button>
      </Tooltip>
    </Space>
  );

  return (
    <div className="bi-dashboard-page bi-v2-page">
      <DashboardHeader
        dashboardType={dashboardType}
        dashboardName={definition?.name}
        extra={headerExtra}
      />

      <FilterBar
        periodType={periodType}
        onPeriodTypeChange={handlePeriodTypeChange}
        dateRange={dateRange}
        onDateRangeChange={(range) => { setDateRange(range); setDetailPage(1); }}
        projects={projectOptions}
        selectedProject={selectedProjectId}
        onProjectChange={handleProjectChange}
        shops={analysisShopOptions}
        selectedShop={selectedShopId}
        onShopChange={handleShopChange}
        agents={dashboardType === 'service' ? agentOptions : []}
        selectedAgent={selectedAgent}
        onAgentChange={(value) => { setSelectedAgent(value); setDetailPage(1); }}
        datasetOptions={datasets.map((dataset) => ({
          value: String(dataset.id),
          label: `${dataset.name || dataset.id} (${dataset.rowCount ?? 0} 条)`,
        }))}
        selectedDataset={selectedDatasetId}
        onDatasetChange={(value) => { setSelectedDatasetId(value || ''); setDetailPage(1); }}
        onUploadClick={() => setUploadModalOpen(true)}
        onRefresh={() => refresh(false)}
        autoRefreshSeconds={autoRefreshSeconds}
        onAutoRefreshChange={setAutoRefreshSeconds}
        lastUpdatedAt={lastUpdatedAt}
        loading={loading}
        filterFields={dimensionFilterFields}
        loadFilterOptions={loadFilterOptions}
        activeFilters={activeFilters}
        onFiltersChange={handleFiltersChange}
        extraActions={dataOperationAction}
      />

      {kpiData && Number(kpiData.totalRows ?? 0) === 0 ? (
        <div className="bi-v2-empty">
          <Empty description="当前范围还没有数据">
            <Space>
              <Button type="primary" onClick={() => setUploadModalOpen(true)}>上传数据</Button>
              <Button onClick={() => navigate('/bi/commerce')}>前往经典版</Button>
            </Space>
          </Empty>
        </div>
      ) : visiblePanels.length === 0 ? (
        <div className="bi-v2-empty">
          <Empty description="所有分析模块都已隐藏">
            <Button type="primary" onClick={() => setViewDrawerOpen(true)}>打开视图设置</Button>
          </Empty>
        </div>
      ) : (
        <div className="bi-v2-grid">
          {visiblePanels.map((panel) => renderPanel(panel.key))}
        </div>
      )}

      <footer className="bi-v2-footer">
        <span>指标口径与「BI 中心 - 数据配置」保持一致；切换经典版可继续使用布局拖拽与模板下发。</span>
        <span>{lastUpdatedAt ? `生成时间 ${dayjs(lastUpdatedAt).format('YYYY-MM-DD HH:mm:ss')}` : ''}</span>
      </footer>

      <Drawer
        title="视图设置"
        open={viewDrawerOpen}
        onClose={() => setViewDrawerOpen(false)}
        width={380}
        extra={(
          <Space size={4}>
            <Upload
              accept=".json"
              showUploadList={false}
              beforeUpload={importViewsFile}
            >
              <Button size="small" icon={<ImportOutlined />}>导入视图</Button>
            </Upload>
            <Button size="small" onClick={() => updatePanels(DEFAULT_PANELS)}>恢复默认</Button>
          </Space>
        )}
      >
        <p className="bi-v2-drawer-tip">调整模块显隐和上下顺序后，点「自定义视图 → 保存当前为视图」可持久化。</p>
        <div className="bi-v2-view-list">
          {panels.map((panel, index) => (
            <div className="bi-v2-view-item" key={panel.key}>
              <Checkbox
                checked={panel.visible}
                onChange={(event) => togglePanel(panel.key, event.target.checked)}
              >
                <span className="bi-v2-view-name">{PANEL_META[panel.key].title}</span>
              </Checkbox>
              <Space size={4}>
                <Button
                  size="small"
                  type="text"
                  icon={<ArrowUpOutlined />}
                  disabled={index === 0}
                  onClick={() => movePanel(panel.key, -1)}
                />
                <Button
                  size="small"
                  type="text"
                  icon={<ArrowDownOutlined />}
                  disabled={index === panels.length - 1}
                  onClick={() => movePanel(panel.key, 1)}
                />
              </Space>
            </div>
          ))}
        </div>
      </Drawer>

      <UploadModal
        open={uploadModalOpen}
        onCancel={() => setUploadModalOpen(false)}
        onSuccess={handleUploadSuccess}
        projects={projectOptions.filter((option) => option.value !== '')}
        defaultProjectId={selectedProjectId}
        dashboardOptions={[
          { value: 'operation', label: '运营看板' },
          { value: 'service', label: '客服看板' },
        ]}
      />

      <Modal
        title="保存当前为自定义视图"
        open={customViewModalOpen}
        onCancel={() => setCustomViewModalOpen(false)}
        onOk={saveCurrentAsView}
        okText="保存"
        cancelText="取消"
        width={460}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ marginBottom: 6, fontSize: 12, color: 'rgba(0,0,0,0.65)' }}>视图名称</div>
            <Input
              placeholder="例如：运营看板·双十一、客服看板·日常监控"
              value={customViewName}
              onChange={(event) => setCustomViewName(event.target.value)}
              onPressEnter={saveCurrentAsView}
              autoFocus
            />
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.55)', lineHeight: 1.7 }}>
            视图会记录当前面板的顺序与显隐、趋势指标/分组/图表类型、结构与排行的指标、异常波动阈值等配置；数据范围（项目、店铺、日期、数据集）不会保存在视图里，每次打开仍需手动选择。
          </div>
          {scopedViews.length > 0 ? (
            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.55)' }}>
              当前看板类型下已有 {scopedViews.length} 个视图，<a onClick={exportViews}>点击导出为 JSON</a> 可跨浏览器迁移。
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        title="数据集管理"
        open={datasetModalOpen}
        onCancel={() => setDatasetModalOpen(false)}
        footer={(
          <Space>
            <Button onClick={() => setDatasetModalOpen(false)}>关闭</Button>
            <Button type="primary" onClick={() => { setDatasetModalOpen(false); setUploadModalOpen(true); }}>
              上传数据
            </Button>
          </Space>
        )}
        width={760}
      >
        <Table
          size="small"
          rowKey={(row: any) => String(row.id)}
          dataSource={datasets}
          pagination={false}
          scroll={{ y: 320 }}
          columns={[
            { title: '数据集', dataIndex: 'name', render: (value: string, row: any) => value || row.id },
            { title: '记录数', dataIndex: 'rowCount', align: 'right', width: 100 },
            { title: '字段数', dataIndex: 'fieldCount', align: 'right', width: 90 },
            {
              title: '上传时间',
              dataIndex: 'createdAt',
              width: 160,
              render: (value: string) => (value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '-'),
            },
            {
              title: '操作',
              width: 90,
              render: (_: unknown, row: any) => (
                <Popconfirm
                  title="删除数据集"
                  description="删除后该数据集的数据不可恢复，确定继续？"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => handleDeleteDataset(String(row.id))}
                >
                  <Button size="small" type="link" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        title={sourceModal ? `${sourceModal.title} · 数据来源` : '数据来源'}
        open={!!sourceModal}
        onCancel={() => setSourceModal(null)}
        footer={<Button onClick={() => setSourceModal(null)}>关闭</Button>}
        width={720}
      >
        {sourceModal && (
          <div className="bi-v2-source">
            <div className="bi-v2-source-rows">
              {sourceModal.rows.map(([label, value]) => (
                <div className="bi-v2-source-row" key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <div className="bi-v2-source-block">
              <h4>计算逻辑</h4>
              <p>{sourceModal.logic}</p>
            </div>
            <div className="bi-v2-source-block">
              <h4>取数接口</h4>
              <code>{sourceModal.api}</code>
              <pre>{JSON.stringify(sourceModal.params, null, 2)}</pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
