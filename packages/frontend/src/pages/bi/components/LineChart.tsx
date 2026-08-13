import { useMemo } from 'react';
import { Card, Empty } from 'antd';
import ReactECharts from 'echarts-for-react';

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
}: LineChartProps) {
  const option = useMemo(() => {
    if (!categories || categories.length === 0 || !series || series.length === 0) {
      return {};
    }

    return {
      animationDuration: 700,
      animationEasing: 'cubicOut',
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#fff' },
        axisPointer: {
          type: 'cross',
          label: {
            backgroundColor: '#6a7985',
          },
        },
      },
      legend: {
        top: 0,
        type: 'scroll',
        icon: 'roundRect',
        itemWidth: 14,
        itemHeight: 7,
      },
      grid: {
        left: 50,
        right: 20,
        top: 40,
        bottom: 40,
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: categories,
        axisLabel: {
          rotate: xAxisLabelRotate,
          fontSize: 11,
          color: '#64748b',
        },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: '#e2e8f0' } },
      },
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: '#64748b',
          formatter: yAxisFormatter || ((v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : v)),
        },
        splitLine: {
          lineStyle: {
            type: 'dashed',
            color: '#f0f0f0',
          },
        },
      },
      series: series.map((s, i) => {
        const color = s.color || DEFAULT_COLORS[i % DEFAULT_COLORS.length];
        return {
          name: s.name,
          type: 'line',
          data: s.data,
          smooth,
          showSymbol: false,
          symbol: 'circle',
          symbolSize: 7,
          lineStyle: {
            width: 2.5,
            color,
          },
          itemStyle: { color },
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
  }, [categories, series, xAxisLabelRotate, smooth, showArea, area, yAxisFormatter]);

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
        <ReactECharts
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
