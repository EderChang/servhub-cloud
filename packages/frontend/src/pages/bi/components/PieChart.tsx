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
  height?: number;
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
  height = 340,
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
      tooltip: {
        trigger: 'item',
        formatter: '{b}: {c} ({d}%)',
      },
      legend: {
        bottom: 0,
        type: 'scroll',
      },
      color: color || DEFAULT_COLORS,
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
    <Card title={title} size="small" loading={loading}>
      {hasData ? (
        <ReactECharts option={option} style={{ height }} />
      ) : (
        <Empty description="暂无数据" style={{ padding: 40 }} />
      )}
    </Card>
  );
}
