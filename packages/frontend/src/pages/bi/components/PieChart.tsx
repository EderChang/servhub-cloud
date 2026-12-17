import { useMemo } from 'react';
import { Card, Empty, theme } from 'antd';
import VisibleEChart from './VisibleEChart';
import { createValueFormatter, formatMetricNumber, type MetricFormatHint } from '../chartFormat';
import {
  LEGEND_ROW_HEIGHT,
  estimateLegendRows,
  pickNonEmptyPieData,
  truncateLegendLabel,
  useElementWidth,
} from '../chartLegend';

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
  /** 在扇区外侧直接显示数值与占比（导出快照为静态图片后也能看到实际数据） */
  showDataLabels?: boolean;
  /** 环形中心的合计文案，默认「合计」 */
  totalLabel?: string;
  /** 由外层卡片承载标题与操作时使用，仅渲染图表本体 */
  plain?: boolean;
}

const DEFAULT_COLORS = [
  '#0085d0',
  '#8fc31e',
  '#0098ad',
  '#fdcd00',
  '#a6165f',
  '#7f4f21',
  '#66b6e3',
  '#bcdb78',
  '#66c1ce',
  '#fee166',
  '#ca739f',
  '#b2957a',
];

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
  showDataLabels = false,
  totalLabel = '合计',
  plain = false,
}: PieChartProps) {
  const { token } = theme.useToken();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();
  const formatValue = useMemo(() => createValueFormatter(metric), [metric]);

  // 无数据的主体（0 / 空值）不显示，图例与扇区一致
  const chartData = useMemo(() => pickNonEmptyPieData(data ?? []), [data]);

  const option = useMemo(() => {
    if (chartData.length === 0) {
      return {};
    }

    const total = chartData.reduce((sum, item) => sum + item.value, 0);
    if (total === 0) return {};

    // 图例折行不翻页：行数自适应容器宽度，环体相应上移/缩小避让；
    // 开数据标签时环体再收一档，给外部标签留出空间
    const legendRows = estimateLegendRows(chartData.map((item) => item.name), containerWidth);
    const outerPct = Math.max(52, 70 - (legendRows - 1) * 4);
    const effOuter = showDataLabels ? Math.min(outerPct, 60) : outerPct;
    const effRadius: [string, string] = (legendRows > 1 || showDataLabels)
      ? ['40%', `${effOuter}%`]
      : radius;
    const effCenter: [string, string] = legendPosition === 'bottom' && legendRows > 1
      ? [center[0], `${Math.max(36, parseFloat(center[1]) - (legendRows - 1) * 3)}%`]
      : center;

    const legendBase = {
      icon: 'circle',
      itemWidth: 8,
      itemHeight: 8,
      itemGap: legendPosition === 'right' ? 8 : 10,
      textStyle: { color: token.colorTextSecondary, fontSize: 11 },
      formatter: truncateLegendLabel,
    };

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
            // 折行/全量显示而不是翻页：导出快照是静态图，翻页会丢分组
            type: 'plain',
            itemGap: 8,
          }
        : {
            ...legendBase,
            // 自动换行（plain），导出快照里图例完整可见
            bottom: 0,
          },
      color: color || DEFAULT_COLORS,
      series: [
        {
          type: 'pie',
          center: effCenter,
          radius: effRadius,
          roseType,
          avoidLabelOverlap: true,
          itemStyle: {
            borderRadius: 6,
            borderColor: token.colorBgContainer,
            borderWidth: 2,
          },
          // 数据标签：显示在扇区外侧并用引线连接。
          // alignTo:'edge' 让标签贴容器边缘对齐（ECharts 官方推荐做法），
          // 不会把环体推离圆心导致窄卡片裁切；labelLayout.hideOverlap 兜底极端重叠。
          label: showDataLabels
            ? {
                show: true,
                position: 'outside',
                alignTo: 'edge',
                edgeDistance: 10,
                minMargin: 5,
                fontSize: 10,
                color: token.colorTextSecondary,
                formatter: (params: any) => {
                  const rawValue = Array.isArray(params.value) ? params.value[0] : params.value;
                  const percent = Number(params.percent ?? 0);
                  return `${formatValue(Number(rawValue))}（${percent.toFixed(0)}%）`;
                },
              }
            : { show: false },
          labelLine: showDataLabels
            ? { show: true, length: 12, length2: 0, maxSurfaceAngle: 80 }
            : { show: false },
          labelLayout: { hideOverlap: true },
          emphasis: {
            scale: true,
            scaleSize: 8,
            // 中心已经放了合计，hover 时再显示扇区名会叠在同一位置；
            // 名称和数值交给提示框，这里只放大扇区。
            label: { show: false },
          },
          data: chartData,
        },
      ],
      // 中心合计改用 title 渲染（跟随 center 的百分比坐标，resize 安全），
      // 不再占用首个扇区的标签位，所有扇区都能显示外置数据标签。
      title: {
        text: formatMetricNumber(total, { compact: true }),
        subtext: totalLabel,
        left: effCenter[0],
        top: effCenter[1],
        textAlign: 'center',
        textVerticalAlign: 'middle',
        itemGap: 3,
        textStyle: { fontSize: 17, fontWeight: 700, color: token.colorText },
        subtextStyle: { fontSize: 11, color: token.colorTextSecondary },
      },
    };
  }, [chartData, radius, center, legendPosition, roseType, color, metric, showDataLabels, totalLabel, formatValue, token, containerWidth]);

  const hasData = chartData.length > 0;

  const chartContent = hasData ? (
    <div ref={containerRef} style={{ width: '100%', minHeight: 0, flex: 1, display: 'flex', flexDirection: 'column' }}>
      <VisibleEChart
        option={option}
        opts={{ renderer: 'canvas' }}
        notMerge
        lazyUpdate
        style={{ width: '100%', height, minHeight: 0, flex: 1 }}
      />
    </div>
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
