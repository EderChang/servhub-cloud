import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { BoardContent, BoardWidget } from './types';
import type { BoardTheme } from './themes';
import { getBoardTheme } from './themes';
import { isBoardComponent } from './constants';
import { isQueryRunnable, useChartQuery } from './useChartData';
import ChartView from './ChartView';
import {
  BoardComponentView,
  SlicerFilterContext,
  SlicerFilterMap,
  mergeSlicerFilters,
  useSlicerFilters,
} from './BoardWidgets';

export function WidgetChart({
  widget,
  theme,
  shareToken,
  sharePassword,
  refreshKey,
  compact,
}: {
  widget: BoardWidget;
  theme: BoardTheme;
  shareToken?: string;
  sharePassword?: string;
  refreshKey?: number;
  compact?: boolean;
}) {
  const { filters } = useSlicerFilters();
  const effectiveQuery = useMemo(
    () => (isBoardComponent(widget.chartType) ? null : mergeSlicerFilters(widget.query, filters)),
    [widget.chartType, widget.query, filters],
  );
  const { loading, result, error } = useChartQuery(effectiveQuery, {
    shareToken,
    sharePassword,
    refreshKey,
    debounceMs: 0,
  });
  if (isBoardComponent(widget.chartType)) {
    return (
      <BoardComponentView
        widget={widget}
        theme={theme}
        compact={compact}
        shareToken={shareToken}
        sharePassword={sharePassword}
        refreshKey={refreshKey}
      />
    );
  }
  if (!isQueryRunnable(effectiveQuery)) {
    return (
      <div className="bic-widget-error" style={{ color: theme.muted }}>
        该组件未绑定有效的数据查询，请重新添加图表
      </div>
    );
  }
  return (
    <ChartView
      chartType={widget.chartType}
      result={result}
      loading={loading}
      error={error}
      style={widget.style}
      theme={theme}
      compact={compact}
    />
  );
}

export function WidgetCard({
  widget,
  theme,
  shareToken,
  sharePassword,
  refreshKey,
  compact,
  fill = true,
}: {
  widget: BoardWidget;
  theme: BoardTheme;
  shareToken?: string;
  sharePassword?: string;
  refreshKey?: number;
  compact?: boolean;
  fill?: boolean;
}) {
  const showTitle = widget.showTitle !== false;
  const isComposite = widget.chartType === 'composite';
  // 暗色主题下，明细表/透视表等 DOM 表格仍需沿用 --bic-* 变量；在卡片上按主题重写这些变量，
  // 使其底色、边框、斑马纹与高亮同图表暗色面板一致，避免出现刺眼的浅色单元格。
  // 遵循 BI 看板配色规范的主题（spec）在浅色下同样注入：卡片面、斑马纹、网格线、主色浅底都取规范 token。
  const cardVars: CSSProperties | undefined = theme.spec
    ? ({
        '--bic-ink': theme.text,
        '--bic-muted': theme.tertiary || theme.muted,
        '--bic-border': theme.grid,
        '--bic-primary': theme.primary || theme.accent,
        '--bic-surface': theme.solidPanel,
        '--bic-soft': theme.panelSoft || `color-mix(in srgb, ${theme.dark ? '#ffffff' : '#1f2937'} 5%, ${theme.solidPanel})`,
        '--bic-fill': `color-mix(in srgb, ${theme.dark ? '#ffffff' : '#1f2937'} ${theme.dark ? 10 : 8}%, ${theme.solidPanel})`,
        '--bic-primary-soft': theme.primarySoft || `color-mix(in srgb, ${theme.accent} 22%, ${theme.solidPanel})`,
      } as CSSProperties)
    : theme.dark
      ? ({
          '--bic-ink': theme.text,
          '--bic-muted': theme.muted,
          '--bic-border': theme.grid,
          '--bic-primary': theme.accent,
          '--bic-surface': theme.solidPanel,
          '--bic-soft': `color-mix(in srgb, #ffffff 5%, ${theme.solidPanel})`,
          '--bic-fill': `color-mix(in srgb, #ffffff 10%, ${theme.solidPanel})`,
          '--bic-primary-soft': `color-mix(in srgb, ${theme.accent} 22%, ${theme.solidPanel})`,
        } as CSSProperties)
      : undefined;
  return (
    <div
      className={`bic-widget-card${theme.dark ? ' is-dark' : ''}`}
      style={{
        background: widget.background || theme.panel,
        borderColor: theme.panelBorder,
        ...(theme.spec ? { borderRadius: 8 } : {}),
        height: fill ? '100%' : undefined,
        ...(cardVars || {}),
      }}
    >
      {showTitle && (
        <div className="bic-widget-head">
          <span className="bic-widget-title" style={{ color: theme.title }}>{widget.name}</span>
        </div>
      )}
      <div
        className="bic-widget-body"
        style={isComposite ? { padding: 0, position: 'relative', overflow: 'hidden' } : undefined}
      >
        {isComposite ? (
          <BoardComponentView
            widget={widget}
            theme={theme}
            compact={compact}
            shareToken={shareToken}
            sharePassword={sharePassword}
            refreshKey={refreshKey}
            renderChild={(child) => (
              <WidgetCard
                widget={child}
                theme={theme}
                shareToken={shareToken}
                sharePassword={sharePassword}
                refreshKey={refreshKey}
                compact={compact}
              />
            )}
          />
        ) : (
          <WidgetChart
            widget={widget}
            theme={theme}
            shareToken={shareToken}
            sharePassword={sharePassword}
            refreshKey={refreshKey}
            compact={compact}
          />
        )}
      </div>
    </div>
  );
}

export interface BoardRendererProps {
  content: BoardContent;
  width: number;
  height: number;
  themeKey?: string;
  background?: string;
  shareToken?: string;
  sharePassword?: string;
  refreshKey?: number;
}

/** 只读看板渲染器：将固定尺寸画布等比缩放到容器宽度，组件按设计坐标绝对定位 */
export default function BoardRenderer({
  content,
  width,
  height,
  themeKey,
  background,
  shareToken,
  sharePassword,
  refreshKey,
}: BoardRendererProps) {
  const theme = useMemo(() => getBoardTheme(themeKey), [themeKey]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [slicerFilters, setSlicerFilters] = useState<SlicerFilterMap>({});
  const setFilter = useCallback((tableId: string, field: string, values: any[]) => {
    setSlicerFilters((prev) => ({
      ...prev,
      [tableId]: { ...(prev[tableId] || {}), [field]: values },
    }));
  }, []);
  const filterContextValue = useMemo(() => ({ filters: slicerFilters, setFilter }), [slicerFilters, setFilter]);
  const widgets = Array.isArray(content?.widgets) ? content.widgets : [];

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return undefined;
    const update = () => {
      const available = node.clientWidth;
      if (available > 0) setScale(available / width);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width]);

  return (
    <div
      className="bic-board-viewport"
      ref={wrapRef}
      style={{ height: Math.max(1, height * scale) }}
    >
      <SlicerFilterContext.Provider value={filterContextValue}>
      <div
        className="bic-board-canvas"
        style={{
          width,
          height,
          transform: `scale(${scale})`,
          background: background || theme.canvas,
        }}
      >
        {widgets.length === 0 && (
          <div className="bic-board-empty" style={{ color: theme.muted }}>
            看板暂未添加组件，请在编辑器中添加图表
          </div>
        )}
        {widgets.map((widget, index) => (
          <div
            key={widget.id}
            className="bic-board-widget"
            style={{
              left: widget.x,
              top: widget.y,
              width: widget.w,
              height: widget.h,
              zIndex: index + 1,
            }}
          >
            <WidgetCard
              widget={widget}
              theme={theme}
              shareToken={shareToken}
              sharePassword={sharePassword}
              refreshKey={refreshKey}
            />
          </div>
        ))}
      </div>
      </SlicerFilterContext.Provider>
    </div>
  );
}
