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
}

const DEFAULT_COLORS = [
  '#4b72b8',
  '#3e8c84',
  '#b99750',
  '#8373ae',
  '#b8707b',
  '#5d99ad',
  '#7d897e',
  '#8b919c',
];

const LEGACY_COLORS = ['#1677ff', '#52c41a', '#faad14', '#722ed1', '#13c2c2', '#eb2f96', '#fa541c', '#2f54eb'];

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
        trigger: 'axis',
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
        const legacyIndex = LEGACY_COLORS.indexOf(s.color?.toLowerCase() ?? '');
        const color = legacyIndex >= 0
          ? DEFAULT_COLORS[legacyIndex]
          : s.color?.toLowerCase() === '#fa8c16'
            ? DEFAULT_COLORS[2]
            : s.color || DEFAULT_COLORS[i % DEFAULT_COLORS.length];
        return {
          name: s.name,
          type: 'bar',
          stack: stacked ? 'total' : undefined,
          data: s.data,
          itemStyle: {
            color: {
              type: 'linear',
              x: horizontal ? 0 : 0,
              y: horizontal ? 0 : 1,
              x2: horizontal ? 1 : 0,
              y2: horizontal ? 0 : 0,
              colorStops: [
                { offset: 0, color },
                { offset: 1, color: `${color}99` },
              ],
            },
            borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
          },
          barMaxWidth: 40,
          emphasis: { focus: 'series' },
          animationDelay: i * 80,
        };
      }),
    };
  }, [categories, series, xAxisLabelRotate, horizontal, stacked, yAxisFormatter, token]);

  const hasData = categories.length > 0 && series.length > 0 && series.some((s) => s.data.length > 0);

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
      {hasData ? (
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
      )}
    </Card>
  );
}
