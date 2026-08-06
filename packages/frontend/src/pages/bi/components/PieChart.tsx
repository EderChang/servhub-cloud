import { useMemo } from 'react';
import { Card, Empty } from 'antd';
import ReactECharts from 'echarts-for-react';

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

export default function PieChart({
  title,
  data,
  radius = ['40%', '70%'],
  roseType = false,
  height = '100%',
  loading = false,
  color,
}: PieChartProps) {
  const option = useMemo(() => {
    if (!data || data.length === 0) {
      return {};
    }

    const total = data.reduce((sum, item) => sum + item.value, 0);
    if (total === 0) return {};

    return {
      animationDuration: 700,
      animationEasing: 'cubicOut',
      tooltip: {
        trigger: 'item',
        formatter: '{b}: {c} ({d}%)',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#fff' },
      },
      legend: {
        bottom: 0,
        type: 'scroll',
      },
      color: color || DEFAULT_COLORS,
      graphic: radius[0] !== '0%'
        ? [{
            type: 'text',
            left: 'center',
            top: '38%',
            style: {
              text: `${total.toLocaleString('zh-CN')}\n总计`,
              textAlign: 'center',
              fill: '#334155',
              fontSize: 18,
              fontWeight: 700,
              lineHeight: 25,
            },
          }]
        : [],
      series: [
        {
          type: 'pie',
          radius,
          roseType,
          avoidLabelOverlap: false,
          itemStyle: {
            borderRadius: 6,
            borderColor: '#fff',
            borderWidth: 2,
          },
          label: {
            show: false,
          },
          emphasis: {
            scale: true,
            scaleSize: 8,
            label: {
              show: true,
              fontSize: 14,
              fontWeight: 'bold',
            },
          },
          data,
        },
      ],
    };
  }, [data, radius, roseType, color]);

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
