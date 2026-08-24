import { ComponentProps, CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import ReactECharts from 'echarts-for-react';

type VisibleEChartProps = ComponentProps<typeof ReactECharts> & {
  style?: CSSProperties;
};

export default function VisibleEChart({ style, ...props }: VisibleEChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hasLayout, setHasLayout] = useState(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateLayoutState = () => {
      const next = container.clientWidth > 0 && container.clientHeight > 0;
      setHasLayout((current) => current === next ? current : next);
    };
    updateLayoutState();

    const observer = new ResizeObserver(updateLayoutState);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} style={style}>
      {hasLayout ? <ReactECharts {...props} style={{ width: '100%', height: '100%' }} /> : null}
    </div>
  );
}
