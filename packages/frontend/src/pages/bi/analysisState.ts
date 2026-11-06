import type { KpiValueFormat } from './valueFormat';
import type { ColumnSetting, ColumnSortOrder } from './columnSettings';
import type { FilterField } from './components/FieldFilter';
import { resolveKpiConfigs } from './kpiConfig';

/**
 * 分析视图的可自定义项（自动保存在本地，不需要额外「保存视图」）：
 * - KPI 卡片：显示哪些指标、顺序、标题、显示格式、颜色
 * - 明细表：列显隐 / 顺序 / 默认排序
 *
 * 画布视图的 KPI 请求需要知道分析视图选了哪些指标字段（否则接口不会返回这些字段），
 * 所以这里同时提供 readAnalysisKpiFields() 给 DashboardView 取数时使用。
 */

export interface AnalysisKpiItem {
  field: string;
  title?: string;
  format?: KpiValueFormat;
  decimals?: number | null;
  color?: string;
}

export interface AnalysisKpiValue {
  field: string;
  title: string;
  format?: KpiValueFormat;
  decimals?: number | null;
  color: string;
}

export interface AnalysisState {
  kpis?: AnalysisKpiItem[];
  detailColumns?: ColumnSetting[];
  detailSortKey?: string;
  detailSortOrder?: ColumnSortOrder | null;
  /** 面板显隐与顺序 */
  panels?: Array<{ key: string; visible: boolean }>;
  /** 趋势分析：指标 / 图形类型 / 分组 */
  trendMetric?: string;
  trendChartType?: 'line' | 'area' | 'bar';
  groupField?: string;
  /** 结构分布指标 */
  pieMetric?: string;
  /** 主体排行指标 */
  rankMetric?: string;
  /** 异常波动阈值（百分比） */
  anomalyThreshold?: number;
}

const STATE_KEY_PREFIX = 'bi:analysis:state';
export const ANALYSIS_KPI_FIELDS_EVENT = 'bi:analysis-kpi-fields-changed';

function stateKey(dashboardType: string): string {
  return `${STATE_KEY_PREFIX}:${dashboardType}`;
}

export function readAnalysisState(dashboardType: string): AnalysisState {
  try {
    const raw = window.localStorage.getItem(stateKey(dashboardType));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as AnalysisState : {};
  } catch {
    return {};
  }
}

export function writeAnalysisState(dashboardType: string, patch: Partial<AnalysisState>): void {
  try {
    const current = readAnalysisState(dashboardType);
    window.localStorage.setItem(stateKey(dashboardType), JSON.stringify({ ...current, ...patch }));
  } catch {
    /* 本地存储不可用时静默跳过 */
  }
}

/** 分析视图 KPI 选中但不在看板预设里的字段 */
export function readAnalysisKpiFields(dashboardType: string): string[] {
  const state = readAnalysisState(dashboardType);
  const fields = (state.kpis ?? [])
    .map((item) => String(item?.field || '').trim())
    .filter(Boolean);
  return Array.from(new Set(fields));
}

export function emitAnalysisKpiFieldsChanged(): void {
  try {
    window.dispatchEvent(new Event(ANALYSIS_KPI_FIELDS_EVENT));
  } catch {
    /* 忽略 */
  }
}

/** 默认 KPI 卡片：优先按当前数据集真实的数值字段生成，预设只用于继承标题与颜色 */
export function defaultAnalysisKpis(
  dashboardType: string,
  definition?: any,
  availableFields: FilterField[] = [],
): AnalysisKpiValue[] {
  return resolveKpiConfigs(dashboardType, definition, availableFields).map((config) => ({
    field: config.field,
    title: config.title,
    format: 'auto' as KpiValueFormat,
    color: config.color,
  }));
}

/** 合并已保存的 KPI 配置与默认值，保证字段为空/失效时不会渲染出空卡片 */
export function resolveAnalysisKpis(
  dashboardType: string,
  definition: any,
  saved?: AnalysisKpiItem[] | null,
  availableFields: FilterField[] = [],
): AnalysisKpiValue[] {
  const defaults = defaultAnalysisKpis(dashboardType, definition, availableFields);
  if (!Array.isArray(saved) || saved.length === 0) return defaults;
  // 数据源换过之后，老配置里的字段可能已经不存在，这类卡片直接丢掉，回落到当前字段
  const metricKeys = new Set(
    availableFields
      .filter((field) => field.role === 'metric' || field.type === 'number')
      .map((field) => field.value.toLowerCase()),
  );
  const validSaved = saved.filter((item) => (
    item
    && item.field
    && (metricKeys.size === 0 || metricKeys.has(String(item.field).toLowerCase()))
  ));
  if (validSaved.length === 0) return defaults;
  const fallbackColor = (index: number) => defaults[index % Math.max(1, defaults.length)]?.color || '#1677ff';
  return validSaved.map((item, index) => {
    const base = defaults.find((config) => config.field === item.field);
    const fieldLabel = availableFields.find((field) => field.value === item.field)?.label;
    const savedTitle = item.title?.trim();
    return {
      field: item.field,
      // 标题没被用户改过（还是字段名本身）时，用真实字段名而不是裸 key
      title: savedTitle && savedTitle !== item.field
        ? savedTitle
        : (base?.title || fieldLabel || item.field),
      format: item.format ?? base?.format ?? 'auto',
      decimals: item.decimals ?? null,
      color: item.color || base?.color || fallbackColor(index),
    };
  });
}
