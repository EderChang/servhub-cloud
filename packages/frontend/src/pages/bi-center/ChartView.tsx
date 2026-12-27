import { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import { Spin } from 'antd';
import { WarningOutlined } from '@ant-design/icons';
import type { BoardTheme } from './themes';
import { resolvePalette } from './themes';
import type { ChartType, QueryResult } from './types';
import { isDomChart } from './constants';
import { buildChartOption } from './chartOptions';
import { formatCellValue, formatValue } from './format';
import {
  CalendarView,
  GalleryView,
  GanttView,
  KanbanView,
  NpsView,
  ProgressView,
  RankingView,
  WordCloudView,
} from './ExtraChartViews';

export interface ChartViewProps {
  chartType: ChartType | string;
  result?: QueryResult | null;
  loading?: boolean;
  error?: string | null;
  style?: Record<string, any>;
  theme: BoardTheme;
  compact?: boolean;
  interactive?: boolean;
}

function StateBlock({ type, text }: { type: 'empty' | 'error' | 'hint'; text: string }) {
  return (
    <div className={`bic-chart-state bic-chart-state--${type}`}>
      {type === 'error' && <WarningOutlined />}
      <span>{text}</span>
    </div>
  );
}

export default function ChartView({
  chartType,
  result,
  loading,
  error,
  style,
  theme,
  compact,
}: ChartViewProps) {
  const palette = useMemo(() => resolvePalette(style?.scheme, theme), [style?.scheme, theme]);
  const styleKey = JSON.stringify(style ?? {});

  const option = useMemo(() => {
    if (!result) return null;
    if (isDomChart(chartType)) return null;
    return buildChartOption(chartType as ChartType, result, style, theme, palette);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartType, result, styleKey, theme, palette]);

  if (error) {
    return (
      <div className="bic-chart-shell">
        <StateBlock type="error" text={error} />
      </div>
    );
  }
  if (!result && loading) {
    return (
      <div className="bic-chart-shell">
        <div className="bic-chart-loading"><Spin size="small" /></div>
      </div>
    );
  }
  if (!result) {
    return (
      <div className="bic-chart-shell">
        <StateBlock type="empty" text="暂无数据，请在左侧配置维度和指标" />
      </div>
    );
  }
  if (!result.rows || result.rows.length === 0) {
    return (
      <div className="bic-chart-shell">
        {loading && <div className="bic-chart-loading bic-chart-loading--soft"><Spin size="small" /></div>}
        <StateBlock type="empty" text="当前条件下没有数据" />
      </div>
    );
  }

  let content: React.ReactNode = null;
  const extraProps = { result, style, theme, palette, compact };
  if (chartType === 'indicator') {
    content = <IndicatorView result={result} style={style} theme={theme} compact={compact} palette={palette} />;
  } else if (chartType === 'table') {
    content = <TableView result={result} style={style} theme={theme} compact={compact} />;
  } else if (chartType === 'pivot') {
    content = <PivotView result={result} style={style} theme={theme} compact={compact} />;
  } else if (chartType === 'wordCloud') {
    content = <WordCloudView {...extraProps} />;
  } else if (chartType === 'ranking') {
    content = <RankingView {...extraProps} />;
  } else if (chartType === 'progress') {
    content = <ProgressView {...extraProps} />;
  } else if (chartType === 'nps') {
    content = <NpsView {...extraProps} />;
  } else if (chartType === 'calendar') {
    content = <CalendarView {...extraProps} />;
  } else if (chartType === 'gantt') {
    content = <GanttView {...extraProps} />;
  } else if (chartType === 'kanban') {
    content = <KanbanView {...extraProps} />;
  } else if (chartType === 'gallery') {
    content = <GalleryView {...extraProps} />;
  } else if (option) {
    content = (
      <ReactECharts
        option={option}
        notMerge
        lazyUpdate
        style={{ height: '100%', width: '100%' }}
        opts={{ renderer: 'canvas' }}
      />
    );
  } else {
    content = <StateBlock type="hint" text="当前图表缺少必要的维度或指标，请在左侧面板中配置" />;
  }

  return (
    <div className="bic-chart-shell">
      {loading && <div className="bic-chart-loading bic-chart-loading--soft"><Spin size="small" /></div>}
      <div className={`bic-chart-body${loading ? ' is-loading' : ''}${compact ? ' is-compact' : ''}`}>
        {content}
      </div>
    </div>
  );
}

// ── 指标卡 ─────────────────────────────────────────────────────
function IndicatorView({
  result,
  style,
  theme,
  compact,
  palette,
}: {
  result: QueryResult;
  style?: Record<string, any>;
  theme: BoardTheme;
  compact?: boolean;
  palette: string[];
}) {
  const measures = result.columns.filter((col) => col.kind === 'measure');
  if (measures.length === 0) {
    return <StateBlock type="hint" text="指标卡需要至少一个指标，请在左侧添加指标" />;
  }
  const row = result.rows[0] ?? {};
  const single = measures.length === 1;
  return (
    <div
      className={`bic-indicator-grid${single ? ' is-single' : ''}`}
      style={compact ? { padding: '10px 12px', gap: 8 } : { padding: '14px 18px', gap: 16 }}
    >
      {measures.slice(0, 8).map((measure, index) => {
        const metricFormat = style?.valueFormat || measure.format || undefined;
        // 遵循配色规范的主题：KPI 统一用主色，不给每个指标卡配一种不同颜色
        const barColor = theme.spec ? (theme.primary || palette[0]) : palette[index % palette.length];
        return (
          <div className="bic-indicator-tile" key={measure.key}>
            <span className="bic-indicator-bar" style={{ background: barColor }} />
            <div className="bic-indicator-meta">
              <span className="bic-indicator-label" style={{ color: theme.muted }}>
                {measure.label}
              </span>
              <span
                className="bic-indicator-value"
                style={{
                  color: style?.valueColor || theme.title,
                  fontSize: compact || !single ? (measures.length > 3 ? 20 : 24) : 34,
                }}
                title={formatValue(row[measure.key], metricFormat, {})}
              >
                {formatValue(row[measure.key], metricFormat, { compact: true })}
                {style?.unit ? <em className="bic-indicator-unit">{style.unit}</em> : null}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── 明细表 ─────────────────────────────────────────────────────
function TableView({
  result,
  style,
  theme,
  compact,
}: {
  result: QueryResult;
  style?: Record<string, any>;
  theme: BoardTheme;
  compact?: boolean;
}) {
  const columns = result.columns;
  const maxRows = compact ? 80 : 300;
  const rows = result.rows.slice(0, maxRows);
  if (columns.length === 0) {
    return <StateBlock type="hint" text="明细表需要至少选择一列字段" />;
  }
  const showIndex = Boolean(style?.showIndex);
  const zebra = style?.zebra !== false;
  const showHeader = style?.showHeader !== false;
  return (
    <div className="bic-table-view">
      <div className="bic-table-scroll">
        <table className={`bic-data-table${zebra ? ' is-zebra' : ''}`}>
          {showHeader && (
            <thead>
              <tr>
                {showIndex && <th style={{ width: 44, textAlign: 'center' }}>#</th>}
                {columns.map((col) => (
                  <th key={col.key} className={col.kind === 'measure' ? 'is-num' : ''}>
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {showIndex && <td style={{ textAlign: 'center', color: theme.muted }}>{rowIndex + 1}</td>}
                {columns.map((col) => {
                  const value = row[col.key];
                  const numeric = col.kind === 'measure' || typeof value === 'number';
                  const text = numeric
                    ? formatValue(value, col.format || undefined, { compact: false, empty: '' })
                    : formatCellValue(value);
                  return (
                    <td key={col.key} className={numeric ? 'is-num' : ''} title={value === null || value === undefined ? '' : String(value)}>
                      {text || <span style={{ color: theme.tertiary || theme.muted }}>—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.totalRows > rows.length && (
        <div className="bic-table-foot" style={{ color: theme.tertiary || theme.muted }}>
          共 {result.totalRows} 条，当前展示前 {rows.length} 条
        </div>
      )}
    </div>
  );
}

// ── 透视表 ─────────────────────────────────────────────────────
function PivotView({
  result,
  style,
  theme,
  compact,
}: {
  result: QueryResult;
  style?: Record<string, any>;
  theme: BoardTheme;
  compact?: boolean;
}) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  if (dims.length === 0 || measures.length === 0) {
    return <StateBlock type="hint" text="透视表需要至少 1 个维度和 1 个指标（第 1 个维度为行，第 2 个维度为列）" />;
  }
  const rowDim = dims[0];
  const colDim = dims[1];
  const measure = measures[0];
  const showTotal = style?.showTotal !== false;
  const textOf = (value: any, fallback = '未分类') =>
    (value === null || value === undefined || value === '' ? fallback : String(value));
  const rowKeys: string[] = [];
  const colKeys: string[] = [];
  const cellMap = new Map<string, number | null>();
  for (const row of result.rows) {
    const rowKey = textOf(row[rowDim.key]);
    if (!rowKeys.includes(rowKey)) rowKeys.push(rowKey);
    const colKey = colDim ? textOf(row[colDim.key]) : '__value__';
    if (colDim && !colKeys.includes(colKey)) colKeys.push(colKey);
    const raw = row[measure.key];
    const value = raw === null || raw === undefined || raw === '' ? null : Number(raw);
    cellMap.set(`${rowKey}||${colKey}`, value === null || !Number.isFinite(value) ? null : value);
  }
  const columns = colDim ? colKeys : ['__value__'];
  const sumRow = (rowKey: string) => {
    let total = 0;
    let has = false;
    columns.forEach((colKey) => {
      const value = cellMap.get(`${rowKey}||${colKey}`);
      if (value !== null && value !== undefined) {
        total += value;
        has = true;
      }
    });
    return has ? total : null;
  };
  const sumCol = (colKey: string) => {
    let total = 0;
    let has = false;
    rowKeys.forEach((rowKey) => {
      const value = cellMap.get(`${rowKey}||${colKey}`);
      if (value !== null && value !== undefined) {
        total += value;
        has = true;
      }
    });
    return has ? total : null;
  };
  const grand = () => {
    let total = 0;
    let has = false;
    rowKeys.forEach((rowKey) => {
      const value = sumRow(rowKey);
      if (value !== null) {
        total += value;
        has = true;
      }
    });
    return has ? total : null;
  };
  const maxRows = compact ? 80 : 200;
  const rowsShown = rowKeys.slice(0, maxRows);
  const pivotFormat = style?.valueFormat || measure.format || undefined;
  const fmt = (value: number | null | undefined) =>
    value === null || value === undefined ? '—' : formatValue(value, pivotFormat, { compact: true });

  return (
    <div className="bic-table-view">
      <div className="bic-table-scroll">
        <table className="bic-data-table is-zebra bic-pivot-table">
          <thead>
            <tr>
              <th className="bic-pivot-corner">
                {rowDim.label}
                {colDim ? ` \\ ${colDim.label}` : ''}
              </th>
              {colDim
                ? columns.map((colKey) => <th key={colKey} className="is-num">{colKey}</th>)
                : <th className="is-num">{measure.label}</th>}
              {showTotal && colDim && <th className="is-num">合计</th>}
            </tr>
          </thead>
          <tbody>
            {rowsShown.map((rowKey) => (
              <tr key={rowKey}>
                <td className="bic-pivot-rowhead" title={rowKey}>{rowKey}</td>
                {columns.map((colKey) => (
                  <td key={colKey} className="is-num">{fmt(cellMap.get(`${rowKey}||${colKey}`))}</td>
                ))}
                {showTotal && colDim && <td className="is-num bic-pivot-total">{fmt(sumRow(rowKey))}</td>}
              </tr>
            ))}
          </tbody>
          {showTotal && rowsShown.length > 0 && (
            <tfoot>
              <tr>
                <td className="bic-pivot-rowhead">合计</td>
                {columns.map((colKey) => (
                  <td key={colKey} className="is-num">{fmt(sumCol(colKey))}</td>
                ))}
                {colDim && <td className="is-num bic-pivot-total">{fmt(grand())}</td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {result.totalRows > rowsShown.length && (
        <div className="bic-table-foot" style={{ color: theme.tertiary || theme.muted }}>
          共 {result.totalRows} 行，当前展示前 {rowsShown.length} 行
        </div>
      )}
    </div>
  );
}
