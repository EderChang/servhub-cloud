// BI 中心（DataEase 风格）前端类型：与后端 bi-center.types.ts 保持一致

export type FieldDataType = 'string' | 'number' | 'date' | 'boolean';
export type FieldRole = 'dimension' | 'measure';
export type ChartType =
  | 'indicator'
  | 'table'
  | 'pivot'
  | 'bar'
  | 'bar-horizontal'
  | 'bar-stack'
  | 'line'
  | 'area'
  | 'pie'
  | 'ring'
  | 'rose'
  | 'scatter'
  | 'radar'
  | 'funnel'
  | 'gauge'
  | 'combination'
  // 新增数据可视化与视图
  | 'wordCloud'
  | 'ranking'
  | 'progress'
  | 'nps'
  | 'calendar'
  | 'gantt'
  | 'kanban'
  | 'gallery'
  // 看板内容组件（不依赖数据查询）
  | 'text'
  | 'image'
  | 'button'
  | 'countdown'
  | 'slicer'
  | 'ai'
  | 'composite';
export type Aggregation = 'sum' | 'avg' | 'count' | 'countDistinct' | 'max' | 'min';
export type Granularity = 'none' | 'year' | 'quarter' | 'month' | 'week' | 'day';
export type FilterOperator =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'in'
  | 'notIn'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'isEmpty'
  | 'notEmpty';

export interface FieldMeta {
  id: string;
  name: string;
  displayName: string;
  dataType: FieldDataType;
  role: FieldRole;
  expression?: string | null;
  isCalculated: boolean;
  visible: boolean;
  format?: string | null;
  sortOrder?: number;
}

export interface TableSummary {
  id: string;
  name: string;
  description?: string;
  sourceType: string;
  connectorId?: string | null;
  connectorName?: string | null;
  connectorType?: string | null;
  rowCount: number;
  fieldCount?: number;
  chartCount?: number;
  status?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TableDetail extends TableSummary {
  fields: FieldMeta[];
  sourceConfig?: Record<string, any>;
}

export interface QueryDimension {
  field: string;
  granularity?: Granularity;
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
  /** 组合计算的稳定标识，用于生成结果列 key */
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
  field: string;
  order: 'asc' | 'desc';
}

export interface QueryInput {
  tableId: string;
  detail?: boolean;
  dimensions?: QueryDimension[];
  measures?: QueryMeasure[];
  filters?: FilterGroup | null;
  sort?: QuerySort[];
  limit?: number;
}

export interface QueryColumn {
  key: string;
  label: string;
  kind: 'dimension' | 'measure';
  dataType: string;
  field?: string;
  agg?: Aggregation;
  granularity?: Granularity;
  format?: string | null;
}

export interface QueryResult {
  columns: QueryColumn[];
  rows: Array<Record<string, any>>;
  totalRows: number;
  tookMs: number;
}

export interface ChartConfig {
  query: QueryInput;
  style: Record<string, any>;
}

export interface ChartSummary {
  id: string;
  name: string;
  description?: string;
  chartType: ChartType;
  tableId: string;
  tableName: string;
  dimensionCount?: number;
  measureCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChartDetail extends ChartSummary {
  config: ChartConfig;
  table: {
    id: string;
    name: string;
    rowCount: number;
    fields: FieldMeta[];
  };
}

export interface BoardWidget {
  id: string;
  chartId?: string;
  name: string;
  chartType: ChartType;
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

export interface ShareItem {
  id: string;
  boardId: string;
  boardName?: string;
  boardKind?: string;
  token: string;
  enabled: boolean;
  hasPassword: boolean;
  expireAt: string | null;
  visitCount: number;
  createdAt: string;
  updatedAt?: string;
}

export interface BoardSummary {
  id: string;
  name: string;
  description?: string;
  kind: 'dashboard' | 'screen';
  width: number;
  height: number;
  theme: string;
  background?: string;
  version: number;
  publishedAt: string | null;
  isPublished: boolean;
  hasDraftChanges: boolean;
  widgetCount: number;
  shareCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface BoardDetail extends BoardSummary {
  content: BoardContent;
  publishedContent: BoardContent | null;
  shares: ShareItem[];
}

export interface ConnectorItem {
  id: string;
  name: string;
  type: 'mysql' | 'postgresql' | 'http_api' | string;
  description?: string;
  status: 'idle' | 'success' | 'failed' | string;
  lastTestAt: string | null;
  lastError: string | null;
  tableCount: number;
  createdAt: string;
  updatedAt: string;
  config: Record<string, any>;
}

export interface VisitItem {
  id: string;
  resourceType: 'connector' | 'table' | 'chart' | 'board';
  resourceId: string;
  favorite: boolean;
  visitedAt: string;
  name: string;
  subtitle: string;
}

export interface WorkbenchOverview {
  counts: { connectors: number; tables: number; charts: number; boards: number; screens: number; shares: number };
  recent: VisitItem[];
  favorites: VisitItem[];
  recentBoards: Array<{ id: string; name: string; kind: string; updatedAt: string; publishedAt: string | null }>;
  recentCharts: Array<{ id: string; name: string; chartType: string; updatedAt: string }>;
  hasDemo: boolean;
}

export interface TemplateItem {
  key: string;
  name: string;
  description: string;
  kind: 'dashboard' | 'screen';
  width: number;
  height: number;
  theme: string;
  tags: string[];
}

export interface PublicSharePayload {
  shared: boolean;
  requirePassword?: boolean;
  passwordError?: boolean;
  name?: string;
  kind?: 'dashboard' | 'screen';
  width?: number;
  height?: number;
  theme?: string;
  background?: string;
  publishedAt?: string;
  version?: number;
  content?: BoardContent;
}

/** 智能体（数据洞察）结果 */
export interface AiInsightResult {
  answer: string;
  /** llm = 大模型生成；local = 未配置大模型时的本地统计摘要 */
  source: 'llm' | 'local';
  model?: string;
  notice?: string;
  tableName: string;
  tookMs: number;
  generatedAt: string;
}
