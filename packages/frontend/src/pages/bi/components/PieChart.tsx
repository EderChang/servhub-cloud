import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import { createValueFormatter, formatMetricNumber, type MetricFormatHint } from '../chartFormat';

interface PieChartProps {
  title?: string;
  data: Array<{
    name: string;
    value: number;
  }>;
  radius?: [string, string];
  /** 饼图中心位置，给底部图例留出空间；默认略偏上 */
  center?: [string, string];
  roseType?: boolean;
  height?: number | string;
  loading?: boolean;
  color?: string[];
  /** 当前指标字段的类型信息，用于中心合计与提示框按字段格式化 */
  metric?: MetricFormatHint;
  /** 环形中心的合计文案，默认「合计」 */
  totalLabel?: string;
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

/** 图例最多显示的字数：再长就把图例撑到环上，完整名称放在提示框里 */
const LEGEND_LABEL_MAX = 12;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 图例名称过长时从中间省略：店铺名的区分信息通常在结尾（华东一店 / 华南二店），
 * 只截尾部会让多个图例看起来一模一样。
 */
function truncateLabel(text: string): string {
  if (text.length <= LEGEND_LABEL_MAX) return text;
  const head = text.slice(0, Math.ceil((LEGEND_LABEL_MAX - 1) / 2));
  const tail = text.slice(-Math.floor((LEGEND_LABEL_MAX - 1) / 2));
  return `${head}…${tail}`;
}

export default function PieChart({
  title,
  data,
  radius = ['40%', '70%'],
  center = ['50%', '44%'],
  roseType = false,
  height = '100%',
  loading = false,
  color,
  metric,
  totalLabel = '合计',
  plain = false,
}: PieChartProps) {
  const { token } = theme.useToken();
  const formatValue = useMemo(() => createValueFormatter(metric), [metric]);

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
        // 提示框显示完整名称与完整数值，图例里被截断的名称在这里能看全
        formatter: (params: any) => {
          const rawValue = Array.isArray(params.value) ? params.value[0] : params.value;
          const name = escapeHtml(String(params.name ?? ''));
          const percent = Number(params.percent ?? 0);
          return `${name}<br/>${formatValue(Number(rawValue))}（${percent.toFixed(1)}%）`;
        },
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
        // 不加 type:scroll：结构分布面板窄，滚动图例一次只能看到两三项，
        // 改为自动换行，8 个主体能在底部完整铺开
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 10,
        textStyle: { color: token.colorTextSecondary, fontSize: 11 },
        formatter: (name: string) => truncateLabel(name),
      },
      color: color || DEFAULT_COLORS,
      series: [
        {
          type: 'pie',
          // 中心可调，给底部图例留出空间，避免环体与图例重叠
          center,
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
              fontSize: 12,
              fontWeight: 'bold',
            },
          },
          data,
        },
      ],
      graphic: radius[0] !== '0%'
        ? {
            type: 'text',
            left: 'center',
            top: center[1],
            silent: true,
            style: {
              // 合计按指标口径缩写（1.2亿 / 88.5% / 1,234），长数字不再撑破环心
              text: `{value|${formatMetricNumber(total, { compact: true })}}\n{label|${totalLabel}}`,
              align: 'center',
              verticalAlign: 'middle',
              rich: {
                value: { fill: token.colorText, fontSize: 18, fontWeight: 700, lineHeight: 25 },
                label: { fill: token.colorTextSecondary, fontSize: 12, fontWeight: 400, lineHeight: 18 },
              },
            },
          }
        : undefined,
    };
  }, [data, radius, center, roseType, color, metric, totalLabel, formatValue, token]);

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
