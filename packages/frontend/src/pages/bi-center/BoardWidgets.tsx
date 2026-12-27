import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import dayjs from 'dayjs';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { AiInsightResult, BoardWidget, QueryInput } from './types';
import type { BoardTheme } from './themes';
import { useChartQuery } from './useChartData';

// ── 切片器联动：看板级筛选状态 ─────────────────────────────────
export interface SlicerFilterMap {
  [tableId: string]: { [field: string]: any[] };
}

interface SlicerFilterContextValue {
  filters: SlicerFilterMap;
  setFilter: (tableId: string, field: string, values: any[]) => void;
}

export const SlicerFilterContext = createContext<SlicerFilterContextValue>({
  filters: {},
  setFilter: () => undefined,
});

export function useSlicerFilters() {
  return useContext(SlicerFilterContext);
}

/** 把切片器选中的值合并进组件查询的筛选条件（AND 关系，不修改原查询对象） */
export function mergeSlicerFilters(query: QueryInput | null | undefined, filters: SlicerFilterMap): QueryInput | null {
  if (!query) return null;
  const tableFilters = query.tableId ? filters[query.tableId] : undefined;
  if (!tableFilters) return query;
  const entries = Object.entries(tableFilters).filter(([, values]) => Array.isArray(values) && values.length > 0);
  if (entries.length === 0) return query;
  const extra = entries.map(([field, values]) => ({ field, operator: 'in' as const, value: values }));
  const existing = query.filters && Array.isArray(query.filters.items) && query.filters.items.length > 0
    ? query.filters
    : null;
  const baseItems = existing ? (existing.logic === 'or' ? [existing] : existing.items) : [];
  return {
    ...query,
    filters: { logic: 'and', items: [...baseItems, ...extra] },
  };
}

export function getCompositeChildren(widget: BoardWidget): BoardWidget[] {
  const children = widget?.style?.children;
  return Array.isArray(children) ? (children as BoardWidget[]) : [];
}

export function mergeSlicerFilterPatch(
  style: Record<string, any> | undefined,
  patch: Record<string, any>,
): Record<string, any> {
  return { ...(style || {}), ...patch };
}

// ── 通用属性 ───────────────────────────────────────────────────
interface BoardComponentProps {
  widget: BoardWidget;
  theme: BoardTheme;
  compact?: boolean;
  shareToken?: string;
  sharePassword?: string;
  refreshKey?: number;
  renderChild?: (child: BoardWidget) => ReactNode;
}

function softBg(theme: BoardTheme): string {
  return theme.panelSoft || (theme.dark ? 'rgba(255,255,255,0.06)' : 'rgba(100,116,139,0.08)');
}

function borderColor(theme: BoardTheme): string {
  return theme.grid || theme.panelBorder;
}

// ── 文本 ───────────────────────────────────────────────────────
function TextWidget({ widget, theme }: BoardComponentProps) {
  const style = widget.style || {};
  const text = typeof style.text === 'string' && style.text !== ''
    ? style.text
    : '在右侧属性中编辑文本内容';
  const align = style.align === 'center' || style.align === 'right' ? style.align : 'left';
  return (
    <div
      className="bic-comp-text"
      style={{
        color: style.color || theme.text,
        fontSize: Number(style.fontSize) > 0 ? Number(style.fontSize) : 16,
        fontWeight: style.bold ? 700 : 400,
        textAlign: align,
        lineHeight: Number(style.lineHeight) > 0 ? Number(style.lineHeight) : 1.65,
      }}
    >
      {text}
    </div>
  );
}

// ── 图片 ───────────────────────────────────────────────────────
function ImageWidget({ widget, theme }: BoardComponentProps) {
  const style = widget.style || {};
  const src = typeof style.src === 'string' ? style.src.trim() : '';
  const radius = Number(style.radius) > 0 ? Number(style.radius) : 0;
  const fit = style.fit === 'contain' || style.fit === 'fill' ? style.fit : 'cover';
  if (!src) {
    return (
      <div className="bic-comp-empty" style={{ color: theme.muted, borderColor: borderColor(theme), background: softBg(theme) }}>
        请在右侧属性中填写图片地址
      </div>
    );
  }
  return (
    <div className="bic-comp-image" style={{ borderRadius: radius, background: softBg(theme) }}>
      <img src={src} alt="" style={{ objectFit: fit }} />
    </div>
  );
}

// ── 按钮 ───────────────────────────────────────────────────────
function ButtonWidget({ widget, theme }: BoardComponentProps) {
  const style = widget.style || {};
  const label = typeof style.label === 'string' && style.label.trim() ? style.label.trim() : '查看详情';
  const href = typeof style.href === 'string' ? style.href.trim() : '';
  const variant = style.variant === 'default' || style.variant === 'ghost' ? style.variant : 'primary';
  const newTab = style.newTab !== false;
  const palette: CSSProperties =
    variant === 'primary'
      ? { background: theme.primary || theme.accent, color: '#ffffff', borderColor: 'transparent' }
      : variant === 'ghost'
        ? { background: 'transparent', color: theme.primary || theme.accent, borderColor: theme.primary || theme.accent }
        : { background: theme.solidPanel || theme.panel, color: theme.title, borderColor: borderColor(theme) };
  return (
    <div className="bic-comp-button-wrap">
      <a
        className={`bic-comp-button is-${variant}`}
        style={palette}
        href={href || undefined}
        target={href && newTab ? '_blank' : undefined}
        rel={href && newTab ? 'noopener noreferrer' : undefined}
        title={href || '未设置跳转链接'}
        onClick={(event) => {
          if (!href) event.preventDefault();
        }}
      >
        {label}
      </a>
    </div>
  );
}

// ── 倒计时 ─────────────────────────────────────────────────────
function CountdownWidget({ widget, theme }: BoardComponentProps) {
  const style = widget.style || {};
  const targetTime = typeof style.targetTime === 'string' ? style.targetTime : '';
  const finishText = typeof style.finishText === 'string' && style.finishText.trim() ? style.finishText.trim() : '活动已结束';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const target = useMemo(() => (targetTime ? dayjs(targetTime) : null), [targetTime]);
  if (!target || !target.isValid()) {
    return (
      <div className="bic-comp-empty" style={{ color: theme.muted, borderColor: borderColor(theme), background: softBg(theme) }}>
        请在右侧属性中设置目标时间
      </div>
    );
  }
  const diff = target.valueOf() - now;
  if (diff <= 0) {
    return (
      <div className="bic-comp-countdown-finished" style={{ color: theme.title }}>
        {finishText}
      </div>
    );
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const items: Array<{ value: number; label: string }> = [
    { value: days, label: '天' },
    { value: hours, label: '时' },
    { value: minutes, label: '分' },
    { value: seconds, label: '秒' },
  ];
  return (
    <div className="bic-comp-countdown" style={{ color: theme.text }}>
      {items.map((item) => (
        <div className="bic-comp-cd-item" key={item.label}>
          <span
            className="bic-comp-cd-num"
            style={{ background: softBg(theme), borderColor: borderColor(theme), color: theme.title }}
          >
            {String(item.value).padStart(2, '0')}
          </span>
          <span className="bic-comp-cd-label" style={{ color: theme.muted }}>{item.label}</span>
        </div>
      ))}
    </div>
  );
}

// ── 切片器 ─────────────────────────────────────────────────────
function SlicerWidget({ widget, theme, shareToken, sharePassword, refreshKey }: BoardComponentProps) {
  const style = widget.style || {};
  const tableId = typeof style.tableId === 'string' ? style.tableId : '';
  const tableField = typeof style.tableField === 'string' ? style.tableField : '';
  const fieldLabel = typeof style.fieldLabel === 'string' && style.fieldLabel ? style.fieldLabel : tableField;
  const { filters, setFilter } = useSlicerFilters();
  const selected: any[] = (tableId && tableField && filters[tableId]?.[tableField]) || [];
  const query = useMemo<QueryInput | null>(() => (
    tableId && tableField
      ? { tableId, dimensions: [{ field: tableField }], limit: 1000 }
      : null
  ), [tableId, tableField]);
  const { loading, result, error } = useChartQuery(query, {
    shareToken,
    sharePassword,
    refreshKey,
    debounceMs: 0,
  });

  if (!tableId || !tableField) {
    return (
      <div className="bic-comp-empty" style={{ color: theme.muted, borderColor: borderColor(theme), background: softBg(theme) }}>
        请在右侧属性中选择数据集与筛选字段
      </div>
    );
  }
  if (error) {
    return <div className="bic-comp-error" style={{ color: theme.semantic?.danger || '#DC2626' }}>{error}</div>;
  }
  const column = result?.columns?.[0];
  const rawValues = column
    ? result!.rows.map((row) => row[column.key]).filter((value) => value !== null && value !== undefined && value !== '')
    : [];
  const seen = new Set<string>();
  const values: any[] = [];
  for (const value of rawValues) {
    const key = String(value);
    if (seen.has(key)) continue;
    seen.add(key);
    values.push(value);
  }
  values.sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return String(a).localeCompare(String(b), 'zh-CN', { numeric: true });
  });
  const activeKey = selected.length === 1 ? String(selected[0]) : '';
  const toggle = (value: any) => {
    const key = String(value);
    const exists = selected.some((item) => String(item) === key);
    const next = exists ? selected.filter((item) => String(item) !== key) : [...selected, value];
    setFilter(tableId, tableField, next);
  };
  return (
    <div className="bic-slicer">
      <div className="bic-slicer-title" style={{ color: theme.muted }}>
        <span>{fieldLabel || '筛选'}</span>
        {selected.length > 0 && (
          <button type="button" className="bic-slicer-clear" style={{ color: theme.primary || theme.accent }} onClick={() => setFilter(tableId, tableField, [])}>
            清除筛选
          </button>
        )}
      </div>
      {loading && values.length === 0 ? (
        <div className="bic-slicer-loading" style={{ color: theme.muted }}>正在加载选项…</div>
      ) : values.length === 0 ? (
        <div className="bic-slicer-loading" style={{ color: theme.muted }}>没有可筛选的值</div>
      ) : (
        <div className="bic-slicer-chips">
          <button
            type="button"
            className={`bic-slicer-chip${selected.length === 0 ? ' is-active' : ' is-all'}`}
            style={selected.length === 0
              ? { background: theme.primary || theme.accent, borderColor: 'transparent', color: '#ffffff' }
              : { background: softBg(theme), borderColor: borderColor(theme), color: theme.text }}
            onClick={() => setFilter(tableId, tableField, [])}
          >
            全部
          </button>
          {values.slice(0, 300).map((value) => {
            const active = activeKey === String(value) || selected.some((item) => String(item) === String(value));
            return (
              <button
                type="button"
                key={String(value)}
                className={`bic-slicer-chip${active ? ' is-active' : ''}`}
                style={active
                  ? { background: theme.primary || theme.accent, borderColor: 'transparent', color: '#ffffff' }
                  : { background: softBg(theme), borderColor: borderColor(theme), color: theme.text }}
                onClick={() => toggle(value)}
                title={String(value)}
              >
                {String(value)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── 智能体 ─────────────────────────────────────────────────────
function AiWidget({ widget, theme, shareToken, sharePassword, refreshKey }: BoardComponentProps) {
  const style = widget.style || {};
  const tableId = typeof style.tableId === 'string' ? style.tableId : '';
  const tableName = typeof style.tableName === 'string' ? style.tableName : '';
  const question = typeof style.question === 'string' ? style.question.trim() : '';
  const [nonce, setNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AiInsightResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tableId) {
      setData(null);
      setError(null);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const request = shareToken
      ? biCenterApi.publicAi(shareToken, sharePassword, { tableId, question })
      : biCenterApi.aiInsight({ tableId, question });
    request
      .then((res) => {
        if (cancelled) return;
        setData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorText(err, '智能体分析失败'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tableId, question, shareToken, sharePassword, refreshKey, nonce]);

  if (!tableId) {
    return (
      <div className="bic-comp-empty" style={{ color: theme.muted, borderColor: borderColor(theme), background: softBg(theme) }}>
        请在右侧属性中选择要分析的数据集
      </div>
    );
  }
  return (
    <div className="bic-ai-widget" style={{ color: theme.text }}>
      <div className="bic-ai-question" style={{ color: theme.muted }}>
        <span className="bic-ai-spark" style={{ color: theme.primary || theme.accent }}>AI</span>
        <span>{question || '概括这份数据的核心情况与值得关注的趋势'}</span>
        {tableName && <span className="bic-ai-source">· {tableName}</span>}
      </div>
      {loading && (
        <div className="bic-ai-loading" style={{ color: theme.muted }}>
          <span className="bic-ai-dots" />
          智能体正在分析数据…
        </div>
      )}
      {!loading && error && (
        <div className="bic-ai-error" style={{ color: theme.semantic?.danger || '#DC2626' }}>
          <span>{error}</span>
          <button type="button" onClick={() => setNonce((n) => n + 1)}>重试</button>
        </div>
      )}
      {!loading && !error && data && (
        <>
          <div className="bic-ai-answer">{data.answer}</div>
          <div className="bic-ai-foot" style={{ color: theme.muted, borderColor: borderColor(theme) }}>
            <span className={`bic-ai-badge${data.source === 'llm' ? ' is-llm' : ' is-local'}`}>
              {data.source === 'llm' ? `AI 生成${data.model ? ` · ${data.model}` : ''}` : '本地统计摘要'}
            </span>
            {data.notice && (
              <span className="bic-ai-notice" title={data.notice}>{data.notice}</span>
            )}
            <button type="button" className="bic-ai-refresh" style={{ color: theme.primary || theme.accent }} onClick={() => setNonce((n) => n + 1)}>
              重新生成
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ── 组合布局 ───────────────────────────────────────────────────
function CompositeWidget({ widget, theme, renderChild }: BoardComponentProps) {
  const children = getCompositeChildren(widget);
  const style = widget.style || {};
  const showBorder = style.border !== false;
  const padding = Number(style.padding) > 0 ? Number(style.padding) : 0;
  return (
    <div
      className="bic-composite"
      style={{
        border: showBorder ? `1px dashed ${borderColor(theme)}` : 'none',
        borderRadius: 8,
        background: style.fill ? softBg(theme) : 'transparent',
        padding,
      }}
    >
      {children.map((child) => (
        <div
          key={child.id}
          className="bic-composite-child"
          style={{
            left: child.x + padding,
            top: child.y + padding,
            width: child.w,
            height: child.h,
          }}
        >
          {renderChild ? renderChild(child) : null}
        </div>
      ))}
      {children.length === 0 && (
        <div className="bic-composite-empty" style={{ color: theme.muted }}>
          组合布局为空：选中本组件后，从左侧点击图表加入
        </div>
      )}
    </div>
  );
}

/** 看板内容组件统一入口（文本 / 图片 / 按钮 / 倒计时 / 切片器 / 智能体 / 组合布局） */
export function BoardComponentView(props: BoardComponentProps) {
  switch (props.widget.chartType) {
    case 'text':
      return <TextWidget {...props} />;
    case 'image':
      return <ImageWidget {...props} />;
    case 'button':
      return <ButtonWidget {...props} />;
    case 'countdown':
      return <CountdownWidget {...props} />;
    case 'slicer':
      return <SlicerWidget {...props} />;
    case 'ai':
      return <AiWidget {...props} />;
    case 'composite':
      return <CompositeWidget {...props} />;
    default:
      return null;
  }
}
