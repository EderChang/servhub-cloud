import dayjs from 'dayjs';

export const ALL_BI_SHOPS = '__all__';
export const UNASSIGNED_BI_PROJECT = '__unassigned__';

/**
 * 看板配置承载店铺的 shopKey 前缀。
 * 这类店铺只用来挂看板布局，不出现在店铺列表/选择器里，也不由上传、回传流程创建。
 */
export const BI_LAYOUT_ANCHOR_PREFIX = 'layout:';
export const BI_DIMENSION_LABELS: Record<string, string> = {
  __bi_project: '项目',
  __bi_shop: '店铺',
  __bi_agent: '成员',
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
  '成员名称',
  '成员姓名',
  '成员',
  '项目成员',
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
  '成员工号',
  '成员ID',
  '成员编号',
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
  agentName: '成员名称',
  agentId: '成员工号',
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
    || /(?:编号|工号|名称|姓名|客服|成员|项目|店铺|渠道|状态|类型|分类|平台|部门|分组)$/.test(field);
}

export function metricAggregation(field: string): 'sum' | 'avg' {
  // 「平均」「均值」「首响」「时长」「率」这类字段按均值聚合，求和会得到无意义的累计值
  return /(?:rate$|ratio$|average|^avg|_avg(?:_|$)|percent|duration$|responseTime$|responseMins$|时长|时效|均价|客单价|满意度|率|平均|均值|首响)/i.test(field) ? 'avg' : 'sum';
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

/** 数值类字段类型：整数/小数/数值/百分比/金额统一按数值参与统计 */
const NUMBER_FIELD_TYPES = new Set(['number', 'integer', 'decimal', 'percent', 'currency']);
/** 日期类字段类型：日期/日期时间/时间/年月统一按日期参与筛选与趋势 */
const DATE_FIELD_TYPES = new Set(['date', 'datetime', 'time', 'month']);

/**
 * 把细分的字段类型归一到语义大类（数值/日期/布尔/文本）。
 * 字段映射允许用户选更具体的类型（金额、百分比、日期时间等），
 * 但统计、筛选、图表只认这四大类，统一在这里归一，避免各处各写一套判断。
 */
export function normalizeFieldType(type?: string | null): 'number' | 'date' | 'boolean' | 'string' {
  const key = (type ?? '').trim().toLowerCase();
  if (NUMBER_FIELD_TYPES.has(key)) return 'number';
  if (DATE_FIELD_TYPES.has(key)) return 'date';
  if (key === 'boolean' || key === 'bool') return 'boolean';
  return 'string';
}

// 00123 这类带前导零的编号按文本比较，避免和 123 混为一谈
const CODE_LIKE = /^0\d+$/;

function parseFilterNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/[,，\s]/g, '').replace(/%$/, '');
  if (!text || CODE_LIKE.test(text)) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseFilterDate(value: unknown): dayjs.Dayjs | null {
  if (!isDateValue(value)) return null;
  const parsed = dayjs(String(value).replace(/\//g, '-'));
  return parsed.isValid() ? parsed : null;
}

// 数值与日期都要按语义比较：98% 与 98 视为相等，2026/10/27 与 2026-10-27 视为同一天
export function matchesBiFilter(raw: unknown, operator: string, value: unknown): boolean {
  if (raw == null) return operator === 'ne';
  const rawDate = parseFilterDate(raw);
  const filterDate = parseFilterDate(value);
  const rawNumber = parseFilterNumber(raw);
  const filterNumber = parseFilterNumber(value);
  const sameDate = (left: dayjs.Dayjs, right: dayjs.Dayjs) => left.format('YYYY-MM-DD') === right.format('YYYY-MM-DD');

  if (operator === 'eq') {
    if (rawDate && filterDate) return sameDate(rawDate, filterDate);
    if (rawNumber !== null && filterNumber !== null) return rawNumber === filterNumber;
    return String(raw) === String(value);
  }
  if (operator === 'ne') {
    if (rawDate && filterDate) return !sameDate(rawDate, filterDate);
    if (rawNumber !== null && filterNumber !== null) return rawNumber !== filterNumber;
    return String(raw) !== String(value);
  }
  if (operator === 'in') {
    if (!Array.isArray(value)) return false;
    return value.some((item) => {
      const itemDate = parseFilterDate(item);
      if (rawDate && itemDate) return sameDate(rawDate, itemDate);
      const itemNumber = parseFilterNumber(item);
      if (rawNumber !== null && itemNumber !== null) return rawNumber === itemNumber;
      return String(raw) === String(item);
    });
  }
  if (operator === 'contains') {
    return String(raw).toLocaleLowerCase().includes(String(value).toLocaleLowerCase());
  }
  // 范围比较：日期按自然日边界，数值按大小；解析不了的按不匹配处理
  if (rawDate && filterDate) {
    switch (operator) {
      case 'gt': return rawDate.isAfter(filterDate.endOf('day'));
      case 'gte': return !rawDate.isBefore(filterDate.startOf('day'));
      case 'lt': return rawDate.isBefore(filterDate.startOf('day'));
      case 'lte': return !rawDate.isAfter(filterDate.endOf('day'));
      default: return false;
    }
  }
  if (rawNumber === null || filterNumber === null) return false;
  switch (operator) {
    case 'gt': return rawNumber > filterNumber;
    case 'gte': return rawNumber >= filterNumber;
    case 'lt': return rawNumber < filterNumber;
    case 'lte': return rawNumber <= filterNumber;
    default: return false;
  }
}
