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
  /** 饼图中心位置；横向布局（图例在右）时通常是 ['30%', '50%'] */
  center?: [string, string];
  /** 图例位置：面板又矮又宽时用 right，把图例竖排在右侧，避免环体被图例压住 */
  legendPosition?: 'bottom' | 'right';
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
  '#7c3aed',
  '#ea580c',
  '#059669',
  '#e11d48',
  '#4096ff',
  '#a78bfa',
  '#d97706',
  '#34d399',
  '#fb7185',
  '#4096ff',
  '#c026d3',
];

/** 图例最多显示的字数：再长就把图例撑到环上，完整名称放在提示框里 */
const LEGEND_LABEL_MAX = 12;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 图例名称过长时保留开头、省略结尾。
 * 主体名的区分信息主要在开头（品牌 / 门店名），中间省略会把品牌一起截掉，
 * 图例反而分不清是哪个主体；完整名称放在悬浮提示里。
 */
function truncateLabel(text: string): string {
  return text.length <= LEGEND_LABEL_MAX ? text : `${text.slice(0, LEGEND_LABEL_MAX - 1)}…`;
}

export default function PieChart({
  title,
  data,
  radius = ['40%', '70%'],
  center = ['50%', '44%'],
  legendPosition = 'bottom',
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

    const legendBase = {
      icon: 'circle',
      itemWidth: 8,
      itemHeight: 8,
      itemGap: legendPosition === 'right' ? 8 : 10,
      textStyle: { color: token.colorTextSecondary, fontSize: 11 },
      formatter: (name: string) => truncateLabel(name),
    };

    const centerLabelRich = {
      value: { fill: token.colorText, fontSize: 17, fontWeight: 700, lineHeight: 23 },
      label: { fill: token.colorTextSecondary, fontSize: 11, fontWeight: 400, lineHeight: 16 },
    };
    const centerLabelText = `{value|${formatMetricNumber(total, { compact: true })}}\n{label|${totalLabel}}`;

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
      legend: legendPosition === 'right'
        ? {
            ...legendBase,
            // 面板窄而矮：竖排图例贴右边、整体垂直居中，环体固定在左侧，
            // 两者各占一半宽度，谁都不会压到谁。
            orient: 'vertical',
            right: 0,
            top: 'middle',
            type: 'scroll',
            itemGap: 8,
          }
        : {
            ...legendBase,
            // 不加 type:scroll：滚动图例一次只能看到两三项，改为自动换行
            bottom: 0,
          },
      color: color || DEFAULT_COLORS,
      series: [
        {
          type: 'pie',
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
            // 中心合计用首个扇区的 label 渲染：position:center 会自动跟随 center，
            // 不像 graphic 的 top 百分比那样整体下沉、把数字压到环体上。
            show: false,
            position: 'center',
          },
          labelLine: { show: false },
          emphasis: {
            scale: true,
            scaleSize: 8,
            // 中心已经放了合计，hover 时再显示扇区名会叠在同一位置；
            // 名称和数值交给提示框，这里只放大扇区。
            label: { show: false },
          },
          data: data.map((item, index) => (index === 0
            ? {
                ...item,
                label: {
                  show: true,
                  position: 'center',
                  formatter: centerLabelText,
                  rich: centerLabelRich,
                },
              }
            : item)),
        },
      ],
    };
  }, [data, radius, center, legendPosition, roseType, color, metric, totalLabel, formatValue, token]);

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
