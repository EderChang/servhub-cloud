/**
 * BI 中心（DataEase 风格）公共类型。
 * 数据链路：数据源 → 数据集（字段/计算字段/数据行）→ 查询引擎 → 图表 → 仪表板/大屏 → 分享。
 */

export type FieldDataType = 'string' | 'number' | 'date' | 'boolean';
export type FieldRole = 'dimension' | 'measure';

export const FIELD_DATA_TYPES: FieldDataType[] = ['string', 'number', 'date', 'boolean'];
export const FIELD_ROLES: FieldRole[] = ['dimension', 'measure'];

/** 支持的数据图表类型（前端渲染器与后端校验共用同一份清单） */
export const DATA_CHART_TYPES = [
  'indicator',
  'table',
  'pivot',
  'bar',
  'bar-horizontal',
  'bar-stack',
  'line',
  'area',
  'pie',
  'ring',
  'rose',
  'scatter',
  'radar',
  'funnel',
  'gauge',
  'combination',
  // 新增数据可视化与视图
  'wordCloud',
  'ranking',
  'progress',
  'nps',
  'calendar',
  'gantt',
  'kanban',
  'gallery',
] as const;

/** 看板内容组件（不依赖数据查询，直接放置在画布上） */
export const BOARD_COMPONENT_TYPES = [
  'text',
  'image',
  'button',
  'countdown',
  'slicer',
  'ai',
  'composite',
] as const;

export const CHART_TYPES = [...DATA_CHART_TYPES, ...BOARD_COMPONENT_TYPES] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export type BoardComponentType = (typeof BOARD_COMPONENT_TYPES)[number];

export function isBoardComponentType(value: any): value is BoardComponentType {
  return BOARD_COMPONENT_TYPES.includes(value);
}

export const AGGREGATIONS = ['sum', 'avg', 'count', 'countDistinct', 'max', 'min'] as const;
export type Aggregation = (typeof AGGREGATIONS)[number];

export const DATE_GRANULARITIES = ['none', 'year', 'quarter', 'month', 'week', 'day'] as const;
export type DateGranularity = (typeof DATE_GRANULARITIES)[number];

export const FILTER_OPERATORS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'in',
  'notIn',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'isEmpty',
  'notEmpty',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export interface QueryDimension {
  field: string;
  granularity?: DateGranularity;
}

export interface QueryMeasure {
  field: string;
  agg: Aggregation;
  /**
   * 组合计算（公式指标）：如 SUM(销售额) / SUM(订单数)。
   * 设置后 field / agg 不参与取数，改为对各引用字段的聚合值求公式；field 传空字符串即可。
   */
  formula?: string;
  /** 组合计算的展示名（图例 / 表头） */
  label?: string;
  /** 组合计算的展示格式：percent / currency / integer / decimal1 / decimal2 */
  format?: string | null;
  /** 组合计算的稳定标识，用于生成结果列 key（排序、图例定位），仅允许字母数字下划线连字符 */
  key?: string;
}

export interface QueryFilter {
  field: string;
  operator: FilterOperator;
  value?: any;
  value2?: any;
}

export interface FilterGroup {
  logic: 'and' | 'or';
  items: Array<QueryFilter | FilterGroup>;
}

export interface QuerySort {
  /** 结果列 key，如 d_渠道 或 m_销售额__sum */
  field: string;
  order: 'asc' | 'desc';
}

export interface QueryInput {
  tableId: string;
  /** 明细模式（明细表）：不做聚合，按所选字段返回原始行 */
  detail?: boolean;
  dimensions?: QueryDimension[];
  measures?: QueryMeasure[];
  filters?: FilterGroup | null;
  /** 不传 = 默认按第一个指标降序；传空数组 = 保持数据顺序 */
  sort?: QuerySort[];
  limit?: number;
}

export interface QueryColumn {
  key: string;
  label: string;
  kind: 'dimension' | 'measure';
  dataType: FieldDataType | 'string';
  field?: string;
  agg?: Aggregation;
  granularity?: DateGranularity;
  /** 数据集字段的展示格式（percent / currency / integer / decimal1 / decimal2），未设置时为 auto */
  format?: string | null;
}

export interface QueryResult {
  columns: QueryColumn[];
  rows: Array<Record<string, any>>;
  /** 聚合前结果行数（或明细模式下筛选后总行数） */
  totalRows: number;
  tookMs: number;
}

export interface ChartConfig {
  query: QueryInput;
  style?: Record<string, any>;
}

export interface BoardWidget {
  id: string;
  chartId?: string;
  name: string;
  chartType: ChartType | string;
  query: QueryInput;
  style?: Record<string, any>;
  showTitle?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  background?: string;
}

export interface BoardContent {
  widgets: BoardWidget[];
}

/** 看板主题（前端 themes.ts 中定义具体配色） */
export const BOARD_THEMES = [
  'classic',
  'ocean',
  'mint',
  'sunset',
  'tech',
  'midnight',
  // BI 看板配色规范 v1.0（bi-color-system）新增方案
  'spec-light',
  'spec-dark',
  'a11y-light',
  'a11y-dark',
];

export const DEFAULT_QUERY_LIMIT = 500;
export const MAX_QUERY_LIMIT = 10000;
/** 明细表/上传数据集上限 */
export const MAX_DETAIL_LIMIT = 20000;
