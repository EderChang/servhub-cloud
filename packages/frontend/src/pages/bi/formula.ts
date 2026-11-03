/**
 * BI 看板 KPI 公式求值
 *
 * 为什么单独抽一个模块：
 * 旧实现把「字段名 → 数值」的替换写死在组件里，并且用 `\b字段名\b` 做词边界。
 * JS 的 \b 只认 ASCII 单词字符（[A-Za-z0-9_]），中文既不算单词字符也不算边界，
 * 所以 `\b好评数量\b` 在 "好评数量 / 总评价数量" 里永远匹配不到，
 * 替换后表达式里还残留中文，被「只允许数字和运算符」的校验拦下，
 * 最终 catch 里把 displayValue 置 0 —— 这就是「公式卡片显示 0 / 不出数」的直接原因。
 *
 * 现在改为「长名优先 + 字面替换成占位符」：
 * 1. 先把每个字段的所有别名按长度倒序排列；
 * 2. 逐个在表达式里做字面替换，换成不可与字段名冲突的占位符（\uE000n\uE001）；
 * 3. 最后把占位符统一换成数值，表达式里只剩数字和运算符。
 * 这样既绕开了词边界问题，也不会把「总评价数量」里的「评价数量」提前替换掉。
 */

// 用 Unicode 私有区字符代替 C0 控制字符：同样不会与字段名冲突，
// 但不会污染日志 / 导出内容，也不会被文本处理环节当成不可见控制符。
const TOKEN_OPEN = '\uE000';
const TOKEN_CLOSE = '\uE001';

export type FormulaValueKey = 'sum' | 'prevSum';

export interface FormulaMetricStats {
  sum?: number;
  prevSum?: number;
  count?: number;
  prevCount?: number;
  [key: string]: unknown;
}

export type FormulaMetrics = Record<string, FormulaMetricStats | null | undefined>;

export interface EvaluateFormulaParams {
  /** 用户填写的公式，允许以 = 开头 */
  formula: string;
  /** 后端返回的指标汇总：{ 字段名: { sum, prevSum, count, ... } } */
  metrics: FormulaMetrics | null | undefined;
  /** 字段 → 展示名，用于让公式同时支持中文 label 与英文 field */
  fieldLabels?: Record<string, string>;
  /** 取当期还是上期数值 */
  valueKey?: FormulaValueKey;
}

export interface FormulaResult {
  /** 计算结果；无法计算时为 NaN，由调用方决定展示成「—」 */
  value: number;
  /** 公式实际引用到的字段（用于判断当期/上期是否真的有数据） */
  referencedFields: string[];
  /** 归一化后的表达式，便于排查 */
  expression: string;
}

const UNIT_SUFFIX = /[（(][^（()）]{1,10}[)）]\s*$/;

/** 全角符号统一成半角，减少用户输入差异导致的解析失败 */
function normalizeFormula(formula: string): string {
  return String(formula ?? '')
    .replace(/^\s*=/, '')
    .replace(/[×✕✖]/g, '*')
    .replace(/[÷／]/g, '/')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/[＋]/g, '+')
    .replace(/[－–—]/g, '-')
    .replace(/[，]/g, ',')
    .replace(/\u3000/g, ' ')
    .trim();
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const isPercent = trimmed.endsWith('%');
    const cleaned = trimmed.replace(/[,，%\s]/g, '');
    const num = Number(cleaned);
    if (!Number.isFinite(num)) return 0;
    return isPercent ? num / 100 : num;
  }
  return 0;
}

/** 避免 1e-7 这类科学计数法被当成非法字符，同时保留精度 */
function numberLiteral(value: number): string {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value
    .toFixed(10)
    .replace(/0+$/, '')
    .replace(/\.$/, '');
}

interface FieldAlias {
  name: string;
  field: string;
}

/**
 * 汇总所有可用于匹配的名字：字段原始名、展示名、去掉单位后缀的名字。
 * 同一个名字指向多个字段时视为歧义，直接丢弃，避免把「好评数」错配到别的字段。
 */
function collectAliases(metrics: FormulaMetrics, fieldLabels?: Record<string, string>): FieldAlias[] {
  const fields = Object.keys(metrics ?? {});
  const aliasMap = new Map<string, string>();
  const add = (name: string, field: string) => {
    const key = String(name ?? '').trim();
    if (!key) return;
    const exists = aliasMap.get(key);
    if (exists === undefined) {
      aliasMap.set(key, field);
      return;
    }
    if (exists !== field) aliasMap.set(key, '');
  };

  for (const field of fields) {
    add(field, field);
    const label = fieldLabels?.[field];
    if (label && label !== field) add(label, field);
  }

  // 「好评数（条）」→「好评数」：仅在没有其他字段争抢该短名时才补上
  const stripped = new Map<string, string[]>();
  for (const field of fields) {
    const short = field.replace(UNIT_SUFFIX, '').trim();
    if (!short || short === field) continue;
    stripped.set(short, [...(stripped.get(short) ?? []), field]);
  }
  for (const [short, owners] of stripped) {
    if (owners.length === 1) add(short, owners[0]);
  }

  return [...aliasMap.entries()]
    .filter(([name, field]) => Boolean(name) && Boolean(field))
    .map(([name, field]) => ({ name, field }))
    // 长名优先，避免短名抢先吃掉长名的一部分
    .sort((left, right) => right.name.length - left.name.length);
}

export function evaluateKpiFormula({
  formula,
  metrics,
  fieldLabels,
  valueKey = 'sum',
}: EvaluateFormulaParams): FormulaResult {
  const source = metrics ?? {};
  const expression = normalizeFormula(formula);
  if (!expression) throw new Error('公式为空');

  const aliases = collectAliases(source, fieldLabels);
  const tokens: Array<{ token: string; field: string }> = [];
  let work = expression;

  for (const { name, field } of aliases) {
    if (!work.includes(name)) continue;
    const token = `${TOKEN_OPEN}${tokens.length}${TOKEN_CLOSE}`;
    tokens.push({ token, field });
    work = work.split(name).join(token);
  }

  const referencedFields: string[] = [];
  const calc = work.replace(/\uE000(\d+)\uE001/g, (_match, indexText: string) => {
    const entry = tokens[Number(indexText)];
    if (!entry) return _match;
    if (!referencedFields.includes(entry.field)) referencedFields.push(entry.field);
    return `(${numberLiteral(toNumber(source[entry.field]?.[valueKey]))})`;
  });

  // 剩下还有非数字/非运算符的字符，说明公式里写了不存在的字段
  const illegal = calc.replace(/[\d.+\-*/(),\s]/g, '');
  if (illegal) throw new Error(`公式包含无法识别的字段：${illegal.trim()}`);

  let value: number;
  try {
    // eslint-disable-next-line no-new-func
    value = Number(Function(`"use strict"; return (${calc});`)());
  } catch {
    throw new Error('公式语法有误，请检查运算符和括号');
  }

  return {
    value: Number.isFinite(value) ? value : NaN,
    referencedFields,
    expression: calc,
  };
}

/**
 * 从公式文本里找出它引用了哪些字段，用于按需向后端请求指标。
 * 命中不到时返回空数组，调用方应退化为「请求全部指标字段」。
 */
export function extractFormulaFields(
  formula: string,
  candidates: Array<{ value: string; label?: string }>,
  fieldLabels?: Record<string, string>,
): string[] {
  const expression = normalizeFormula(formula);
  if (!expression) return [];
  const names = new Map<string, string>();
  for (const candidate of candidates) {
    if (!candidate?.value) continue;
    names.set(candidate.value, candidate.value);
    const label = fieldLabels?.[candidate.value] ?? candidate.label;
    if (label && label !== candidate.value) names.set(label, candidate.value);
    const short = candidate.value.replace(UNIT_SUFFIX, '').trim();
    if (short && short !== candidate.value) names.set(short, candidate.value);
  }
  // 按在公式里出现的先后顺序返回，便于阅读；同名字段只保留一次
  const hits: Array<{ field: string; at: number }> = [];
  for (const [name, field] of names) {
    const at = expression.indexOf(name);
    if (at < 0) continue;
    const exists = hits.find((item) => item.field === field);
    if (exists) {
      exists.at = Math.min(exists.at, at);
      continue;
    }
    hits.push({ field, at });
  }
  return hits.sort((left, right) => left.at - right.at).map((item) => item.field);
}
