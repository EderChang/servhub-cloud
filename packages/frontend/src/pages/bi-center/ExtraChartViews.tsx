import { useMemo } from 'react';
import dayjs from 'dayjs';
import type { BoardTheme } from './themes';
import type { QueryColumn, QueryResult } from './types';
import { formatCellValue, formatValue } from './format';
import { WarningOutlined } from '@ant-design/icons';

export interface ExtraViewProps {
  result: QueryResult;
  style?: Record<string, any>;
  theme: BoardTheme;
  palette: string[];
  compact?: boolean;
}

function Hint({ text, theme }: { text: string; theme: BoardTheme }) {
  return (
    <div className="bic-chart-state bic-chart-state--hint">
      <WarningOutlined />
      <span style={{ color: theme.muted }}>{text}</span>
    </div>
  );
}

function toNumber(value: any): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function textOf(value: any, fallback = '未分类'): string {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

function formatByColumn(value: any, col: QueryColumn | undefined, style: Record<string, any> | undefined, compact = true): string {
  const fmt = style?.valueFormat || col?.format || undefined;
  return formatValue(value, fmt, { compact });
}

function hexToRgba(hex: string, alpha: number): string {
  let color = String(hex || '').trim();
  if (!color.startsWith('#')) return `rgba(37, 99, 235, ${alpha})`;
  if (color.length === 4) color = `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(37, 99, 235, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

// ── 词云 ───────────────────────────────────────────────────────
export function WordCloudView({ result, style, theme, palette }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  const dim = dims[0];
  const measure = measures[0];
  if (!dim || !measure) {
    return <Hint theme={theme} text="词云需要 1 个维度（词）和 1 个数值指标（权重）" />;
  }
  const topN = clamp(Number(style?.topN) || 60, 5, 200);
  const items = result.rows
    .map((row) => ({ label: textOf(row[dim.key], '（空）'), value: toNumber(row[measure.key]) ?? 0 }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, topN);
  if (items.length === 0) {
    return <Hint theme={theme} text="当前条件下没有可展示的正数权重值" />;
  }
  const max = items[0].value;
  const min = items[items.length - 1].value;
  return (
    <div className="bic-wordcloud" style={{ color: theme.text }}>
      {items.map((item, index) => {
        const ratio = max === min ? 0.55 : (item.value - min) / (max - min);
        const fontSize = Math.round(13 + ratio * 29);
        const rotation = index % 6 === 2 ? -12 : index % 7 === 4 ? 10 : 0;
        return (
          <span
            key={`${item.label}_${index}`}
            className="bic-word-item"
            title={`${item.label}：${formatByColumn(item.value, measure, style, false)}`}
            style={{
              fontSize,
              fontWeight: ratio > 0.62 ? 700 : ratio > 0.3 ? 600 : 500,
              color: palette[index % palette.length],
              opacity: 0.62 + ratio * 0.38,
              transform: rotation ? `rotate(${rotation}deg)` : undefined,
            }}
          >
            {item.label}
          </span>
        );
      })}
    </div>
  );
}

// ── 排行榜 ─────────────────────────────────────────────────────
export function RankingView({ result, style, theme, palette }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  const dim = dims[0];
  const measure = measures[0];
  if (!dim || !measure) {
    return <Hint theme={theme} text="排行榜需要 1 个维度（名称）和 1 个数值指标" />;
  }
  const topN = clamp(Number(style?.topN) || 10, 3, 50);
  const items = result.rows
    .map((row) => ({ label: textOf(row[dim.key]), value: toNumber(row[measure.key]) ?? 0 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, topN);
  if (items.length === 0) return <Hint theme={theme} text="当前条件下没有数据" />;
  const maxAbs = Math.max(...items.map((item) => Math.abs(item.value)), 1);
  return (
    <div className="bic-ranking">
      {items.map((item, index) => {
        const ratio = Math.abs(item.value) / maxAbs;
        const color = index < 3 ? palette[index % palette.length] : theme.muted;
        return (
          <div className="bic-rank-row" key={`${item.label}_${index}`}>
            <span
              className="bic-rank-no"
              style={{
                background: index < 3 ? color : theme.panelSoft || hexToRgba(theme.muted, 0.14),
                color: index < 3 ? '#ffffff' : theme.text,
              }}
            >
              {index + 1}
            </span>
            <span className="bic-rank-name" style={{ color: theme.text }} title={item.label}>{item.label}</span>
            <span className="bic-rank-track" style={{ background: theme.panelSoft || hexToRgba(theme.muted, 0.14) }}>
              <span
                className="bic-rank-fill"
                style={{ width: `${Math.max(2, ratio * 100)}%`, background: index < 3 ? color : hexToRgba(theme.accent, 0.55) }}
              />
            </span>
            <span className="bic-rank-value" style={{ color: theme.title }}>
              {formatByColumn(item.value, measure, style)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── 进度图 ─────────────────────────────────────────────────────
export function ProgressView({ result, style, theme, palette }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  const dim = dims[0];
  const measure = measures[0];
  if (!dim || !measure) {
    return <Hint theme={theme} text="进度图需要 1 个维度（项目）和 1 个数值指标（当前值）" />;
  }
  const items = result.rows.map((row) => ({
    label: textOf(row[dim.key]),
    value: toNumber(row[measure.key]) ?? 0,
  }));
  if (items.length === 0) return <Hint theme={theme} text="当前条件下没有数据" />;
  const configuredTarget = Number(style?.target);
  const autoTarget = Math.max(...items.map((item) => item.value), 0);
  const target = Number.isFinite(configuredTarget) && configuredTarget > 0 ? configuredTarget : autoTarget || 1;
  const showValue = style?.showValue !== false;
  return (
    <div className="bic-progress-list">
      {items.slice(0, 20).map((item, index) => {
        const percent = clamp((item.value / target) * 100, 0, 100);
        const color = theme.spec ? (theme.primary || palette[0]) : palette[index % palette.length];
        return (
          <div className="bic-progress-row" key={`${item.label}_${index}`}>
            <div className="bic-progress-head">
              <span className="bic-progress-name" style={{ color: theme.text }} title={item.label}>{item.label}</span>
              {showValue && (
                <span className="bic-progress-text" style={{ color: theme.muted }}>
                  {formatByColumn(item.value, measure, style)} / {formatByColumn(target, measure, style)}
                  <em style={{ color: theme.title, fontStyle: 'normal', marginLeft: 6 }}>{percent.toFixed(0)}%</em>
                </span>
              )}
            </div>
            <div className="bic-progress-track" style={{ background: theme.panelSoft || hexToRgba(theme.muted, 0.14) }}>
              <div className="bic-progress-fill" style={{ width: `${Math.max(percent, 1.5)}%`, background: color }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── NPS 净推荐值 ────────────────────────────────────────────────
function polarPoint(cx: number, cy: number, r: number, value: number) {
  const angle = Math.PI * (1 - (value + 100) / 200);
  return { x: cx + r * Math.cos(angle), y: cy - r * Math.sin(angle) };
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const a = polarPoint(cx, cy, r, from);
  const b = polarPoint(cx, cy, r, to);
  const large = Math.abs(to - from) > 100 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

export function NpsView({ result, style, theme }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  const dim = dims[0];
  const measure = measures[0];
  if (!dim) return <Hint theme={theme} text="NPS 图需要：第 1 个维度为 0~10 的评分字段，第 1 个指标为评分人数（计数）" />;
  const buckets = { promoter: 0, passive: 0, detractor: 0 };
  let valid = 0;
  let invalid = 0;
  for (const row of result.rows) {
    const raw = row[dim.key];
    const score = toNumber(raw);
    if (score === null || score < 0 || score > 10) {
      invalid += 1;
      continue;
    }
    const count = measure ? (toNumber(row[measure.key]) ?? 0) : 1;
    if (count <= 0) continue;
    valid += count;
    if (score >= 9) buckets.promoter += count;
    else if (score >= 7) buckets.passive += count;
    else buckets.detractor += count;
  }
  if (valid <= 0) {
    return (
      <Hint
        theme={theme}
        text={invalid > 0
          ? '维度值不是 0~10 的评分，NPS 图请使用评分字段（0~10）作为维度，人数（计数）作为指标'
          : '当前条件下没有评分数据'}
      />
    );
  }
  const pctProm = (buckets.promoter / valid) * 100;
  const pctPass = (buckets.passive / valid) * 100;
  const pctDet = (buckets.detractor / valid) * 100;
  const nps = Math.round(pctProm - pctDet);
  const semantic = theme.semantic;
  const colorDet = semantic?.danger || '#DC2626';
  const colorPass = semantic?.warning || '#F59E0B';
  const colorProm = semantic?.success || '#16A34A';
  const scoreColor = nps > 0 ? colorProm : nps < 0 ? colorDet : colorPass;
  const needle = polarPoint(110, 102, 64, clamp(nps, -100, 100));
  return (
    <div className="bic-nps">
      <div className="bic-nps-gauge">
        <svg viewBox="0 0 220 118" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <path d={arcPath(110, 102, 82, -100, -33)} fill="none" stroke={colorDet} strokeWidth="13" strokeLinecap="butt" opacity="0.9" />
          <path d={arcPath(110, 102, 82, -33, 33)} fill="none" stroke={colorPass} strokeWidth="13" strokeLinecap="butt" opacity="0.85" />
          <path d={arcPath(110, 102, 82, 33, 100)} fill="none" stroke={colorProm} strokeWidth="13" strokeLinecap="butt" opacity="0.9" />
          <line x1="110" y1="102" x2={needle.x} y2={needle.y} stroke={theme.title} strokeWidth="3" strokeLinecap="round" />
          <circle cx="110" cy="102" r="6" fill={theme.title} />
          <text x="110" y="84" textAnchor="middle" fontSize="30" fontWeight="700" fill={scoreColor}>
            {nps > 0 ? `+${nps}` : nps}
          </text>
          <text x="110" y="100" textAnchor="middle" fontSize="10" fill={theme.muted}>NPS 净推荐值</text>
        </svg>
      </div>
      <div className="bic-nps-legend">
        {[
          { label: '推荐者（9-10）', count: buckets.promoter, pct: pctProm, color: colorProm },
          { label: '被动者（7-8）', count: buckets.passive, pct: pctPass, color: colorPass },
          { label: '贬损者（0-6）', count: buckets.detractor, pct: pctDet, color: colorDet },
        ].map((item) => (
          <div className="bic-nps-legend-item" key={item.label}>
            <span className="bic-nps-dot" style={{ background: item.color }} />
            <span className="bic-nps-legend-label" style={{ color: theme.muted }}>{item.label}</span>
            <span className="bic-nps-legend-value" style={{ color: theme.title }}>
              {formatValue(item.count, measure?.format || style?.valueFormat, { compact: true })}
              <em style={{ color: theme.muted, fontStyle: 'normal', marginLeft: 4 }}>{item.pct.toFixed(1)}%</em>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 日历热力图 ──────────────────────────────────────────────────
export function CalendarView({ result, style, theme }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  const dim = dims[0];
  const measure = measures[0];
  if (!dim) return <Hint theme={theme} text="日历图需要第 1 个维度为日期字段（按日汇总），第 1 个指标为数值" />;
  const dayMap = new Map<string, number>();
  const months = new Set<string>();
  let invalid = 0;
  for (const row of result.rows) {
    const raw = row[dim.key];
    const parsed = dayjs(raw as any);
    if (!parsed.isValid() || raw === null || raw === undefined || raw === '') {
      invalid += 1;
      continue;
    }
    const dayKey = parsed.format('YYYY-MM-DD');
    months.add(parsed.format('YYYY-MM'));
    const value = measure ? (toNumber(row[measure.key]) ?? 0) : 1;
    dayMap.set(dayKey, (dayMap.get(dayKey) ?? 0) + value);
  }
  if (months.size === 0) {
    return <Hint theme={theme} text={invalid > 0 ? '维度值不是有效日期，请选择日期字段（按日）作为维度' : '当前条件下没有数据'} />;
  }
  const monthKey = [...months].sort((a, b) => String(a).localeCompare(String(b))).pop() as string;
  const monthStart = dayjs(`${monthKey}-01`);
  const daysInMonth = monthStart.daysInMonth();
  const offset = (monthStart.day() + 6) % 7; // 周一为一周第一天
  const todayKey = dayjs().format('YYYY-MM-DD');
  const monthDays: Array<{ dayKey: string; day: number } | null> = [];
  for (let i = 0; i < offset; i += 1) monthDays.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    monthDays.push({ dayKey: `${monthKey}-${String(day).padStart(2, '0')}`, day });
  }
  const values = monthDays
    .filter((item): item is { dayKey: string; day: number } => Boolean(item))
    .map((item) => dayMap.get(item.dayKey))
    .filter((value): value is number => value !== undefined);
  const max = values.length ? Math.max(...values) : 0;
  const min = values.length ? Math.min(...values) : 0;
  const baseColor = theme.primary || theme.accent;
  const showLabel = style?.showLabel !== false;
  const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
  return (
    <div className="bic-calendar">
      <div className="bic-calendar-head" style={{ color: theme.title }}>
        <span>{monthStart.year()} 年 {monthStart.month() + 1} 月</span>
        <small style={{ color: theme.muted }}>
          {values.length > 0
            ? `合计 ${formatValue(values.reduce((a, b) => a + b, 0), measure?.format || style?.valueFormat, { compact: true })} · 峰值 ${formatValue(max, measure?.format || style?.valueFormat, { compact: true })}`
            : '本月暂无数据'}
        </small>
      </div>
      <div className="bic-calendar-week">
        {weekdays.map((label) => (
          <span key={label} style={{ color: theme.muted }}>{label}</span>
        ))}
      </div>
      <div className="bic-calendar-grid">
        {monthDays.map((item, index) => {
          if (!item) return <div key={`blank_${index}`} className="bic-calendar-cell is-blank" />;
          const value = dayMap.get(item.dayKey);
          const ratio = value === undefined || max === min ? (value === undefined ? 0 : 0.65) : (value - min) / (max - min);
          const isToday = item.dayKey === todayKey;
          const bg = value === undefined ? (theme.dark ? hexToRgba('#ffffff', 0.04) : hexToRgba(theme.muted, 0.07)) : hexToRgba(baseColor, 0.14 + ratio * 0.78);
          return (
            <div
              key={item.dayKey}
              className={`bic-calendar-cell${isToday ? ' is-today' : ''}`}
              title={value === undefined ? `${item.dayKey}：无数据` : `${item.dayKey}：${formatByColumn(value, measure, style, false)}`}
              style={{
                background: bg,
                borderColor: isToday ? baseColor : 'transparent',
                color: value !== undefined && ratio > 0.55 ? '#ffffff' : theme.text,
              }}
            >
              <span className="bic-calendar-day">{item.day}</span>
              {showLabel && value !== undefined && (
                <span className="bic-calendar-value">
                  {formatValue(value, measure?.format || style?.valueFormat, { compact: true })}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 甘特图 ─────────────────────────────────────────────────────
export function GanttView({ result, style, theme, palette }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  if (dims.length < 3) {
    return <Hint theme={theme} text="甘特图需要 3 个维度：任务名称、开始日期、结束日期（日期维度请使用「按原始值」），指标可表示完成进度" />;
  }
  const [taskCol, startCol, endCol] = dims;
  const progressCol = measures[0];
  const items: Array<{ task: string; start: dayjs.Dayjs; end: dayjs.Dayjs; progress: number | null }> = [];
  let invalid = 0;
  for (const row of result.rows) {
    const start = dayjs(row[startCol.key] as any);
    const endRaw = dayjs(row[endCol.key] as any);
    if (!start.isValid() || !endRaw.isValid() || row[startCol.key] === null || row[startCol.key] === undefined) {
      invalid += 1;
      continue;
    }
    const end = endRaw.isBefore(start) ? start : endRaw;
    const progressRaw = progressCol ? toNumber(row[progressCol.key]) : null;
    items.push({
      task: textOf(row[taskCol.key]),
      start,
      end,
      progress: progressRaw === null ? null : clamp(progressRaw, 0, 100),
    });
    if (items.length >= 60) break;
  }
  if (items.length === 0) {
    return (
      <Hint
        theme={theme}
        text={invalid > 0
          ? '开始 / 结束日期不是有效日期，请确认第 2、3 个维度为日期字段且粒度选择「按原始值」'
          : '当前条件下没有数据'}
      />
    );
  }
  const minStart = items.reduce((min, item) => (item.start.isBefore(min) ? item.start : min), items[0].start).startOf('day');
  const maxEnd = items.reduce((max, item) => (item.end.isAfter(max) ? item.end : max), items[0].end).endOf('day');
  const spanMs = Math.max(maxEnd.diff(minStart), 1);
  const spanDays = Math.max(Math.round(spanMs / 86400000), 1);
  const stepDays = spanDays <= 16 ? 1 : spanDays <= 90 ? 7 : spanDays <= 400 ? 30 : 90;
  const ticks: Array<{ left: number; label: string }> = [];
  for (let cursor = minStart; cursor.isBefore(maxEnd) || ticks.length === 0; cursor = cursor.add(stepDays, 'day')) {
    const left = (Math.max(cursor.diff(minStart), 0) / spanMs) * 100;
    if (left > 100) break;
    ticks.push({ left, label: stepDays <= 7 ? cursor.format('MM-DD') : cursor.format('YY-MM') });
    if (ticks.length > 14) break;
  }
  const now = dayjs();
  const todayRatio = now.isAfter(minStart) && now.isBefore(maxEnd) ? now.diff(minStart) / spanMs : null;
  const showProgress = style?.showProgress !== false;
  const showToday = style?.showToday !== false;
  const danger = theme.semantic?.danger || '#DC2626';
  return (
    <div className="bic-gantt">
      <div className="bic-gantt-head">
        <div className="bic-gantt-taskcol" style={{ color: theme.muted }}>任务</div>
        <div className="bic-gantt-axis" style={{ color: theme.muted }}>
          {ticks.map((tick) => (
            <span key={`${tick.label}_${tick.left}`} className="bic-gantt-tick" style={{ left: `${tick.left}%` }}>
              {tick.label}
            </span>
          ))}
        </div>
      </div>
      <div className="bic-gantt-body">
        {items.map((item, index) => {
          const left = (item.start.diff(minStart) / spanMs) * 100;
          const width = Math.max(((item.end.diff(item.start) || 86400000) / spanMs) * 100, 1.5);
          const color = palette[index % palette.length];
          return (
            <div className="bic-gantt-row" key={`${item.task}_${index}`}>
              <div className="bic-gantt-task" style={{ color: theme.text }} title={item.task}>{item.task}</div>
              <div className="bic-gantt-track">
                {showToday && todayRatio !== null && (
                  <span className="bic-gantt-today" style={{ left: `${todayRatio * 100}%`, background: danger }} />
                )}
                <div
                  className="bic-gantt-bar"
                  title={`${item.start.format('YYYY-MM-DD')} ~ ${item.end.format('YYYY-MM-DD')}${item.progress !== null ? ` · 进度 ${Math.round(item.progress)}%` : ''}`}
                  style={{ left: `${left}%`, width: `${width}%`, background: hexToRgba(color, 0.32), borderColor: color }}
                >
                  {showProgress && item.progress !== null && (
                    <span className="bic-gantt-progress" style={{ width: `${item.progress}%`, background: color }} />
                  )}
                  {showProgress && item.progress !== null && width > 10 && (
                    <span className="bic-gantt-pct" style={{ color: theme.title }}>{Math.round(item.progress)}%</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 看板视图（按状态 / 阶段分列） ─────────────────────────────
export function KanbanView({ result, style, theme, palette }: ExtraViewProps) {
  const dims = result.columns.filter((col) => col.kind === 'dimension');
  const measures = result.columns.filter((col) => col.kind === 'measure');
  if (dims.length === 0) return <Hint theme={theme} text="看板视图需要第 1 个维度作为列分组（如状态 / 阶段）" />;
  const groupDim = dims[0];
  const cardDims = dims.slice(1);
  const columns: Array<{ name: string; rows: Array<Record<string, any>> }> = [];
  const indexMap = new Map<string, number>();
  for (const row of result.rows) {
    const name = textOf(row[groupDim.key], '未分类');
    let idx = indexMap.get(name);
    if (idx === undefined) {
      idx = columns.length;
      indexMap.set(name, idx);
      columns.push({ name, rows: [] });
    }
    columns[idx].rows.push(row);
  }
  const showMeasures = style?.showMeasures !== false && measures.length > 0;
  return (
    <div className="bic-kanban">
      {columns.slice(0, 12).map((column, colIndex) => (
        <div className="bic-kanban-col" key={`${column.name}_${colIndex}`} style={{ background: theme.panelSoft || hexToRgba(theme.muted, 0.08), borderColor: theme.grid }}>
          <div className="bic-kanban-col-head" style={{ color: theme.title }}>
            <span className="bic-kanban-dot" style={{ background: palette[colIndex % palette.length] }} />
            <span className="bic-kanban-col-name" title={column.name}>{column.name}</span>
            <span className="bic-kanban-count" style={{ color: theme.muted, background: theme.dark ? hexToRgba('#ffffff', 0.08) : hexToRgba(theme.muted, 0.12) }}>
              {column.rows.length}
            </span>
          </div>
          <div className="bic-kanban-cards">
            {column.rows.slice(0, 30).map((row, rowIndex) => (
              <div
                className="bic-kanban-card"
                key={rowIndex}
                style={{
                  background: theme.solidPanel || theme.panel,
                  borderColor: theme.grid,
                }}
              >
                {cardDims.map((dim, dimIndex) => {
                  const value = formatCellValue(row[dim.key]) || '—';
                  return dimIndex === 0 ? (
                    <div className="bic-kanban-card-title" key={dim.key} style={{ color: theme.title }} title={value}>{value}</div>
                  ) : (
                    <div className="bic-kanban-card-line" key={dim.key} title={`${dim.label}：${value}`}>
                      <span style={{ color: theme.muted }}>{dim.label}</span>
                      <span style={{ color: theme.text }}>{value}</span>
                    </div>
                  );
                })}
                {showMeasures && (
                  <div className="bic-kanban-card-measures">
                    {measures.slice(0, 3).map((measure) => (
                      <div className="bic-kanban-measure" key={measure.key}>
                        <span style={{ color: theme.muted }}>{measure.label}</span>
                        <strong style={{ color: theme.title }}>{formatByColumn(row[measure.key], measure, style)}</strong>
                      </div>
                    ))}
                  </div>
                )}
                {cardDims.length === 0 && !showMeasures && (
                  <div className="bic-kanban-card-line" style={{ color: theme.muted }}>#{rowIndex + 1}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── 画册（图文卡片） ───────────────────────────────────────────
function isImageUrl(text: string): boolean {
  return /^https?:\/\//i.test(text) || /^data:image\//i.test(text) || /^\/?uploads\//i.test(text) || /\.(png|jpe?g|webp|gif|svg)(\?|#|$)/i.test(text);
}

export function GalleryView({ result, style, theme }: ExtraViewProps) {
  const columns = result.columns;
  if (columns.length === 0) return <Hint theme={theme} text="画册视图需要至少 1 个明细列（第 1 列作为卡片标题，图片地址列自动识别为封面）" />;
  const rows = result.rows.slice(0, 200);
  const imageCol = columns.find((col) => rows.some((row) => {
    const value = row[col.key];
    return value !== null && value !== undefined && isImageUrl(String(value));
  }));
  const contentCols = columns.filter((col) => col.key !== imageCol?.key);
  const titleCol = contentCols[0] ?? columns[0];
  const metaCols = contentCols.slice(1, 4);
  const radius = clamp(Number(style?.radius) || 8, 0, 24);
  const fit = style?.fit === 'contain' ? 'contain' : 'cover';
  return (
    <div className="bic-gallery">
      {rows.map((row, index) => {
        const title = formatCellValue(row[titleCol.key]) || `卡片 ${index + 1}`;
        const imageValue = imageCol ? row[imageCol.key] : null;
        const imageUrl = imageValue !== null && imageValue !== undefined ? String(imageValue) : '';
        const hasImage = Boolean(imageUrl) && isImageUrl(imageUrl);
        return (
          <div
            className="bic-gallery-card"
            key={index}
            style={{ background: theme.panelSoft || hexToRgba(theme.muted, 0.07), borderColor: theme.grid, borderRadius: radius }}
          >
            <div className="bic-gallery-cover" style={{ background: theme.dark ? hexToRgba('#ffffff', 0.05) : hexToRgba(theme.muted, 0.08) }}>
              {hasImage ? (
                <img src={imageUrl} alt={title} loading="lazy" style={{ objectFit: fit as any }} />
              ) : (
                <span className="bic-gallery-placeholder" style={{ color: theme.muted }}>
                  <svg viewBox="0 0 32 32" width="30" height="30" fill="none" aria-hidden="true">
                    <rect x="4" y="6" width="24" height="20" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
                    <circle cx="11" cy="12.5" r="2.1" fill="currentColor" opacity="0.7" />
                    <path d="M6.5 23l6-6 4 3.8 3.2-3 5.6 5.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              )}
            </div>
            <div className="bic-gallery-info">
              <div className="bic-gallery-title" style={{ color: theme.title }} title={title}>
                {title}
              </div>
              {metaCols.map((col) => {
                const value = formatCellValue(row[col.key]);
                if (!value) return null;
                return (
                  <div className="bic-gallery-meta" key={col.key} title={`${col.label}：${value}`}>
                    <span style={{ color: theme.muted }}>{col.label}</span>
                    <span style={{ color: theme.text }}>{value}</span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
