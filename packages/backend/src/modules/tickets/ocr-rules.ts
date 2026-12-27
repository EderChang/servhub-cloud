import { BadRequestException } from '@nestjs/common';

export const OCR_RULES_SETTING_KEY = 'ocr.rules';

/** OCR 规则配置版本：v2 起支持通用预置字段（旧配置读取时会自动补齐新增的通用预置字段） */
export const OCR_RULES_CONFIG_VERSION = 2;

/**
 * OCR 预置字段 key（顺序即设置页展示顺序）。
 * 前 11 个为通用基础信息，后 5 个为业务单据（订单/物流/商品）字段，保留向后兼容。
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
  /** 简短标签（用于规则名称、识别结果展示） */
  shortLabel: string;
  description: string;
  group: 'common' | 'business';
  /** 有固定候选枚举的字段（前端展示为下拉） */
  enumType?: 'express' | 'platform';
}

export const OCR_PRESET_META: Record<OcrPresetKey, OcrPresetMeta> = {
  name: {
    key: 'name',
    label: '姓名 / 联系人',
    shortLabel: '姓名',
    description: '联系人、收件人、申请人等姓名',
    group: 'common',
  },
  phone: {
    key: 'phone',
    label: '手机号 / 电话',
    shortLabel: '手机号',
    description: '11 位手机号、座机或 400/800 服务热线',
    group: 'common',
  },
  email: {
    key: 'email',
    label: '邮箱',
    shortLabel: '邮箱',
    description: '电子邮箱地址',
    group: 'common',
  },
  company: {
    key: 'company',
    label: '公司 / 单位',
    shortLabel: '公司/单位',
    description: '公司、单位、机构名称',
    group: 'common',
  },
  address: {
    key: 'address',
    label: '地址',
    shortLabel: '地址',
    description: '联系地址、收货地址或所在地',
    group: 'common',
  },
  idCard: {
    key: 'idCard',
    label: '身份证号',
    shortLabel: '身份证号',
    description: '18 位或 15 位居民身份证号',
    group: 'common',
  },
  date: {
    key: 'date',
    label: '日期',
    shortLabel: '日期',
    description: '年月日（如 2026-12-26、2026年12月26日）',
    group: 'common',
  },
  amount: {
    key: 'amount',
    label: '金额',
    shortLabel: '金额',
    description: '金额、费用、报价或预算',
    group: 'common',
  },
  number: {
    key: 'number',
    label: '编号 / 单号',
    shortLabel: '编号',
    description: '合同、项目、工单、发票、设备等各类编号 / 单号 / 序列号 / 条码',
    group: 'common',
  },
  url: {
    key: 'url',
    label: '网址',
    shortLabel: '网址',
    description: 'http / https 链接',
    group: 'common',
  },
  productName: {
    key: 'productName',
    label: '名称 / 事项',
    shortLabel: '名称/事项',
    description: '项目、服务、事项、商品或物料名称',
    group: 'common',
  },
  orderNumber: {
    key: 'orderNumber',
    label: '订单号',
    shortLabel: '订单号',
    description: '订单编号（业务单据）',
    group: 'business',
  },
  trackingNumber: {
    key: 'trackingNumber',
    label: '运单号',
    shortLabel: '运单号',
    description: '物流 / 快递单号（业务单据）',
    group: 'business',
  },
  expressCompany: {
    key: 'expressCompany',
    label: '快递公司',
    shortLabel: '快递公司',
    description: '快递公司名称或枚举值，可映射到文本或单选枚举字段',
    group: 'business',
    enumType: 'express',
  },
  sku: {
    key: 'sku',
    label: 'SKU / 编码',
    shortLabel: 'SKU',
    description: '商品编号、款号、货号或条码（业务单据）',
    group: 'business',
  },
  platform: {
    key: 'platform',
    label: '来源平台',
    shortLabel: '来源平台',
    description: '订单或业务来源平台，可映射到文本或单选枚举字段',
    group: 'business',
    enumType: 'platform',
  },
};

export interface OcrRule {
  id: string;
  name: string;
  enabled: boolean;
  /** preset = 使用内置提取（详见 OCR_PRESET_KEYS）；regex = 自定义正则（取捕获组 1 或整段匹配） */
  mode: 'preset' | 'regex';
  preset?: OcrPresetKey;
  pattern?: string;
  flags?: string;
  /** 可选：匹配结果直接回填到工单实体的哪个字段（字段名） */
  fieldKey?: string;
  description?: string;
}

export interface OcrCorrection {
  /** 识别错的词（如「智蔬」） */
  from: string;
  /** 纠正后的词（如「智慧」） */
  to: string;
}

export interface OcrRulesConfig {
  /** 保留扩展位：true 时始终返回完整识别文本（通用 OCR 核心能力） */
  generic: boolean;
  /** 配置版本（缺省视为旧版配置，读取时自动补齐新增预置字段） */
  version?: number;
  rules: OcrRule[];
  /** 错别字纠正词库：识别文本先按词库替换，再做字段提取 */
  corrections?: OcrCorrection[];
}

const LEGACY_PRESET_KEYS: OcrPresetKey[] = [
  'orderNumber',
  'trackingNumber',
  'expressCompany',
  'sku',
  'platform',
];

export function defaultOcrRules(): OcrRule[] {
  return OCR_PRESET_KEYS.map((preset) => ({
    id: `preset-${preset}`,
    name: OCR_PRESET_META[preset].shortLabel,
    // 通用预置默认启用；业务单据（订单/物流/商品）预置保留在列表中但默认关闭，按需在设置中开启
    enabled: OCR_PRESET_META[preset].group === 'common',
    mode: 'preset' as const,
    preset,
    description: OCR_PRESET_META[preset].description,
  }));
}

export function defaultOcrConfig(): OcrRulesConfig {
  return { generic: true, version: OCR_RULES_CONFIG_VERSION, rules: defaultOcrRules(), corrections: [] };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 按错别字词库替换文本（先长词后短词、单次扫描避免链式替换） */
export function applyOcrCorrections(text: string, corrections?: OcrCorrection[]): string {
  const list = (corrections ?? []).filter((item) => item.from && item.from !== item.to);
  if (!list.length) return text;
  const mapping = new Map<string, string>();
  for (const item of list) mapping.set(item.from, item.to);
  const pattern = [...mapping.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|');
  return text.replace(new RegExp(pattern, 'g'), (match) => mapping.get(match) ?? match);
}

/**
 * 旧版配置升级：v1 只有电商/物流 5 个预置字段。
 * 读取旧配置时把新增的通用预置字段补在规则列表前面，保留用户对旧规则的启停、改名和自定义规则。
 */
export function upgradeOcrConfig(config: OcrRulesConfig): OcrRulesConfig {
  // 用户显式清空过规则（只保留全文识别）时不自动补规则
  if (config.rules.length === 0) {
    return { generic: config.generic, version: OCR_RULES_CONFIG_VERSION, rules: [], corrections: config.corrections ?? [] };
  }
  const existingPresets = new Set(
    config.rules.filter((rule) => rule.mode === 'preset' && rule.preset).map((rule) => rule.preset),
  );
  const additions = defaultOcrRules().filter(
    (rule) => rule.preset && !LEGACY_PRESET_KEYS.includes(rule.preset) && !existingPresets.has(rule.preset),
  );
  return {
    generic: config.generic,
    version: OCR_RULES_CONFIG_VERSION,
    rules: [...additions, ...config.rules],
    corrections: config.corrections ?? [],
  };
}

function sanitizeFlags(flags: unknown): string {
  if (typeof flags !== 'string') return '';
  return Array.from(new Set(flags.split(''))).filter((ch) => 'imsuy'.includes(ch)).join('');
}

function compileRulePattern(rule: Pick<OcrRule, 'pattern' | 'flags'>): RegExp {
  const pattern = String(rule.pattern ?? '').trim();
  if (!pattern) throw new BadRequestException('正则规则不能为空');
  if (pattern.length > 500) throw new BadRequestException('正则表达式过长（最多 500 字符）');
  const flags = sanitizeFlags(rule.flags);
  try {
    new RegExp(pattern, flags);
    return new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
  } catch (error) {
    throw new BadRequestException(
      `正则表达式无效：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** 校验并规范化 OCR 规则配置（保存与读取共用） */
export function normalizeOcrConfig(raw: unknown): OcrRulesConfig {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawRules = Array.isArray(input.rules) ? input.rules : [];
  if (rawRules.length > 50) throw new BadRequestException('OCR 规则最多 50 条');
  const seenIds = new Set<string>();
  const rules: OcrRule[] = [];
  for (const item of rawRules) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const name = String(r.name ?? '').trim();
    if (!name) throw new BadRequestException('OCR 规则名称不能为空');
    if (name.length > 40) throw new BadRequestException('OCR 规则名称最多 40 个字符');
    const mode = r.mode === 'regex' ? 'regex' : 'preset';
    let id = String(r.id ?? '').trim();
    if (!id || seenIds.has(id)) id = `rule-${Math.random().toString(36).slice(2, 10)}`;
    seenIds.add(id);
    const fieldKeyRaw = String(r.fieldKey ?? '').trim();
    if (fieldKeyRaw && !/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(fieldKeyRaw)) {
      throw new BadRequestException(`规则「${name}」的目标字段名不合法`);
    }
    const base: OcrRule = {
      id,
      name,
      enabled: r.enabled !== false,
      mode,
      ...(fieldKeyRaw ? { fieldKey: fieldKeyRaw } : {}),
      ...(typeof r.description === 'string' && r.description.trim()
        ? { description: r.description.trim().slice(0, 120) }
        : {}),
    };
    if (mode === 'preset') {
      const preset = String(r.preset ?? '');
      if (!OCR_PRESET_KEYS.includes(preset as OcrPresetKey)) {
        throw new BadRequestException(`规则「${name}」的预置类型无效`);
      }
      rules.push({ ...base, preset: preset as OcrPresetKey });
    } else {
      const flags = sanitizeFlags(r.flags);
      const compiled = compileRulePattern({ pattern: r.pattern as string, flags });
      void compiled;
      rules.push({
        ...base,
        mode: 'regex',
        pattern: String(r.pattern ?? '').trim(),
        ...(flags ? { flags } : {}),
      });
    }
  }
  const rawCorrections = Array.isArray(input.corrections) ? input.corrections : [];
  if (rawCorrections.length > 200) throw new BadRequestException('错别字纠正词条最多 200 条');
  const corrections: OcrCorrection[] = [];
  for (const item of rawCorrections) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const from = String(row.from ?? '').trim();
    const to = String(row.to ?? '').trim();
    if (!from || from === to) continue;
    if (from.length > 40 || to.length > 40) throw new BadRequestException('错别字纠正词条最多 40 个字符');
    if (corrections.some((existing) => existing.from === from)) continue;
    corrections.push({ from, to });
    if (corrections.length >= 200) break;
  }
  return {
    generic: input.generic !== false,
    version: OCR_RULES_CONFIG_VERSION,
    // 允许用户清空规则（只做通用文本识别）
    rules,
    corrections,
  };
}

export function compileOcrRule(rule: OcrRule): RegExp | null {
  if (rule.mode !== 'regex' || !rule.pattern) return null;
  return compileRulePattern({ pattern: rule.pattern, flags: rule.flags });
}

export function matchRegexRule(text: string, rule: OcrRule): { candidates: string[]; error?: string } {
  let regex: RegExp | null = null;
  try {
    regex = compileOcrRule(rule);
  } catch (error) {
    return { candidates: [], error: error instanceof Error ? error.message : String(error) };
  }
  if (!regex) return { candidates: [] };
  const found: string[] = [];
  const push = (value: string | undefined) => {
    const cleaned = String(value ?? '').trim().replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length > 200) return;
    if (!found.includes(cleaned)) found.push(cleaned);
  };
  try {
    if (regex.global) {
      let match: RegExpExecArray | null;
      let guard = 0;
      while ((match = regex.exec(text)) !== null && guard < 200) {
        guard += 1;
        push(match[1] ?? match[0]);
        if (match[0] === '') regex.lastIndex += 1;
        if (found.length >= 10) break;
      }
    } else {
      const match = regex.exec(text);
      if (match) push(match[1] ?? match[0]);
    }
  } catch (error) {
    return { candidates: found, error: error instanceof Error ? error.message : String(error) };
  }
  return { candidates: found };
}
