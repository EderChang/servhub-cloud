import { ComponentProps, CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import ReactECharts from 'echarts-for-react';

type VisibleEChartProps = ComponentProps<typeof ReactECharts> & {
  style?: CSSProperties;
};

/**
 * 图表容器：先把尺寸量准再初始化 ECharts，并在容器尺寸变化时强制 resize。
 *
 * 背景：ECharts 只在初始化那一刻读容器宽高。看板里组件是绝对定位 + 依赖
 * 容器宽度算出来的，首帧宽度常常还没稳定（例如切到画布视图的第一帧宽 0 或
 * 过宽），图表就会按错误的宽度画布初始化，之后容器变窄也不会自己缩回来，
 * 表现成「折线被拉长、x 轴只剩前两个刻度且右侧被裁掉」。
 * 这里用 ResizeObserver + 显式 resize 兜住这个问题。
 */
export default function VisibleEChart({ style, onChartReady, ...props }: VisibleEChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<any>(null);
  const [hasLayout, setHasLayout] = useState(false);

  const resizeChart = () => {
    const instance = chartRef.current?.getEchartsInstance?.();
    if (!instance) return;
    try {
      const width = instance.getWidth?.() ?? 0;
      const height = instance.getHeight?.() ?? 0;
      const target = containerRef.current;
      if (target && width > 0 && height > 0
        && Math.abs(width - target.clientWidth) < 1
        && Math.abs(height - target.clientHeight) < 1) {
        return;
      }
      instance.resize({ animation: { duration: 0 } });
    } catch {
      try {
        instance.resize();
      } catch {
        /* 容器已卸载时忽略 */
      }
    }
  };

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    let frame = 0;
    const scheduleResize = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        resizeChart();
      });
    };

    const updateLayoutState = () => {
      const next = container.clientWidth > 0 && container.clientHeight > 0;
      setHasLayout((current) => (current === next ? current : next));
      scheduleResize();
    };

    updateLayoutState();
    const observer = new ResizeObserver(updateLayoutState);
    observer.observe(container);
    // 字体加载、滚动条出现等异步排版会再次改变宽度，多校准几次
    const timers = [80, 240, 600].map((delay) => window.setTimeout(scheduleResize, delay));

    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="bi-echart-host"
      style={{ minWidth: 0, minHeight: 0, overflow: 'hidden', ...style }}
    >
      {hasLayout ? (
        <ReactECharts
          {...props}
          ref={chartRef}
          onChartReady={(instance: any) => {
            // 初始化完成时容器宽度可能刚稳定，立刻校准一次
            resizeChart();
            onChartReady?.(instance);
          }}
          style={{ width: '100%', height: '100%' }}
        />
      ) : null}
    </div>
  );
}
