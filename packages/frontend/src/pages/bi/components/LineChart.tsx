import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import {
  createAxisFormatter,
  createValueFormatter,
  estimateTextWidth,
  resolveAxisTickLabels,
  type MetricFormatHint,
} from '../chartFormat';
import {
  LEGEND_ROW_HEIGHT,
  dropEmptySeries,
  estimateLegendRows,
  truncateLegendLabel,
  useElementWidth,
} from '../chartLegend';

interface LineChartProps {
  title?: string;
  categories: string[];
  series: Array<{
    name: string;
    data: number[];
    color?: string;
  }>;
  xAxisLabelRotate?: number;
  smooth?: boolean;
  showArea?: boolean;
  area?: boolean;
  height?: number | string;
  loading?: boolean;
  yAxisFormatter?: (value: number) => string;
  /** 当前指标字段的类型信息，用于坐标轴按字段自适应（金额 / 百分比 / 计数） */
  metric?: MetricFormatHint;
  /** 在折线数据点上直接显示数值（导出快照为静态图片后也能看到实际数据） */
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

export default function LineChart({
  title,
  categories,
  series,
  xAxisLabelRotate = 0,
  smooth = true,
  showArea = true,
  area,
  height = '100%',
  loading = false,
  yAxisFormatter,
  metric,
  showDataLabels = false,
  plain = false,
}: LineChartProps) {
  const { token } = theme.useToken();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();

  // 整段无数据的分组（店铺等）不参与绘制与图例；单系列保持原样
  const visibleSeries = useMemo(() => dropEmptySeries(series ?? []), [series]);

  // 坐标轴刻度按当前指标字段自适应：百分比字段出百分数，金额上亿出「亿」，
  // 小数量级保留小数，不再统一按「万」处理。
  const axisFormatter = useMemo(
    () => yAxisFormatter ?? createAxisFormatter(metric),
    [yAxisFormatter, metric],
  );
  const formatValue = useMemo(
    () => createValueFormatter(metric),
    [metric],
  );

  // 左侧刻度宽度按格式化后的最长文本算，避免「1234.6万」被 50px 的固定边距截断
  const gridLeft = useMemo(() => {
    const values: number[] = [];
    for (const item of series ?? []) {
      for (const value of item.data ?? []) {
        if (Number.isFinite(value)) values.push(Number(value));
      }
    }
    const labels = resolveAxisTickLabels(values, axisFormatter);
    const widest = labels.reduce((width, label) => Math.max(width, estimateTextWidth(label)), 0);
    return Math.min(96, Math.max(44, widest + 16));
  }, [series, axisFormatter]);

  // 图例折行不翻页：行数自适应容器宽度，绘图区相应下移
  const legendRows = useMemo(
    () => estimateLegendRows(visibleSeries.map((s) => s.name), containerWidth),
    [visibleSeries, containerWidth],
  );
  const legendHeight = 12 + legendRows * LEGEND_ROW_HEIGHT;

  const option = useMemo(() => {
    if (!categories || categories.length === 0 || visibleSeries.length === 0) {
      return {};
    }

    return {
      animationDuration: 700,
      animationEasing: 'cubicOut',
      tooltip: {
        trigger: 'axis',
        // 图表容器是 overflow:hidden，tooltip 留在容器里时，内容一多就会被裁掉。
        // 挂到 body 上并限制最大宽度，长店铺名换行而不是撑到容器外。
        confine: false,
        appendToBody: true,
        extraCssText: 'max-width: 380px; white-space: normal; z-index: 10000;',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#fff' },
        // 提示框保留完整数值（带千分位 / 百分比），刻度才做缩写
        valueFormatter: (value: unknown) => formatValue(Number(value)),
        axisPointer: {
          type: 'cross',
          label: {
            backgroundColor: '#6a7985',
          },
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
        formatter: truncateLegendLabel,
      },
      grid: {
        left: gridLeft,
        right: 20,
        top: Math.max(40, legendHeight + 10),
        bottom: 40,
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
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
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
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
          type: 'line',
          data: s.data,
          smooth,
          showSymbol: showDataLabels ? true : false,
          symbol: 'circle',
          symbolSize: 7,
          lineStyle: {
            width: 2.5,
            color,
          },
          itemStyle: { color },
          // 数据标签：导出快照为静态图后仍能看到实际数值；0 / 空值不显示
          label: showDataLabels
            ? {
                show: true,
                position: 'top',
                fontSize: 10,
                color: token.colorTextSecondary,
                formatter: (params: { value: unknown }) => {
                  const value = Number(params.value);
                  return Number.isFinite(value) && value !== 0 ? formatValue(value) : '';
                },
              }
            : undefined,
          emphasis: { focus: 'series', scale: true },
          areaStyle: (area ?? showArea)
            ? {
                color: {
                  type: 'linear',
                  x: 0,
                  y: 0,
                  x2: 0,
                  y2: 1,
                  colorStops: [
                    { offset: 0, color: `${color}40` },
                    { offset: 1, color: `${color}00` },
                  ],
                },
              }
            : undefined,
          animationDelay: i * 90,
        };
      }),
    };
  }, [categories, visibleSeries, xAxisLabelRotate, smooth, showArea, area, axisFormatter, formatValue, gridLeft, legendHeight, showDataLabels, token]);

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
