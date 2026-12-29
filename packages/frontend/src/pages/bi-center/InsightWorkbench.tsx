import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Empty,
  Input,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  BarChartOutlined,
  BulbOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FilterOutlined,
  LineChartOutlined,
  PieChartOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  TableOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import { biCenterApi, downloadBlob, errorText } from '../../api/biCenter';
import { useChartTheme } from '../../utils/chartTheme';
import {
  AGGREGATION_OPTIONS,
  FILTER_OPERATOR_OPTIONS,
  SOURCE_TYPE_LABELS,
} from './constants';
import type {
  Aggregation,
  AiInsightResult,
  FieldMeta,
  FilterGroup,
  FilterOperator,
  QueryColumn,
  QueryFilter,
  QueryInput,
  QueryResult,
  TableDetail,
  TableSummary,
} from './types';

type QueryMode = 'aggregate' | 'detail';
type InsightChartType = 'bar' | 'line' | 'pie';

interface FilterDraft {
  id: string;
  field: string;
  operator: FilterOperator;
  value: string;
  value2: string;
}

interface MeasureDraft {
  field: string;
  agg: Aggregation;
}

interface InsightPoint {
  text: string;
  tone?: 'positive' | 'negative' | 'neutral';
}

const CHART_COLORS = ['#3f86a8', '#6b9db5', '#5f8a54', '#a98632', '#96556d', '#8a6a4d', '#7b86c5', '#3f7d86'];

const numberFormatter = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function formatNumber(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  return numberFormatter.format(num);
}

function formatCell(value: unknown, column: QueryColumn): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (column.kind === 'measure' || column.dataType === 'number') return formatNumber(value);
  return String(value);
}

function isMeasureField(field: FieldMeta): boolean {
  return field.role === 'measure' || (field.dataType === 'number' && field.role !== 'dimension');
}

function isDimensionField(field: FieldMeta): boolean {
  return !isMeasureField(field);
}

function isDateField(field?: FieldMeta, name?: string): boolean {
  if (field?.dataType === 'date') return true;
  return /date|time|日期|时间/i.test(`${name || ''} ${field?.displayName || ''} ${field?.name || ''}`);
}

/** 大模型可能返回 JSON（如 {"response":[{"point":"..."}]}）或 Markdown 代码块，这里统一转成可读文本 */
function normalizeAiAnswer(answer: string): string {
  let text = String(answer || '').trim();
  const fenced = text.match(/^```(?:json|text)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  try {
    const parsed = JSON.parse(text);
    const pick = (item: unknown) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const value = record.point ?? record.text ?? record.content ?? record.summary ?? record.value;
        if (typeof value === 'string' && value.trim()) return value.trim();
      }
      return '';
    };
    for (const key of ['response', 'points', 'items', 'insights', 'bullets']) {
      if (Array.isArray((parsed as Record<string, unknown>)?.[key])) {
        const lines = ((parsed as Record<string, unknown>)[key] as unknown[]).map(pick).filter(Boolean);
        if (lines.length) return lines.join('\n');
      }
    }
    for (const key of ['answer', 'content', 'summary', 'text', 'result']) {
      const value = (parsed as Record<string, unknown>)?.[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  } catch {
    // 非 JSON，按普通文本展示
  }
  return text;
}

function quoteCsv(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function defaultChartTypeFor(result: QueryResult): InsightChartType {
  const dimension = result.columns.find((column) => column.kind === 'dimension');
  if (dimension && isDateField(undefined, `${dimension.key} ${dimension.label}`)) return 'line';
  return 'bar';
}

function buildFilterGroup(drafts: FilterDraft[], fieldMap: Map<string, FieldMeta>): FilterGroup | null {
  const items: QueryFilter[] = [];
  for (const draft of drafts) {
    if (!draft.field || !draft.operator) continue;
    const meta = FILTER_OPERATOR_OPTIONS.find((item) => item.value === draft.operator);
    if (!meta) continue;
    const field = fieldMap.get(draft.field);
    const coerce = (raw: string): unknown => {
      const text = raw.trim();
      if (field?.dataType === 'number') {
        const num = Number(text);
        return Number.isFinite(num) ? num : text;
      }
      if (field?.dataType === 'boolean') return text === 'true' || text === '1';
      return text;
    };
    if (meta.kind === 'none') {
      items.push({ field: draft.field, operator: draft.operator });
      continue;
    }
    if (meta.kind === 'range') {
      if (!draft.value.trim() || !draft.value2.trim()) continue;
      items.push({
        field: draft.field,
        operator: draft.operator,
        value: coerce(draft.value),
        value2: coerce(draft.value2),
      });
      continue;
    }
    if (meta.kind === 'list') {
      const list = draft.value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map(coerce);
      if (!list.length) continue;
      items.push({ field: draft.field, operator: draft.operator, value: list });
      continue;
    }
    if (!draft.value.trim()) continue;
    items.push({ field: draft.field, operator: draft.operator, value: coerce(draft.value) });
  }
  return items.length ? { logic: 'and', items } : null;
}

function buildQueryInput(
  table: TableDetail,
  mode: QueryMode,
  dimensions: string[],
  measures: MeasureDraft[],
  filterDrafts: FilterDraft[],
  limit: number,
): QueryInput | null {
  const fieldMap = new Map(table.fields.map((field) => [field.name, field]));
  const filters = buildFilterGroup(filterDrafts, fieldMap);
  if (mode === 'detail') {
    if (!dimensions.length) return null;
    return {
      tableId: table.id,
      detail: true,
      dimensions: dimensions.map((field) => ({ field })),
      filters,
      limit,
    };
  }
  const queryDimensions = dimensions.map((name) => {
    const field = fieldMap.get(name);
    return isDateField(field, name)
      ? { field: name, granularity: 'month' as const }
      : { field: name };
  });
  const firstDateDim = dimensions.find((name) => isDateField(fieldMap.get(name), name));
  return {
    tableId: table.id,
    dimensions: queryDimensions,
    measures: measures.map((item) => ({ field: item.field, agg: item.agg })),
    filters,
    // 日期维度按时间升序方便看趋势；普通分类使用后端默认（第一个指标降序）
    sort: firstDateDim ? [{ field: `d_${firstDateDim}__month`, order: 'asc' as const }] : undefined,
    limit,
  };
}

/** 基于查询结果生成本地数据洞察（无需大模型，取数后即时可得） */
function computeInsights(result: QueryResult, mode: QueryMode): InsightPoint[] {
  const rows = result.rows || [];
  const dimensions = result.columns.filter((column) => column.kind === 'dimension');
  const measures = result.columns.filter((column) => column.kind === 'measure');
  if (!rows.length) {
    return [{ text: '本次取数没有返回数据，请调整筛选条件、维度或指标后重试。', tone: 'neutral' }];
  }
  const points: InsightPoint[] = [
    {
      text: `本次返回 ${rows.length.toLocaleString('zh-CN')} 行、${result.columns.length} 个字段，查询耗时 ${result.tookMs} ms。`,
      tone: 'neutral',
    },
  ];
  if (mode === 'detail') {
    if (measures.length) {
      for (const column of measures.slice(0, 3)) {
        const values = rows
          .map((row) => Number(row[column.key]))
          .filter((value) => Number.isFinite(value));
        if (!values.length) continue;
        const sum = values.reduce((acc, value) => acc + value, 0);
        const avg = sum / values.length;
        points.push({
          text: `明细列「${column.label}」数值合计 ${formatNumber(sum)}，均值 ${formatNumber(avg)}，最大 ${formatNumber(Math.max(...values))}，最小 ${formatNumber(Math.min(...values))}。`,
          tone: 'neutral',
        });
      }
    }
    points.push({
      text: '当前为明细取数模式，可导出 CSV 继续处理；切换到“汇总分析”可按维度聚合指标并生成对比图表。',
      tone: 'neutral',
    });
    return points;
  }

  const labelOf = (rowIndex: number) => {
    if (rowIndex < 0) return '未知';
    if (!dimensions.length) return '合计';
    return dimensions
      .map((column) => {
        const value = rows[rowIndex]?.[column.key];
        return value === null || value === undefined || value === '' ? '（空）' : String(value);
      })
      .join(' / ');
  };

  for (const column of measures.slice(0, 3)) {
    const values = rows
      .map((row) => {
        const raw = row[column.key];
        return raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
      })
      .filter((value) => Number.isFinite(value));
    if (!values.length) continue;
    const sum = values.reduce((acc, value) => acc + value, 0);
    const avg = sum / values.length;
    const max = Math.max(...values);
    const min = Math.min(...values);
    const maxRowIndex = rows.findIndex((row) => Number(row[column.key]) === max);
    const minRowIndex = rows.findIndex((row) => Number(row[column.key]) === min);
    points.push({
      text: `${column.label}：合计 ${formatNumber(sum)}，均值 ${formatNumber(avg)}，最高 ${labelOf(maxRowIndex)}（${formatNumber(max)}），最低 ${labelOf(minRowIndex)}（${formatNumber(min)}）。`,
      tone: 'neutral',
    });
    if (dimensions.length && rows.length > 1 && Number.isFinite(sum) && sum > 0) {
      const sortedValues = values.slice().sort((a, b) => b - a);
      const top1Share = (sortedValues[0] / sum) * 100;
      const top3Share =
        (sortedValues.slice(0, 3).reduce((acc, value) => acc + value, 0) / Math.max(sum, 1)) * 100;
      points.push({
        text:
          rows.length > 3
            ? `${column.label} 头部集中度：Top1 占 ${top1Share.toFixed(1)}%，Top3 合计占 ${top3Share.toFixed(1)}%。`
            : `${column.label} 中「${labelOf(maxRowIndex)}」占比最高，为 ${top1Share.toFixed(1)}%。`,
        tone: top3Share >= 80 ? 'negative' : 'neutral',
      });
    }

    const dateDimension = dimensions.find((dimension) => isDateField(undefined, `${dimension.key} ${dimension.label}`));
    if (dateDimension && rows.length >= 2) {
      const first = Number(rows[0][column.key]);
      const last = Number(rows[rows.length - 1][column.key]);
      if (Number.isFinite(first) && Number.isFinite(last)) {
        const diff = last - first;
        const pct = first !== 0 ? (diff / Math.abs(first)) * 100 : null;
        points.push({
          text: `${column.label} 从「${String(rows[0][dateDimension.key] ?? '首期')}」的 ${formatNumber(first)} ${diff === 0 ? '持平' : diff > 0 ? '上升' : '下降'}至「${String(rows[rows.length - 1][dateDimension.key] ?? '末期')}」的 ${formatNumber(last)}${pct === null ? '' : `（${pct > 0 ? '+' : ''}${pct.toFixed(1)}%）`}。`,
          tone: diff > 0 ? 'positive' : diff < 0 ? 'negative' : 'neutral',
        });
      }
    }
  }
  if (!measures.length && dimensions.length) {
    points.push({
      text: `仅选择了维度字段，共 ${rows.length} 个分组；添加数值指标后可以查看汇总、占比和趋势洞察。`,
      tone: 'neutral',
    });
  }
  return points.slice(0, 6);
}

export default function InsightWorkbench() {
  const navigate = useNavigate();
  const chartTheme = useChartTheme();

  const [tables, setTables] = useState<TableSummary[]>([]);
  const [tablesLoading, setTablesLoading] = useState(true);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [tableId, setTableId] = useState<string | undefined>(undefined);

  const [table, setTable] = useState<TableDetail | null>(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [mode, setMode] = useState<QueryMode>('aggregate');
  const [dimensions, setDimensions] = useState<string[]>([]);
  const [measures, setMeasures] = useState<MeasureDraft[]>([]);
  const [filters, setFilters] = useState<FilterDraft[]>([]);
  const [limit, setLimit] = useState(200);

  const [querying, setQuerying] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [resultTableName, setResultTableName] = useState('');
  const [chartType, setChartType] = useState<InsightChartType>('bar');

  const [aiQuestion, setAiQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiInsightResult | null>(null);

  const filterSeq = useRef(0);

  const loadTables = useCallback(async () => {
    setTablesLoading(true);
    try {
      const rows = await biCenterApi.listTables();
      setTables(rows);
      setTablesError(null);
      setTableId((prev) => (prev && rows.some((item) => item.id === prev) ? prev : rows[0]?.id));
    } catch (error) {
      setTablesError(errorText(error, '加载数据集失败'));
    } finally {
      setTablesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  useEffect(() => {
    if (!tableId) {
      setTable(null);
      setResult(null);
      return undefined;
    }
    let cancelled = false;
    const seq = ++filterSeq.current;
    setTableLoading(true);
    setTable(null);
    setResult(null);
    setResultTableName('');
    setQueryError(null);
    setQuerying(false);
    setAiResult(null);
    setAiError(null);
    setAiQuestion('');
    setFilters([]);
    setDimensions([]);
    setMeasures([]);

    (async () => {
      try {
        const detail = await biCenterApi.getTable(tableId);
        if (cancelled) return;
        setTable(detail);
        const visible = detail.fields.filter((field) => field.visible !== false);
        const dimFields = visible.filter(isDimensionField);
        const measureFields = visible.filter(isMeasureField);
        const defaultDims = dimFields.length ? [dimFields[0].name] : visible[0] ? [visible[0].name] : [];
        const defaultMeasures: MeasureDraft[] = measureFields.length
          ? [{ field: measureFields[0].name, agg: measureFields[0].dataType === 'number' ? 'sum' : 'count' }]
          : [];
        setMode('aggregate');
        setDimensions(defaultDims);
        setMeasures(defaultMeasures);
        setLimit(200);
        setTableLoading(false);
        const query = buildQueryInput(detail, 'aggregate', defaultDims, defaultMeasures, [], 200);
        if (query && seq === filterSeq.current) {
          setQuerying(true);
          try {
            const res = await biCenterApi.query(query);
            if (cancelled) return;
            setResult(res);
            setResultTableName(detail.name);
            setChartType(defaultChartTypeFor(res));
          } catch (error) {
            if (!cancelled) setQueryError(errorText(error, '取数失败'));
          } finally {
            if (!cancelled) setQuerying(false);
          }
        }
      } catch (error) {
        if (cancelled) return;
        setTableLoading(false);
        setQueryError(errorText(error, '加载数据集失败'));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tableId]);

  const visibleFields = useMemo(
    () => (table?.fields || []).filter((field) => field.visible !== false),
    [table],
  );
  const dimensionFields = useMemo(() => visibleFields.filter(isDimensionField), [visibleFields]);
  const measureFields = useMemo(() => visibleFields.filter(isMeasureField), [visibleFields]);
  const fieldMap = useMemo(
    () => new Map((table?.fields || []).map((field) => [field.name, field])),
    [table],
  );
  const dimensionOptions = useMemo(
    () =>
      (mode === 'detail' ? visibleFields : dimensionFields).map((field) => ({
        value: field.name,
        label: `${field.displayName || field.name}${field.dataType === 'date' ? '（日期）' : ''}`,
      })),
    [dimensionFields, mode, visibleFields],
  );
  const measureOptions = useMemo(
    () =>
      measureFields.map((field) => ({
        value: field.name,
        label: field.displayName || field.name,
      })),
    [measureFields],
  );
  const filterFieldOptions = useMemo(
    () =>
      visibleFields.map((field) => ({
        value: field.name,
        label: field.displayName || field.name,
      })),
    [visibleFields],
  );

  const handleModeChange = (next: QueryMode) => {
    if (!table || next === mode) return;
    setMode(next);
    setResult(null);
    setQueryError(null);
    setChartsReset();
    setFilters([]);
    if (next === 'detail') {
      setDimensions(visibleFields.slice(0, Math.min(6, visibleFields.length)).map((field) => field.name));
      setMeasures([]);
    } else {
      const dims = dimensionFields.length ? [dimensionFields[0].name] : visibleFields[0] ? [visibleFields[0].name] : [];
      setDimensions(dims);
      setMeasures(
        measureFields.length
          ? [{ field: measureFields[0].name, agg: measureFields[0].dataType === 'number' ? 'sum' : 'count' }]
          : [],
      );
    }
  };

  function setChartsReset() {
    setChartType('bar');
    setAiResult(null);
    setAiError(null);
  }

  const runQuery = async () => {
    if (!table) return;
    if (mode === 'detail' && dimensions.length === 0) {
      message.warning('明细取数请至少选择一个字段');
      return;
    }
    if (mode === 'aggregate' && dimensions.length === 0 && measures.length === 0) {
      message.warning('请至少选择一个维度或指标');
      return;
    }
    if (mode === 'aggregate' && measures.length === 0) {
      message.warning('请至少添加一个指标');
      return;
    }
    const query = buildQueryInput(table, mode, dimensions, measures, filters, limit);
    if (!query) return;
    setQuerying(true);
    setQueryError(null);
    try {
      const res = await biCenterApi.query(query);
      setResult(res);
      setResultTableName(table.name);
      setChartType(defaultChartTypeFor(res));
      setAiError(null);
    } catch (error) {
      setQueryError(errorText(error, '取数失败'));
    } finally {
      setQuerying(false);
    }
  };

  const addMeasure = () => {
    const used = new Set(measures.map((item) => item.field));
    const candidate = measureFields.find((field) => !used.has(field.name)) || measureFields[0];
    if (!candidate) {
      message.info('当前数据集没有可用的数值指标字段');
      return;
    }
    setMeasures((prev) => [
      ...prev,
      { field: candidate.name, agg: candidate.dataType === 'number' ? 'sum' : 'count' },
    ]);
  };

  const addFilter = () => {
    const first = visibleFields[0];
    if (!first) return;
    setFilters((prev) => [
      ...prev,
      {
        id: `flt-${Date.now()}-${prev.length}`,
        field: first.name,
        operator: 'contains',
        value: '',
        value2: '',
      },
    ]);
  };

  const updateFilter = (id: string, patch: Partial<FilterDraft>) => {
    setFilters((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const resetQuery = () => {
    if (!table) return;
    setFilters([]);
    setResult(null);
    setQueryError(null);
    setResultTableName('');
    setAiResult(null);
    setAiError(null);
    setChartsReset();
    if (mode === 'detail') {
      setDimensions(visibleFields.slice(0, Math.min(6, visibleFields.length)).map((field) => field.name));
      setMeasures([]);
    } else {
      setDimensions(dimensionFields.length ? [dimensionFields[0].name] : []);
      setMeasures(
        measureFields.length
          ? [{ field: measureFields[0].name, agg: measureFields[0].dataType === 'number' ? 'sum' : 'count' }]
          : [],
      );
    }
  };

  const runAiInsight = async (questionOverride?: string) => {
    if (!tableId) return;
    const question = (questionOverride ?? aiQuestion).trim();
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await biCenterApi.aiInsight({ tableId, question: question || undefined });
      setAiResult(res);
    } catch (error) {
      setAiError(errorText(error, 'AI 解读失败'));
    } finally {
      setAiLoading(false);
    }
  };

  const insights = useMemo(
    () => (result ? computeInsights(result, mode) : []),
    [mode, result],
  );

  const dimensionColumns = result?.columns.filter((column) => column.kind === 'dimension') || [];
  const measureColumns = result?.columns.filter((column) => column.kind === 'measure') || [];
  const showChart =
    Boolean(result && result.rows.length && mode === 'aggregate' && dimensionColumns.length > 0 && measureColumns.length > 0);
  const chartRows = useMemo(() => {
    if (!result) return [];
    const cap = chartType === 'line' ? 60 : 30;
    return result.rows.slice(0, cap);
  }, [chartType, result]);

  const chartOption = useMemo(() => {
    if (!result || !chartRows.length) return {};
    const categoryOf = (row: Record<string, any>, index: number) =>
      dimensionColumns.length
        ? dimensionColumns
            .map((column) => {
              const value = row[column.key];
              return value === null || value === undefined || value === '' ? '（空）' : String(value);
            })
            .join(' / ')
        : `第 ${index + 1} 行`;
    const categories = chartRows.map((row, index) => categoryOf(row, index));
    if (chartType === 'pie') {
      const measure = measureColumns[0];
      return {
        tooltip: { trigger: 'item', formatter: '{b}<br/>{a}：{c}（{d}%）' },
        legend: { type: 'scroll', bottom: 0 },
        color: CHART_COLORS,
        series: [
          {
            name: measure?.label || '指标',
            type: 'pie',
            radius: ['38%', '66%'],
            center: ['50%', '46%'],
            label: { formatter: '{b}\n{c}' },
            data: chartRows.map((row, index) => ({
              name: categories[index],
              value: Number(row[measure.key]) || 0,
            })),
          },
        ],
      };
    }
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: chartType === 'bar' ? 'shadow' : 'line' } },
      legend: { top: 0, type: 'scroll' },
      grid: { left: 16, right: 24, top: 36, bottom: 16, containLabel: true },
      xAxis: {
        type: 'category',
        data: categories,
        axisLabel: { interval: 0, rotate: categories.length > 8 ? 30 : 0, formatter: (value: string) => (value.length > 14 ? `${value.slice(0, 14)}…` : value) },
      },
      yAxis: { type: 'value' },
      series: measureColumns.map((column, index) => ({
        name: column.label,
        type: chartType === 'line' ? 'line' : 'bar',
        smooth: chartType === 'line',
        data: chartRows.map((row) => {
          const raw = row[column.key];
          const num = Number(raw);
          return Number.isFinite(num) ? num : 0;
        }),
        barMaxWidth: 38,
        symbolSize: 6,
        itemStyle: {
          color: CHART_COLORS[index % CHART_COLORS.length],
          borderRadius: chartType === 'bar' ? [3, 3, 0, 0] : undefined,
        },
        lineStyle: { width: 2 },
      })),
    };
  }, [chartRows, chartType, dimensionColumns, measureColumns, result]);

  const tableColumns = useMemo(
    () =>
      (result?.columns || []).map((column) => ({
        title: column.label,
        dataIndex: column.key,
        key: column.key,
        ellipsis: true,
        width: 150,
        align: (column.kind === 'measure' || column.dataType === 'number' ? 'right' : 'left') as 'right' | 'left',
        render: (value: unknown) => {
          const text = formatCell(value, column);
          return <span title={text}>{text}</span>;
        },
      })),
    [result],
  );

  const exportCsv = () => {
    if (!result || !result.rows.length) {
      message.info('暂无可导出的取数结果');
      return;
    }
    const header = result.columns.map((column) => quoteCsv(column.label)).join(',');
    const lines = result.rows.map((row) =>
      result.columns.map((column) => quoteCsv(row[column.key])).join(','),
    );
    const blob = new Blob([`\ufeff${header}\n${lines.join('\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
    downloadBlob(blob, `${resultTableName || '取数结果'}-${stamp}.csv`);
    message.success('已导出 CSV');
  };

  const totalRows = result?.totalRows ?? result?.rows.length ?? 0;

  return (
    <div className="bic-page bic-insight-page">
      <div className="bic-insight-header">
        <div style={{ minWidth: 0 }}>
          <div className="bic-insight-title">
            <BulbOutlined />
            <span>数据洞察 · 取数分析</span>
          </div>
          <div className="bic-insight-desc">
            选择数据集，自由组合维度、指标与筛选条件完成取数；自动提炼关键洞察，也可让 AI 对数据集做深度解读。
          </div>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} loading={tablesLoading} onClick={() => void loadTables()}>
            刷新数据集
          </Button>
          <Button icon={<TableOutlined />} onClick={() => navigate('/bi-center/tables')}>
            数据集管理
          </Button>
        </Space>
      </div>

      {tablesError && (
        <Alert
          type="error"
          showIcon
          message={tablesError}
          action={<Button size="small" onClick={() => void loadTables()}>重试</Button>}
        />
      )}

      {tablesLoading && !tables.length ? (
        <div className="bic-card">
          <div className="bic-loading-block">
            <Spin tip="正在加载数据集..." />
          </div>
        </div>
      ) : !tables.length ? (
        <div className="bic-card">
          <div className="bic-insight-empty">
            <Empty description="还没有可分析的数据集，请先上传或导入数据集" image={Empty.PRESENTED_IMAGE_SIMPLE}>
              <Space>
                <Button type="primary" icon={<DatabaseOutlined />} onClick={() => navigate('/bi-center/tables?upload=1')}>
                  上传数据
                </Button>
                <Button onClick={() => navigate('/bi-center/tables')}>数据集管理</Button>
              </Space>
            </Empty>
          </div>
        </div>
      ) : (
        <div className="bic-insight-layout">
          <aside className="bic-card bic-insight-config">
            <div className="bic-insight-panel-title">
              <span><FilterOutlined /> 取数设置</span>
            </div>

            <div className="bic-insight-field">
              <div className="bic-insight-label">数据集</div>
              <Select
                showSearch
                optionFilterProp="label"
                style={{ width: '100%' }}
                value={tableId}
                onChange={setTableId}
                loading={tablesLoading}
                options={tables.map((item) => ({ value: item.id, label: item.name }))}
              />
              {table && (
                <div className="bic-insight-table-meta">
                  <Tag>{SOURCE_TYPE_LABELS[table.sourceType] || table.sourceType}</Tag>
                  <span>{table.rowCount.toLocaleString('zh-CN')} 行</span>
                  <span>{table.fields.filter((field) => field.visible !== false).length} 个字段</span>
                </div>
              )}
            </div>

            <div className="bic-insight-field">
              <div className="bic-insight-label">取数模式</div>
              <Segmented
                block
                value={mode}
                onChange={(value) => handleModeChange(value as QueryMode)}
                options={[
                  { label: '汇总分析', value: 'aggregate' },
                  { label: '明细取数', value: 'detail' },
                ]}
              />
              <div className="bic-insight-hint">
                {mode === 'aggregate'
                  ? '按维度分组并聚合指标，适合对比、排行和趋势分析。'
                  : '直接拉取明细字段用于核对或导出，不做聚合。'}
              </div>
            </div>

            <div className="bic-insight-field">
              <div className="bic-insight-label">
                {mode === 'detail' ? '输出字段' : '分析维度'}
                <span className="bic-insight-count">{dimensions.length}</span>
              </div>
              <Select
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="label"
                maxTagCount="responsive"
                placeholder={mode === 'detail' ? '选择要导出的字段' : '选择分组维度（日期按月汇总）'}
                style={{ width: '100%' }}
                value={dimensions}
                onChange={(value) => setDimensions(value)}
                options={dimensionOptions}
              />
            </div>

            {mode === 'aggregate' && (
              <div className="bic-insight-field">
                <div className="bic-insight-label">
                  统计指标
                  <span className="bic-insight-count">{measures.length}</span>
                </div>
                {measures.length === 0 && (
                  <div className="bic-insight-hint" style={{ marginBottom: 8 }}>暂未添加指标，点击下方按钮添加。</div>
                )}
                {measures.map((item, index) => (
                  <div className="bic-insight-measure-row" key={`${item.field}-${index}`}>
                    <Select
                      size="small"
                      showSearch
                      optionFilterProp="label"
                      value={item.field}
                      options={measureOptions}
                      onChange={(value) =>
                        setMeasures((prev) =>
                          prev.map((row, rowIndex) => (rowIndex === index ? { ...row, field: value } : row)),
                        )
                      }
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <Select
                      size="small"
                      value={item.agg}
                      options={AGGREGATION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                      onChange={(value) =>
                        setMeasures((prev) =>
                          prev.map((row, rowIndex) => (rowIndex === index ? { ...row, agg: value } : row)),
                        )
                      }
                      style={{ width: 88 }}
                    />
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      aria-label="移除指标"
                      onClick={() => setMeasures((prev) => prev.filter((_, rowIndex) => rowIndex !== index))}
                    />
                  </div>
                ))}
                <Button type="dashed" block size="small" icon={<PlusOutlined />} onClick={addMeasure} disabled={!measureFields.length}>
                  添加指标
                </Button>
              </div>
            )}

            <div className="bic-insight-field">
              <div className="bic-insight-label">
                筛选条件
                <span className="bic-insight-count">{filters.length}</span>
              </div>
              {filters.length === 0 && (
                <div className="bic-insight-hint" style={{ marginBottom: 8 }}>未设置筛选条件，将分析数据集全部数据。</div>
              )}
              {filters.map((filter) => {
                const meta = FILTER_OPERATOR_OPTIONS.find((item) => item.value === filter.operator);
                const field = fieldMap.get(filter.field);
                const isBoolean = field?.dataType === 'boolean';
                return (
                  <div className="bic-insight-filter-card" key={filter.id}>
                    <div className="bic-insight-filter-row">
                      <Select
                        size="small"
                        showSearch
                        optionFilterProp="label"
                        value={filter.field}
                        options={filterFieldOptions}
                        onChange={(value) =>
                          updateFilter(filter.id, { field: value, operator: 'contains', value: '', value2: '' })
                        }
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <Select
                        size="small"
                        value={filter.operator}
                        options={FILTER_OPERATOR_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                        onChange={(value) => updateFilter(filter.id, { operator: value })}
                        style={{ width: 110 }}
                      />
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        aria-label="移除筛选条件"
                        onClick={() => setFilters((prev) => prev.filter((item) => item.id !== filter.id))}
                      />
                    </div>
                    {meta && meta.kind !== 'none' && (
                      isBoolean && meta.kind === 'single' ? (
                        <Select
                          size="small"
                          style={{ width: '100%' }}
                          placeholder="选择值"
                          value={filter.value || undefined}
                          options={[{ value: 'true', label: '是' }, { value: 'false', label: '否' }]}
                          onChange={(value) => updateFilter(filter.id, { value: value })}
                        />
                      ) : meta.kind === 'range' ? (
                        <div className="bic-insight-filter-range">
                          <Input
                            size="small"
                            placeholder="最小值"
                            value={filter.value}
                            onChange={(event) => updateFilter(filter.id, { value: event.target.value })}
                          />
                          <span>至</span>
                          <Input
                            size="small"
                            placeholder="最大值"
                            value={filter.value2}
                            onChange={(event) => updateFilter(filter.id, { value2: event.target.value })}
                          />
                        </div>
                      ) : (
                        <Input
                          size="small"
                          placeholder={meta.kind === 'list' ? '多个值用逗号分隔' : `输入${field?.displayName || '筛选'}值`}
                          value={filter.value}
                          onChange={(event) => updateFilter(filter.id, { value: event.target.value })}
                        />
                      )
                    )}
                  </div>
                );
              })}
              <Button type="dashed" block size="small" icon={<PlusOutlined />} onClick={addFilter} disabled={!visibleFields.length}>
                添加筛选条件
              </Button>
            </div>

            <div className="bic-insight-field">
              <div className="bic-insight-label">返回行数上限</div>
              <Select
                style={{ width: '100%' }}
                value={limit}
                onChange={setLimit}
                options={[100, 200, 500, 1000].map((value) => ({ value, label: `最多 ${value} 行` }))}
              />
            </div>

            <div className="bic-insight-actions">
              <Button type="primary" icon={<ThunderboltOutlined />} loading={querying} onClick={() => void runQuery()} disabled={!table}>
                开始取数
              </Button>
              <Button icon={<ReloadOutlined />} onClick={resetQuery} disabled={!table}>
                重置条件
              </Button>
            </div>
          </aside>

          <section className="bic-insight-main">
            {tableLoading ? (
              <div className="bic-card">
                <div className="bic-loading-block"><Spin tip="正在加载数据集字段..." /></div>
              </div>
            ) : !table ? (
              <div className="bic-card"><div className="bic-insight-empty"><Empty description="请选择数据集" image={Empty.PRESENTED_IMAGE_SIMPLE} /></div></div>
            ) : (
              <>
                {queryError && (
                  <Alert
                    type="error"
                    showIcon
                    message={queryError}
                    action={<Button size="small" onClick={() => void runQuery()}>重试</Button>}
                  />
                )}

                {result ? (
                  <>
                    <div className="bic-insight-summary">
                      <div className="bic-insight-summary-item">
                        <span>返回行数</span>
                        <b>{result.rows.length.toLocaleString('zh-CN')}</b>
                        {totalRows > result.rows.length && <small>总分组 {totalRows.toLocaleString('zh-CN')}</small>}
                      </div>
                      <div className="bic-insight-summary-item">
                        <span>字段数</span>
                        <b>{result.columns.length}</b>
                      </div>
                      <div className="bic-insight-summary-item">
                        <span>查询耗时</span>
                        <b>{result.tookMs} <small>ms</small></b>
                      </div>
                      <div className="bic-insight-summary-item">
                        <span>取数模式</span>
                        <b style={{ fontSize: 14 }}>{mode === 'detail' ? '明细取数' : '汇总分析'}</b>
                      </div>
                      <div className="bic-insight-summary-actions">
                        <Button size="small" icon={<DownloadOutlined />} onClick={exportCsv}>导出 CSV</Button>
                      </div>
                    </div>

                    {mode === 'aggregate' && dimensionColumns.length === 0 && measureColumns.length > 0 && (
                      <div className="bic-insight-kpis">
                        {measureColumns.map((column) => (
                          <div className="bic-insight-kpi" key={column.key}>
                            <span>{column.label}</span>
                            <b>{formatNumber(result.rows[0]?.[column.key])}</b>
                          </div>
                        ))}
                      </div>
                    )}

                    {showChart && (
                      <div className="bic-card bic-insight-block">
                        <div className="bic-insight-block-head">
                          <div className="bic-insight-block-title">结果可视化</div>
                          <Space size={6} wrap>
                            <Segmented
                              size="small"
                              value={chartType}
                              onChange={(value) => setChartType(value as InsightChartType)}
                              options={[
                                { label: <span><BarChartOutlined /> 柱状</span>, value: 'bar' },
                                { label: <span><LineChartOutlined /> 折线</span>, value: 'line' },
                                { label: <span><PieChartOutlined /> 饼图</span>, value: 'pie' },
                              ]}
                            />
                            {result.rows.length > chartRows.length && (
                              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                图表展示前 {chartRows.length} 项
                              </Typography.Text>
                            )}
                          </Space>
                        </div>
                        <ReactECharts
                          style={{ height: 300 }}
                          option={chartOption}
                          theme={chartTheme}
                          notMerge
                        />
                      </div>
                    )}

                    <div className="bic-card bic-insight-block">
                      <div className="bic-insight-block-head">
                        <div className="bic-insight-block-title">数据洞察</div>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          根据本次取数结果自动提炼
                        </Typography.Text>
                      </div>
                      <ul className="bic-insight-points">
                        {insights.map((point, index) => (
                          <li key={index} className={point.tone ? `is-${point.tone}` : undefined}>
                            {point.text}
                          </li>
                        ))}
                      </ul>
                      <div className="bic-insight-ai">
                        <div className="bic-insight-ai-head">
                          <div className="bic-insight-ai-title"><RobotOutlined /> AI 深度解读</div>
                          <div className="bic-insight-ai-prompts">
                            {[
                              { label: '整体概况', question: '请概括这份数据的核心情况，并指出值得关注的趋势或异常。' },
                              { label: '业务建议', question: '基于这份数据，给出 3-5 条可执行的业务建议。' },
                            ].map((prompt) => (
                              <Button
                                key={prompt.label}
                                size="small"
                                type="text"
                                onClick={() => {
                                  setAiQuestion(prompt.question);
                                  void runAiInsight(prompt.question);
                                }}
                              >
                                {prompt.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                        <div className="bic-insight-ai-input">
                          <Input
                            allowClear
                            value={aiQuestion}
                            onChange={(event) => setAiQuestion(event.target.value)}
                            onPressEnter={() => void runAiInsight()}
                            placeholder="可选：输入想让 AI 分析的问题，例如“哪些分类贡献最高？有什么异常？”"
                          />
                          <Button type="primary" icon={<RobotOutlined />} loading={aiLoading} onClick={() => void runAiInsight()}>
                            生成洞察
                          </Button>
                        </div>
                        {aiError && <Alert type="error" showIcon message={aiError} />}
                        {aiResult && (
                          <div className="bic-insight-ai-answer">
                            <div className="bic-insight-ai-meta">
                              <Tag color={aiResult.source === 'llm' ? 'blue' : 'default'}>
                                {aiResult.source === 'llm' ? `AI 生成${aiResult.model ? ` · ${aiResult.model}` : ''}` : '本地统计摘要'}
                              </Tag>
                              <span>数据集：{aiResult.tableName}</span>
                              <span>耗时 {aiResult.tookMs} ms</span>
                            </div>
                            {aiResult.notice && (
                              <div className="bic-insight-ai-notice">{aiResult.notice}</div>
                            )}
                            <div className="bic-insight-ai-text">{normalizeAiAnswer(aiResult.answer)}</div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="bic-card bic-insight-block">
                      <div className="bic-insight-block-head">
                        <div className="bic-insight-block-title">取数结果明细</div>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {result.rows.length.toLocaleString('zh-CN')} 行 × {result.columns.length} 列
                        </Typography.Text>
                      </div>
                      <Table
                        rowKey={(_, index) => String(index)}
                        size="small"
                        columns={tableColumns}
                        dataSource={result.rows}
                        loading={querying}
                        scroll={{ x: 'max-content' }}
                        pagination={{
                          pageSize: 10,
                          hideOnSinglePage: true,
                          showSizeChanger: false,
                          showTotal: (total) => `共 ${total} 行`,
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <div className="bic-card">
                    <div className="bic-insight-empty">
                      {querying ? (
                        <Spin tip="正在取数..." />
                      ) : (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description="选择数据集与字段后点击“开始取数”，即可查看图表、自动洞察和明细数据"
                        />
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
