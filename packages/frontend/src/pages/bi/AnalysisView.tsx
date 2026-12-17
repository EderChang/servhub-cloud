import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  ColorPicker,
  Drawer,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Popover,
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
  ArrowUpOutlined,
  CheckCircleFilled,
  DeleteOutlined,
  DownloadOutlined,
  DownOutlined,
  ExportOutlined,
  FundOutlined,
  ImportOutlined,
  InfoCircleOutlined,
  MoreOutlined,
  PlusOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import KpiCard from './components/KpiCard';
import LineChart from './components/LineChart';
import BarChart from './components/BarChart';
import PieChart from './components/PieChart';
import ColumnSettingsEditor from './components/ColumnSettingsEditor';
import ServhubSelect from '../../components/ServhubSelect';
import type { FilterCondition, FilterField } from './components/FieldFilter';
import {
  calculateKpiChange,
  getPrimaryMetric,
  pickMetricKey,
  readSubjectMetric,
  resolveKpiConfigs,
  subjectLabelOf,
} from './kpiConfig';
import { flattenDetailRecord, formatTableValue, isNumericTableValue, pickDetailFieldKeys, resolvePercentMode } from './tableFormat';
import type { MetricFormatHint } from './chartFormat';
import {
  compareCellValues,
  normalizeColumnSettings,
  type ColumnSetting,
  type ColumnSortOrder,
} from './columnSettings';
import { KPI_VALUE_FORMAT_OPTIONS, formatKpiValue, formatKpiValueText, type KpiValueFormatConfig } from './valueFormat';
import {
  readAnalysisState,
  resolveAnalysisKpis,
  writeAnalysisState,
  emitAnalysisKpiFieldsChanged,
  type AnalysisKpiItem,
} from './analysisState';
import { exportDashboardSnapshot } from './snapshotExport';
import { biApi } from '../../api';
import { biCacheKey, requestWithCache } from './requestCache';
import './analysis-view.css';

import { tenantKey } from '../../utils/tenantStorage';

const viewsStorageKey = () => tenantKey('bi:analysis:views');
const ACTIVE_VIEW_KEY = 'bi:analysis:active-view';

type PanelKey = 'kpi' | 'trend' | 'structure' | 'rank' | 'anomaly' | 'detail';

interface PanelSetting {
  key: PanelKey;
  visible: boolean;
}

interface SavedView {
  id: string;
  name: string;
  dashboardType: string;
  panels: PanelSetting[];
  trendMetric: string;
  trendChartType: 'line' | 'area' | 'bar';
  groupField: string;
  pieMetric: string;
  rankMetric: string;
  anomalyThreshold: number;
  /** KPI 卡片配置（可选：老视图没有这个字段，按默认指标渲染） */
  kpis?: AnalysisKpiItem[];
  /** 明细表列配置 */
  detailColumns?: ColumnSetting[];
  detailSortKey?: string;
  detailSortOrder?: ColumnSortOrder | null;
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

/**
 * 恢复本地保存的面板配置：只认当前版本存在的 key，
 * 旧配置缺面板时补默认，避免升级后整块内容消失。
 */
function restorePanels(saved?: Array<{ key: string; visible: boolean }>): PanelSetting[] | null {
  if (!Array.isArray(saved) || saved.length === 0) return null;
  const known = new Set(DEFAULT_PANELS.map((panel) => panel.key as string));
  const list: PanelSetting[] = [];
  for (const item of saved) {
    if (!item || !known.has(String(item.key))) continue;
    list.push({ key: item.key as PanelKey, visible: Boolean(item.visible) });
  }
  if (list.length === 0) return null;
  for (const panel of DEFAULT_PANELS) {
    if (!list.some((item) => item.key === panel.key)) list.push(panel);
  }
  return list;
}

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

function readViews(): SavedView[] {
  try {
    const raw = window.localStorage.getItem(viewsStorageKey());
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
    window.localStorage.setItem(viewsStorageKey(), JSON.stringify(views));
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

export interface AnalysisViewProps {
  dashboardType: string;
  definition?: any;
  loading: boolean;
  lastUpdatedAt: number | null;
  kpiData: any;
  trendData: any;
  subjectList: any[];
  anomalyData: any;
  metaInfo: any;
  detailRecords: any[];
  detailTotal: number;
  detailPage: number;
  detailPageSize: number;
  availableFields: FilterField[];
  /** 趋势查询的公共参数（店铺/看板/周期/日期/筛选/数据集/项目），用于按所选指标重新取数 */
  trendBaseParams?: Record<string, unknown>;
  periodLabel: string;
  activeFilters: FilterCondition[];
  selectedShopId: string;
  selectedProjectId: string;
  selectedDatasetId: string;
  onDetailPageChange: (page: number, pageSize: number) => void;
}

export default function AnalysisView(props: AnalysisViewProps) {
  const {
    dashboardType,
    definition,
    loading,
    lastUpdatedAt,
    kpiData,
    trendData,
    subjectList,
    anomalyData,
    availableFields,
    periodLabel,
    activeFilters,
    selectedShopId,
    selectedProjectId,
    selectedDatasetId,
    detailRecords,
    detailTotal,
    detailPage,
    detailPageSize,
    trendBaseParams,
    onDetailPageChange,
  } = props;

  const [panels, setPanels] = useState<PanelSetting[]>(DEFAULT_PANELS);
  const [viewDrawerOpen, setViewDrawerOpen] = useState(false);
  const [customViewModalOpen, setCustomViewModalOpen] = useState(false);
  const [customViewName, setCustomViewName] = useState('');
  const [customViews, setCustomViews] = useState<SavedView[]>([]);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  const [trendMetric, setTrendMetric] = useState('');
  const [trendChartType, setTrendChartType] = useState<'line' | 'area' | 'bar'>('line');
  const [groupField, setGroupField] = useState('');
  const [pieMetric, setPieMetric] = useState('');
  const [rankMetric, setRankMetric] = useState('');
  const [anomalyThreshold, setAnomalyThreshold] = useState(25);

  // 明细表格用户手动拖拽的列宽
  const [detailColWidths, setDetailColWidths] = useState<Record<string, number>>({});

  // ── 可自定义项：KPI 卡片 + 明细表列（自动保存在本地） ──
  const [kpiItems, setKpiItems] = useState<AnalysisKpiItem[]>([]);
  const [kpiEditorOpen, setKpiEditorOpen] = useState(false);
  const [kpiDraft, setKpiDraft] = useState<AnalysisKpiItem[]>([]);
  const [detailColumnSettings, setDetailColumnSettings] = useState<ColumnSetting[] | undefined>(undefined);
  const [detailSort, setDetailSort] = useState<{ key?: string; order?: ColumnSortOrder | null }>({});
  // 上一次写入本地存储的配置快照，用来区分「用户改动」与「初始化恢复」
  const savedSnapshotRef = useRef('');

  const [sourceModal, setSourceModal] = useState<{
    title: string;
    logic: string;
    api: string;
    rows: Array<[string, string]>;
    params: Record<string, unknown>;
  } | null>(null);

  // 切换看板类型时从 localStorage 读已保存视图并应用到显隐面板与全局配置
  useEffect(() => {
    setPanels(DEFAULT_PANELS);
    setTrendChartType('line');
    setAnomalyThreshold(25);
    setTrendMetric('');
    setPieMetric('');
    setRankMetric('');
    setGroupField('');
    const allViews = readViews();
    setCustomViews(allViews);
    const scoped = allViews.filter((view) => view.dashboardType === dashboardType);
    const activeId = readActiveViewId(dashboardType) ?? scoped[0]?.id ?? null;
    setActiveViewId(activeId);
    if (scoped.length > 0 && activeId) {
      const active = scoped.find((v) => v.id === activeId);
      if (active) {
        setPanels(active.panels);
        setTrendChartType(active.trendChartType);
        setAnomalyThreshold(active.anomalyThreshold);
      }
    }
    // 自动保存的个性化配置（KPI 卡片 / 明细列）优先于视图里的快照
    const savedState = readAnalysisState(dashboardType);
    setKpiItems(savedState.kpis ?? []);
    setDetailColumnSettings(savedState.detailColumns);
    setDetailSort({
      key: savedState.detailSortKey,
      order: savedState.detailSortOrder ?? null,
    });

    // 图表配置也自动恢复（面板显隐、趋势指标/图形/分组、结构/排行指标、异常阈值），
    // 否则用户调完图表，一刷新就被这里的初始化重置回默认值。
    const restoredPanels = restorePanels(savedState.panels);
    if (restoredPanels) setPanels(restoredPanels);
    if (savedState.trendChartType) setTrendChartType(savedState.trendChartType);
    if (typeof savedState.anomalyThreshold === 'number') {
      setAnomalyThreshold(savedState.anomalyThreshold);
    }
    if (typeof savedState.trendMetric === 'string') setTrendMetric(savedState.trendMetric);
    if (typeof savedState.groupField === 'string') setGroupField(savedState.groupField);
    if (typeof savedState.pieMetric === 'string') setPieMetric(savedState.pieMetric);
    if (typeof savedState.rankMetric === 'string') setRankMetric(savedState.rankMetric);
    // 让下一轮渲染把恢复后的状态当成「当前快照」，避免立刻回写
    savedSnapshotRef.current = '';
  }, [dashboardType]);

  // 图表配置改动后自动落盘：刷新 / 重进页面保持上次的分析视图
  useEffect(() => {
    const snapshot = JSON.stringify({
      panels,
      trendMetric,
      trendChartType,
      groupField,
      pieMetric,
      rankMetric,
      anomalyThreshold,
    });
    if (savedSnapshotRef.current === snapshot) return;
    const firstRun = !savedSnapshotRef.current;
    savedSnapshotRef.current = snapshot;
    // 首帧只记录不写入：此时初始化 effect 可能还没把本地配置恢复回来
    if (firstRun) return;
    writeAnalysisState(dashboardType, {
      panels: panels.map((panel) => ({ key: panel.key, visible: panel.visible })),
      trendMetric,
      trendChartType,
      groupField,
      pieMetric,
      rankMetric,
      anomalyThreshold,
    });
  }, [dashboardType, panels, trendMetric, trendChartType, groupField, pieMetric, rankMetric, anomalyThreshold]);

  // 指标一律以当前数据集的真实数值字段为准，预设电商指标只用于继承标题/颜色
  const kpiConfigs = useMemo(
    () => resolveKpiConfigs(dashboardType, definition, availableFields),
    [dashboardType, definition, availableFields],
  );
  const primaryMetric = kpiConfigs[0]?.field || getPrimaryMetric(dashboardType, definition);
  const subjectLabel = subjectLabelOf(dashboardType);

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

  const metricFieldSet = useMemo(
    () => new Set(metricOptions.map((option) => option.value.toLowerCase())),
    [metricOptions],
  );

  const groupOptions = useMemo(() => ([
    { value: '', label: '不分组' },
    ...availableFields
      .filter((field) => field.role !== 'metric' && field.type !== 'date' && field.value !== 'recordDate')
      .map((field) => ({ value: field.value, label: field.label })),
  ]), [availableFields]);

  // 面板指标也要闭环保留：保存过的字段可能已不存在（换数据源/换字段），此时回落到真实指标
  const hasMetric = useCallback((field: string) => (
    !field || metricFieldSet.has(field.toLowerCase())
  ), [metricFieldSet]);
  const effectiveTrendMetric = hasMetric(trendMetric) && trendMetric ? trendMetric : primaryMetric;
  const effectivePieMetric = pickMetricKey(subjectList, hasMetric(pieMetric) && pieMetric ? pieMetric : primaryMetric);
  const effectiveRankMetric = pickMetricKey(subjectList, hasMetric(rankMetric) && rankMetric ? rankMetric : primaryMetric);

  const metricLabel = useCallback((field: string) => (
    metricOptions.find((option) => option.value === field)?.label || field
  ), [metricOptions]);

  const withMetricFallback = useCallback((field: string) => (
    metricOptions.some((option) => option.value === field)
      ? metricOptions
      : [{ value: field, label: `默认指标（${field}）` }, ...metricOptions]
  ), [metricOptions]);

  const trendMetricOptions = withMetricFallback(effectiveTrendMetric);

  // ── 趋势图数据：跟随「趋势指标」下拉重新取数 ──
  // 父级只按默认主指标取了一次趋势；切换指标后必须按新指标重查，
  // 否则图上画的是别的字段（例如把 0~1 的「三分钟响应率」当成「接待人数」）。
  const [metricTrendData, setMetricTrendData] = useState<any>(null);
  const [metricTrendLoading, setMetricTrendLoading] = useState(false);

  useEffect(() => {
    if (!trendBaseParams || !effectiveTrendMetric) return undefined;
    // groupField 必须一起带上：后端按该字段把趋势拆成多条系列，
    // 只改下拉不重查的话图上永远是「总计」那一条，看起来就是「分组后不更新」。
    const params = {
      ...trendBaseParams,
      metricField: effectiveTrendMetric,
      ...(groupField ? { groupField } : {}),
    };
    let cancelled = false;
    setMetricTrendLoading(true);
    requestWithCache(
      biCacheKey('trend', params),
      () => biApi.getTrend(params),
    )
      .then((res) => {
        if (!cancelled) setMetricTrendData(res);
      })
      .catch(() => {
        if (!cancelled) setMetricTrendData(null);
      })
      .finally(() => {
        if (!cancelled) setMetricTrendLoading(false);
      });
    return () => { cancelled = true; };
  }, [trendBaseParams, effectiveTrendMetric, groupField]);

  // 只有指标一致时才用新结果，避免切换瞬间把上一个指标的曲线画在新刻度上
  const trendSource = metricTrendData?.metricField === effectiveTrendMetric
    ? metricTrendData
    : (trendData?.metricField === effectiveTrendMetric ? trendData : null);

  // ── 主体聚合：按结构分布 / 主体排行当前选中的指标取数 ──
  // 父级只按默认口径取过一次主体列表；这里显式带上当前指标重新聚合，
  // 保证切换指标后两张图都有值（字段没被采样推断到时后端也能算）。
  const [metricSubjectList, setMetricSubjectList] = useState<any[] | null>(null);
  useEffect(() => {
    if (!trendBaseParams) return undefined;
    const metricFields = [effectivePieMetric, effectiveRankMetric].filter(Boolean);
    if (metricFields.length === 0) return undefined;
    const params = {
      ...trendBaseParams,
      limit: 50,
      offset: 0,
      sortBy: effectiveRankMetric,
      sortOrder: 'desc',
      metricFields,
    };
    let cancelled = false;
    requestWithCache(
      biCacheKey('subjectList', params),
      () => biApi.getSubjectList(params),
    )
      .then((res: any) => {
        if (!cancelled) setMetricSubjectList(Array.isArray(res?.items) ? res.items : null);
      })
      .catch(() => {
        if (!cancelled) setMetricSubjectList(null);
      });
    return () => { cancelled = true; };
  }, [trendBaseParams, effectivePieMetric, effectiveRankMetric]);

  // 新结果没回来之前先用父级那份，避免图表闪空
  const subjectRows = metricSubjectList && metricSubjectList.length > 0
    ? metricSubjectList
    : subjectList;
  const pieMetricOptions = withMetricFallback(effectivePieMetric);
  const rankMetricOptions = withMetricFallback(effectiveRankMetric);

  // ── KPI 卡片：指标 / 顺序 / 标题 / 显示格式均可自定义，改完自动保存在本地 ──
  const effectiveKpis = useMemo(
    () => resolveAnalysisKpis(
      dashboardType,
      definition,
      kpiItems.length > 0 ? kpiItems : null,
      availableFields,
    ),
    [dashboardType, definition, kpiItems, availableFields],
  );

  const applyKpis = useCallback((next: AnalysisKpiItem[]) => {
    setKpiItems(next);
    writeAnalysisState(dashboardType, { kpis: next });
    // 换了指标字段后，画布视图的 KPI 请求也要把新字段带上，否则接口不会返回这些指标
    emitAnalysisKpiFieldsChanged();
  }, [dashboardType]);

  const openKpiEditor = useCallback(() => {
    setKpiDraft(effectiveKpis.map((item) => ({
      field: item.field,
      title: item.title,
      format: item.format ?? 'auto',
      decimals: item.decimals ?? null,
      color: item.color,
    })));
    setKpiEditorOpen(true);
  }, [effectiveKpis]);

  const applyDetailColumns = useCallback((next: ColumnSetting[]) => {
    setDetailColumnSettings(next);
    writeAnalysisState(dashboardType, { detailColumns: next });
  }, [dashboardType]);

  const applyDetailSort = useCallback((key?: string, order?: ColumnSortOrder | null) => {
    const nextOrder = order ?? null;
    setDetailSort({ key, order: nextOrder });
    writeAnalysisState(dashboardType, { detailSortKey: key, detailSortOrder: nextOrder });
  }, [dashboardType]);

  // ── KPI 设置弹窗的草稿操作 ──
  const updateKpiDraft = (index: number, patch: Partial<AnalysisKpiItem>) => {
    setKpiDraft((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  /**
   * 切换指标字段时，标题如果还是旧字段名（用户没手动改过），跟着换成新字段名，
   * 否则会出现「字段是 好评率，标题还写着 总成交金额」的错位。
   */
  const changeKpiDraftField = (index: number, nextField: string) => {
    setKpiDraft((current) => current.map((item, i) => {
      if (i !== index) return item;
      const oldLabel = metricOptions.find((option) => option.value === item.field)?.label || item.field;
      const nextLabel = metricOptions.find((option) => option.value === nextField)?.label || nextField;
      const titleUntouched = !item.title || item.title.trim() === oldLabel;
      return { ...item, field: nextField, title: titleUntouched ? nextLabel : item.title };
    }));
  };

  const moveKpiDraft = (index: number, direction: -1 | 1) => {
    setKpiDraft((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const addKpiDraft = () => {
    const used = new Set(kpiDraft.map((item) => item.field));
    const candidate = metricOptions.find((option) => !used.has(option.value)) || metricOptions[0];
    setKpiDraft((current) => [
      ...current,
      { field: candidate?.value || '', title: candidate?.label, format: 'auto', decimals: null },
    ]);
  };

  const pieData = useMemo(() => {
    const rows = [...subjectRows]
      .map((subject) => ({
        name: subject.subjectName || subject.subjectKey || '未命名',
        value: readSubjectMetric(subject.metrics, effectivePieMetric),
      }))
      .filter((item) => Number.isFinite(item.value) && item.value > 0)
      .sort((a, b) => b.value - a.value);
    const top = rows.slice(0, 8);
    // 前 8 名之外的主体合并成「其他」，否则环图占比之和与中心的合计对不上
    const rest = rows.slice(8);
    const othersTotal = rest.reduce((sum, item) => sum + item.value, 0);
    return othersTotal > 0
      ? [...top, { name: `其他 ${rest.length} 个${subjectLabel}`, value: othersTotal }]
      : top;
  }, [subjectRows, effectivePieMetric, subjectLabel]);

  /** 把某个指标在主体列表里的全部取值取出来，用于判断百分比口径 */
  const subjectMetricValues = useCallback((metricKey: string) => (
    (subjectRows ?? [])
      .map((subject) => readSubjectMetric(subject.metrics, metricKey))
      .filter((value) => Number.isFinite(value))
  ), [subjectRows]);

  const metricHintOf = useCallback((field: string, values: number[]): MetricFormatHint => {
    const meta = availableFields.find((item) => item.value === field);
    return {
      label: meta?.label ?? metricLabel(field),
      fieldType: meta?.fieldType,
      numericStats: meta?.numericStats ?? null,
      values,
    };
  }, [availableFields, metricLabel]);

  // 不分组时后端把系列命名为「总计」，图例看不出是哪个指标，这里换成指标名
  const trendChartSeries = useMemo(
    () => (trendSource?.series ?? []).map((item: any) => (
      item?.name === '总计' ? { ...item, name: metricLabel(effectiveTrendMetric) } : item
    )),
    [trendSource, effectiveTrendMetric, metricLabel],
  );

  // 趋势 / 结构 / 排行三张图各自按当前指标字段格式化坐标轴与提示框
  const trendMetricHint = useMemo<MetricFormatHint>(() => {
    const values: number[] = [];
    for (const item of trendSource?.series ?? []) {
      for (const value of item?.data ?? []) {
        if (Number.isFinite(Number(value))) values.push(Number(value));
      }
    }
    return metricHintOf(effectiveTrendMetric, values);
  }, [trendSource, effectiveTrendMetric, metricHintOf]);

  const pieMetricHint = useMemo<MetricFormatHint>(
    () => metricHintOf(effectivePieMetric, subjectMetricValues(effectivePieMetric)),
    [metricHintOf, effectivePieMetric, subjectMetricValues],
  );

  const rankMetricHint = useMemo<MetricFormatHint>(
    () => metricHintOf(effectiveRankMetric, subjectMetricValues(effectiveRankMetric)),
    [metricHintOf, effectiveRankMetric, subjectMetricValues],
  );

  const rankData = useMemo(() => {
    const rows = subjectRows
      .map((subject) => ({
        name: subject.subjectName || subject.subjectKey || '未命名',
        value: readSubjectMetric(subject.metrics, effectiveRankMetric),
      }))
      .filter((item) => Number.isFinite(item.value))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
    return {
      categories: rows.map((row) => row.name),
      series: [{ name: metricLabel(effectiveRankMetric), data: rows.map((row) => row.value) }],
    };
  }, [subjectRows, effectiveRankMetric, metricLabel]);

  const anomalyRows = useMemo(() => (anomalyData?.anomalies || []).slice(0, 50), [anomalyData]);

  // 明细表的全部候选列：基础列（日期/主体/分组）+ 数据字段
  const detailBaseKeys = useMemo(() => ['日期', '主体名称', '主体ID', '分组'], []);

  const detailAllKeys = useMemo(() => {
    const flattened = detailRecords.map(flattenDetailRecord);
    if (flattened.length === 0) return [] as string[];
    const fieldKeys = pickDetailFieldKeys(flattened, { baseKeys: detailBaseKeys });
    return [
      ...detailBaseKeys.filter((key) => flattened.some((row) => key in row)),
      ...fieldKeys,
    ];
  }, [detailRecords, detailBaseKeys]);

  const detailColumnState = useMemo(
    () => normalizeColumnSettings(detailAllKeys, detailColumnSettings),
    [detailAllKeys, detailColumnSettings],
  );

  const detailColumnLabel = useCallback((key: string) => {
    if (key === '主体名称') return `${subjectLabel}名称`;
    if (key === '主体ID') return `${subjectLabel}ID`;
    return key;
  }, [subjectLabel]);

  // 明细表里的百分比列：和画布表格同一套口径，1 显示成 100% 而不是 1
  const detailPercentModes = useMemo(() => {
    const modes = new Map<string, 'ratio' | 'raw'>();
    const flattened = detailRecords.map(flattenDetailRecord);
    for (const key of detailAllKeys) {
      const field = availableFields.find((item) => item.value === key);
      const mode = resolvePercentMode({
        values: flattened.map((row) => row[key]),
        fieldType: field?.fieldType,
        label: field?.label ?? key,
        numericStats: field?.numericStats,
      });
      if (mode) modes.set(key, mode);
    }
    return modes;
  }, [detailAllKeys, detailRecords, availableFields]);

  const detailColumns = useMemo(() => {
    if (detailAllKeys.length === 0) return [];
    const flattened = detailRecords.map(flattenDetailRecord);
    return detailColumnState
      .filter((item) => item.visible && detailAllKeys.includes(item.key))
      .map(({ key }) => {
        const sample = flattened.find((record) => record[key] != null)?.[key];
        const numeric = isNumericTableValue(sample) || typeof sample === 'number';
        return {
          title: detailColumnLabel(key),
          dataIndex: key,
          key,
          width: detailColWidths[key] ?? (numeric ? 120 : 160),
          align: 'center' as const,
          sorter: (left: any, right: any) => compareCellValues(left?.[key], right?.[key]),
          sortOrder: detailSort.key === key ? (detailSort.order ?? null) : undefined,
          render: (value: unknown) => formatTableValue(value, { percent: detailPercentModes.get(key) }),
        };
      });
  }, [detailAllKeys, detailColumnState, detailRecords, detailColWidths, detailColumnLabel, detailSort, detailPercentModes]);

  const flattenedDetailRecords = useMemo(
    () => detailRecords.map((record) => flattenDetailRecord(record)),
    [detailRecords],
  );

  const dateLabel = kpiData?.dateRange
    ? `${kpiData.dateRange.startDate} ~ ${kpiData.dateRange.endDate}`
    : '';

  // ── 面板顺序 / 显隐调整 ──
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

  // ── 自定义视图 ──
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
    kpis: effectiveKpis.map((item) => ({
      field: item.field,
      title: item.title,
      format: item.format,
      decimals: item.decimals ?? null,
      color: item.color,
    })),
    detailColumns: detailColumnState,
    detailSortKey: detailSort.key,
    detailSortOrder: detailSort.order ?? null,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
  }), [dashboardType, panels, trendMetric, trendChartType, groupField, pieMetric, rankMetric, anomalyThreshold, effectiveKpis, detailColumnState, detailSort]);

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
    if (view.kpis?.length) applyKpis(view.kpis);
    if (view.detailColumns?.length) applyDetailColumns(view.detailColumns);
    if (view.detailSortKey) applyDetailSort(view.detailSortKey, view.detailSortOrder ?? null);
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
    a.download = `bi-analysis-views_${dashboardType}_${dayjs().format('YYYYMMDD')}.json`;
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

  const handleExportSnapshot = () => {
    try {
      exportDashboardSnapshot(
        document.querySelector('.bi-analysis-page') as HTMLElement | null,
        definition?.name ? `${definition.name}数据看板` : 'BI 数据看板',
        `${dashboardType}_analysis_snapshot`,
      );
      message.success('看板快照已导出');
    } catch (error) {
      console.error('导出看板快照失败', error);
      message.error('导出快照失败');
    }
  };

  // ── 数据来源 ──
  const openSource = (key: PanelKey) => {
    const meta = PANEL_META[key];
    const commonRows: Array<[string, string]> = [
      ['看板', definition?.name || dashboardType],
      ['项目', selectedProjectId || '全部项目'],
      ['数据店铺', selectedShopId === '__all__' ? '全部店铺' : selectedShopId],
      ['数据集', selectedDatasetId || '全部数据集汇总'],
      ['统计粒度', periodLabel],
      ['筛选条件', activeFilters.length > 0 ? `${activeFilters.length} 个字段条件` : '无'],
      ['更新时间', lastUpdatedAt ? dayjs(lastUpdatedAt).format('YYYY-MM-DD HH:mm:ss') : '未加载'],
    ];
    const baseParams = {
      dashboardType,
      datasetId: selectedDatasetId || undefined,
      projectId: selectedProjectId || undefined,
      filters: activeFilters.length > 0 ? activeFilters : undefined,
    };

    if (key === 'kpi') {
      setSourceModal({
        title: meta.title,
        logic: '指标值 = 选中指标在统计区间内的聚合，比率类字段（率 / 时长 / 均价）取均值，其余求和；环比 = 与上一个等长区间的同口径对比。',
        api: 'GET /bi/data/kpi',
        rows: commonRows,
        params: {
          ...baseParams,
          metricFields: Array.from(new Set([
            ...effectiveKpis.map((item) => item.field),
            ...kpiConfigs.map((config) => config.field),
          ])),
        },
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
        logic: '按日期范围与筛选条件查询原始记录，按日期倒序分页返回。',
        api: 'GET /bi/data/records',
        rows: [...commonRows, ['当前页', `${detailPage} / 每页 ${detailPageSize} 条`]],
        params: { ...baseParams, limit: detailPageSize, offset: (detailPage - 1) * detailPageSize },
      });
      return;
    }
    setSourceModal({
      title: meta.title,
      logic: '字段来自当前数据集的分析结构定义。',
      api: 'GET /bi/data/schema',
      rows: commonRows,
      params: {
        dashboardType,
        datasetId: selectedDatasetId || undefined,
        projectId: selectedProjectId || undefined,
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

  const renderPanel = (key: PanelKey) => {
    if (key === 'kpi') {
      return (
        <section className="bi-v2-panel bi-v2-panel--kpi" key={key}>
          <div className="bi-v2-panel-head">
            <div className="bi-v2-panel-copy">
              <h3>{PANEL_META[key].title}</h3>
              <span>共 {effectiveKpis.length} 个指标 · 指标与显示格式可自定义</span>
            </div>
            <div className="bi-v2-panel-actions">
              <Button size="small" type="text" icon={<SettingOutlined />} onClick={openKpiEditor}>
                指标设置
              </Button>
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-kpi-grid">
            {effectiveKpis.map((config) => {
              const field = config.field;
              const fieldMeta = availableFields.find((item) => item.value === field);
              const metric = kpiData?.metrics?.[field];
              // 比率类字段（推荐口径是 avg）不能求和，否则 91 条记录各 100% 会算出 9100%
              const useAvg = fieldMeta?.recommendedAggregation === 'avg';
              const value = Number((useAvg ? metric?.avg : metric?.sum) ?? 0);
              const percentMode = resolvePercentMode({
                fieldType: fieldMeta?.fieldType,
                label: fieldMeta?.label ?? field,
                numericStats: fieldMeta?.numericStats,
                values: [],
              });
              const explicitFormat = config.format && config.format !== 'auto' ? config.format : undefined;
              const formatConfig: KpiValueFormatConfig = {
                valueFormat: explicitFormat ?? (percentMode
                  ? (percentMode === 'ratio' ? 'percent' : 'percentRaw')
                  : 'auto'),
                valueDecimals: config.decimals,
              };
              const display = formatKpiValue(
                value,
                formatConfig,
                useAvg || percentMode ? 2 : (Number.isInteger(value) ? 0 : 2),
              );
              // 均值口径的环比要按均值算，用后端按 sum 算出来的环比会失真
              const comparison = useAvg
                ? calculateKpiChange(value, metric?.prevAvg)
                : {
                    changePercent: metric?.changePercent ?? null,
                    changeStatus: metric?.changeStatus ?? 'no_data',
                  };
              const avgText = typeof metric?.avg === 'number'
                ? formatKpiValueText(metric.avg, formatConfig, 2)
                : undefined;
              return (
                <KpiCard
                  key={`${config.title}-${field}`}
                  title={config.title}
                  value={display.value}
                  changePercent={comparison.changePercent}
                  changeStatus={comparison.changeStatus}
                  avg={avgText}
                  count={metric?.count}
                  loading={loading && !kpiData}
                  color={config.color}
                  precision={display.precision}
                  valuePrefix={display.prefix}
                  valueSuffix={display.suffix}
                  subLabel={useAvg ? '均值' : '合计'}
                  description={`当前指标字段：${field}`}
                />
              );
            })}
            {effectiveKpis.length === 0 && (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="还没有配置 KPI 指标"
                style={{ gridColumn: '1 / -1', margin: '12px 0' }}
              >
                <Button size="small" type="primary" onClick={openKpiEditor}>添加指标</Button>
              </Empty>
            )}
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
                value={effectiveTrendMetric}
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
                categories={trendSource?.categories || []}
                series={trendChartSeries}
                metric={trendMetricHint}
                loading={loading || metricTrendLoading}
              />
            ) : (
              <LineChart
                plain
                categories={trendSource?.categories || []}
                series={trendChartSeries}
                area={trendChartType === 'area'}
                showArea={trendChartType === 'area'}
                metric={trendMetricHint}
                loading={loading || metricTrendLoading}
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
                value={effectivePieMetric}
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
            <PieChart
              plain
              data={pieData}
              metric={pieMetricHint}
              // 结构分布面板又宽又矮：环体靠左、图例竖排在右，
              // 半径按容器短边收在 46% 以内，环和文字都不会顶到面板边界
              center={['30%', '50%']}
              radius={['33%', '46%']}
              legendPosition="right"
              loading={loading}
            />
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
                value={effectiveRankMetric}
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
            <BarChart
              plain
              horizontal
              inverseCategories
              categories={rankData.categories}
              series={rankData.series}
              metric={rankMetricHint}
              loading={loading}
            />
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
                // 面板会随窗口宽度伸缩：列宽给百分比（fixed 布局），跟着容器一起缩放，
                // 不再用固定 px 把后几列挤到显示不全。
                tableLayout="fixed"
                rowKey={(row: any, index) => `${row.date}-${row.subjectKey}-${row.field}-${index}`}
                dataSource={anomalyRows}
                pagination={false}
                scroll={{ y: 250 }}
                columns={[
                  { title: '日期', dataIndex: 'date', width: '23%', ellipsis: true },
                  { title: subjectLabel, dataIndex: 'subjectName', width: '15%', ellipsis: true, render: (value: unknown) => value || '全部' },
                  {
                    title: '指标',
                    dataIndex: 'field',
                    width: '22%',
                    ellipsis: true,
                    render: (value: string) => <Tag color="blue">{value}</Tag>,
                  },
                  {
                    title: '当前值',
                    dataIndex: 'currentValue',
                    width: '13%',
                    align: 'right',
                    ellipsis: true,
                    render: (value: number) => formatTableValue(Number(value?.toFixed?.(2) ?? value)),
                  },
                  {
                    title: '上期值',
                    dataIndex: 'previousValue',
                    width: '13%',
                    align: 'right',
                    ellipsis: true,
                    render: (value: number) => formatTableValue(Number(value?.toFixed?.(2) ?? value)),
                  },
                  {
                    title: '变化',
                    dataIndex: 'changePercent',
                    width: '14%',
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
              <Popover
                trigger="click"
                placement="bottomRight"
                content={(
                  <ColumnSettingsEditor
                    columns={detailColumnState}
                    labelOf={detailColumnLabel}
                    onChange={applyDetailColumns}
                    sortKey={detailSort.key}
                    sortOrder={detailSort.order ?? null}
                    onSortChange={applyDetailSort}
                  />
                )}
              >
                <Button size="small" type="text" className="bi-column-trigger" icon={<SettingOutlined />}>
                  列设置
                </Button>
              </Popover>
              <Tooltip title="查看数据来源与统计口径">
                <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => openSource(key)} />
              </Tooltip>
            </div>
          </div>
          <div className="bi-v2-table-body">
            {/* antd v5 实验性 resizable 列宽拖拽，绕过 TS 类型 */}
            {(() => {
              const ResizableTable = Table as any;
              return (
                <ResizableTable
                  size="small"
                  resizable
                  rowKey={(row: any, index: number) => `${row['原始ID'] ?? row['日期'] ?? ''}-${index}`}
                  loading={loading && flattenedDetailRecords.length === 0}
                  dataSource={flattenedDetailRecords}
                  columns={detailColumns}
                  scroll={{ x: 'max-content', y: 360 }}
                  onResizeColumn={(w: number, col: any) => {
                    const key = String(col.key ?? col.dataIndex ?? '');
                    if (key) setDetailColWidths((prev) => ({ ...prev, [key]: w }));
                  }}
                  pagination={{
                    current: detailPage,
                    pageSize: detailPageSize,
                    total: detailTotal,
                    showSizeChanger: true,
                    pageSizeOptions: [10, 20, 50, 100],
                    showTotal: (total: number) => `共 ${total} 条`,
                    onChange: (page: number, pageSize: number) => {
                      onDetailPageChange(pageSize !== detailPageSize ? 1 : page, pageSize);
                    },
                  }}
                />
              );
            })()}
          </div>
        </section>
      );
    }

    return null;
  };

  const visiblePanels = panels.filter((panel) => panel.visible);
  const scopedViews = customViews.filter((view) => view.dashboardType === dashboardType);

  return (
    <div className="bi-analysis-page">
      <Alert
        banner
        type="info"
        showIcon={false}
        message={(
          <Space size={12} wrap>
            <span><strong>{definition?.name || dashboardType}</strong></span>
            <Segmented
              size="small"
              options={PANEL_TYPE_OPTIONS}
              value={trendChartType}
              onChange={(value) => setTrendChartType(value as 'line' | 'area' | 'bar')}
            />
            <Dropdown
              menu={{
                items: [
                  { type: 'group', label: '自定义视图' },
                  ...(scopedViews.length === 0
                    ? [{ key: 'none', disabled: true, label: '还没有保存的视图' }]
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
                              <Button size="small" type="text" danger onClick={(e) => e.stopPropagation()} />
                            </Popconfirm>
                          </Space>
                        ),
                        onClick: () => applySavedView(view),
                      }))),
                  { type: 'divider' },
                  { key: 'save', label: '保存当前为视图', onClick: () => setCustomViewModalOpen(true) },
                  { key: 'export-all', icon: <DownloadOutlined />, label: '导出所有视图', onClick: exportViews },
                  { key: 'snapshot', icon: <ExportOutlined />, label: '导出看板快照', onClick: handleExportSnapshot },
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
          </Space>
        )}
        style={{ marginBottom: 12 }}
      />

      {loading && !kpiData ? (
        <div className="bi-v2-empty"><Empty description="正在加载数据" /></div>
      ) : kpiData && Number(kpiData.totalRows ?? 0) === 0 ? (
        <div className="bi-v2-empty">
          <Empty description="当前范围还没有数据">
            <Button type="primary" onClick={() => message.info('画布视图与分析视图可通过顶部切换')}>前往经典版</Button>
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
                  disabled={index === 0}
                  onClick={() => movePanel(panel.key, -1)}
                  icon={<ArrowUpOutlined />}
                />
                <Button
                  size="small"
                  type="text"
                  disabled={index === panels.length - 1}
                  onClick={() => movePanel(panel.key, 1)}
                  icon={<ArrowDownOutlined />}
                />
              </Space>
            </div>
          ))}
        </div>
      </Drawer>

      <Modal
        title="保存自定义视图"
        open={customViewModalOpen}
        onCancel={() => { setCustomViewModalOpen(false); setCustomViewName(''); }}
        onOk={saveCurrentAsView}
        okText="保存"
        cancelText="取消"
      >
        <Input
          value={customViewName}
          onChange={(e) => setCustomViewName(e.target.value)}
          placeholder={`${dashboardType === 'service' ? '客服' : '运营'}看板·${dayjs().format('MM-DD')}`}
          maxLength={40}
          showCount
        />
      </Modal>

      <Modal
        title="KPI 指标设置"
        open={kpiEditorOpen}
        onCancel={() => setKpiEditorOpen(false)}
        onOk={() => { applyKpis(kpiDraft.filter((item) => item.field)); setKpiEditorOpen(false); }}
        okText="保存"
        cancelText="取消"
        width={780}
        destroyOnHidden
      >
        <div className="bi-kpi-editor">
          <p className="bi-v2-drawer-tip">
            选择要展示的指标、改标题、设置显示格式（如 0.898 → 89.8%），并调整顺序。保存后立即生效。
          </p>
          {kpiDraft.map((item, index) => (
            <div className="bi-kpi-editor-row" key={`${item.field}-${index}`}>
              <ServhubSelect
                value={item.field}
                showSearch
                optionFilterProp="label"
                options={metricOptions}
                placeholder="选择指标字段"
                style={{ width: 168 }}
                onChange={(value?: string) => changeKpiDraftField(index, String(value || ''))}
              />
              <Input
                value={item.title ?? ''}
                placeholder="卡片标题（留空用字段名）"
                style={{ flex: 1, minWidth: 140 }}
                onChange={(event) => updateKpiDraft(index, { title: event.target.value })}
              />
              <ServhubSelect
                allowClear
                value={item.format}
                placeholder="自动"
                options={KPI_VALUE_FORMAT_OPTIONS}
                style={{ width: 186 }}
                onChange={(value?: string) => updateKpiDraft(index, { format: (value || 'auto') as any })}
              />
              <InputNumber
                min={0}
                max={6}
                value={item.decimals ?? undefined}
                placeholder="小数位"
                style={{ width: 84 }}
                onChange={(value) => updateKpiDraft(index, { decimals: value ?? null })}
              />
              <ColorPicker
                value={item.color || '#0085d0'}
                onChange={(color) => updateKpiDraft(index, { color: color.toHexString() })}
              />
              <Space size={0}>
                <Button
                  size="small"
                  type="text"
                  disabled={index === 0}
                  icon={<ArrowUpOutlined />}
                  onClick={() => moveKpiDraft(index, -1)}
                />
                <Button
                  size="small"
                  type="text"
                  disabled={index === kpiDraft.length - 1}
                  icon={<ArrowDownOutlined />}
                  onClick={() => moveKpiDraft(index, 1)}
                />
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => setKpiDraft((current) => current.filter((_, i) => i !== index))}
                />
              </Space>
            </div>
          ))}
          <Button block type="dashed" icon={<PlusOutlined />} onClick={addKpiDraft}>
            添加指标
          </Button>
        </div>
      </Modal>

      <Modal
        title={sourceModal?.title}
        open={!!sourceModal}
        onCancel={() => setSourceModal(null)}
        footer={null}
        width={640}
      >
        {sourceModal && (
          <div className="bi-v2-source-modal">
            <p className="bi-v2-source-logic">{sourceModal.logic}</p>
            <dl className="bi-v2-source-rows">
              {sourceModal.rows.map(([label, value]) => (
                <div key={label} className="bi-v2-source-row">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <details className="bi-v2-source-details">
              <summary>请求参数 / 接口</summary>
              <p className="bi-v2-source-api">{sourceModal.api}</p>
              <pre>{JSON.stringify(sourceModal.params, null, 2)}</pre>
            </details>
          </div>
        )}
      </Modal>
    </div>
  );
}
