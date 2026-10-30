/**
 * KPI 卡片显示格式：把原始数值（通常是求和/计数/公式结果）渲染成业务可读的文本。
 *
 * 设计约定：
 * - 不设置格式时行为与历史版本完全一致（沿用调用方给的默认小数位），避免存量卡片外观突变。
 * - 百分比有两种口径，必须由用户自己选：
 *   percent    值按比例处理，0.898 → 89.8%
 *   percentRaw 值本身就是百分数，89.8 → 89.8%（公式里已经 *100 的情况）
 * - 所有格式都允许覆盖小数位；留空时按格式自身默认值。
 */
export type KpiValueFormat =
  | 'auto'
  | 'number'
  | 'percent'
  | 'percentRaw'
  | 'currency'
  | 'custom';

export interface KpiValueFormatConfig {
  valueFormat?: KpiValueFormat;
  /** 小数位；null / undefined 表示按格式默认值 */
  valueDecimals?: number | null;
  /** 自定义前缀，如 ¥、$ */
  valuePrefix?: string;
  /** 自定义后缀，如 元、单、% */
  valueSuffix?: string;
}

export interface KpiValueDisplay {
  /** 传给 antd Statistic 的值：数字保持数字（自带千分位），无法计算时给占位符 */
  value: number | string;
  precision?: number;
  prefix?: string;
  suffix?: string;
}

export const KPI_VALUE_FORMAT_OPTIONS: Array<{ value: KpiValueFormat; label: string }> = [
  { value: 'auto', label: '自动（默认）' },
  { value: 'number', label: '数值（千分位）' },
  { value: 'percent', label: '百分比（0.898 → 89.8%）' },
  { value: 'percentRaw', label: '百分比（值已是百分数 89.8 → 89.8%）' },
  { value: 'currency', label: '金额（¥ 前缀）' },
  { value: 'custom', label: '自定义（前缀 / 后缀）' },
];

const FORMAT_DEFAULT_DECIMALS: Partial<Record<KpiValueFormat, number>> = {
  percent: 2,
  percentRaw: 2,
  currency: 2,
};

function normalizeDecimals(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.min(6, Math.floor(parsed));
}

/** 前后缀保留用户输入的原始空格（如「 单」），只有纯空白才算没填 */
function nonEmpty(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return raw.trim() ? raw : undefined;
}

/**
 * @param value 原始值
 * @param config 组件上保存的格式配置
 * @param fallbackPrecision 未配置格式时使用的默认小数位（沿用旧逻辑算出来的值）
 */
export function formatKpiValue(
  value: number,
  config?: KpiValueFormatConfig | null,
  fallbackPrecision?: number,
): KpiValueDisplay {
  if (!Number.isFinite(value)) return { value: '—' };

  const format: KpiValueFormat = config?.valueFormat ?? 'auto';
  const decimals = normalizeDecimals(config?.valueDecimals)
    ?? FORMAT_DEFAULT_DECIMALS[format]
    ?? fallbackPrecision;

  switch (format) {
    case 'percent': {
      // 比例值 → 百分数，保留用户指定或默认的 2 位
      return { value: value * 100, precision: decimals, suffix: '%' };
    }
    case 'percentRaw': {
      return { value, precision: decimals, suffix: '%' };
    }
    case 'currency': {
      return { value, precision: decimals, prefix: '¥' };
    }
    case 'custom': {
      return {
        value,
        precision: decimals,
        prefix: nonEmpty(config?.valuePrefix),
        suffix: nonEmpty(config?.valueSuffix),
      };
    }
    case 'number':
    case 'auto':
    default: {
      return {
        value,
        precision: decimals,
        prefix: nonEmpty(config?.valuePrefix),
        suffix: nonEmpty(config?.valueSuffix),
      };
    }
  }
}

/** 用当前格式把值渲染成纯文本，用于提示、导出、快照等场景 */
export function formatKpiValueText(
  value: number,
  config?: KpiValueFormatConfig | null,
  fallbackPrecision?: number,
): string {
  const display = formatKpiValue(value, config, fallbackPrecision);
  if (typeof display.value !== 'number') return String(display.value);
  const text = Number.isFinite(display.precision)
    ? display.value.toFixed(display.precision)
    : String(display.value);
  return `${display.prefix ?? ''}${text}${display.suffix ?? ''}`;
}
