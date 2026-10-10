import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import { chartColor, chartNumber, chartTheme } from './chartTheme';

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

export default function LineChart({
  title,
  categories,
  series,
  xAxisLabelRotate = 0,
  smooth = false,
  showArea = false,
  area,
  height = '100%',
  loading = false,
  yAxisFormatter,
}: LineChartProps) {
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
          type: 'line',
          lineStyle: { color: token.colorTextQuaternary, type: 'dashed' },
        },
      },
      legend: {
        ...visual.legend,
        top: 0,
      },
      grid: visual.grid,
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: categories,
        axisLabel: {
          ...visual.axisLabel,
          rotate: xAxisLabelRotate,
        },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: token.colorBorderSecondary } },
      },
      yAxis: {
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
          type: 'line',
          data: s.data,
          smooth,
          showSymbol: categories.length === 1,
          symbol: 'circle',
          symbolSize: 5,
          lineStyle: {
            width: 2,
            color,
          },
          itemStyle: { color, borderColor: token.colorBgContainer, borderWidth: 1.5 },
          emphasis: { focus: 'series', scale: true },
          areaStyle: (area ?? showArea)
            ? {
                color,
                opacity: series.length > 1 ? 0.04 : 0.08,
              }
            : undefined,
          animationDelay: i * 30,
        };
      }),
    };
  }, [categories, series, xAxisLabelRotate, smooth, showArea, area, yAxisFormatter, token]);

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
