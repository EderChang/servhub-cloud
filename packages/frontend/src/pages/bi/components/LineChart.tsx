import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';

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
  plain = false,
}: LineChartProps) {
  const { token } = theme.useToken();
  const option = useMemo(() => {
    if (!categories || categories.length === 0 || !series || series.length === 0) {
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
        textStyle: { color: token.colorTextSecondary },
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
          color: token.colorTextSecondary,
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
  }, [categories, series, xAxisLabelRotate, smooth, showArea, area, yAxisFormatter, token]);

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
