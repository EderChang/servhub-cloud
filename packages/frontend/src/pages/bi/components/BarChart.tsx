import { useMemo } from 'react';
import { Card, Empty } from 'antd';
import ReactECharts from 'echarts-for-react';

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
  height?: number;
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

export default function BarChart({
  title,
  categories,
  series,
  xAxisLabelRotate = 0,
  horizontal = false,
  height = 340,
  loading = false,
  yAxisFormatter,
}: BarChartProps) {
  const option = useMemo(() => {
    if (!categories || categories.length === 0 || !series || series.length === 0) {
      return {};
    }

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'shadow',
        },
      },
      legend: {
        top: 0,
        type: 'scroll',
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
              formatter: yAxisFormatter || ((v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : v)),
            },
            splitLine: {
              lineStyle: {
                type: 'dashed',
                color: '#f0f0f0',
              },
            },
          }
        : {
            type: 'category',
            data: categories,
            axisLabel: {
              rotate: xAxisLabelRotate,
              fontSize: 11,
            },
          },
      yAxis: horizontal
        ? {
            type: 'category',
            data: categories,
            axisLabel: {
              fontSize: 11,
            },
          }
        : {
            type: 'value',
            axisLabel: {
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
          type: 'bar',
          data: s.data,
          itemStyle: {
            color,
            borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
          },
          barMaxWidth: 40,
        };
      }),
    };
  }, [categories, series, xAxisLabelRotate, horizontal, yAxisFormatter]);

  const hasData = categories.length > 0 && series.length > 0 && series.some((s) => s.data.length > 0);

  return (
    <Card title={title} size="small" loading={loading}>
      {hasData ? (
        <ReactECharts option={option} style={{ height }} />
      ) : (
        <Empty description="暂无数据" style={{ padding: 40 }} />
      )}
    </Card>
  );
}
