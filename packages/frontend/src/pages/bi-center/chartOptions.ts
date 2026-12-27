import type { BoardTheme } from './themes';
import type { ChartType, QueryColumn, QueryResult } from './types';
import { formatValue } from './format';

function compact(value: any): string {
  return formatValue(value, null, { compact: true, empty: '0' });
}

function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 100;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  for (const step of steps) {
    if (value <= step * magnitude) return step * magnitude;
  }
  return 10 * magnitude;
}

function axisLabelFormatter(compactMode = true) {
  return (value: any) => (compactMode ? compact(value) : formatValue(value, null, { empty: '0' }));
}

function tooltipOption(theme: BoardTheme, trigger: 'axis' | 'item', extra: Record<string, any> = {}) {
  return {
    trigger,
    confine: true,
    backgroundColor: theme.tooltipBg,
    borderColor: theme.tooltipBorder,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: theme.title, fontSize: 12 },
    axisPointer: trigger === 'axis'
      ? { type: 'shadow', shadowStyle: { color: theme.dark ? 'rgba(120,170,230,0.08)' : 'rgba(0,114,181,0.06)' } }
      : undefined,
    ...extra,
  };
}

function legendOption(theme: BoardTheme, show: boolean, position: string = 'top', data?: string[]) {
  const vertical = position === 'right';
  return {
    show,
    data,
    type: 'scroll',
    orient: vertical ? 'vertical' : 'horizontal',
    ...(vertical
      ? { right: 4, top: 'middle' }
      : position === 'bottom'
        ? { bottom: 2, left: 'center' }
        : { top: 2, left: 'center' }),
    itemWidth: 10,
    itemHeight: 6,
    itemGap: 12,
    icon: 'roundRect',
    textStyle: { color: theme.text, fontSize: 11 },
    pageTextStyle: { color: theme.muted },
    pageIconColor: theme.accent,
    pageIconInactiveColor: theme.grid,
    pageIconSize: 9,
  };
}

function valueAxisOption(theme: BoardTheme) {
  return {
    type: 'value',
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: theme.grid, type: 'dashed' } },
    axisLabel: { color: theme.muted, fontSize: 11, formatter: axisLabelFormatter(true) },
  };
}

function categoryAxisOption(theme: BoardTheme, categories: string[]) {
  return {
    type: 'category',
    data: categories,
    axisLine: { lineStyle: { color: theme.grid } },
    axisTick: { show: false },
    axisLabel: {
      color: theme.muted,
      fontSize: 11,
      hideOverlap: true,
      formatter: (value: string) => {
        const text = String(value ?? '');
        return text.length > 10 ? `${text.slice(0, 10)}…` : text;
      },
    },
  };
}

function buildCategories(dims: QueryColumn[], rows: Array<Record<string, any>>) {
  const categories: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row) => {
    const label = dims.length > 0
      ? dims.map((dim) => (row[dim.key] === null || row[dim.key] === undefined ? '空' : String(row[dim.key]))).join(' / ')
      : '合计';
    if (!seen.has(label)) {
      seen.add(label);
      categories.push(label);
    }
  });
  return categories;
}

/**
 * 将查询结果转换为 ECharts option。
 * 返回 null 表示该图表类型由 DOM 渲染（indicator / table / pivot）或缺少必要字段。
 */
export function buildChartOption(
  chartType: ChartType,
  result: QueryResult | null | undefined,
  style: Record<string, any> | undefined,
  theme: BoardTheme,
  palette: string[],
): any | null {
  if (!result) return null;
  const st = style ?? {};
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  const rows = result.rows ?? [];
  const valueFormat = st.valueFormat as string | undefined;
  const showLabel = Boolean(st.showLabel);

  switch (chartType) {
    case 'bar':
    case 'bar-horizontal':
    case 'bar-stack':
    case 'line':
    case 'area':
    case 'combination': {
      if (measures.length === 0) return null;
      const categories = buildCategories(dims, rows);
      const rowByCategory = new Map<string, Record<string, any>>();
      rows.forEach((row) => {
        const label = dims.length > 0
          ? dims.map((dim) => (row[dim.key] === null || row[dim.key] === undefined ? '空' : String(row[dim.key]))).join(' / ')
          : '合计';
        rowByCategory.set(label, row);
      });
      const horizontal = chartType === 'bar-horizontal';
      const stacked = chartType === 'bar-stack' || Boolean(st.stack);
      const isLine = chartType === 'line' || chartType === 'area';
      const isCombo = chartType === 'combination';

      const series: any[] = measures.map((measure, index) => {
        const data = categories.map((label) => {
          const value = rowByCategory.get(label)?.[measure.key];
          return value === undefined || value === null ? null : Number(value);
        });
        const color = palette[index % palette.length];
        const seriesFormat = valueFormat || measure.format || undefined;
        const useLine = isLine || (isCombo && index > 0);
        if (useLine) {
          const area = chartType === 'area' || (isCombo && st.areaLine === true);
          return {
            name: measure.label,
            type: 'line',
            data,
            smooth: st.smooth !== false,
            symbol: st.showSymbol === true ? 'circle' : 'none',
            symbolSize: 6,
            connectNulls: true,
            lineStyle: { width: 2.2, color },
            itemStyle: { color },
            ...(area ? { areaStyle: { color, opacity: theme.dark ? 0.22 : 0.14 } } : {}),
            ...(showLabel
              ? {
                  label: {
                    show: true,
                    position: 'top',
                    color: theme.text,
                    fontSize: 11,
                    formatter: (params: any) => formatValue(params.value, seriesFormat, { compact: true }),
                  },
                }
              : {}),
            emphasis: { focus: 'series' },
            ...(isCombo && measures.length > 1 ? { yAxisIndex: 1 } : {}),
          };
        }
        return {
          name: measure.label,
          type: 'bar',
          data,
          stack: stacked ? 'total' : undefined,
          barMaxWidth: horizontal ? 22 : 30,
          itemStyle: {
            color,
            borderRadius: stacked ? 0 : horizontal ? [0, 2, 2, 0] : [2, 2, 0, 0],
          },
          ...(showLabel
            ? {
                label: {
                  show: true,
                  position: horizontal ? 'right' : 'top',
                  color: theme.text,
                  fontSize: 11,
                  formatter: (params: any) => formatValue(params.value, seriesFormat, { compact: true }),
                },
              }
            : {}),
          emphasis: { focus: 'series' },
        };
      });

      const dualAxis = isCombo && measures.length > 1;
      const showLegend = st.showLegend === true || (st.showLegend !== false && measures.length > 1);
      const grid = {
        left: 8,
        right: dualAxis ? 48 : horizontal ? 46 : 18,
        top: showLegend && !horizontal ? 36 : 16,
        bottom: 6,
        containLabel: true,
      };
      const tooltipFormat = valueFormat || measures[0]?.format || undefined;
      const tooltip = tooltipOption(theme, 'axis', {
        valueFormatter: (value: any) =>
          (value === null || value === undefined ? '—' : formatValue(value, tooltipFormat, { empty: '—' })),
      });
      if (horizontal) {
        return {
          useUTC: false,
          grid,
          legend: legendOption(theme, showLegend, 'top', measures.map((m) => m.label)),
          tooltip,
          xAxis: valueAxisOption(theme),
          yAxis: {
            ...categoryAxisOption(theme, categories),
            inverse: st.inverse !== false,
            axisLabel: { ...categoryAxisOption(theme, categories).axisLabel, width: 84, overflow: 'truncate' },
          },
          series: series.map((item) => ({ ...item, barMaxWidth: 22 })),
        };
      }
      return {
        useUTC: false,
        grid,
        legend: legendOption(theme, showLegend, 'top', measures.map((m) => m.label)),
        tooltip,
        xAxis: categoryAxisOption(theme, categories),
        yAxis: dualAxis
          ? [
              valueAxisOption(theme),
              {
                ...valueAxisOption(theme),
                splitLine: { show: false },
                axisLabel: {
                  ...valueAxisOption(theme).axisLabel,
                  color: palette[1 % palette.length],
                },
              },
            ]
          : valueAxisOption(theme),
        series,
      };
    }

    case 'pie':
    case 'ring':
    case 'rose': {
      const dim = dims[0];
      const measure = measures[0];
      if (!dim || !measure) return null;
      const pieFormat = valueFormat || measure.format || undefined;
      const data = rows.map((row, index) => ({
        name: row[dim.key] === null || row[dim.key] === undefined || row[dim.key] === '' ? '未分类' : String(row[dim.key]),
        value: Number(row[measure.key]) || 0,
        itemStyle: { color: palette[index % palette.length] },
      }));
      const total = data.reduce((sum, item) => sum + item.value, 0);
      const isRing = chartType === 'ring';
      const showLegend = st.showLegend !== false;
      const legendPos = st.legendPosition === 'right' || st.legendPosition === 'top' ? st.legendPosition : 'bottom';
      const labelShow = st.showLabel !== false;
      return {
        tooltip: tooltipOption(theme, 'item', {
          formatter: (params: any) => {
            const value = formatValue(params.value, pieFormat, {});
            return `${params.marker}${params.name}<br/>${measure.label}：<b>${value}</b>（${params.percent}%）`;
          },
        }),
        legend: legendOption(theme, showLegend, legendPos),
        title: isRing && st.showTotal !== false
          ? {
            text: formatValue(total, pieFormat, { compact: true }),
            subtext: '总计',
            left: 'center',
            // 环形图中心点：图例在底部时为 44%，其余 50%；标题块视觉中心约为 top + 28px
            top: legendPos === 'bottom' ? '37%' : '43%',
            // 注意：left:'center' 已自带水平居中，不能再设 textAlign:'center'，否则会再左移半个文字宽度
            textStyle: { color: theme.title, fontSize: 20, fontWeight: 600 },
            subtextStyle: { color: theme.muted, fontSize: 11 },
          }
          : undefined,
        series: [
          {
            type: 'pie',
            radius: isRing ? ['54%', '76%'] : ['0%', '68%'],
            center: ['50%', showLegend && legendPos === 'bottom' ? '44%' : '50%'],
            roseType: chartType === 'rose' ? 'radius' : undefined,
            avoidLabelOverlap: true,
            padAngle: 1,
            itemStyle: { borderColor: 'transparent', borderWidth: 0, borderRadius: 2 },
            label: {
              show: labelShow,
              color: theme.text,
              fontSize: 11,
              lineHeight: 15,
              formatter: (params: any) => {
                if (st.labelContent === 'name') return params.name;
                if (st.labelContent === 'value') return `${params.name} ${formatValue(params.value, pieFormat, { compact: true })}`;
                return `${params.name}\n${params.percent}%`;
              },
            },
            labelLine: { show: labelShow, length: 8, length2: 8, lineStyle: { color: theme.muted, width: 1 } },
            labelLayout: { hideOverlap: true },
            emphasis: { scaleSize: 4, label: { fontWeight: 600 } },
            data,
          },
        ],
      };
    }

    case 'gauge': {
      const measure = measures[0];
      if (!measure) return null;
      const rawValue = rows[0]?.[measure.key];
      const value = Number(rawValue);
      const safeValue = Number.isFinite(value) ? value : 0;
      const min = Number.isFinite(Number(st.min)) ? Number(st.min) : 0;
      const max = Number(st.max) > 0 ? Number(st.max) : niceMax(Math.max(safeValue, 0));
      const color = palette[0];
      const gaugeFormat = valueFormat || measure.format || undefined;
      const unit = st.unit ? ` ${st.unit}` : '';
      return {
        tooltip: tooltipOption(theme, 'item', {
          formatter: (params: any) => `${params.marker}${measure.label}：<b>${formatValue(params.value, gaugeFormat, {})}</b>`,
        }),
        series: [
          {
            type: 'gauge',
            min,
            max,
            startAngle: 210,
            endAngle: -30,
            center: ['50%', '56%'],
            radius: '86%',
            progress: { show: st.progress !== false, width: 12, roundCap: false, itemStyle: { color } },
            axisLine: { roundCap: false, lineStyle: { width: 12, color: [[1, theme.grid]] } },
            pointer: { show: true, length: '60%', width: 5, itemStyle: { color } },
            anchor: { show: true, size: 8, itemStyle: { color } },
            axisTick: { distance: -16, length: 4, lineStyle: { color: theme.muted, width: 1 } },
            splitLine: { distance: -16, length: 8, lineStyle: { color: theme.muted, width: 1 } },
            axisLabel: {
              distance: 18,
              color: theme.muted,
              fontSize: 10,
              formatter: (val: number) => compact(val),
            },
            title: { show: false },
            detail: {
              valueAnimation: true,
              offsetCenter: [0, '38%'],
              fontSize: 24,
              fontWeight: 600,
              color: theme.title,
              formatter: (val: number) => `${formatValue(val, gaugeFormat, { compact: true })}${unit}`,
            },
            data: [{ value: safeValue, name: measure.label }],
          },
        ],
      };
    }

    case 'funnel': {
      const dim = dims[0];
      const measure = measures[0];
      if (!dim || !measure) return null;
      const funnelFormat = valueFormat || measure.format || undefined;
      const data = [...rows]
        .map((row, index) => ({
          name: row[dim.key] === null || row[dim.key] === undefined ? '未分类' : String(row[dim.key]),
          value: Number(row[measure.key]) || 0,
          itemStyle: { color: palette[index % palette.length] },
        }))
        .sort((a, b) => b.value - a.value);
      const showLegend = st.showLegend === true;
      return {
        tooltip: tooltipOption(theme, 'item', {
          formatter: (params: any) => `${params.marker}${params.name}<br/>${measure.label}：<b>${formatValue(params.value, funnelFormat, {})}</b>`,
        }),
        legend: legendOption(theme, showLegend, 'top'),
        series: [
          {
            type: 'funnel',
            left: '4%',
            // 右侧预留标签空间（漏斗标签画在右侧），窄组件下也不会被画布裁切
            right: st.showLabel !== false ? '32%' : '10%',
            top: showLegend ? 34 : 12,
            bottom: 10,
            minSize: '22%',
            maxSize: '92%',
            sort: 'descending',
            gap: 2,
            label: {
              show: st.showLabel !== false,
              position: 'right',
              color: theme.text,
              fontSize: 11,
              width: 100,
              overflow: 'truncate',
              formatter: (params: any) => `${params.name}  ${formatValue(params.value, funnelFormat, { compact: true })}`,
            },
            labelLine: { length: 8, lineStyle: { color: theme.muted } },
            itemStyle: { borderColor: 'transparent', borderWidth: 0 },
            emphasis: { label: { fontWeight: 600 } },
            data,
          },
        ],
      };
    }

    case 'radar': {
      const dim = dims[0];
      if (!dim || measures.length === 0) return null;
      const indicators = rows.map((row) => {
        const name = row[dim.key] === null || row[dim.key] === undefined ? '空' : String(row[dim.key]);
        let max = 0;
        measures.forEach((measure) => {
          const num = Number(row[measure.key]);
          if (Number.isFinite(num)) max = Math.max(max, num);
        });
        return { name, max: max > 0 ? niceMax(max * 1.1) : 1 };
      });
      const seriesData = measures.map((measure, index) => ({
        name: measure.label,
        value: rows.map((row) => Number(row[measure.key]) || 0),
        itemStyle: { color: palette[index % palette.length] },
        lineStyle: { width: 2, color: palette[index % palette.length] },
        areaStyle: { opacity: theme.dark ? 0.18 : 0.12, color: palette[index % palette.length] },
        symbolSize: 4,
      }));
      const showLegend = st.showLegend === true || (st.showLegend !== false && measures.length > 1);
      return {
        tooltip: tooltipOption(theme, 'item'),
        legend: legendOption(theme, showLegend, 'top', measures.map((m) => m.label)),
        radar: {
          indicator: indicators,
          radius: '64%',
          center: ['50%', showLegend ? '56%' : '52%'],
          axisName: { color: theme.text, fontSize: 11 },
          splitLine: { lineStyle: { color: theme.grid } },
          splitArea: { show: false },
          axisLine: { lineStyle: { color: theme.grid } },
        },
        series: [{ type: 'radar', data: seriesData, emphasis: { lineStyle: { width: 3 } } }],
      };
    }

    case 'scatter': {
      const dim = dims[0];
      const first = measures[0];
      if (!first) return null;
      if (measures.length >= 2) {
        const xMeasure = measures[0];
        const yMeasure = measures[1];
        const groups = dim ? [...new Set(rows.map((row) => String(row[dim.key] ?? '未分类')))] : ['数据'];
        const series = groups.map((groupName, index) => ({
          name: groupName,
          type: 'scatter',
          symbolSize: 10,
          itemStyle: { color: palette[index % palette.length], opacity: 0.82 },
          data: rows
            .filter((row) => !dim || String(row[dim.key] ?? '未分类') === groupName)
            .map((row) => ({
              value: [Number(row[xMeasure.key]) || 0, Number(row[yMeasure.key]) || 0],
              name: dim ? `${groupName}` : '',
            })),
        }));
        const showLegend = st.showLegend !== false && Boolean(dim) && groups.length > 1;
        return {
          tooltip: tooltipOption(theme, 'item', {
            formatter: (params: any) => {
              const [x, y] = params.value as number[];
              return `${params.marker}${params.name || ''}<br/>${xMeasure.label}：<b>${formatValue(x, xMeasure.format, {})}</b><br/>${yMeasure.label}：<b>${formatValue(y, yMeasure.format, {})}</b>`;
            },
          }),
          legend: legendOption(theme, showLegend, 'top'),
          grid: { left: 8, right: 18, top: showLegend ? 36 : 16, bottom: 6, containLabel: true },
          xAxis: { ...valueAxisOption(theme), name: xMeasure.label, nameTextStyle: { color: theme.muted, fontSize: 11 } },
          yAxis: { ...valueAxisOption(theme), name: yMeasure.label, nameTextStyle: { color: theme.muted, fontSize: 11 } },
          series,
        };
      }
      if (!dim) return null;
      const categories = buildCategories(dims, rows);
      const rowByCategory = new Map<string, Record<string, any>>();
      rows.forEach((row) => {
        const label = dims.map((item) => (row[item.key] === null || row[item.key] === undefined ? '空' : String(row[item.key]))).join(' / ');
        rowByCategory.set(label, row);
      });
      return {
        tooltip: tooltipOption(theme, 'item', {
          formatter: (params: any) => `${params.marker}${params.name}<br/>${first.label}：<b>${formatValue(params.value?.[1] ?? params.value, first.format, {})}</b>`,
        }),
        grid: { left: 8, right: 18, top: 18, bottom: 6, containLabel: true },
        xAxis: categoryAxisOption(theme, categories),
        yAxis: valueAxisOption(theme),
        series: [
          {
            name: first.label,
            type: 'scatter',
            symbolSize: 10,
            itemStyle: { color: palette[0], opacity: 0.82 },
            data: categories.map((label) => {
              const value = rowByCategory.get(label)?.[first.key];
              return [label, value === null || value === undefined ? 0 : Number(value)];
            }),
          },
        ],
      };
    }

    default:
      return null;
  }
}
