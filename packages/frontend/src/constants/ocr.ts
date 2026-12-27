/**
 * OCR 预置字段元数据（与后端 modules/tickets/ocr-rules.ts 保持同序、同 key）。
 * 通用信息在前，业务单据（订单/物流/商品）在后，均为可选启用的预置规则。
 */
export const OCR_PRESET_KEYS = [
  'name',
  'phone',
  'email',
  'company',
  'address',
  'idCard',
  'date',
  'amount',
  'number',
  'url',
  'productName',
  'orderNumber',
  'trackingNumber',
  'expressCompany',
  'sku',
  'platform',
] as const;

export type OcrPresetKey = (typeof OCR_PRESET_KEYS)[number];

export interface OcrPresetMeta {
  key: OcrPresetKey;
  label: string;
  /** 简短标签：用于规则名称、识别结果展示、映射项名称 */
  shortLabel: string;
  description: string;
  group: 'common' | 'business';
  /** 有固定候选枚举的字段（识别结果面板展示下拉，实体映射允许 enum 字段） */
  enumType?: 'express' | 'platform';
}

export const OCR_PRESET_META: OcrPresetMeta[] = [
  {
    key: 'name',
    label: '姓名 / 联系人',
    shortLabel: '姓名',
    description: '联系人、收件人、申请人等姓名',
    group: 'common',
  },
  {
    key: 'phone',
    label: '手机号 / 电话',
    shortLabel: '手机号',
    description: '11 位手机号、座机或 400/800 服务热线',
    group: 'common',
  },
  {
    key: 'email',
    label: '邮箱',
    shortLabel: '邮箱',
    description: '电子邮箱地址',
    group: 'common',
  },
  {
    key: 'company',
    label: '公司 / 单位',
    shortLabel: '公司/单位',
    description: '公司、单位、机构名称',
    group: 'common',
  },
  {
    key: 'address',
    label: '地址',
    shortLabel: '地址',
    description: '联系地址、收货地址或所在地',
    group: 'common',
  },
  {
    key: 'idCard',
    label: '身份证号',
    shortLabel: '身份证号',
    description: '18 位或 15 位居民身份证号',
    group: 'common',
  },
  {
    key: 'date',
    label: '日期',
    shortLabel: '日期',
    description: '年月日（如 2026-12-26、2026年12月26日）',
    group: 'common',
  },
  {
    key: 'amount',
    label: '金额',
    shortLabel: '金额',
    description: '金额、费用、报价或预算',
    group: 'common',
  },
  {
    key: 'number',
    label: '编号 / 单号',
    shortLabel: '编号',
    description: '合同、项目、工单、发票、设备等各类编号 / 单号 / 序列号 / 条码',
    group: 'common',
  },
  {
    key: 'url',
    label: '网址',
    shortLabel: '网址',
    description: 'http / https 链接',
    group: 'common',
  },
  {
    key: 'productName',
    label: '名称 / 事项',
    shortLabel: '名称/事项',
    description: '项目、服务、事项、商品或物料名称',
    group: 'common',
  },
  {
    key: 'orderNumber',
    label: '订单号',
    shortLabel: '订单号',
    description: '订单编号（业务单据）',
    group: 'business',
  },
  {
    key: 'trackingNumber',
    label: '运单号',
    shortLabel: '运单号',
    description: '物流 / 快递单号（业务单据）',
    group: 'business',
  },
  {
    key: 'expressCompany',
    label: '快递公司',
    shortLabel: '快递公司',
    description: '快递公司名称或枚举值，可映射到文本或单选枚举字段',
    group: 'business',
    enumType: 'express',
  },
  {
    key: 'sku',
    label: 'SKU / 编码',
    shortLabel: 'SKU',
    description: '商品编号、款号、货号或条码（业务单据）',
    group: 'business',
  },
  {
    key: 'platform',
    label: '来源平台',
    shortLabel: '来源平台',
    description: '订单或业务来源平台，可映射到文本或单选枚举字段',
    group: 'business',
    enumType: 'platform',
  },
];

export const OCR_PRESET_META_MAP: Record<OcrPresetKey, OcrPresetMeta> =
  OCR_PRESET_META.reduce(
    (acc, item) => ({ ...acc, [item.key]: item }),
    {} as Record<OcrPresetKey, OcrPresetMeta>,
  );

export const OCR_PRESET_LABELS: Record<OcrPresetKey, string> = OCR_PRESET_META.reduce(
  (acc, item) => ({ ...acc, [item.key]: item.shortLabel }),
  {} as Record<OcrPresetKey, string>,
);

/** 原始识别文本（完整全文）固定 key，不属于预置字段但可映射到工单字段 */
export const OCR_RAW_TEXT_KEY = 'rawText';
export const OCR_RESULT_KEYS = [...OCR_PRESET_KEYS, OCR_RAW_TEXT_KEY] as const;
export type OcrResultKey = (typeof OCR_RESULT_KEYS)[number];

export const OCR_RESULT_LABELS: Record<OcrResultKey, string> = {
  ...OCR_PRESET_LABELS,
  rawText: '原始识别文本',
};

export const EXPRESS_OPTIONS = [
  { value: 'sf', label: '顺丰速运' },
  { value: 'yt', label: '圆通速递' },
  { value: 'zt', label: '中通快递' },
  { value: 'yd', label: '韵达速递' },
  { value: 'st', label: '申通快递' },
  { value: 'ems', label: 'EMS' },
  { value: 'jd', label: '京东物流' },
  { value: 'db', label: '德邦快递' },
  { value: 'jt', label: '极兔速递' },
  { value: 'other', label: '其他' },
];

export const PLATFORM_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'jd', label: '京东' },
  { value: 'douyin', label: '抖音' },
  { value: 'pdd', label: '拼多多' },
  { value: 'tb', label: '淘宝' },
  { value: 'tmall', label: '天猫' },
  { value: 'wechat', label: '微信视频号' },
  { value: 'meituan', label: '美团' },
  { value: 'eleme', label: '饿了么' },
  { value: 'kuaishou', label: '快手' },
  { value: 'other', label: '其他' },
];

export const PLATFORM_VALUE_LABEL: Record<string, string> = PLATFORM_OPTIONS.reduce(
  (acc, o) => ({ ...acc, [o.value]: o.label }),
  {},
);

/** 预置字段的固定候选枚举（识别结果面板展示下拉） */
export const OCR_ENUM_OPTIONS: Record<string, Array<{ value: string; label: string }>> = {
  expressCompany: EXPRESS_OPTIONS,
  platform: PLATFORM_OPTIONS,
};
