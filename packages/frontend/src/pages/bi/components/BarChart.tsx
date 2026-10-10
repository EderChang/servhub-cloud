import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import { chartColor, chartNumber, chartTheme } from './chartTheme';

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

    const visual = chartTheme(token);
    return {
      textStyle: visual.textStyle,
      animationDuration: 300,
      animationEasing: 'cubicOut',
      tooltip: {
        ...visual.tooltip,
        trigger: 'axis',
        axisPointer: {
          type: 'shadow',
          shadowStyle: { color: token.colorFillQuaternary },
        },
      },
      legend: {
        ...visual.legend,
        top: 0,
      },
      grid: visual.grid,
      xAxis: horizontal
        ? {
            type: 'value',
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              ...visual.axisLabel,
              formatter: yAxisFormatter || chartNumber,
            },
            splitNumber: 4,
            splitLine: visual.splitLine,
          }
        : {
            type: 'category',
            data: categories,
            axisLabel: {
              ...visual.axisLabel,
              rotate: xAxisLabelRotate,
            },
            axisTick: { show: false },
            axisLine: { lineStyle: { color: token.colorBorderSecondary } },
          },
      yAxis: horizontal
        ? {
            type: 'category',
            data: categories,
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              ...visual.axisLabel,
              width: 110,
              overflow: 'truncate',
            },
          }
        : {
            type: 'value',
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              ...visual.axisLabel,
              formatter: yAxisFormatter || chartNumber,
            },
            splitNumber: 4,
            splitLine: visual.splitLine,
          },
      series: series.map((s, i) => {
        const color = chartColor(s.color, i);
        return {
          name: s.name,
          type: 'bar',
          stack: stacked ? 'total' : undefined,
          data: s.data,
          itemStyle: {
            color,
            borderRadius: stacked ? 0 : horizontal ? [0, 3, 3, 0] : [3, 3, 0, 0],
          },
          barMaxWidth: 28,
          barCategoryGap: '40%',
          emphasis: { focus: 'series' },
          animationDelay: i * 30,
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
