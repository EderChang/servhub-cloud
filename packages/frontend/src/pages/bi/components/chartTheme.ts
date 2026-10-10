import type { GlobalToken } from 'antd';

export const BI_CHART_COLORS = [
  '#4b72b8', '#3e8c84', '#b99750', '#8373ae',
  '#b8707b', '#5d99ad', '#7d897e', '#8b919c',
];

// Migrate the previous built-in colors without overriding custom saved colors.
const LEGACY_COLORS = ['#1677ff', '#52c41a', '#faad14', '#722ed1', '#13c2c2', '#eb2f96', '#fa541c', '#2f54eb'];

export function chartColor(color?: string, index = 0): string {
  const legacyIndex = LEGACY_COLORS.indexOf(color?.toLowerCase() ?? '');
  if (color?.toLowerCase() === '#fa8c16') return BI_CHART_COLORS[2];
  return legacyIndex >= 0 ? BI_CHART_COLORS[legacyIndex] : color || BI_CHART_COLORS[index % BI_CHART_COLORS.length];
}

export function chartNumber(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude >= 100000000) return `${Number((value / 100000000).toFixed(1))}亿`;
  if (magnitude >= 10000) return `${Number((value / 10000).toFixed(1))}万`;
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

export function chartTheme(token: GlobalToken) {
  return {
    textStyle: { fontFamily: token.fontFamily, fontSize: 12, color: token.colorTextSecondary },
    tooltip: {
      confine: true,
      backgroundColor: token.colorBgElevated,
      borderColor: token.colorBorderSecondary,
      borderWidth: 1,
      padding: [10, 12],
      textStyle: { color: token.colorText, fontSize: 12 },
      extraCssText: 'border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.08);max-width:calc(100% - 24px);',
      valueFormatter: (value: number | string) => typeof value === 'number'
        ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : value,
    },
    legend: {
      type: 'scroll' as const,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 6,
      itemGap: 18,
      pageIconColor: token.colorTextSecondary,
      pageIconInactiveColor: token.colorTextQuaternary,
      pageTextStyle: { color: token.colorTextSecondary },
      textStyle: { color: token.colorTextSecondary, fontSize: 12, width: 130, overflow: 'truncate' as const },
      tooltip: { show: true },
    },
    grid: { left: 12, right: 20, top: 44, bottom: 16, containLabel: true },
    axisLabel: { color: token.colorTextSecondary, fontSize: 11, hideOverlap: true, margin: 12 },
    splitLine: { lineStyle: { color: token.colorSplit, width: 1, type: 'dashed' as const } },
  };
}
