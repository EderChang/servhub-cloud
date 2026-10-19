export const ALL_BI_SHOPS = '__all__';
export const UNASSIGNED_BI_PROJECT = '__unassigned__';
export const BI_DIMENSION_LABELS: Record<string, string> = {
  __bi_project: '项目',
  __bi_shop: '店铺',
  __bi_agent: '客服',
  __bi_platform: '平台',
};

/**
 * 店铺维度的字段候选（店铺名称来自上传表格的列，不在系统里维护）。
 * 顺序即优先级：先取名称类列，再取 ID 类列。
 */
export const SHOP_FIELD_KEYS = [
  '店铺名称',
  '店铺名',
  '店铺',
  '门店名称',
  '门店名',
  '门店',
  '网点',
  'shopName',
  'shop_name',
  'storeName',
  'store_name',
  'store',
  'shop',
  '店铺ID',
  '店铺id',
  'shopId',
  'shop_id',
];

/**
 * 客服名称的字段候选。默认按这些列名自动识别；
 * 若表格列名不在其中，可在「维度映射」里指定具体列。
 */
export const AGENT_NAME_FIELD_KEYS = [
  '客服名称',
  '客服姓名',
  '客服名',
  '客服',
  '接待客服',
  '接待人员',
  '服务人员',
  '坐席',
  '坐席名称',
  'agentName',
  'agent_name',
  'customerServiceName',
  'customer_service_name',
  'serviceName',
  'staffName',
];

/** 客服工号/ID 的字段候选 */
export const AGENT_ID_FIELD_KEYS = [
  '客服ID',
  '客服id',
  '客服工号',
  '工号',
  '客服编号',
  '坐席ID',
  '坐席工号',
  'agentId',
  'agent_id',
  'customerServiceId',
  'customer_service_id',
  'staffId',
  'staff_id',
];

/** 维度映射可配置的维度 */
export const BI_DIMENSION_FIELDS = ['shopName', 'agentName', 'agentId'] as const;
export type BiDimensionField = (typeof BI_DIMENSION_FIELDS)[number];

export const BI_DIMENSION_FIELD_LABELS: Record<BiDimensionField, string> = {
  shopName: '店铺名称',
  agentName: '客服名称',
  agentId: '客服工号',
};

/** 项目维度的字段候选（表格里带项目列时按行归项目） */
export const PROJECT_FIELD_KEYS = [
  '项目名称',
  '项目名',
  '项目',
  'projectName',
  'project_name',
  'project',
];

/** 从一行数据里按候选字段顺序取第一个非空值 */
export function pickFieldValue(
  data: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const raw = data[key];
    if (raw == null) continue;
    const text = typeof raw === 'string' ? raw.trim() : String(raw);
    if (text !== '' && text !== 'null' && text !== 'undefined') return text;
  }
  return null;
}

export function isDimensionField(field: string): boolean {
  return field.startsWith('__bi_') || /(?:id|key|code|no|name)$/i.test(field)
    || /(?:^|_)(?:status|type|category|channel|platform|department|team|agent|shop|project)$/i.test(field)
    || /(?:Status|Type|Category|Channel|Platform|Department|Team|Agent|Shop|Project)$/.test(field)
    || /(?:编号|工号|名称|姓名|客服|项目|店铺|渠道|状态|类型|分类|平台|部门|分组)$/.test(field);
}

export function metricAggregation(field: string): 'sum' | 'avg' {
  return /(?:rate$|ratio$|average|^avg|_avg(?:_|$)|percent|duration$|responseTime$|responseMins$|时长|时效|均价|客单价|满意度|率)/i.test(field) ? 'avg' : 'sum';
}

export function metricWeight(field: string, data: Record<string, unknown>): number | null {
  const keys = /(?:conversion|转化|响应|response)/i.test(field)
    ? ['consultations', 'receptions', 'consultationCount', '咨询人数', '接待人数', '咨询数']
    : /(?:satisfaction|满意)/i.test(field)
      ? ['ratingCount', 'satisfactionCount', '评价人数', '评价数']
      : /(?:客单价|avg_order_value|averageOrderValue)/i.test(field)
        ? ['orders', 'orderCount', '订单数', '成交订单数'] : [];
  const raw = keys.map((key) => data[key]).find((value) => value != null && value !== '');
  if (raw == null) return null;
  const value = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,，\s]/g, ''));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function isFreeTextField(field: string): boolean {
  return /(?:description|remark|note|message|content|email|phone|url|备注|描述|内容|地址|电话|邮箱|链接)/i.test(field);
}

export function isDateValue(value: unknown): boolean {
  return typeof value === 'string' && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s].*)?$/.test(value.trim());
}

// Do not coerce identifiers such as "001" into numbers during equality checks.
export function matchesBiFilter(raw: unknown, operator: string, value: unknown): boolean {
  if (raw == null) return operator === 'ne';
  const text = String(raw);
  const normalized = typeof raw === 'number' ? raw : Number(text.replace(/[,，\s%]/g, ''));
  const numeric = typeof value === 'number' && raw !== '' && Number.isFinite(normalized);
  if (operator === 'eq') return numeric ? normalized === value : text === String(value);
  if (operator === 'ne') return numeric ? normalized !== value : text !== String(value);
  if (operator === 'in') return Array.isArray(value) && value.some((item) => String(item) === text);
  if (operator === 'contains') return text.toLocaleLowerCase().includes(String(value).toLocaleLowerCase());
  const left = isDateValue(raw) ? Date.parse(text.replace(/\//g, '-')) : normalized;
  const right = isDateValue(value) ? Date.parse(String(value).replace(/\//g, '-')) : Number(value);
  if (raw === '' || value === '' || !Number.isFinite(left) || !Number.isFinite(right)) return false;
  switch (operator) {
    case 'gt': return left > right;
    case 'gte': return left >= right;
    case 'lt': return left < right;
    case 'lte': return left <= right;
    default: return false;
  }
}
