import type { BiDashboardDefinition } from '../../api';
import type { FilterField } from './components/FieldFilter';

/**
 * BI 看板 KPI 口径配置：经典看板与新版看板共用同一份配置，避免出现两套指标口径。
 */
export interface KpiConfig {
  title: string;
  field: string;
  aliases: string[];
  color: string;
  aggregation: 'sum' | 'avg' | 'count' | 'max' | 'min';
}

// 同一业务指标在不同平台导出文件里经常使用不同字段名。
export const KPI_CONFIGS: Record<string, KpiConfig[]> = {
  operation: [
    { title: '总成交金额', field: 'gmv', aliases: ['销售额', '成交金额', '支付金额', '净销售额', '下单金额'], color: '#1677ff', aggregation: 'sum' },
    { title: '成交订单', field: 'orders', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数', '销售量'], color: '#7c3aed', aggregation: 'sum' },
    { title: '展现量', field: 'impressions', aliases: ['展现量', '浏览量', '商品浏览量'], color: '#ea580c', aggregation: 'sum' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '访客数', '商品访客数'], color: '#059669', aggregation: 'sum' },
  ],
  service: [
    { title: '成交订单', field: 'orders', aliases: ['订单数', '成交订单数', '支付子订单数', '支付父订单数'], color: '#7c3aed', aggregation: 'sum' },
    { title: '总成交金额', field: 'gmv', aliases: ['销售额', '成交金额', '支付金额', '净销售额'], color: '#1677ff', aggregation: 'sum' },
    { title: '转化数', field: 'conversions', aliases: ['转化数', '销售人数', '支付买家数'], color: '#ea580c', aggregation: 'sum' },
    { title: '点击量', field: 'clicks', aliases: ['点击量', '访客数', '咨询人数'], color: '#059669', aggregation: 'sum' },
  ],
};

// 各版本看板的主指标字段（用于趋势图）
const PRIMARY_METRIC: Record<string, string> = {
  operation: 'gmv',
  service: 'orders',
};

/** 与 design-tokens.css 的 --servhub-chart-1..5 保持一致：青·紫·橙·绿·玫红 */
const FALLBACK_COLORS = ['#1677ff', '#7c3aed', '#ea580c', '#059669', '#e11d48'];

export function resolveKpiMetricField(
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

export function getKpiConfigs(
  dashboardType: string,
  definition?: BiDashboardDefinition,
): KpiConfig[] {
  const preset = KPI_CONFIGS[dashboardType];
  if (preset?.length) return preset;
  const configured = (definition?.metrics ?? []).map((metric, index) => ({
    title: metric.title || metric.field,
    field: metric.field,
    aliases: metric.aliases ?? [],
    color: metric.color || FALLBACK_COLORS[index % FALLBACK_COLORS.length],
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

export function getPrimaryMetric(
  dashboardType: string,
  definition?: BiDashboardDefinition,
) {
  return PRIMARY_METRIC[dashboardType]
    || definition?.primaryMetric
    || getKpiConfigs(dashboardType, definition)[0].field;
}

/**
 * 按「当前数据集真实存在的数值字段」解析 KPI 指标。
 *
 * 预设里那套电商指标（gmv / orders / clicks …）只用来继承标题和颜色：
 * - 字段在数据集里存在 → 沿用预设标题；
 * - 不存在 → 直接丢掉，绝不渲染空指标；
 * - 不足 4 个时用数据集里的其它数值字段补齐。
 * 这样无论上传的是电商表、客服表还是别的业务表，指标都跟着字段设置走。
 */
export function resolveKpiConfigs(
  dashboardType: string,
  definition: BiDashboardDefinition | undefined,
  availableFields: FilterField[] = [],
): KpiConfig[] {
  const presets = getKpiConfigs(dashboardType, definition);
  const metricFields = availableFields.filter((field) => (
    field.role === 'metric' || field.type === 'number'
  ));
  // 字段画像还没加载完时先按预设渲染，避免 KPI 卡片闪一下再变
  if (metricFields.length === 0) return presets;

  const byLowerName = new Map(metricFields.map((field) => [field.value.toLowerCase(), field]));
  const used = new Set<string>();
  const result: KpiConfig[] = [];

  for (const config of presets) {
    const matched = [config.field, ...config.aliases]
      .map((name) => byLowerName.get(String(name).toLowerCase()))
      .find(Boolean);
    if (!matched || used.has(matched.value)) continue;
    used.add(matched.value);
    result.push({
      ...config,
      field: matched.value,
      // 上传表里的中文列名比预设标题更贴近实际口径；列名就是英文字段时沿用预设标题
      title: matched.label && matched.label !== matched.value ? matched.label : config.title,
      aggregation: (matched.recommendedAggregation as KpiConfig['aggregation']) ?? config.aggregation,
    });
  }

  for (const field of metricFields) {
    if (result.length >= Math.max(4, presets.length)) break;
    if (used.has(field.value)) continue;
    used.add(field.value);
    result.push({
      title: field.label || field.value,
      field: field.value,
      aliases: [],
      color: FALLBACK_COLORS[result.length % FALLBACK_COLORS.length],
      aggregation: (field.recommendedAggregation as KpiConfig['aggregation']) ?? 'sum',
    });
  }

  return result.length > 0 ? result : presets;
}

// 维度口径：运营看板以店铺为维度，客服看板以客服为维度
export function subjectLabelOf(dashboardType: string): string {
  if (dashboardType === 'operation') return '店铺';
  if (dashboardType === 'service') return '客服';
  return '主体';
}

/** 从所有主体的 metrics 里遍历找字段（大小写不敏感），避免第一个主体没有该字段时退回错误；空数组时直接返回 preferred。
 * 画布视图和分析视图共用，防止两套指标选择逻辑。 */
export function pickMetricKey(
  subjects: any[] | null | undefined,
  preferred: string,
): string {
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

/**
 * 读取主体 metrics 里的指标值。
 *
 * 后端 subject-list 的 `metrics` 是 `Record<string, number>`（裸数值），
 * 早期版本曾返回 `{ sum, avg, ... }` 结构。这里同时兼容两种形态：
 * 只按 `.sum` 取会让所有主体恒为 0，结构分布因此显示「暂无数据」、排行画不出柱子。
 */
export function readSubjectMetric(
  metrics: Record<string, unknown> | null | undefined,
  key: string,
): number {
  if (!metrics || !key) return 0;
  const raw = metrics[key];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'string') {
    const parsed = Number(raw.replace(/[,，\s]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (raw && typeof raw === 'object') {
    // 兼容旧结构：sum 优先，其次 value / avg / total
    for (const field of ['sum', 'value', 'avg', 'total'] as const) {
      const parsed = Number((raw as Record<string, unknown>)[field]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

export function calculateKpiChange(currentValue: number, previousValue: number | undefined) {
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
