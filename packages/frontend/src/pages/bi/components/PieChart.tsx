import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';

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

export default function PieChart({
  title,
  data,
  radius = ['40%', '70%'],
  roseType = false,
  height = '100%',
  loading = false,
  color,
  plain = false,
}: PieChartProps) {
  const { token } = theme.useToken();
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
        // 与折线图一致：挂到 body，避免被卡片 overflow 裁掉
        confine: false,
        appendToBody: true,
        extraCssText: 'max-width: 360px; white-space: normal; z-index: 10000;',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#fff' },
      },
      legend: {
        bottom: 0,
        type: 'scroll',
        textStyle: { color: token.colorTextSecondary },
      },
      color: color || DEFAULT_COLORS,
      graphic: radius[0] !== '0%'
        ? {
            type: 'text',
            left: 'center',
            top: 'middle',
            silent: true,
            style: {
              text: `{value|${total.toLocaleString('zh-CN')}}\n{label|总计}`,
              align: 'center',
              verticalAlign: 'middle',
              rich: {
                value: { fill: token.colorText, fontSize: 18, fontWeight: 700, lineHeight: 25 },
                label: { fill: token.colorTextSecondary, fontSize: 12, fontWeight: 400, lineHeight: 18 },
              },
            },
          }
        : undefined,
      series: [
        {
          type: 'pie',
          radius,
          roseType,
          avoidLabelOverlap: false,
          itemStyle: {
            borderRadius: 6,
            borderColor: token.colorBgContainer,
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
  }, [data, radius, roseType, color, token]);

  const hasData = data.length > 0 && data.some((item) => item.value > 0);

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
