import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import {
  createAxisFormatter,
  createValueFormatter,
  estimateTextWidth,
  resolveAxisTickLabels,
  resolveCategoryLabelWidth,
  type MetricFormatHint,
} from '../chartFormat';
import {
  LEGEND_ROW_HEIGHT,
  dropEmptySeries,
  estimateLegendRows,
  truncateLegendLabel,
  useElementWidth,
} from '../chartLegend';

interface BarChartProps {
  title?: string;
  categories: string[];
  series: Array<{
    name: string;
    data: number[];
    color?: string;
  }>;
  xAxisLabelRotate?: number;
  horizontal?: boolean;
  /** 横向柱状图是否让第一个类目显示在最上方（排行场景用，第一名置顶） */
  inverseCategories?: boolean;
  stacked?: boolean;
  height?: number | string;
  loading?: boolean;
  yAxisFormatter?: (value: number) => string;
  /** 当前指标字段的类型信息，用于坐标轴按字段自适应（金额 / 百分比 / 计数） */
  metric?: MetricFormatHint;
  /** 在柱子顶端/末端直接显示数值（导出快照为静态图片后也能看到实际数据） */
  showDataLabels?: boolean;
  /** 由外层卡片承载标题与操作时使用，仅渲染图表本体 */
  plain?: boolean;
}

const DEFAULT_COLORS = [
  '#0085d0',
  '#8fc31e',
  '#0098ad',
  '#fdcd00',
  '#a6165f',
  '#7f4f21',
  '#66b6e3',
  '#bcdb78',
  '#66c1ce',
  '#fee166',
  '#ca739f',
  '#b2957a',
];

export default function BarChart({
  title,
  categories,
  series,
  xAxisLabelRotate = 0,
  horizontal = false,
  inverseCategories = false,
  stacked = false,
  height = '100%',
  loading = false,
  yAxisFormatter,
  metric,
  showDataLabels = false,
  plain = false,
}: BarChartProps) {
  const { token } = theme.useToken();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();

  // 整段无数据的分组（店铺等）不参与绘制与图例；单系列保持原样
  const visibleSeries = useMemo(() => dropEmptySeries(series ?? []), [series]);

  const axisFormatter = useMemo(
    () => yAxisFormatter ?? createAxisFormatter(metric),
    [yAxisFormatter, metric],
  );
  const formatValue = useMemo(() => createValueFormatter(metric), [metric]);

  // 图例改为折行不翻页：行数随容器宽度与名称长度自适应，绘图区相应下移
  const legendRows = useMemo(
    () => estimateLegendRows(visibleSeries.map((s) => s.name), containerWidth),
    [visibleSeries, containerWidth],
  );
  const legendHeight = 12 + legendRows * LEGEND_ROW_HEIGHT;

  // 竖向柱：左侧数值刻度宽度随格式化结果变化；横向柱：类目标签宽度随最长名称变化。
  const gridLeft = useMemo(() => {
    if (horizontal) return 8;
    const values: number[] = [];
    for (const item of series ?? []) {
      for (const value of item.data ?? []) {
        if (Number.isFinite(value)) values.push(Number(value));
      }
    }
    const labels = resolveAxisTickLabels(values, axisFormatter);
    const widest = labels.reduce((width, label) => Math.max(width, estimateTextWidth(label)), 0);
    return Math.min(96, Math.max(44, widest + 16));
  }, [horizontal, series, axisFormatter]);

  const categoryLabelWidth = useMemo(
    () => resolveCategoryLabelWidth(categories ?? []),
    [categories],
  );

  const option = useMemo(() => {
    if (!categories || categories.length === 0 || visibleSeries.length === 0) {
      return {};
    }

    return {
      animationDuration: 650,
      animationEasing: 'cubicOut',
      tooltip: {
        // 排行场景用 axis 触发，鼠标落在柱子上就能看到完整类目名（长店铺名不再省略）
        trigger: 'axis',
        confine: false,
        appendToBody: true,
        extraCssText: 'max-width: 380px; white-space: normal; z-index: 10000;',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#fff' },
        valueFormatter: (value: unknown) => formatValue(Number(value)),
        axisPointer: {
          type: 'shadow',
        },
      },
      legend: {
        top: 0,
        // 折行而不是翻页：导出快照是静态图，翻页图例会丢掉后面几页的分组
        type: 'plain',
        icon: 'roundRect',
        itemWidth: 14,
        itemHeight: 7,
        itemGap: 12,
        textStyle: { color: token.colorTextSecondary, fontSize: 11 },
        // 超长名称省略显示，完整名称在提示框 / 数据标签中可见
        formatter: truncateLegendLabel,
      },
      // 横向柱状图用 containLabel 把类目名算进绘图区，长名称换行也不会被画布裁掉
      grid: horizontal
        ? { left: gridLeft, right: 24, top: Math.max(30, legendHeight), bottom: 8, containLabel: true }
        : { left: gridLeft, right: 20, top: Math.max(40, legendHeight + 10), bottom: 40 },
      xAxis: horizontal
        ? {
            type: 'value',
            axisLabel: {
              color: token.colorTextSecondary,
              formatter: axisFormatter,
              hideOverlap: true,
            },
            splitLine: {
              lineStyle: {
                type: 'dashed',
                color: token.colorSplit,
              },
            },
          }
        : {
            type: 'category',
            data: categories,
            axisLabel: {
              rotate: xAxisLabelRotate,
              fontSize: 11,
              color: token.colorTextSecondary,
              hideOverlap: true,
            },
            axisTick: { show: false },
            axisLine: { lineStyle: { color: token.colorBorderSecondary } },
          },
      yAxis: horizontal
        ? {
            type: 'category',
            data: categories,
            // 排行默认把值最大的放在最下面，读起来是倒序；inverse 后第一名置顶
            inverse: inverseCategories,
            axisLabel: {
              fontSize: 11,
              color: token.colorTextSecondary,
              // 全部类目都要显示；超长名称按宽度自动换行，而不是省略或溢出画布
              interval: 0,
              width: categoryLabelWidth,
              overflow: 'break',
              lineHeight: 14,
              margin: 8,
            },
            axisTick: { show: false },
            axisLine: { lineStyle: { color: token.colorBorderSecondary } },
          }
        : {
            type: 'value',
            axisLabel: {
              color: token.colorTextSecondary,
              formatter: axisFormatter,
            },
            splitLine: {
              lineStyle: {
                type: 'dashed',
                color: token.colorSplit,
              },
            },
          },
      series: visibleSeries.map((s, i) => {
        const color = s.color || DEFAULT_COLORS[i % DEFAULT_COLORS.length];
        return {
          name: s.name,
          type: 'bar',
          stack: stacked ? 'total' : undefined,
          data: s.data,
          itemStyle: {
            color: {
              type: 'linear',
              // 竖向柱：(0,1) → (0,0) 自下而上；横向柱：(0,0) → (1,0) 自左而右。
              // x 与 y2 两种方向下都是 0，无需写成恒等三元。
              x: 0,
              y: horizontal ? 0 : 1,
              x2: horizontal ? 1 : 0,
              y2: 0,
              colorStops: [
                { offset: 0, color },
                { offset: 1, color: `${color}99` },
              ],
            },
            borderRadius: stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
          },
          // 数据标签：导出快照为静态图后仍能看到实际数值；0 值不显示避免撑爆画面
          label: showDataLabels
            ? {
                show: true,
                position: horizontal ? 'right' : stacked ? 'inside' : 'top',
                fontSize: 10,
                color: stacked ? '#fff' : token.colorTextSecondary,
                formatter: (params: { value: unknown }) => {
                  const value = Number(params.value);
                  return Number.isFinite(value) && value !== 0 ? formatValue(value) : '';
                },
              }
            : undefined,
          barMaxWidth: 40,
          emphasis: { focus: 'series' },
          animationDelay: i * 80,
        };
      }),
    };
  }, [
    categories,
    visibleSeries,
    xAxisLabelRotate,
    horizontal,
    inverseCategories,
    stacked,
    axisFormatter,
    formatValue,
    gridLeft,
    categoryLabelWidth,
    legendHeight,
    showDataLabels,
    token,
  ]);

  const hasData = categories.length > 0 && visibleSeries.length > 0 && visibleSeries.some((s) => s.data.length > 0);

  const chartContent = hasData ? (
    <div ref={containerRef} style={{ width: '100%', minHeight: 0, flex: 1, display: 'flex', flexDirection: 'column' }}>
      <VisibleEChart
        option={option}
        opts={{ renderer: 'canvas' }}
        notMerge
        lazyUpdate
        style={{ width: '100%', height, minHeight: 0, flex: 1 }}
      />
    </div>
  ) : (
    <Empty
      description="暂无数据"
      style={{
        minHeight: 0,
        flex: 1,
        margin: 0,
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
      }}
    />
  );

  if (plain) {
    return (
      <div className="bi-chart-plain">
        {chartContent}
      </div>
    );
  }

  return (
    <Card
      className="bi-visual-card"
      title={title}
      size="small"
      loading={loading}
      style={{ height: '100%', minHeight: 0, overflow: 'hidden' }}
      styles={{
        body: {
          height: title ? 'calc(100% - 40px)' : '100%',
          minHeight: 0,
          padding: '8px 12px 12px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        },
      }}
    >
      {chartContent}
    </Card>
  );
}
