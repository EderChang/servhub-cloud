import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import { BI_CHART_COLORS, chartColor, chartNumber, chartTheme } from './chartTheme';

interface PieChartProps {
  title?: string;
  data: Array<{
    name: string;
    value: number;
  }>;
  radius?: [string, string];
  roseType?: boolean;
  height?: number | string;
  loading?: boolean;
  color?: string[];
}

export default function PieChart({
  title,
  data,
  radius = ['50%', '68%'],
  roseType = false,
  height = '100%',
  loading = false,
  color,
}: PieChartProps) {
  const { token } = theme.useToken();
  const option = useMemo(() => {
    if (!data || data.length === 0) {
      return {};
    }

    const total = data.reduce((sum, item) => sum + item.value, 0);
    if (total === 0) return {};

    const visual = chartTheme(token);
    return {
      textStyle: visual.textStyle,
      animationDuration: 300,
      animationEasing: 'cubicOut',
      tooltip: {
        ...visual.tooltip,
        trigger: 'item',
        renderMode: 'richText',
        formatter: ({ name, value, percent }: { name: string; value: number; percent: number }) =>
          `${name}\n${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} (${percent}%)`,
      },
      legend: {
        ...visual.legend,
        bottom: 0,
      },
      color: color?.length ? color.map((value, index) => chartColor(value, index)) : BI_CHART_COLORS,
      title: radius[0] !== '0%' && !roseType ? {
        text: chartNumber(total),
        subtext: '总计',
        left: 'center',
        top: 'middle',
        textVerticalAlign: 'top',
        padding: 0,
        itemGap: 6,
        textStyle: { color: token.colorText, fontFamily: token.fontFamily, fontSize: 20, fontWeight: 600 },
        subtextStyle: { color: token.colorTextSecondary, fontFamily: token.fontFamily, fontSize: 11 },
      } : undefined,
      series: [
        {
          type: 'pie',
          radius,
          top: 0,
          bottom: 0,
          roseType,
          avoidLabelOverlap: true,
          minAngle: 2,
          itemStyle: {
            borderRadius: 3,
            borderColor: token.colorBgContainer,
            borderWidth: 2,
          },
          label: {
            show: false,
          },
          emphasis: {
            scale: false,
            focus: 'self',
          },
          data,
        },
      ],
    };
  }, [data, radius, roseType, color, token]);

  const hasData = data.length > 0 && data.some((item) => item.value > 0);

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
