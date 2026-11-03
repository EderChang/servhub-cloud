/**
 * BI 图表坐标轴 / 提示框 / 饼图中心文字的数值格式化。
 *
 * 背景：趋势分析、主体排行、结构分布共用同一套图表组件，但不同指标字段的量级差别很大
 * （金额上亿、转化率 0~1、客单价几十、计数上千）。历史上坐标轴统一按「≥10000 就除以万」
 * 处理，导致百分比字段显示成 0.0333、上亿金额显示成 123456.8万、小数量级又出现一长串小数。
 * 这里按「字段类型 + 实际取值」给出自适应格式，供三个图表复用。
 */
import { resolvePercentMode, type TablePercentMode } from './tableFormat';

export interface MetricFormatHint {
  /** 字段中文名，用于没有 fieldType 时按名称兜底判断百分比 */
  label?: string;
  /** 字段映射中的原始类型，percent / percentage 表示百分比列 */
  fieldType?: string | null;
  /** 字段取值区间，用于判断比例口径（0~1 还是 0~100） */
  numericStats?: { min: number; max: number } | null;
  /** 实际参与绘图的数值，优先用它判断比例口径 */
  values?: number[];
}

/** 图表里数值的小数位上限，避免刻度被 0.333333 这类长小数撑爆 */
const AXIS_LABEL_FONT_SIZE = 11;

function isCjk(char: string): boolean {
  return /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/.test(char);
}

/** 估算文本像素宽度（不依赖 canvas，SSR / 首帧也能用） */
export function estimateTextWidth(text: string, fontSize = AXIS_LABEL_FONT_SIZE): number {
  let width = 0;
  for (const char of String(text ?? '')) {
    width += isCjk(char) ? fontSize : fontSize * 0.58;
  }
  return Math.ceil(width);
}

/** 横向柱状图的类目标签宽度：够长才换行，但不能把绘图区挤没 */
export function resolveCategoryLabelWidth(
  categories: string[],
  fontSize = AXIS_LABEL_FONT_SIZE,
  { min = 56, max = 168 }: { min?: number; max?: number } = {},
): number {
  const longest = categories.reduce(
    (width, category) => Math.max(width, estimateTextWidth(category, fontSize)),
    0,
  );
  return Math.min(max, Math.max(min, longest + 10));
}

function trimTrailingZeros(text: string): string {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

function withThousands(text: string): string {
  const [intPart, decimalPart] = text.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decimalPart ? `${grouped}.${decimalPart}` : grouped;
}

function formatAbsolute(value: number, decimals: number, grouped: boolean): string {
  const fixed = trimTrailingZeros(Math.abs(value).toFixed(decimals));
  const text = grouped ? withThousands(fixed) : fixed;
  // -0.0001 四舍五入后是 0，不要显示成 -0
  if (text === '0') return '0';
  return value < 0 ? `-${text}` : text;
}

/**
 * 数值格式化。
 * @param compact true 用于坐标轴刻度（12345678 → 1234.6万），false 用于提示框（保留千分位完整值）
 */
export function formatMetricNumber(
  value: number,
  options: { percentMode?: TablePercentMode; compact?: boolean } = {},
): string {
  if (!Number.isFinite(value)) return '—';
  const { percentMode, compact = false } = options;

  if (percentMode) {
    const percent = percentMode === 'ratio' ? value * 100 : value;
    const abs = Math.abs(percent);
    const decimals = abs >= 100 ? 1 : 2;
    return `${formatAbsolute(percent, decimals, !compact)}%`;
  }

  if (!compact) {
    // 提示框给完整值：小于 1 的小数率多留两位，避免 0.0333 被显示成 0.03
    const abs = Math.abs(value);
    const decimals = Number.isInteger(value) ? 0 : abs < 1 ? 4 : 2;
    return formatAbsolute(value, decimals, true);
  }

  const abs = Math.abs(value);
  if (abs >= 1e8) return `${formatAbsolute(value / 1e8, 2, false)}亿`;
  if (abs >= 1e4) return `${formatAbsolute(value / 1e4, 1, false)}万`;
  if (abs >= 1000) return formatAbsolute(value, 0, true);
  if (abs >= 1) return formatAbsolute(value, 2, false);
  if (abs === 0) return '0';
  if (abs >= 0.01) return formatAbsolute(value, 3, false);
  return value.toExponential(1);
}

/** 按字段信息推断百分比口径；判断不出来返回 undefined（按普通数值处理） */
export function resolveHintPercentMode(hint?: MetricFormatHint | null): TablePercentMode | undefined {
  if (!hint) return undefined;
  return resolvePercentMode({
    values: hint.values ?? [],
    fieldType: hint.fieldType,
    label: hint.label,
    numericStats: hint.numericStats ?? null,
  });
}

/** 坐标轴刻度格式化器 */
export function createAxisFormatter(hint?: MetricFormatHint | null): (value: number) => string {
  const percentMode = resolveHintPercentMode(hint);
  return (value: number) => formatMetricNumber(value, { percentMode, compact: true });
}

/** 提示框 / 中心文字格式化器（保留完整数值） */
export function createValueFormatter(hint?: MetricFormatHint | null): (value: number) => string {
  const percentMode = resolveHintPercentMode(hint);
  return (value: number) => formatMetricNumber(value, { percentMode, compact: false });
}

/** 从 series 数据里取坐标轴需要覆盖的极值文本，用于估算左侧刻度宽度 */
export function resolveAxisTickLabels(
  values: number[],
  formatter: (value: number) => string,
): string[] {
  let min = 0;
  let max = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return [formatter(min), formatter(max)];
}
