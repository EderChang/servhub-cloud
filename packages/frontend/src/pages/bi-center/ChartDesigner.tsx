import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Spin,
  Switch,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CloseOutlined,
  CopyOutlined,
  DownloadOutlined,
  PlusOutlined,
  SaveOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { biCenterApi, downloadBlob, errorText } from '../../api/biCenter';
import type {
  Aggregation,
  ChartDetail,
  ChartType,
  FieldMeta,
  FilterGroup,
  FilterOperator,
  Granularity,
  QueryFilter,
  QueryInput,
} from './types';
import {
  AGGREGATION_OPTIONS,
  FILTER_OPERATOR_OPTIONS,
  FORMAT_OPTIONS,
  GRANULARITY_OPTIONS,
  chartHints,
  chartTypeLabel,
  isDetailChartType,
} from './constants';
import { CHART_SCHEMES, getBoardTheme } from './themes';
import ChartView from './ChartView';
import ChartTypeIcon from './ChartTypeIcon';
import ChartTypePicker from './ChartTypePicker';
import { useChartQuery } from './useChartData';

interface DimSlot {
  field: string;
  granularity?: Granularity;
}

interface MeasureSlot {
  field: string;
  agg: Aggregation;
  /** 组合计算（公式指标）：设置后按公式对各字段聚合值求值，如 SUM(销售额) / SUM(订单数) */
  formula?: string;
  label?: string;
  format?: string | null;
  key?: string;
}

function isFormulaMeasure(measure: MeasureSlot): boolean {
  return Boolean(measure.formula && measure.formula.trim());
}

let measureKeySeed = 0;
function nextMeasureKey(): string {
  measureKeySeed += 1;
  return `mf_${Date.now().toString(36)}${measureKeySeed}`;
}

const INSERT_AGG_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'none', label: '直接引用（默认求和）' },
  { value: 'sum', label: 'SUM 求和' },
  { value: 'avg', label: 'AVG 平均' },
  { value: 'count', label: 'COUNT 计数' },
  { value: 'countDistinct', label: 'COUNT_DISTINCT 去重计数' },
  { value: 'max', label: 'MAX 最大' },
  { value: 'min', label: 'MIN 最小' },
];

const FORMULA_AGG_FN: Record<string, string> = {
  sum: 'SUM',
  avg: 'AVG',
  count: 'COUNT',
  countDistinct: 'COUNT_DISTINCT',
  max: 'MAX',
  min: 'MIN',
};

function formulaFieldToken(displayName: string, agg: string): string {
  const ref = `[${displayName}]`;
  if (!agg || agg === 'none') return ref;
  const fn = FORMULA_AGG_FN[agg];
  return fn ? `${fn}(${ref})` : ref;
}

interface FilterDraft {
  id: string;
  field?: string;
  operator: FilterOperator;
  value: string;
  value2: string;
}

const TYPE_LETTER: Record<string, string> = { number: '#', date: '日', boolean: '布', string: '文' };

function coerceFilterValue(field: FieldMeta | undefined, raw: string) {
  const text = raw.trim();
  if (!field) return text;
  if (field.dataType === 'number') {
    const num = Number(text);
    return text !== '' && Number.isFinite(num) ? num : text;
  }
  if (field.dataType === 'boolean') return text === 'true' || text === '是' || text === '1';
  return text;
}

function buildFilterItems(drafts: FilterDraft[], fieldMap: Map<string, FieldMeta>): QueryFilter[] {
  const items: QueryFilter[] = [];
  for (const draft of drafts) {
    if (!draft.field) continue;
    const kind = FILTER_OPERATOR_OPTIONS.find((opt) => opt.value === draft.operator)?.kind ?? 'single';
    const field = fieldMap.get(draft.field);
    if (kind === 'none') {
      items.push({ field: draft.field, operator: draft.operator });
      continue;
    }
    if (kind === 'single') {
      if (draft.value.trim() === '') continue;
      items.push({ field: draft.field, operator: draft.operator, value: coerceFilterValue(field, draft.value) });
    } else if (kind === 'range') {
      if (draft.value.trim() === '' || draft.value2.trim() === '') continue;
      items.push({
        field: draft.field,
        operator: draft.operator,
        value: coerceFilterValue(field, draft.value),
        value2: coerceFilterValue(field, draft.value2),
      });
    } else {
      const list = draft.value
        .split(/[,，]/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => coerceFilterValue(field, part));
      if (list.length === 0) continue;
      items.push({ field: draft.field, operator: draft.operator, value: list });
    }
  }
  return items;
}

function buildQuery(
  tableId: string,
  chartType: string,
  dimensions: DimSlot[],
  measures: MeasureSlot[],
  filters: FilterDraft[],
  limit: number | null,
  fieldMap: Map<string, FieldMeta>,
): QueryInput {
  const query: QueryInput = {
    tableId,
    dimensions: dimensions.map((dim) => ({
      field: dim.field,
      ...(dim.granularity && dim.granularity !== 'none' ? { granularity: dim.granularity } : {}),
    })),
    measures: isDetailChartType(chartType)
      ? []
      : measures.map((measure) => (isFormulaMeasure(measure)
        ? {
          field: '',
          agg: 'sum' as Aggregation,
          formula: (measure.formula || '').trim(),
          ...(measure.label?.trim() ? { label: measure.label.trim() } : {}),
          format: measure.format ?? null,
          ...(measure.key ? { key: measure.key } : {}),
        }
        : { field: measure.field, agg: measure.agg })),
  };
  if (isDetailChartType(chartType)) query.detail = true;
  const items = buildFilterItems(filters, fieldMap);
  if (items.length > 0) query.filters = { logic: 'and', items };
  if (limit && limit > 0) query.limit = Math.floor(limit);
  return query;
}

function filtersFromQuery(group?: FilterGroup | null): FilterDraft[] {
  const drafts: FilterDraft[] = [];
  if (!group || !Array.isArray(group.items)) return drafts;
  group.items.forEach((item, index) => {
    if (!item || 'items' in item) return;
    const kind = FILTER_OPERATOR_OPTIONS.find((opt) => opt.value === item.operator)?.kind ?? 'single';
    let value = '';
    let value2 = '';
    if (kind === 'single') value = item.value === null || item.value === undefined ? '' : String(item.value);
    else if (kind === 'range') {
      value = item.value === null || item.value === undefined ? '' : String(item.value);
      value2 = item.value2 === null || item.value2 === undefined ? '' : String(item.value2);
    } else if (kind === 'list') {
      value = Array.isArray(item.value) ? item.value.join(',') : String(item.value ?? '');
    }
    drafts.push({ id: `f_${index}`, field: item.field, operator: item.operator, value, value2 });
  });
  return drafts;
}

let filterSeed = 0;
const nextFilterId = () => {
  filterSeed += 1;
  return `f_${Date.now().toString(36)}_${filterSeed}`;
};

export default function ChartDesigner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [chart, setChart] = useState<ChartDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [chartType, setChartType] = useState<ChartType>('bar');
  const [dimensions, setDimensions] = useState<DimSlot[]>([]);
  const [measures, setMeasures] = useState<MeasureSlot[]>([]);
  const [filters, setFilters] = useState<FilterDraft[]>([]);
  const [limit, setLimit] = useState<number | null>(null);
  const [style, setStyle] = useState<Record<string, any>>({});
  const [fieldKeyword, setFieldKeyword] = useState('');
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const visitedRef = useRef(false);

  // 组合计算（公式指标）弹窗状态
  const [formulaModalOpen, setFormulaModalOpen] = useState(false);
  const [formulaEditingIndex, setFormulaEditingIndex] = useState<number | null>(null);
  const [formulaForm, setFormulaForm] = useState<{ label: string; formula: string; format: string }>({
    label: '',
    formula: '',
    format: 'auto',
  });
  const [formulaInsertAgg, setFormulaInsertAgg] = useState('none');
  const [formulaValidating, setFormulaValidating] = useState(false);
  const [formulaValidation, setFormulaValidation] = useState<{ valid: boolean; error?: string; referenced?: string[] } | null>(null);
  const formulaInputRef = useRef<HTMLTextAreaElement | null>(null);

  const previewTheme = useMemo(() => getBoardTheme('classic'), []);

  const fields = useMemo<FieldMeta[]>(() => chart?.table.fields ?? [], [chart]);
  const fieldMap = useMemo(() => new Map(fields.map((field) => [field.name, field])), [fields]);

  const applyChart = useCallback((detail: ChartDetail) => {
    const config = detail.config ?? { query: { tableId: detail.tableId }, style: {} };
    const q: Partial<QueryInput> = config.query ?? {};
    const nextDims: DimSlot[] = (q.dimensions ?? []).map((dim) => ({
      field: dim.field,
      granularity: dim.granularity ?? 'none',
    }));
    const nextMeasures: MeasureSlot[] = (q.measures ?? []).map((measure) => {
      if (measure.formula && measure.formula.trim()) {
        return {
          field: '',
          agg: 'sum' as Aggregation,
          formula: measure.formula,
          label: measure.label || '',
          format: measure.format ?? null,
          key: measure.key || nextMeasureKey(),
        };
      }
      return {
        field: measure.field,
        agg: (measure.agg ?? 'sum') as Aggregation,
      };
    });
    const nextFilters = filtersFromQuery(q.filters);
    const nextLimit = q.limit ?? null;
    const nextStyle = config.style ?? {};
    const nextFieldMap = new Map(detail.table.fields.map((field) => [field.name, field]));
    const key = JSON.stringify({
      chartType: detail.chartType,
      name: detail.name,
      query: buildQuery(detail.tableId, detail.chartType, nextDims, nextMeasures, nextFilters, nextLimit, nextFieldMap),
      style: nextStyle,
    });
    setChart(detail);
    setNameDraft(detail.name);
    setChartType(detail.chartType);
    setDimensions(nextDims);
    setMeasures(nextMeasures);
    setFilters(nextFilters);
    setLimit(nextLimit);
    setStyle(nextStyle);
    setSavedKey(key);
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const detail = await biCenterApi.getChart(id);
      applyChart(detail);
      setLoadError(null);
      if (!visitedRef.current) {
        visitedRef.current = true;
        biCenterApi.touchVisit({ resourceType: 'chart', resourceId: id }).catch(() => undefined);
      }
    } catch (e) {
      setLoadError(errorText(e, '图表加载失败'));
    } finally {
      setLoading(false);
    }
  }, [id, applyChart]);

  useEffect(() => {
    void load();
  }, [load]);

  const liveQuery = useMemo(() => buildQuery(
    chart?.tableId ?? '',
    chartType,
    dimensions,
    measures,
    filters,
    limit,
    fieldMap,
  ), [chart?.tableId, chartType, dimensions, measures, filters, limit, fieldMap]);

  const currentKey = useMemo(() => JSON.stringify({
    chartType,
    name: nameDraft.trim(),
    query: liveQuery,
    style,
  }), [chartType, nameDraft, liveQuery, style]);
  const dirty = savedKey !== null && currentKey !== savedKey;

  const { loading: queryLoading, result, error: queryError } = useChartQuery(
    chart ? liveQuery : null,
    { debounceMs: 350, enabled: Boolean(chart) },
  );

  const isTable = isDetailChartType(chartType);

  const patchStyle = (patch: Record<string, any>) => setStyle((prev) => ({ ...prev, ...patch }));

  // ── 字段槽位操作 ─────────────────────────────────────────────
  const addDimension = (field: FieldMeta) => {
    setDimensions((prev) => {
      if (prev.some((dim) => dim.field === field.name)) {
        message.info(`「${field.displayName}」已在维度中`);
        return prev;
      }
      let granularity: Granularity = 'none';
      if (field.dataType === 'date') {
        if (chartType === 'calendar') granularity = 'day';
        else if (chartType === 'gantt' || isDetailChartType(chartType)) granularity = 'none';
        else granularity = 'month';
      }
      return [...prev, { field: field.name, granularity }];
    });
  };

  const addMeasure = (field: FieldMeta) => {
    if (field.dataType !== 'number') {
      message.warning(`字段「${field.displayName}」不是数值字段，请添加为维度或使用计数`);
      return;
    }
    setMeasures((prev) => {
      if (prev.some((measure) => measure.field === field.name)) {
        message.info(`「${field.displayName}」已在指标中`);
        return prev;
      }
      const defaultAgg: Aggregation = chartType === 'gauge' ? 'avg' : 'sum';
      return [...prev, { field: field.name, agg: defaultAgg }];
    });
  };

  const updateDimension = (index: number, patch: Partial<DimSlot>) => {
    setDimensions((prev) => prev.map((dim, i) => (i === index ? { ...dim, ...patch } : dim)));
  };
  const removeDimension = (index: number) => {
    setDimensions((prev) => prev.filter((_, i) => i !== index));
  };
  const updateMeasure = (index: number, patch: Partial<MeasureSlot>) => {
    setMeasures((prev) => prev.map((measure, i) => (i === index ? { ...measure, ...patch } : measure)));
  };
  const removeMeasure = (index: number) => {
    setMeasures((prev) => prev.filter((_, i) => i !== index));
  };

  // ── 组合计算（公式指标）─────────────────────────────────────
  const openFormulaModal = (index?: number) => {
    if (index !== undefined) {
      const measure = measures[index];
      setFormulaEditingIndex(index);
      setFormulaForm({
        label: measure?.label || '',
        formula: measure?.formula || '',
        format: measure?.format || 'auto',
      });
    } else {
      setFormulaEditingIndex(null);
      setFormulaForm({ label: '', formula: '', format: 'auto' });
    }
    setFormulaInsertAgg('none');
    setFormulaValidation(null);
    setFormulaModalOpen(true);
  };

  const insertFormulaFragment = (fragment: string) => {
    const textarea = formulaInputRef.current;
    const current = formulaForm.formula;
    const start = textarea?.selectionStart ?? current.length;
    const end = textarea?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + fragment + current.slice(end);
    setFormulaForm((prev) => ({ ...prev, formula: next }));
    setFormulaValidation(null);
    const caret = start + fragment.length;
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  };

  const validateFormulaDraft = async (): Promise<boolean> => {
    if (!chart) return false;
    const formula = formulaForm.formula.trim();
    if (!formula) {
      setFormulaValidation({ valid: false, error: '请填写组合计算公式' });
      return false;
    }
    setFormulaValidating(true);
    try {
      const res = await biCenterApi.validateMeasureFormula(chart.tableId, formula);
      setFormulaValidation(res);
      return Boolean(res.valid);
    } catch (e) {
      setFormulaValidation({ valid: false, error: errorText(e, '公式校验失败') });
      return false;
    } finally {
      setFormulaValidating(false);
    }
  };

  const submitFormulaMeasure = async () => {
    const label = formulaForm.label.trim();
    const formula = formulaForm.formula.trim();
    if (!label) {
      message.warning('请填写指标名称');
      return;
    }
    if (label.length > 30) {
      message.warning('指标名称不能超过 30 个字符');
      return;
    }
    if (!formula) {
      message.warning('请填写组合计算公式');
      return;
    }
    const duplicated = measures.some((measure, index) => {
      if (index === formulaEditingIndex) return false;
      const existingLabel = measure.formula
        ? (measure.label || '').trim()
        : (fieldMap.get(measure.field)?.displayName || measure.field);
      return existingLabel === label;
    });
    if (duplicated) {
      message.warning(`指标「${label}」已存在，请换一个名称`);
      return;
    }
    const valid = await validateFormulaDraft();
    if (!valid) return;
    const payload: MeasureSlot = {
      field: '',
      agg: 'sum',
      formula,
      label,
      format: formulaForm.format && formulaForm.format !== 'auto' ? formulaForm.format : null,
      key: formulaEditingIndex !== null ? (measures[formulaEditingIndex]?.key || nextMeasureKey()) : nextMeasureKey(),
    };
    setMeasures((prev) => (
      formulaEditingIndex !== null
        ? prev.map((item, index) => (index === formulaEditingIndex ? payload : item))
        : [...prev, payload]
    ));
    setFormulaModalOpen(false);
    message.success(formulaEditingIndex !== null ? '组合计算已更新' : '已添加组合计算指标');
  };

  const changeChartType = (next: ChartType) => {
    if (next === chartType) return;
    const wasDetail = isDetailChartType(chartType);
    const nextDetail = isDetailChartType(next);
    setChartType(next);
    if (nextDetail && !wasDetail) {
      // 明细视图（明细表 / 画册）：把现有指标并入列，避免切换后丢失已选字段；组合计算是聚合级指标，无法作为明细列
      const hasFormulaMeasure = measures.some(isFormulaMeasure);
      setDimensions((prev) => {
        const existing = new Set(prev.map((dim) => dim.field));
        const merged = [...prev];
        measures.forEach((measure) => {
          if (isFormulaMeasure(measure)) return;
          if (!existing.has(measure.field)) merged.push({ field: measure.field, granularity: 'none' });
        });
        return merged;
      });
      setMeasures([]);
      if (hasFormulaMeasure) message.info('明细视图不支持组合计算指标，已将其从指标中移除');
    } else if (!nextDetail && wasDetail) {
      // 从明细视图切回聚合图表：数值字段列转为指标，其余保留为维度
      const nextDims: DimSlot[] = [];
      const moved: MeasureSlot[] = [];
      dimensions.forEach((dim) => {
        const meta = fieldMap.get(dim.field);
        if (meta?.role === 'measure' && meta.dataType === 'number') {
          if (!moved.some((m) => m.field === dim.field)) moved.push({ field: dim.field, agg: 'sum' });
        } else {
          nextDims.push(dim);
        }
      });
      setDimensions(nextDims);
      if (moved.length > 0) setMeasures((prev) => {
        const existing = new Set(prev.map((m) => m.field));
        return [...prev, ...moved.filter((m) => !existing.has(m.field))];
      });
    }
  };

  // ── 筛选条件 ────────────────────────────────────────────────
  const addFilter = () => {
    const first = fields.find((field) => field.visible) ?? fields[0];
    setFilters((prev) => [...prev, {
      id: nextFilterId(),
      field: first?.name,
      operator: 'eq',
      value: '',
      value2: '',
    }]);
  };
  const updateFilter = (filterId: string, patch: Partial<FilterDraft>) => {
    setFilters((prev) => prev.map((item) => (item.id === filterId ? { ...item, ...patch } : item)));
  };
  const removeFilter = (filterId: string) => {
    setFilters((prev) => prev.filter((item) => item.id !== filterId));
  };

  // ── 保存 / 副本 / 导出 ──────────────────────────────────────
  const save = async () => {
    if (!id || !chart) return;
    const name = nameDraft.trim();
    if (!name) {
      message.warning('请填写图表名称');
      return;
    }
    setSaving(true);
    try {
      await biCenterApi.updateChart(id, { name, chartType, config: { query: liveQuery, style } });
      message.success('图表已保存');
      const detail = await biCenterApi.getChart(id);
      applyChart(detail);
    } catch (e) {
      message.error(errorText(e, '保存图表失败'));
    } finally {
      setSaving(false);
    }
  };

  const duplicate = async () => {
    if (!id) return;
    try {
      const copy = await biCenterApi.duplicateChart(id);
      message.success(`已另存为「${copy.name}」`);
      navigate(`/bi-center/charts/${copy.id}`);
    } catch (e) {
      message.error(errorText(e, '另存副本失败'));
    }
  };

  const exportChart = async () => {
    if (!id || !chart) return;
    setExporting(true);
    try {
      const blob = await biCenterApi.exportChart(id);
      downloadBlob(blob, `${chart.name}.xlsx`);
    } catch (e) {
      message.error(errorText(e, '导出失败'));
    } finally {
      setExporting(false);
    }
  };

  if (loading && !chart) {
    return (
      <div className="bic-page">
        <div className="bic-loading-block"><Spin tip="正在加载图表..." /></div>
      </div>
    );
  }

  if (loadError || !chart) {
    return (
      <div className="bic-page">
        <Alert
          type="error"
          showIcon
          message={loadError || '图表不存在或已被删除'}
          action={<Button size="small" onClick={() => navigate('/bi-center/charts')}>返回图表列表</Button>}
        />
      </div>
    );
  }

  const usedFields = new Set([
    ...dimensions.map((dim) => dim.field),
    ...measures.map((measure) => measure.field),
    ...filters.map((filter) => filter.field).filter(Boolean) as string[],
  ]);
  const keyword = fieldKeyword.trim().toLowerCase();
  const usableFields = fields.filter((field) => {
    if (!field.visible && !usedFields.has(field.name)) return false;
    if (!keyword) return true;
    return field.displayName.toLowerCase().includes(keyword) || field.name.toLowerCase().includes(keyword);
  });
  const fieldOptions = fields.map((field) => ({ value: field.name, label: field.displayName }));
  const formulaFields = fields.filter((field) => field.dataType === 'number' && field.visible !== false);

  return (
    <div className="bic-page">
      <div className="bic-designer-head">
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/bi-center/charts')}>返回</Button>
        <Input
          className="bic-designer-name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          maxLength={80}
          placeholder="图表名称"
        />
        <span className="bic-tag is-primary">{chartTypeLabel(chartType)}</span>
        <span className="bic-tag" title="图表所属数据集">数据集：{chart.table.name}</span>
        {dirty && <span className="bic-tag is-warn">有未保存修改</span>}
        <div style={{ flex: 1 }} />
        <Button icon={<CopyOutlined />} onClick={duplicate}>另存副本</Button>
        <Button icon={<DownloadOutlined />} loading={exporting} onClick={exportChart}>导出</Button>
        <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={save}>保存</Button>
      </div>

      <div className="bic-designer">
        {/* 左：字段、维度/指标、筛选 */}
        <div className="bic-panel bic-designer-left">
          <div className="bic-panel-head">
            <span>数据配置</span>
            <small>{chart.table.rowCount.toLocaleString('zh-CN')} 行数据</small>
          </div>
          <div className="bic-panel-body">
            <div className="bic-ds-block">
              <div className="bic-ds-title">
                <span>{isTable ? '列（明细字段）' : '维度'}</span>
                <span>{dimensions.length}</span>
              </div>
              {dimensions.length === 0 ? (
                <div className="bic-ds-empty">
                  {isTable
                    ? '点击下方字段右侧「+」添加展示列；留空则展示全部可见字段'
                    : '从下方字段点击「维」添加维度，例如日期（按月）、渠道、地区'}
                </div>
              ) : (
                <div className="bic-slot-list">
                  {dimensions.map((dim, index) => {
                    const meta = fieldMap.get(dim.field);
                    return (
                      <div className="bic-slot-item" key={`${dim.field}_${index}`}>
                        <span className="bic-slot-grip">≡</span>
                        <span className="bic-slot-label" title={`${meta?.displayName || dim.field}（${dim.field}）`}>
                          {meta?.displayName || dim.field}
                        </span>
                        {meta?.dataType === 'date' && (
                          <Select
                            size="small"
                            value={dim.granularity || 'none'}
                            style={{ width: 86 }}
                            onChange={(value) => updateDimension(index, { granularity: value })}
                            options={GRANULARITY_OPTIONS}
                          />
                        )}
                        <button type="button" className="bic-slot-remove" title="移除" onClick={() => removeDimension(index)}>
                          <CloseOutlined />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!isTable && (
              <div className="bic-ds-block">
                <div className="bic-ds-title">
                  <span>指标</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Button type="link" size="small" icon={<PlusOutlined />} style={{ padding: 0, height: 'auto' }} onClick={() => openFormulaModal()}>
                      组合计算
                    </Button>
                    <span>{measures.length}</span>
                  </span>
                </div>
                {measures.length === 0 ? (
                  <div className="bic-ds-empty">从下方数值字段点击「指」添加指标，或点「组合计算」用公式组合多个字段，例如 销售额 / 订单数</div>
                ) : (
                  <div className="bic-slot-list">
                    {measures.map((measure, index) => {
                      if (isFormulaMeasure(measure)) {
                        return (
                          <div
                            className="bic-slot-item is-formula"
                            key={measure.key || `formula_${index}`}
                            title={`组合计算：${measure.formula || ''}`}
                          >
                            <span className="bic-slot-grip">≡</span>
                            <button
                              type="button"
                              className="bic-slot-label bic-slot-edit"
                              title={`点击编辑组合计算（${measure.formula || ''}）`}
                              onClick={() => openFormulaModal(index)}
                            >
                              {measure.label || '组合计算'}
                            </button>
                            <span className="bic-formula-flag">公式</span>
                            <button type="button" className="bic-slot-remove" title="移除" onClick={() => removeMeasure(index)}>
                              <CloseOutlined />
                            </button>
                          </div>
                        );
                      }
                      const meta = fieldMap.get(measure.field);
                      return (
                        <div className="bic-slot-item" key={`${measure.field}_${index}`}>
                          <span className="bic-slot-grip">≡</span>
                          <span className="bic-slot-label" title={`${meta?.displayName || measure.field}（${measure.field}）`}>
                            {meta?.displayName || measure.field}
                          </span>
                          <Select
                            size="small"
                            value={measure.agg}
                            style={{ width: 82 }}
                            onChange={(value) => updateMeasure(index, { agg: value })}
                            options={AGGREGATION_OPTIONS.map((opt) => ({ value: opt.value, label: opt.short }))}
                          />
                          <button type="button" className="bic-slot-remove" title="移除" onClick={() => removeMeasure(index)}>
                            <CloseOutlined />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="bic-ds-block">
              <div className="bic-ds-title">
                <span>筛选条件（同时满足）</span>
                <Button type="link" size="small" icon={<PlusOutlined />} onClick={addFilter}>添加</Button>
              </div>
              {filters.length === 0 ? (
                <div className="bic-ds-empty">可按字段值过滤数据，例如 地区 等于 华东</div>
              ) : (
                filters.map((filter) => {
                  const kind = FILTER_OPERATOR_OPTIONS.find((opt) => opt.value === filter.operator)?.kind ?? 'single';
                  return (
                    <div className="bic-filter-item" key={filter.id}>
                      <div className="bic-filter-item-row">
                        <Select
                          size="small"
                          showSearch
                          optionFilterProp="label"
                          placeholder="选择字段"
                          value={filter.field}
                          onChange={(value) => updateFilter(filter.id, { field: value })}
                          options={fieldOptions}
                        />
                        <button type="button" className="bic-slot-remove" title="移除筛选" onClick={() => removeFilter(filter.id)}>
                          <CloseOutlined />
                        </button>
                      </div>
                      <Select
                        size="small"
                        value={filter.operator}
                        style={{ width: '100%' }}
                        onChange={(value) => updateFilter(filter.id, { operator: value })}
                        options={FILTER_OPERATOR_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                      />
                      {kind === 'single' && (
                        <Input
                          size="small"
                          value={filter.value}
                          onChange={(e) => updateFilter(filter.id, { value: e.target.value })}
                          placeholder={filter.operator === 'contains' || filter.operator === 'notContains' || filter.operator === 'startsWith' || filter.operator === 'endsWith' ? '包含的文本' : '筛选值'}
                        />
                      )}
                      {kind === 'range' && (
                        <div style={{ display: 'flex', gap: 5 }}>
                          <Input size="small" value={filter.value} onChange={(e) => updateFilter(filter.id, { value: e.target.value })} placeholder="最小值" />
                          <Input size="small" value={filter.value2} onChange={(e) => updateFilter(filter.id, { value2: e.target.value })} placeholder="最大值" />
                        </div>
                      )}
                      {kind === 'list' && (
                        <Input
                          size="small"
                          value={filter.value}
                          onChange={(e) => updateFilter(filter.id, { value: e.target.value })}
                          placeholder="多个值用逗号分隔，如：天猫,京东"
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="bic-ds-block">
              <div className="bic-ds-title"><span>查询控制</span></div>
              <div className="bic-prop-row">
                <span className="bic-prop-label">数据条数上限</span>
                <InputNumber
                  size="small"
                  min={1}
                  max={isTable ? 20000 : 10000}
                  value={limit ?? undefined}
                  placeholder="默认"
                  style={{ width: 110 }}
                  onChange={(value) => setLimit(typeof value === 'number' ? value : null)}
                />
              </div>
              <div className="bic-ds-hint">
                聚合模式默认 500 条、最大 10000 条；明细表默认 1000 条、最大 20000 条。
              </div>
            </div>

            <div className="bic-ds-block">
              <div className="bic-ds-title">
                <span>数据集字段</span>
                <span>{usableFields.length}</span>
              </div>
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
                placeholder="搜索字段"
                value={fieldKeyword}
                onChange={(e) => setFieldKeyword(e.target.value)}
                className="bic-field-search"
              />
              <div className="bic-field-list">
                {usableFields.map((field) => (
                  <div className="bic-field-row" key={field.id} title={field.isCalculated ? `= ${field.expression || ''}` : field.name}>
                    <span className={`bic-field-type${field.role === 'measure' ? ' is-measure' : ' is-dim'}`}>
                      {TYPE_LETTER[field.dataType] ?? '文'}
                    </span>
                    <div className="bic-field-main">
                      <span className="bic-field-name">{field.displayName}</span>
                      <span className="bic-field-code">{field.isCalculated ? `= ${field.expression || ''}` : field.name}</span>
                    </div>
                    <div className="bic-field-add" style={{ opacity: 1 }}>
                      {isTable ? (
                        <button type="button" className="bic-mini-btn" title="添加到明细列" onClick={() => addDimension(field)}>
                          <PlusOutlined />
                        </button>
                      ) : (
                        <>
                          <button type="button" className="bic-mini-btn" title="添加为维度" onClick={() => addDimension(field)}>
                            维
                          </button>
                          <button
                            type="button"
                            className="bic-mini-btn"
                            title={field.dataType === 'number' ? '添加为指标' : '非数值字段，请添加为维度或使用计数'}
                            disabled={field.dataType !== 'number'}
                            onClick={() => addMeasure(field)}
                          >
                            指
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {usableFields.length === 0 && <div className="bic-ds-empty">没有匹配的字段</div>}
              </div>
            </div>
          </div>
        </div>

        {/* 中：实时预览 */}
        <div className="bic-panel bic-designer-center">
          <div className="bic-panel-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ChartTypeIcon type={chartType} size={18} />
              实时预览
              <small>{chartTypeLabel(chartType)}</small>
            </span>
            <small>
              {queryLoading
                ? '查询中...'
                : result
                  ? `共 ${result.totalRows} 行 · ${result.tookMs} ms`
                  : '—'}
            </small>
          </div>
          <div className="bic-preview-wrap">
            <div className="bic-preview-meta">
              {chartHints(chartType).map((hint) => <span className="bic-tag" key={hint}>{hint}</span>)}
            </div>
            <div className="bic-preview-stage" style={{ background: '#ffffff', color: '#1f2329' }}>
              <div className="bic-widget-card" style={{ background: '#ffffff', borderColor: previewTheme.panelBorder }}>
                <div className="bic-widget-head">
                  <span className="bic-widget-title" style={{ color: previewTheme.title }}>
                    {nameDraft.trim() || '未命名图表'}
                  </span>
                </div>
                <div className="bic-widget-body">
                  <ChartView
                    chartType={chartType}
                    result={result}
                    loading={queryLoading}
                    error={queryError}
                    style={style}
                    theme={previewTheme}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 右：图表类型与样式 */}
        <div className="bic-panel bic-designer-right">
          <div className="bic-panel-head">
            <span>图表类型与样式</span>
            <Button type="link" size="small" onClick={() => patchStyle({
              scheme: undefined,
              smooth: undefined,
              showSymbol: undefined,
              showLabel: undefined,
              showLegend: undefined,
              legendPosition: undefined,
              labelContent: undefined,
              showTotal: undefined,
              valueFormat: undefined,
              unit: undefined,
              min: undefined,
              max: undefined,
              progress: undefined,
              stack: undefined,
              inverse: undefined,
              areaLine: undefined,
              showIndex: undefined,
              zebra: undefined,
              showHeader: undefined,
              topN: undefined,
              target: undefined,
              showValue: undefined,
              showProgress: undefined,
              showToday: undefined,
              showMeasures: undefined,
              radius: undefined,
              fit: undefined,
            })}>
              重置样式
            </Button>
          </div>
          <div className="bic-panel-body">
            <ChartTypePicker value={chartType} onChange={changeChartType} />

            <div className="bic-ds-block" style={{ paddingTop: 10, borderTop: '1px solid var(--bic-border)' }}>
              <div className="bic-ds-title"><span>样式配置</span></div>
              <div className="bic-prop-list">
                {/* 指标卡 */}
                {chartType === 'indicator' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">单位后缀</span>
                      <Input
                        size="small"
                        style={{ width: 100 }}
                        value={style.unit || ''}
                        placeholder="如 元 / 单"
                        maxLength={8}
                        onChange={(e) => patchStyle({ unit: e.target.value || undefined })}
                      />
                    </div>
                  </>
                )}

                {/* 仪表盘 */}
                {chartType === 'gauge' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">最小值</span>
                      <InputNumber
                        size="small"
                        style={{ width: 100 }}
                        value={style.min ?? undefined}
                        placeholder="0"
                        onChange={(value) => patchStyle({ min: typeof value === 'number' ? value : undefined })}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">最大值</span>
                      <InputNumber
                        size="small"
                        style={{ width: 100 }}
                        value={style.max ?? undefined}
                        placeholder="自动"
                        onChange={(value) => patchStyle({ max: typeof value === 'number' ? value : undefined })}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">单位后缀</span>
                      <Input
                        size="small"
                        style={{ width: 100 }}
                        value={style.unit || ''}
                        placeholder="如 元 / %"
                        maxLength={8}
                        onChange={(e) => patchStyle({ unit: e.target.value || undefined })}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示进度条</span>
                      <Switch size="small" checked={style.progress !== false} onChange={(checked) => patchStyle({ progress: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 明细表 */}
                {chartType === 'table' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示序号列</span>
                      <Switch size="small" checked={style.showIndex === true} onChange={(checked) => patchStyle({ showIndex: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">斑马纹</span>
                      <Switch size="small" checked={style.zebra !== false} onChange={(checked) => patchStyle({ zebra: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示表头</span>
                      <Switch size="small" checked={style.showHeader !== false} onChange={(checked) => patchStyle({ showHeader: checked })} />
                    </div>
                  </>
                )}

                {/* 透视表 */}
                {chartType === 'pivot' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示合计行/列</span>
                      <Switch size="small" checked={style.showTotal !== false} onChange={(checked) => patchStyle({ showTotal: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 柱条图 */}
                {['bar', 'bar-horizontal', 'bar-stack'].includes(chartType) && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示图例</span>
                      <Switch
                        size="small"
                        checked={style.showLegend === true || (style.showLegend === undefined && measures.length > 1 && chartType !== 'bar-stack')}
                        onChange={(checked) => patchStyle({ showLegend: checked })}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示数值标签</span>
                      <Switch size="small" checked={style.showLabel === true} onChange={(checked) => patchStyle({ showLabel: checked })} />
                    </div>
                    {chartType !== 'bar-stack' && (
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">堆叠展示</span>
                        <Switch size="small" checked={style.stack === true} onChange={(checked) => patchStyle({ stack: checked })} />
                      </div>
                    )}
                    {chartType === 'bar-horizontal' && (
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">数值大者在上</span>
                        <Switch size="small" checked={style.inverse !== false} onChange={(checked) => patchStyle({ inverse: checked })} />
                      </div>
                    )}
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 线面图 */}
                {['line', 'area'].includes(chartType) && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">平滑曲线</span>
                      <Switch size="small" checked={style.smooth !== false} onChange={(checked) => patchStyle({ smooth: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示数据点</span>
                      <Switch size="small" checked={style.showSymbol === true} onChange={(checked) => patchStyle({ showSymbol: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示数值标签</span>
                      <Switch size="small" checked={style.showLabel === true} onChange={(checked) => patchStyle({ showLabel: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示图例</span>
                      <Switch size="small" checked={style.showLegend === true} onChange={(checked) => patchStyle({ showLegend: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 组合图 */}
                {chartType === 'combination' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">平滑曲线</span>
                      <Switch size="small" checked={style.smooth !== false} onChange={(checked) => patchStyle({ smooth: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">折线填充面积</span>
                      <Switch size="small" checked={style.areaLine === true} onChange={(checked) => patchStyle({ areaLine: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示数值标签</span>
                      <Switch size="small" checked={style.showLabel === true} onChange={(checked) => patchStyle({ showLabel: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 饼环图 */}
                {['pie', 'ring', 'rose'].includes(chartType) && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示图例</span>
                      <Switch size="small" checked={style.showLegend !== false} onChange={(checked) => patchStyle({ showLegend: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">图例位置</span>
                      <Select
                        size="small"
                        style={{ width: 100 }}
                        value={style.legendPosition || 'bottom'}
                        onChange={(value) => patchStyle({ legendPosition: value })}
                        options={[
                          { value: 'bottom', label: '底部' },
                          { value: 'top', label: '顶部' },
                          { value: 'right', label: '右侧' },
                        ]}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示标签</span>
                      <Switch size="small" checked={style.showLabel !== false} onChange={(checked) => patchStyle({ showLabel: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">标签内容</span>
                      <Select
                        size="small"
                        style={{ width: 116 }}
                        value={style.labelContent || 'percent'}
                        onChange={(value) => patchStyle({ labelContent: value })}
                        options={[
                          { value: 'percent', label: '名称 + 占比' },
                          { value: 'name', label: '仅名称' },
                          { value: 'value', label: '名称 + 数值' },
                        ]}
                      />
                    </div>
                    {chartType === 'ring' && (
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">中心显示总计</span>
                        <Switch size="small" checked={style.showTotal !== false} onChange={(checked) => patchStyle({ showTotal: checked })} />
                      </div>
                    )}
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 漏斗图 */}
                {chartType === 'funnel' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示图例</span>
                      <Switch size="small" checked={style.showLegend === true} onChange={(checked) => patchStyle({ showLegend: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示标签</span>
                      <Switch size="small" checked={style.showLabel !== false} onChange={(checked) => patchStyle({ showLabel: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 雷达图 */}
                {chartType === 'radar' && (
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">显示图例</span>
                    <Switch
                      size="small"
                      checked={style.showLegend === true || (style.showLegend === undefined && measures.length > 1)}
                      onChange={(checked) => patchStyle({ showLegend: checked })}
                    />
                  </div>
                )}

                {/* 散点图 */}
                {chartType === 'scatter' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示图例</span>
                      <Switch size="small" checked={style.showLegend !== false} onChange={(checked) => patchStyle({ showLegend: checked })} />
                    </div>
                    <div className="bic-ds-hint">
                      放置 2 个指标时，第 1 个指标为 X 轴、第 2 个指标为 Y 轴，维度作为分组颜色；仅 1 个指标时按维度分类展示散点。
                    </div>
                  </>
                )}

                {/* 词云 */}
                {chartType === 'wordCloud' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">最多展示词数</span>
                      <InputNumber
                        size="small"
                        min={5}
                        max={200}
                        style={{ width: 100 }}
                        value={style.topN ?? 60}
                        onChange={(value) => patchStyle({ topN: typeof value === 'number' ? value : undefined })}
                      />
                    </div>
                    <div className="bic-ds-hint">
                      字号按指标大小从 13px 到 42px 线性映射；权重需为正数，词太多时可调小展示词数。
                    </div>
                  </>
                )}

                {/* 排行榜 */}
                {chartType === 'ranking' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">展示条数</span>
                      <InputNumber
                        size="small"
                        min={3}
                        max={50}
                        style={{ width: 100 }}
                        value={style.topN ?? 10}
                        onChange={(value) => patchStyle({ topN: typeof value === 'number' ? value : undefined })}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* 进度图 */}
                {chartType === 'progress' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">目标值</span>
                      <InputNumber
                        size="small"
                        style={{ width: 110 }}
                        value={style.target ?? undefined}
                        placeholder="留空取最大值"
                        min={0}
                        onChange={(value) => patchStyle({ target: typeof value === 'number' && value > 0 ? value : undefined })}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示数值</span>
                      <Switch size="small" checked={style.showValue !== false} onChange={(checked) => patchStyle({ showValue: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                  </>
                )}

                {/* NPS 图 */}
                {chartType === 'nps' && (
                  <div className="bic-ds-hint">
                    NPS = 推荐者占比（评分 9~10）− 贬损者占比（评分 0~6），范围 -100 ~ 100。维度请使用 0~10 的评分字段，指标使用「计数」统计各评分人数。
                  </div>
                )}

                {/* 日历 */}
                {chartType === 'calendar' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示数值</span>
                      <Switch size="small" checked={style.showLabel !== false} onChange={(checked) => patchStyle({ showLabel: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">数值格式</span>
                      <Select
                        size="small"
                        style={{ width: 132 }}
                        value={style.valueFormat || ''}
                        onChange={(value) => patchStyle({ valueFormat: value || undefined })}
                        options={[{ value: '', label: '自动（千分位）' }, ...FORMAT_OPTIONS.filter((opt) => opt.value !== 'auto')]}
                      />
                    </div>
                    <div className="bic-ds-hint">展示数据中最新月份，颜色越深表示当日指标越大。</div>
                  </>
                )}

                {/* 甘特图 */}
                {chartType === 'gantt' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示今天线</span>
                      <Switch size="small" checked={style.showToday !== false} onChange={(checked) => patchStyle({ showToday: checked })} />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">显示完成进度</span>
                      <Switch size="small" checked={style.showProgress !== false} onChange={(checked) => patchStyle({ showProgress: checked })} />
                    </div>
                    <div className="bic-ds-hint">
                      维度顺序：任务名称 → 开始日期 → 结束日期；可加 1 个指标（0~100）表示完成百分比。
                    </div>
                  </>
                )}

                {/* 看板视图 */}
                {chartType === 'kanban' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">卡片显示指标</span>
                      <Switch size="small" checked={style.showMeasures !== false} onChange={(checked) => patchStyle({ showMeasures: checked })} />
                    </div>
                    <div className="bic-ds-hint">
                      第 1 个维度为列（如状态 / 阶段）；第 2 个维度作为卡片标题，其余维度与指标展示在卡片上。
                    </div>
                  </>
                )}

                {/* 画册 */}
                {chartType === 'gallery' && (
                  <>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">图片填充</span>
                      <Select
                        size="small"
                        style={{ width: 110 }}
                        value={style.fit || 'cover'}
                        onChange={(value) => patchStyle({ fit: value })}
                        options={[
                          { value: 'cover', label: '裁剪铺满' },
                          { value: 'contain', label: '完整显示' },
                        ]}
                      />
                    </div>
                    <div className="bic-prop-row">
                      <span className="bic-prop-label">卡片圆角</span>
                      <InputNumber
                        size="small"
                        min={0}
                        max={24}
                        style={{ width: 100 }}
                        value={style.radius ?? 8}
                        onChange={(value) => patchStyle({ radius: typeof value === 'number' ? value : undefined })}
                      />
                    </div>
                    <div className="bic-ds-hint">第 1 列作为卡片标题；值形如 http(s) 链接或图片路径的列自动识别为封面图。</div>
                  </>
                )}
              </div>
            </div>

            <div className="bic-ds-block" style={{ paddingTop: 10, borderTop: '1px solid var(--bic-border)' }}>
              <div className="bic-ds-title"><span>图表配色</span></div>
              <div className="bic-swatch-row">
                {CHART_SCHEMES.map((scheme) => {
                  const active = (style.scheme || 'theme') === scheme.key;
                  return (
                    <button
                      type="button"
                      key={scheme.key}
                      className={`bic-scheme-chip${active ? ' is-active' : ''}`}
                      onClick={() => patchStyle({ scheme: scheme.key })}
                    >
                      {scheme.colors.slice(0, 4).map((color, index) => (
                        <span className="bic-swatch" key={index} style={{ background: color }} />
                      ))}
                      {scheme.key === 'theme' ? '跟随主题' : scheme.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={formulaModalOpen}
        title={formulaEditingIndex !== null ? `编辑组合计算 · ${formulaForm.label || '未命名'}` : '添加组合计算指标'}
        width={620}
        okText={formulaEditingIndex !== null ? '保存' : '添加到指标'}
        cancelText="取消"
        confirmLoading={formulaValidating}
        onOk={submitFormulaMeasure}
        onCancel={() => { if (!formulaValidating) setFormulaModalOpen(false); }}
        maskClosable={false}
        destroyOnHidden
      >
        <div className="bic-form-stack">
          <div className="bic-form-grid-2">
            <div className="bic-form-row">
              <label className="bic-form-label">指标名称（图例 / 表头展示）</label>
              <Input
                value={formulaForm.label}
                onChange={(e) => setFormulaForm((prev) => ({ ...prev, label: e.target.value }))}
                placeholder="例如：客单价"
                maxLength={30}
              />
            </div>
            <div className="bic-form-row">
              <label className="bic-form-label">展示格式</label>
              <Select
                value={formulaForm.format}
                onChange={(value) => setFormulaForm((prev) => ({ ...prev, format: value }))}
                options={FORMAT_OPTIONS}
              />
            </div>
          </div>

          <div className="bic-form-row">
            <label className="bic-form-label">计算公式</label>
            <Input.TextArea
              ref={(ref) => {
                formulaInputRef.current = (ref as any)?.resizableTextArea?.textArea ?? null;
              }}
              value={formulaForm.formula}
              onChange={(e) => {
                setFormulaForm((prev) => ({ ...prev, formula: e.target.value }));
                setFormulaValidation(null);
              }}
              rows={3}
              className="bic-mono"
              placeholder="例如：销售额 / 订单数   或   SUM(销售额) / COUNT(订单号)"
              spellCheck={false}
            />
          </div>

          <div>
            <div className="bic-form-label" style={{ marginBottom: 5 }}>运算符（点击插入到光标处）</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {[
                { label: '+', fragment: ' + ', title: '加' },
                { label: '-', fragment: ' - ', title: '减' },
                { label: '×', fragment: ' * ', title: '乘' },
                { label: '÷', fragment: ' / ', title: '除' },
                { label: '(', fragment: '(', title: '左括号' },
                { label: ')', fragment: ')', title: '右括号' },
                { label: '%', fragment: ' * 0.01 ', title: '百分比（插入 × 0.01）' },
              ].map((op) => (
                <Button key={op.label} size="small" title={op.title} style={{ minWidth: 34 }} onClick={() => insertFormulaFragment(op.fragment)}>
                  {op.label}
                </Button>
              ))}
              <Button
                size="small"
                danger
                onClick={() => {
                  setFormulaForm((prev) => ({ ...prev, formula: '' }));
                  setFormulaValidation(null);
                  formulaInputRef.current?.focus();
                }}
              >
                清除
              </Button>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 5 }}>
              <span className="bic-form-label">
                可用字段（点击插入，共 {formulaFields.length} 个数值字段）
              </span>
              <Select
                size="small"
                style={{ width: 186 }}
                value={formulaInsertAgg}
                onChange={setFormulaInsertAgg}
                options={INSERT_AGG_OPTIONS}
              />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 112, overflowY: 'auto' }}>
              {formulaFields.map((field) => (
                <button
                  type="button"
                  key={field.id}
                  className="bic-mini-btn"
                  title={`插入 ${formulaFieldToken(field.displayName, formulaInsertAgg)}`}
                  onClick={() => insertFormulaFragment(formulaFieldToken(field.displayName, formulaInsertAgg))}
                >
                  {field.displayName}
                </button>
              ))}
              {formulaFields.length === 0 && (
                <span className="bic-ds-hint">当前数据集没有数值字段，无法创建组合计算指标</span>
              )}
            </div>
            <div className="bic-ds-hint">
              字段默认按求和（SUM）参与计算；先在右侧选择聚合方式再点击字段，可直接插入 AVG(字段)、COUNT(字段)、MAX(字段) 等。支持 + - × ÷ 与括号、小数；公式开头的 = 可省略，除以 0 时结果为空；相邻的「%」按钮会插入 × 0.01。
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button size="small" loading={formulaValidating} onClick={validateFormulaDraft}>校验公式</Button>
          </div>

          {formulaValidation && (
            <Alert
              type={formulaValidation.valid ? 'success' : 'error'}
              showIcon
              icon={formulaValidation.valid ? <CheckCircleFilled /> : <CloseCircleFilled />}
              message={formulaValidation.valid
                ? `公式有效${formulaValidation.referenced?.length ? `，引用字段：${formulaValidation.referenced.join('、')}` : ''}`
                : (formulaValidation.error || '公式有误')}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}
