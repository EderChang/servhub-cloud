import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';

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
  stacked?: boolean;
  height?: number | string;
  loading?: boolean;
  yAxisFormatter?: (value: number) => string;
  /** 由外层卡片承载标题与操作时使用，仅渲染图表本体 */
  plain?: boolean;
}

const DEFAULT_COLORS = [
  '#1677ff',
  '#52c41a',
  '#faad14',
  '#722ed1',
  '#13c2c2',
  '#eb2f96',
  '#fa541c',
  '#2f54eb',
];

export default function BarChart({
  title,
  categories,
  series,
  xAxisLabelRotate = 0,
  horizontal = false,
  stacked = false,
  height = '100%',
  loading = false,
  yAxisFormatter,
  plain = false,
}: BarChartProps) {
  const { token } = theme.useToken();
  const option = useMemo(() => {
    if (!categories || categories.length === 0 || !series || series.length === 0) {
      return {};
    }

    return {
      animationDuration: 650,
      animationEasing: 'cubicOut',
      tooltip: {
        trigger: 'item',
        confine: false,
        appendToBody: true,
        extraCssText: 'max-width: 380px; white-space: normal; z-index: 10000;',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#fff' },
        axisPointer: {
          type: 'shadow',
        },
      },
      legend: {
        top: 0,
        type: 'scroll',
        icon: 'roundRect',
        itemWidth: 14,
        itemHeight: 7,
        textStyle: { color: token.colorTextSecondary },
      },
      grid: {
        left: 50,
        right: 20,
        top: 40,
        bottom: 40,
      },
      xAxis: horizontal
        ? {
            type: 'value',
            axisLabel: {
              color: token.colorTextSecondary,
              formatter: yAxisFormatter || ((v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : v)),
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
            },
            axisTick: { show: false },
            axisLine: { lineStyle: { color: token.colorBorderSecondary } },
          },
      yAxis: horizontal
        ? {
            type: 'category',
            data: categories,
            axisLabel: {
              fontSize: 11,
              color: token.colorTextSecondary,
            },
          }
        : {
            type: 'value',
            axisLabel: {
              color: token.colorTextSecondary,
              formatter: yAxisFormatter || ((v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : v)),
            },
            splitLine: {
              lineStyle: {
                type: 'dashed',
                color: token.colorSplit,
              },
            },
          },
      series: series.map((s, i) => {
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
          barMaxWidth: 40,
          emphasis: { focus: 'series' },
          animationDelay: i * 80,
        };
      }),
    };
  }, [categories, series, xAxisLabelRotate, horizontal, stacked, yAxisFormatter, token]);

  const hasData = categories.length > 0 && series.length > 0 && series.some((s) => s.data.length > 0);

  const chartContent = hasData ? (
    <VisibleEChart
      option={option}
      opts={{ renderer: 'canvas' }}
      notMerge
      lazyUpdate
      style={{ width: '100%', height, minHeight: 0, flex: 1 }}
    />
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
