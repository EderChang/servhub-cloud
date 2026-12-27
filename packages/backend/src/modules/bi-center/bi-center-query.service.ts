import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { BiTable, BiTableField } from '@prisma/client';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId } from '../../common/tenant';
import { CompiledExpression, compileExpression, evaluateExpression } from './bi-center-expression';
import {
  compileMeasureFormula,
  CompiledMeasureFormula,
  evaluateMeasureFormula,
} from './bi-center-measure-formula';
import { parseJson } from './bi-center.util';
import {
  AGGREGATIONS,
  Aggregation,
  DEFAULT_QUERY_LIMIT,
  DateGranularity,
  FilterGroup,
  MAX_DETAIL_LIMIT,
  MAX_QUERY_LIMIT,
  QueryColumn,
  QueryFilter,
  QueryInput,
  QueryMeasure,
  QueryResult,
  QuerySort,
} from './bi-center.types';

dayjs.extend(isoWeek);

const AGG_LABELS: Record<Aggregation, string> = {
  sum: '求和',
  avg: '平均',
  count: '计数',
  countDistinct: '去重计数',
  max: '最大',
  min: '最小',
};

const GRANULARITY_LABELS: Record<string, string> = {
  year: '年',
  quarter: '季度',
  month: '月',
  week: '周',
  day: '日',
};

interface EvaluatedField extends BiTableField {
  compiled?: CompiledExpression;
}

interface GroupAccumulator {
  dimValues: any[];
  measures: Array<{
    sum: number;
    count: number;
    value: any;
    hasValue: boolean;
    distinct: Set<string>;
  }>;
}

type AggSlot = GroupAccumulator['measures'][number];

interface MeasureSlotSpec {
  field: string;
  agg: Aggregation;
}

interface PreparedMeasure {
  /** 是否为组合计算（公式指标） */
  formula: boolean;
  /** 普通指标占用的聚合槽下标 */
  slotIndex?: number;
  /** 组合计算引用的聚合槽下标（与 compiled.refs 一一对应） */
  refSlots?: number[];
  compiled?: CompiledMeasureFormula;
  agg: Aggregation;
  baseLabel: string;
  format: string | null;
  key: string;
}

function normalizeMeasureFormulaText(measure: { formula?: unknown } | null | undefined): string {
  return typeof measure?.formula === 'string' ? measure.formula.trim() : '';
}

function roundNumber(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (Number.isInteger(value)) return value;
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded;
}

function isNil(value: any): boolean {
  return value === null || value === undefined || value === '';
}

function toNumber(value: any): number | null {
  if (isNil(value)) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const num = Number(String(value).trim());
  return Number.isFinite(num) ? num : null;
}

@Injectable()
export class BiCenterQueryService {
  /** 已解析数据集行缓存（按 tableId + 更新时间），最多保留 6 个数据集 */
  private readonly rowCache = new Map<string, any[]>();

  constructor(private readonly prisma: PrismaService) {}

  private cacheKey(table: { id: string; updatedAt: Date; rowCount: number }) {
    // 多租户隔离：缓存键带租户前缀，防止跨租户复用数据集行缓存
    return `${currentTenantId()}::${table.id}:${table.updatedAt.getTime()}:${table.rowCount}`;
  }

  async loadRows(table: BiTable): Promise<Array<Record<string, any>>> {
    const key = this.cacheKey(table);
    const cached = this.rowCache.get(key);
    if (cached) return cached;
    const rawRows = await this.prisma.biTableRow.findMany({
      where: { tableId: table.id },
      orderBy: [{ rowIndex: 'asc' }, { id: 'asc' }],
      select: { data: true },
    });
    const rows = rawRows.map((row) => parseJson<Record<string, any>>(row.data, {}));
    // 清理同一数据集的旧版本缓存
    for (const existingKey of [...this.rowCache.keys()]) {
      if (existingKey.startsWith(`${currentTenantId()}::${table.id}:`)) this.rowCache.delete(existingKey);
    }
    this.rowCache.set(key, rows);
    if (this.rowCache.size > 6) {
      const oldest = this.rowCache.keys().next().value;
      if (oldest) this.rowCache.delete(oldest);
    }
    return rows;
  }

  private compileFields(fields: BiTableField[]): { evaluated: EvaluatedField[]; byName: Map<string, EvaluatedField> } {
    const evaluated: EvaluatedField[] = fields.map((field) => {
      if (!field.isCalculated || !field.expression) return field;
      try {
        return { ...field, compiled: compileExpression(field.expression, fields) };
      } catch {
        return { ...field, compiled: undefined };
      }
    });
    const byName = new Map<string, EvaluatedField>();
    for (const field of evaluated) byName.set(field.name, field);
    return { evaluated, byName };
  }

  /** 求值计算字段，返回带计算字段值的行（不修改缓存中的原始行） */
  materializeRows(
    rows: Array<Record<string, any>>,
    fields: BiTableField[],
  ): Array<Record<string, any>> {
    const { evaluated } = this.compileFields(fields);
    const calculated = evaluated.filter((field) => field.isCalculated);
    if (calculated.length === 0) return rows;
    return rows.map((row) => {
      const next: Record<string, any> = { ...row };
      for (const field of calculated) {
        if (!field.compiled) {
          next[field.name] = null;
          continue;
        }
        try {
          const value = evaluateExpression(field.compiled.ast, row);
          next[field.name] = value === undefined ? null : value;
        } catch {
          next[field.name] = null;
        }
      }
      return next;
    });
  }

  private assertAgg(agg: any): Aggregation {
    if (!AGGREGATIONS.includes(agg)) {
      throw new BadRequestException(`不支持的聚合方式：${String(agg)}`);
    }
    return agg as Aggregation;
  }

  validateQuery(table: BiTable, fields: BiTableField[], query: QueryInput) {
    const byName = new Map(fields.map((field) => [field.name, field]));
    for (const dim of query.dimensions ?? []) {
      if (!dim?.field || !byName.has(dim.field)) {
        throw new BadRequestException(`字段不存在：${String(dim?.field ?? '')}`);
      }
    }
    for (const measure of query.measures ?? []) {
      if (!measure || typeof measure !== 'object') throw new BadRequestException('指标配置不正确');
      const formulaText = normalizeMeasureFormulaText(measure);
      if (formulaText) {
        const label = String(measure.label ?? '').trim();
        if (label.length > 60) throw new BadRequestException('组合计算指标名称不能超过 60 个字符');
        if (formulaText.length > 1000) throw new BadRequestException('组合计算公式不能超过 1000 个字符');
        try {
          compileMeasureFormula(formulaText, fields);
        } catch (err) {
          throw new BadRequestException(`组合计算${label ? `「${label}」` : ''}公式有误：${(err as Error).message}`);
        }
        continue;
      }
      if (!measure.field) throw new BadRequestException('指标缺少字段');
      if (measure.field !== '*') {
        const field = byName.get(measure.field);
        if (!field) throw new BadRequestException(`字段不存在：${measure.field}`);
        if (field.dataType !== 'number' && measure.agg !== 'count' && measure.agg !== 'countDistinct') {
          this.assertAgg(measure.agg);
          throw new BadRequestException(`字段「${field.displayName}」不是数值字段，只能做计数或去重计数`);
        }
      }
      this.assertAgg(measure.agg);
    }
    const checkGroup = (group: FilterGroup | null | undefined) => {
      if (!group) return;
      for (const item of group.items ?? []) {
        if ('items' in item) {
          checkGroup(item);
        } else {
          if (!byName.has(item.field)) {
            throw new BadRequestException(`筛选字段不存在：${String(item.field)}`);
          }
        }
      }
    };
    checkGroup(query.filters);
  }

  /** 校验图表「组合计算」公式（不执行查询，供设计器保存前即时校验） */
  async validateMeasure(tableId: string, formula: string) {
    if (!tableId) throw new BadRequestException('缺少数据集 tableId');
    const table = await this.prisma.biTable.findUnique({ where: { id: tableId } });
    if (!table) throw new NotFoundException('数据集不存在或已被删除');
    const fields = await this.prisma.biTableField.findMany({
      where: { tableId: table.id },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    try {
      const compiled = compileMeasureFormula(String(formula ?? ''), fields);
      return {
        valid: true,
        error: undefined as string | undefined,
        referenced: compiled.referenced,
        refs: compiled.refs,
      };
    } catch (err) {
      return {
        valid: false,
        error: (err as Error).message,
        referenced: [] as string[],
        refs: [] as Array<{ field: string; agg: string }>,
      };
    }
  }

  private formatDimensionValue(value: any, granularity?: DateGranularity) {
    if (!granularity || granularity === 'none' || value === null || value === undefined) return value;
    const parsed = dayjs(value);
    if (!parsed.isValid()) return value;
    switch (granularity) {
      case 'year':
        return parsed.format('YYYY');
      case 'quarter':
        return `${parsed.format('YYYY')}-Q${Math.floor(parsed.month() / 3) + 1}`;
      case 'month':
        return parsed.format('YYYY-MM');
      case 'week':
        return `${parsed.isoWeekYear()}-W${String(parsed.isoWeek()).padStart(2, '0')}`;
      case 'day':
        return parsed.format('YYYY-MM-DD');
      default:
        return value;
    }
  }

  private compareForFilter(field: EvaluatedField, left: any, right: any): number | null {
    if (isNil(left) || isNil(right)) return null;
    if (field.dataType === 'number') {
      const a = toNumber(left);
      const b = toNumber(right);
      if (a === null || b === null) return null;
      return a === b ? 0 : a > b ? 1 : -1;
    }
    if (field.dataType === 'date') {
      const a = dayjs(left);
      const b = dayjs(right);
      if (a.isValid() && b.isValid()) {
        const diff = a.valueOf() - b.valueOf();
        return diff === 0 ? 0 : diff > 0 ? 1 : -1;
      }
    }
    if (field.dataType === 'boolean') {
      const a = left === true || left === 'true' ? 1 : 0;
      const b = right === true || right === 'true' ? 1 : 0;
      return a === b ? 0 : a > b ? 1 : -1;
    }
    return String(left).localeCompare(String(right), 'zh-CN', { numeric: true });
  }

  private matchCondition(row: Record<string, any>, filter: QueryFilter, byName: Map<string, EvaluatedField>): boolean {
    const field = byName.get(filter.field);
    if (!field) throw new BadRequestException(`筛选字段不存在：${filter.field}`);
    const value = row[filter.field];
    const operator = filter.operator;
    switch (operator) {
      case 'isEmpty':
        return isNil(value);
      case 'notEmpty':
        return !isNil(value);
      case 'eq':
        if (isNil(filter.value)) return isNil(value);
        return this.compareForFilter(field, value, filter.value) === 0;
      case 'ne':
        if (isNil(filter.value)) return !isNil(value);
        return this.compareForFilter(field, value, filter.value) !== 0;
      case 'gt': {
        const cmp = this.compareForFilter(field, value, filter.value);
        return cmp !== null && cmp > 0;
      }
      case 'gte': {
        const cmp = this.compareForFilter(field, value, filter.value);
        return cmp !== null && cmp >= 0;
      }
      case 'lt': {
        const cmp = this.compareForFilter(field, value, filter.value);
        return cmp !== null && cmp < 0;
      }
      case 'lte': {
        const cmp = this.compareForFilter(field, value, filter.value);
        return cmp !== null && cmp <= 0;
      }
      case 'between': {
        const cmpLow = this.compareForFilter(field, value, filter.value);
        const cmpHigh = this.compareForFilter(field, value, filter.value2);
        return cmpLow !== null && cmpHigh !== null && cmpLow >= 0 && cmpHigh <= 0;
      }
      case 'in':
      case 'notIn': {
        if (isNil(value)) return false;
        const list = Array.isArray(filter.value) ? filter.value : [filter.value];
        const hit = list.some((item) => this.compareForFilter(field, value, item) === 0);
        return operator === 'in' ? hit : !hit;
      }
      case 'contains':
      case 'notContains':
      case 'startsWith':
      case 'endsWith': {
        if (isNil(value)) return false;
        const text = String(value).toLowerCase();
        const target = String(filter.value ?? '').toLowerCase();
        if (operator === 'contains') return text.includes(target);
        if (operator === 'notContains') return !text.includes(target);
        if (operator === 'startsWith') return text.startsWith(target);
        return text.endsWith(target);
      }
      default:
        throw new BadRequestException(`不支持的筛选操作：${String(operator)}`);
    }
  }

  private matchGroup(
    row: Record<string, any>,
    group: FilterGroup | null | undefined,
    byName: Map<string, EvaluatedField>,
  ): boolean {
    if (!group || !Array.isArray(group.items) || group.items.length === 0) return true;
    const logic = group.logic === 'or' ? 'or' : 'and';
    const results = group.items.map((item) =>
      'items' in item ? this.matchGroup(row, item, byName) : this.matchCondition(row, item, byName),
    );
    return logic === 'or' ? results.some(Boolean) : results.every(Boolean);
  }

  private sortResultRows(rows: Array<Record<string, any>>, sort: QuerySort[]) {
    if (!sort || sort.length === 0) return rows;
    const compare = (a: any, b: any) => {
      const aNil = isNil(a);
      const bNil = isNil(b);
      if (aNil && bNil) return 0;
      if (aNil) return 1;
      if (bNil) return -1;
      if (typeof a === 'number' && typeof b === 'number') return a - b;
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return String(a).localeCompare(String(b), 'zh-CN', { numeric: true });
    };
    return [...rows].sort((a, b) => {
      for (const item of sort) {
        const diff = compare(a[item.field], b[item.field]);
        if (diff !== 0) return item.order === 'desc' ? -diff : diff;
      }
      return 0;
    });
  }

  async runQuery(input: QueryInput): Promise<QueryResult> {
    const started = Date.now();
    if (!input?.tableId) throw new BadRequestException('缺少数据集 tableId');
    const table = await this.prisma.biTable.findUnique({ where: { id: input.tableId } });
    if (!table) throw new NotFoundException('数据集不存在或已被删除');
    const fields = await this.prisma.biTableField.findMany({
      where: { tableId: table.id },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    this.validateQuery(table, fields, input);
    const { byName } = this.compileFields(fields);
    const rawRows = await this.loadRows(table);
    const materialized = this.materializeRows(rawRows, fields);
    const filtered = input.filters && input.filters.items?.length > 0
      ? materialized.filter((row) => this.matchGroup(row, input.filters, byName))
      : materialized;

    // ── 明细模式（明细表）：按列投影，不聚合 ────────────────────────
    if (input.detail) {
      const requested = input.dimensions ?? [];
      const selectedFields: EvaluatedField[] = requested.length > 0
        ? requested.map((dim) => {
          const field = byName.get(dim.field);
          if (!field) throw new BadRequestException(`字段不存在：${dim.field}`);
          return field;
        })
        : fields.filter((field) => field.visible);
      const columns: QueryColumn[] = selectedFields.map((field, index) => {
        const dim = requested[index];
        const gran = dim?.granularity;
        const suffix = gran && gran !== 'none' ? `（${GRANULARITY_LABELS[gran] ?? gran}）` : '';
        return {
          key: `col_${field.name}`,
          label: `${field.displayName || field.name}${suffix}`,
          kind: field.role === 'measure' ? 'measure' : 'dimension',
          dataType: field.dataType as any,
          field: field.name,
          granularity: gran,
          format: field.format ?? null,
        };
      });
      const projected = filtered.map((row) => {
        const out: Record<string, any> = {};
        selectedFields.forEach((field, index) => {
          const dim = requested[index];
          out[`col_${field.name}`] = dim?.granularity
            ? this.formatDimensionValue(row[field.name], dim.granularity)
            : (row[field.name] ?? null);
        });
        return out;
      });
      const limitRaw = Number(input.limit);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0
        ? Math.min(Math.floor(limitRaw), MAX_DETAIL_LIMIT)
        : Math.min(1000, MAX_DETAIL_LIMIT);
      let sorted = projected;
      if (input.sort && input.sort.length > 0) {
        const validKeys = new Set(columns.map((col) => col.key));
        for (const item of input.sort) {
          if (!validKeys.has(item.field)) throw new BadRequestException(`排序字段不存在：${item.field}`);
        }
        sorted = this.sortResultRows(projected, input.sort);
      }
      return {
        columns,
        rows: sorted.slice(0, limit),
        totalRows: filtered.length,
        tookMs: Date.now() - started,
      };
    }

    // ── 聚合查询 ───────────────────────────────────────────────────
    const dimensions = (input.dimensions ?? []).filter((dim) => Boolean(dim?.field));
    const measures: QueryMeasure[] = (input.measures ?? []).map((measure) => {
      const formulaText = normalizeMeasureFormulaText(measure);
      return {
        ...measure,
        field: typeof measure.field === 'string' ? measure.field : '',
        agg: formulaText ? 'sum' : this.assertAgg(measure.agg),
        ...(formulaText ? { formula: formulaText } : {}),
      };
    });
    if (dimensions.length === 0 && measures.length === 0) {
      throw new BadRequestException('请至少选择一个维度或指标');
    }
    const dimColumns: QueryColumn[] = dimensions.map((dim) => {
      const field = byName.get(dim.field)!;
      const suffix = dim.granularity && dim.granularity !== 'none'
        ? `（${GRANULARITY_LABELS[dim.granularity] ?? dim.granularity}）`
        : '';
      return {
        key: `d_${dim.field}${dim.granularity && dim.granularity !== 'none' ? `__${dim.granularity}` : ''}`,
        label: `${field.displayName || field.name}${suffix}`,
        kind: 'dimension',
        dataType: field.dataType as any,
        field: dim.field,
        granularity: dim.granularity,
        format: field.format ?? null,
      };
    });

    // 先准备指标：普通指标占一个聚合槽；组合计算按「引用的字段 + 聚合方式」展开内部聚合槽
    const slots: MeasureSlotSpec[] = [];
    const slotIndexByKey = new Map<string, number>();
    const ensureSlot = (field: string, agg: Aggregation): number => {
      const slotKey = `${field}\u0000${agg}`;
      const existing = slotIndexByKey.get(slotKey);
      if (existing !== undefined) return existing;
      const index = slots.length;
      slots.push({ field, agg });
      slotIndexByKey.set(slotKey, index);
      return index;
    };
    const prepared: PreparedMeasure[] = measures.map((measure, index) => {
      const formulaText = normalizeMeasureFormulaText(measure);
      if (formulaText) {
        let compiled: CompiledMeasureFormula;
        try {
          compiled = compileMeasureFormula(formulaText, fields);
        } catch (err) {
          const label = String(measure.label ?? '').trim();
          throw new BadRequestException(`组合计算${label ? `「${label}」` : ''}公式有误：${(err as Error).message}`);
        }
        const refSlots = compiled.refs.map((ref) => ensureSlot(ref.field, ref.agg));
        const keyPart = /^[A-Za-z0-9_-]{1,48}$/.test(String(measure.key ?? '')) ? String(measure.key) : `f${index}`;
        return {
          formula: true,
          refSlots,
          compiled,
          agg: 'sum' as Aggregation,
          baseLabel: String(measure.label ?? '').trim() || '组合计算',
          format: typeof measure.format === 'string' && measure.format && measure.format !== 'auto' ? measure.format : null,
          key: `m_formula_${keyPart}`,
        };
      }
      const slotIndex = ensureSlot(measure.field, measure.agg);
      const field = measure.field === '*' ? null : byName.get(measure.field)!;
      return {
        formula: false,
        slotIndex,
        agg: measure.agg,
        baseLabel: measure.field === '*' ? '记录数' : (field!.displayName || measure.field),
        format: field?.format ?? null,
        key: `m_${measure.field}__${measure.agg}`,
      };
    });

    // 指标列 key / label 去重（组合计算默认名可能相同，重名时补充序号 / 聚合方式避免图例混淆）
    const usedKeys = new Set<string>();
    prepared.forEach((item, index) => {
      let key = item.key;
      if (usedKeys.has(key)) key = `${key}_${index}`;
      usedKeys.add(key);
      item.key = key;
    });
    const labelCount = new Map<string, number>();
    prepared.forEach((item) => labelCount.set(item.baseLabel, (labelCount.get(item.baseLabel) ?? 0) + 1));
    let duplicateFormulaIndex = 0;
    const measureColumns: QueryColumn[] = prepared.map((item, index) => {
      let label = item.baseLabel;
      if ((labelCount.get(item.baseLabel) ?? 0) > 1) {
        label = item.formula
          ? `${item.baseLabel}·公式${(duplicateFormulaIndex += 1)}`
          : `${item.baseLabel}·${AGG_LABELS[item.agg]}`;
      }
      const column: QueryColumn = {
        key: item.key,
        label,
        kind: 'measure',
        dataType: 'number',
        format: item.format,
      };
      if (!item.formula) {
        column.field = measures[index].field;
        column.agg = item.agg;
      }
      return column;
    });

    const newAccumulator = (dimValues: any[]): GroupAccumulator => ({
      dimValues,
      measures: slots.map(() => ({
        sum: 0,
        count: 0,
        value: null,
        hasValue: false,
        distinct: new Set<string>(),
      })),
    });

    const groups = new Map<string, GroupAccumulator>();
    for (const row of filtered) {
      const dimValues = dimensions.map((dim) =>
        this.formatDimensionValue(row[dim.field] ?? null, dim.granularity),
      );
      const groupKey = JSON.stringify(dimValues);
      let group = groups.get(groupKey);
      if (!group) {
        group = newAccumulator(dimValues);
        groups.set(groupKey, group);
      }
      slots.forEach((slot, slotIndex) => {
        const acc = group!.measures[slotIndex];
        if (slot.field === '*') {
          // COUNT(*)：统计行数
          acc.count += 1;
          acc.sum += 1;
          acc.hasValue = true;
          acc.value = acc.count;
          return;
        }
        const field = byName.get(slot.field)!;
        const value = row[slot.field];
        if (isNil(value)) return;
        switch (slot.agg) {
          case 'sum':
          case 'avg': {
            const num = toNumber(value);
            if (num === null) return;
            acc.sum += num;
            acc.count += 1;
            break;
          }
          case 'count':
            acc.count += 1;
            break;
          case 'countDistinct':
            acc.distinct.add(typeof value === 'object' ? JSON.stringify(value) : String(value));
            break;
          case 'max':
          case 'min': {
            if (!acc.hasValue) {
              acc.value = value;
              acc.hasValue = true;
            } else {
              const cmp = this.compareForFilter(field, value, acc.value);
              if (cmp !== null && ((slot.agg === 'max' && cmp > 0) || (slot.agg === 'min' && cmp < 0))) {
                acc.value = value;
              }
            }
            break;
          }
        }
      });
    }

    // 无维度且无数据时也要返回一行聚合结果（0 / null）
    if (groups.size === 0 && dimensions.length === 0) {
      groups.set('[]', newAccumulator([]));
    }

    // 聚合槽收尾：返回未四舍五入的原始聚合值（公式中间值保留精度，结果输出时统一四舍五入）
    const finalizeSlot = (acc: AggSlot, agg: Aggregation): any => {
      switch (agg) {
        case 'sum':
          return acc.sum;
        case 'avg':
          return acc.count > 0 ? acc.sum / acc.count : null;
        case 'count':
          return acc.count;
        case 'countDistinct':
          return acc.distinct.size;
        case 'max':
        case 'min':
          return acc.hasValue ? acc.value : null;
        default:
          return null;
      }
    };

    const rows: Array<Record<string, any>> = [];
    for (const group of groups.values()) {
      const row: Record<string, any> = {};
      dimColumns.forEach((col, index) => {
        row[col.key] = group.dimValues[index] ?? null;
      });
      const slotValues = slots.map((slot, index) => finalizeSlot(group.measures[index], slot.agg));
      prepared.forEach((item, index) => {
        const col = measureColumns[index];
        if (item.formula) {
          const values = (item.refSlots ?? []).map((slotIndex) => {
            const raw = slotValues[slotIndex];
            if (raw === null || raw === undefined) return null;
            const num = typeof raw === 'number' ? raw : Number(raw);
            return Number.isFinite(num) ? num : null;
          });
          const result = evaluateMeasureFormula(item.compiled!, values);
          row[col.key] = result === null ? null : roundNumber(result);
          return;
        }
        const raw = slotValues[item.slotIndex!];
        switch (item.agg) {
          case 'sum':
            row[col.key] = roundNumber(typeof raw === 'number' ? raw : 0);
            break;
          case 'avg':
            row[col.key] = raw === null || raw === undefined ? null : roundNumber(raw);
            break;
          case 'count':
          case 'countDistinct':
            row[col.key] = raw ?? 0;
            break;
          case 'max':
          case 'min':
            row[col.key] = raw;
            break;
          default:
            row[col.key] = null;
        }
      });
      rows.push(row);
    }

    const columns = [...dimColumns, ...measureColumns];
    const columnKeys = new Set(columns.map((col) => col.key));
    let sort = input.sort;
    if (sort === undefined) {
      // 默认按第一个指标降序（榜单感更强）；纯维度查询保持原始顺序
      sort = measures.length > 0 ? [{ field: measureColumns[0].key, order: 'desc' }] : [];
    }
    if (sort && sort.length > 0) {
      for (const item of sort) {
        if (!columnKeys.has(item.field)) throw new BadRequestException(`排序字段不存在：${item.field}`);
      }
    }
    const sortedRows = sort && sort.length > 0 ? this.sortResultRows(rows, sort) : rows;
    const limitRaw = Number(input.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(Math.floor(limitRaw), MAX_QUERY_LIMIT)
      : DEFAULT_QUERY_LIMIT;
    return {
      columns,
      rows: sortedRows.slice(0, limit),
      totalRows: rows.length,
      tookMs: Date.now() - started,
    };
  }
}
