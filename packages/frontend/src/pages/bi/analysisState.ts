import type { KpiValueFormat } from './valueFormat';
import type { ColumnSetting, ColumnSortOrder } from './columnSettings';
import { getKpiConfigs } from './kpiConfig';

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

/** 默认 KPI 卡片：沿用看板预设指标（与经典看板同一套口径） */
export function defaultAnalysisKpis(
  dashboardType: string,
  definition?: any,
): AnalysisKpiValue[] {
  return getKpiConfigs(dashboardType, definition).map((config) => ({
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
): AnalysisKpiValue[] {
  if (!Array.isArray(saved) || saved.length === 0) return defaultAnalysisKpis(dashboardType, definition);
  const defaults = defaultAnalysisKpis(dashboardType, definition);
  const fallbackColor = (index: number) => defaults[index % Math.max(1, defaults.length)]?.color || '#1677ff';
  return saved
    .filter((item) => item && item.field)
    .map((item, index) => {
      const base = defaults.find((config) => config.field === item.field);
      return {
        field: item.field,
        title: item.title?.trim() || base?.title || item.field,
        format: item.format ?? base?.format ?? 'auto',
        decimals: item.decimals ?? null,
        color: item.color || base?.color || fallbackColor(index),
      };
    });
}
