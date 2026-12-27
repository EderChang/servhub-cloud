import type { Aggregation, ChartType, FieldMeta, FilterOperator, Granularity, QueryInput } from './types';

export interface ChartTypeMeta {
  label: string;
  group: string;
  desc: string;
}

export const CHART_TYPE_GROUPS: Array<{ label: string; types: ChartType[] }> = [
  { label: '指标与表格', types: ['indicator', 'table', 'pivot', 'ranking', 'progress', 'nps'] },
  { label: '柱条图', types: ['bar', 'bar-horizontal', 'bar-stack'] },
  { label: '线面图', types: ['line', 'area', 'combination'] },
  { label: '饼环图', types: ['pie', 'ring', 'rose'] },
  { label: '分布与关系', types: ['scatter', 'radar', 'funnel'] },
  { label: '词云与其他', types: ['wordCloud', 'gauge'] },
  { label: '视图', types: ['kanban', 'calendar', 'gantt', 'gallery'] },
];

/** 看板内容组件：直接放在画布上，不需要数据集查询（切片器 / 智能体会在组件内自行取数） */
export const BOARD_COMPONENT_TYPES: ChartType[] = [
  'text',
  'image',
  'button',
  'countdown',
  'slicer',
  'ai',
  'composite',
];

export const BOARD_COMPONENT_GROUPS: Array<{ label: string; types: ChartType[] }> = [
  { label: '内容', types: ['text', 'image', 'button', 'countdown'] },
  { label: '交互与智能', types: ['slicer', 'ai'] },
  { label: '布局', types: ['composite'] },
];

export function isBoardComponent(type?: string | null): boolean {
  return Boolean(type && (BOARD_COMPONENT_TYPES as string[]).includes(type));
}

export const CHART_TYPE_META: Record<ChartType, ChartTypeMeta> = {
  indicator: { label: '指标卡', group: '指标与表格', desc: '突出展示一个或多个核心指标数值' },
  table: { label: '明细表', group: '指标与表格', desc: '按所选字段展示原始明细数据' },
  pivot: { label: '透视表', group: '指标与表格', desc: '行维度 × 列维度交叉汇总指标' },
  ranking: { label: '排行榜', group: '指标与表格', desc: '按指标大小排序的名次列表与条形占比' },
  progress: { label: '进度图', group: '指标与表格', desc: '展示各分类指标相对目标的完成进度' },
  nps: { label: 'NPS 图', group: '指标与表格', desc: '按 0~10 评分统计推荐者 / 被动者 / 贬损者并计算 NPS' },
  bar: { label: '柱状图', group: '柱条图', desc: '比较各分类的指标大小' },
  'bar-horizontal': { label: '条形图', group: '柱条图', desc: '横向展示分类排行' },
  'bar-stack': { label: '堆叠柱状图', group: '柱条图', desc: '多个指标堆叠对比构成' },
  line: { label: '折线图', group: '线面图', desc: '展示指标随时间或序列的变化趋势' },
  area: { label: '面积图', group: '线面图', desc: '折线下方填充颜色，强调总量趋势' },
  combination: { label: '组合图', group: '线面图', desc: '柱状 + 折线的双指标组合' },
  pie: { label: '饼图', group: '饼环图', desc: '展示各分类占总体的比例' },
  ring: { label: '环形图', group: '饼环图', desc: '中空饼图，适合展示占比与中心信息' },
  rose: { label: '玫瑰图', group: '饼环图', desc: '按半径区分大小的南丁格尔玫瑰图' },
  scatter: { label: '散点图', group: '分布与关系', desc: '观察两个指标之间的分布关系' },
  radar: { label: '雷达图', group: '分布与关系', desc: '多维指标对比评价' },
  funnel: { label: '漏斗图', group: '分布与关系', desc: '展示转化流程各环节的递减关系' },
  wordCloud: { label: '词云', group: '词云与其他', desc: '以字号大小展示各分类词的权重' },
  gauge: { label: '仪表盘', group: '词云与其他', desc: '展示单个指标的完成度或当前值' },
  kanban: { label: '看板', group: '视图', desc: '按状态 / 阶段分列展示卡片，适合任务与工单视图' },
  calendar: { label: '日历', group: '视图', desc: '按日历热力展示每日指标分布' },
  gantt: { label: '甘特图', group: '视图', desc: '按起止日期展示任务时间排期与进度' },
  gallery: { label: '画册', group: '视图', desc: '以图文卡片画廊展示图片与字段信息' },
  text: { label: '文本', group: '看板组件', desc: '在画布上展示标题、说明或富文本段落' },
  image: { label: '图片', group: '看板组件', desc: '在画布上展示图片（支持网络地址）' },
  button: { label: '按钮', group: '看板组件', desc: '可点击跳转链接的操作按钮' },
  countdown: { label: '倒计时', group: '看板组件', desc: '按目标时间实时倒计时，适合活动与大屏' },
  slicer: { label: '切片器', group: '看板组件', desc: '选择字段值，联动筛选同数据集的其他组件' },
  ai: { label: '智能体', group: '看板组件', desc: '对数据集生成 AI 洞察摘要（未配置模型时返回本地统计）' },
  composite: { label: '组合布局', group: '看板组件', desc: '分组容器，把多个组件组合在一起整体移动' },
};

export function chartTypeLabel(type?: string): string {
  return (type && CHART_TYPE_META[type as ChartType]?.label) || '图表';
}

export function isDomChart(type: string): boolean {
  return [
    'indicator',
    'table',
    'pivot',
    'wordCloud',
    'ranking',
    'progress',
    'nps',
    'calendar',
    'gantt',
    'kanban',
    'gallery',
    'text',
    'image',
    'button',
    'countdown',
    'slicer',
    'ai',
    'composite',
  ].includes(type);
}

/** 图表对维度/指标数量的约束提示 */
export function chartHints(type: ChartType): string[] {
  switch (type) {
    case 'indicator':
      return ['建议：0 个维度 + 1~4 个指标'];
    case 'table':
      return ['按「列」顺序展示明细，可放任意字段'];
    case 'pivot':
      return ['第 1 个维度为行、第 2 个维度为列（可选），指标取第 1 个'];
    case 'pie':
    case 'ring':
    case 'rose':
    case 'funnel':
      return ['取第 1 个维度 + 第 1 个指标'];
    case 'radar':
      return ['第 1 个维度为评估维度，可放多个指标'];
    case 'scatter':
      return ['第 1 个维度为 X 轴，第 1 个指标为 Y 轴'];
    case 'gauge':
      return ['取第 1 个指标，建议配合「平均 / 最大」等聚合'];
    case 'combination':
      return ['第 1 个指标为柱，第 2 个指标为折线'];
    case 'wordCloud':
      return ['第 1 个维度为词，第 1 个指标为词权重（数值越大字越大）'];
    case 'ranking':
      return ['第 1 个维度为名称，第 1 个指标为排行数值，默认取前 10 名'];
    case 'progress':
      return ['第 1 个维度为项目，第 1 个指标为当前值；可在右侧设置目标值'];
    case 'nps':
      return ['第 1 个维度放 0~10 的评分字段，第 1 个指标放计数（人数）'];
    case 'calendar':
      return ['第 1 个维度为日期字段（按日），第 1 个指标为数值，展示最新月份'];
    case 'gantt':
      return ['需要 3 个维度：任务名称、开始日期、结束日期（原始值），指标可表示完成百分比'];
    case 'kanban':
      return ['第 1 个维度为看板列（状态 / 阶段），其余维度与指标展示在卡片上'];
    case 'gallery':
      return ['按「列」顺序展示卡片：第 1 列为标题，图片地址列自动识别为封面，其余列为说明'];
    default:
      return ['第 1 个维度为分类轴，可放多个指标'];
  }
}

export const AGGREGATION_OPTIONS: Array<{ value: Aggregation; label: string; short: string }> = [
  { value: 'sum', label: '求和', short: '求和' },
  { value: 'avg', label: '平均值', short: '平均' },
  { value: 'count', label: '计数', short: '计数' },
  { value: 'countDistinct', label: '去重计数', short: '去重计数' },
  { value: 'max', label: '最大值', short: '最大' },
  { value: 'min', label: '最小值', short: '最小' },
];

export function aggregationLabel(agg?: string): string {
  return AGGREGATION_OPTIONS.find((item) => item.value === agg)?.short || '求和';
}

export const GRANULARITY_OPTIONS: Array<{ value: Granularity; label: string }> = [
  { value: 'none', label: '按原始值' },
  { value: 'year', label: '按年' },
  { value: 'quarter', label: '按季度' },
  { value: 'month', label: '按月' },
  { value: 'week', label: '按周' },
  { value: 'day', label: '按日' },
];

export interface FilterOperatorMeta {
  value: FilterOperator;
  label: string;
  /** single: 一个值；range: 两个值；list: 逗号分隔多值；none: 不需要值 */
  kind: 'single' | 'range' | 'list' | 'none';
}

export const FILTER_OPERATOR_OPTIONS: FilterOperatorMeta[] = [
  { value: 'eq', label: '等于', kind: 'single' },
  { value: 'ne', label: '不等于', kind: 'single' },
  { value: 'gt', label: '大于', kind: 'single' },
  { value: 'gte', label: '大于等于', kind: 'single' },
  { value: 'lt', label: '小于', kind: 'single' },
  { value: 'lte', label: '小于等于', kind: 'single' },
  { value: 'between', label: '介于', kind: 'range' },
  { value: 'in', label: '包含于', kind: 'list' },
  { value: 'notIn', label: '不包含于', kind: 'list' },
  { value: 'contains', label: '包含文本', kind: 'single' },
  { value: 'notContains', label: '不包含文本', kind: 'single' },
  { value: 'startsWith', label: '开头是', kind: 'single' },
  { value: 'endsWith', label: '结尾是', kind: 'single' },
  { value: 'isEmpty', label: '为空', kind: 'none' },
  { value: 'notEmpty', label: '不为空', kind: 'none' },
];

export const FORMAT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'percent', label: '百分比（0.00%）' },
  { value: 'currency', label: '货币（¥1,234.00）' },
  { value: 'integer', label: '整数' },
  { value: 'decimal1', label: '保留 1 位小数' },
  { value: 'decimal2', label: '保留 2 位小数' },
];

export const SOURCE_TYPE_LABELS: Record<string, string> = {
  excel: 'Excel 文件',
  csv: 'CSV 文件',
  mysql: 'MySQL',
  postgresql: 'PostgreSQL',
  http_api: 'HTTP API',
  feishu_bitable: '飞书多维表格',
  dingtalk_notable: '钉钉 AI 表格',
  tencent_docs: '腾讯文档智能表格',
  wecom_doc: '企业微信智能表格',
  wps_bitable: 'WPS 多维表格',
  lark_bitable: 'Lark 多维表格',
  notion: 'Notion Database',
  airtable: 'Airtable',
  google_sheets: 'Google Sheets',
  ms_excel: 'Microsoft Excel Online',
  demo: '示例数据',
};

export const CONNECTOR_TYPE_META: Record<string, { label: string; desc: string; color: string; bg: string }> = {
  mysql: { label: 'MySQL', desc: '连接 MySQL / MariaDB 数据库', color: '#00618a', bg: '#e6f2f8' },
  postgresql: { label: 'PostgreSQL', desc: '连接 PostgreSQL 数据库', color: '#336791', bg: '#eaf0f7' },
  http_api: { label: 'HTTP API', desc: '读取 JSON 接口数据（REST）', color: '#0b8a6a', bg: '#e7f6f1' },
  // 国内在线文档 / 多维表格
  feishu_bitable: { label: '飞书多维表格', desc: '读取飞书 Base 多维表格中的数据表记录', color: '#3370ff', bg: '#eaf1ff' },
  dingtalk_notable: { label: '钉钉 AI 表格', desc: '读取钉钉 AI 表格（多维表）中的数据表记录', color: '#1677ff', bg: '#e8f3ff' },
  tencent_docs: { label: '腾讯文档智能表格', desc: '读取腾讯文档智能表格中的子表记录', color: '#1f7ae0', bg: '#e8f2fd' },
  wecom_doc: { label: '企业微信智能表格', desc: '读取企业微信微盘智能表格中的子表记录', color: '#1677ff', bg: '#e8f3ff' },
  wps_bitable: { label: 'WPS 多维表格', desc: '读取金山文档 / WPS 多维表格中的数据表记录', color: '#e8503a', bg: '#fdeeeb' },
  // 国际在线文档 / 多维表格
  lark_bitable: { label: 'Lark 多维表格', desc: '读取 Lark（飞书国际版）Base 多维表格中的数据表记录', color: '#2b6de0', bg: '#eaf1ff' },
  notion: { label: 'Notion Database', desc: '读取 Notion 中有权限访问的 Database 记录', color: '#2f3437', bg: '#eef0f1' },
  airtable: { label: 'Airtable', desc: '读取 Airtable Base 中数据表的记录', color: '#f08b1d', bg: '#fef3e3' },
  google_sheets: { label: 'Google Sheets', desc: '读取 Google 表格中的工作表数据', color: '#188038', bg: '#e8f5ec' },
  ms_excel: { label: 'Microsoft Excel Online', desc: '通过 Microsoft Graph 读取 OneDrive / SharePoint 中的 Excel 表格', color: '#217346', bg: '#e9f4ee' },
};

/** 在线文档 / 多维表格类型（与后端 REMOTE_CONNECTOR_TYPES 保持一致） */
export const REMOTE_CONNECTOR_TYPES = [
  'feishu_bitable',
  'dingtalk_notable',
  'tencent_docs',
  'wecom_doc',
  'wps_bitable',
  'lark_bitable',
  'notion',
  'airtable',
  'google_sheets',
  'ms_excel',
] as const;

export function isRemoteConnectorType(type?: string | null): boolean {
  return Boolean(type && (REMOTE_CONNECTOR_TYPES as readonly string[]).includes(type));
}

/** 新建数据源时的类型分组（Select 分组展示） */
export const CONNECTOR_TYPE_GROUPS: Array<{ label: string; types: string[] }> = [
  { label: '数据库', types: ['mysql', 'postgresql'] },
  { label: 'API 接口', types: ['http_api'] },
  { label: '国内在线文档 / 多维表格', types: ['feishu_bitable', 'dingtalk_notable', 'tencent_docs', 'wecom_doc', 'wps_bitable'] },
  { label: '国际在线文档 / 多维表格', types: ['lark_bitable', 'notion', 'airtable', 'google_sheets', 'ms_excel'] },
];

export function fieldTypeLabel(type: string): string {
  return ({ string: '文本', number: '数值', date: '日期', boolean: '布尔' } as Record<string, string>)[type] || type;
}

export function getField(fields: FieldMeta[], name?: string): FieldMeta | undefined {
  return fields.find((field) => field.name === name);
}

export function fieldLabel(fields: FieldMeta[], name?: string): string {
  return getField(fields, name)?.displayName || name || '';
}

/** 深拷贝（配置对象） */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 切换图表类型时同步 query 的明细标记（明细表与画册走明细模式） */
export function isDetailChartType(chartType?: string | null): boolean {
  return chartType === 'table' || chartType === 'gallery';
}

export function queryForChartType(chartType: string, query: QueryInput): QueryInput {
  const next: QueryInput = { ...query };
  if (isDetailChartType(chartType)) next.detail = true;
  else delete next.detail;
  return next;
}
