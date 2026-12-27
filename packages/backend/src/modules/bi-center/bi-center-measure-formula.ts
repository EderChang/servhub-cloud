/**
 * 图表「组合计算」（公式指标）：把多个字段的聚合值按公式组合成一个指标。
 *
 * 与数据集「计算字段」（bi-center-expression.ts）的区别：
 * - 计算字段是「行级」表达式：在原始行上逐行求值，结果作为新列参与后续统计；
 * - 组合计算是「聚合级」公式指标：先按维度分组对各字段求聚合值（SUM/AVG/...），
 *   再用四则运算把聚合值组合起来，例如 客单价 = SUM(销售额) / SUM(订单数)。
 *
 * 沿用旧版 BI 看板的公式模式：
 *  - 可直接写字段展示名 / 字段名，也可用 [字段名] 显式引用；长名优先 + 标识符边界匹配，
 *    避免「评价数量」误命中「总评价数量」的一部分；
 *  - 支持四则运算 + - * / %、括号、正负号与小数常量；
 *  - 全角符号（× ÷ （ ） ＋ － ， ％）自动归一为半角，公式开头的 = 可省略；
 *  - 不写聚合函数时，数值字段默认按求和（SUM）参与计算；
 *  - 也可显式使用聚合函数：SUM / AVG / COUNT / COUNT_DISTINCT / MAX / MIN；
 *  - 除以 0、引用字段为空时结果为空（null），由展示层渲染为「—」。
 */

export type MeasureFormulaAgg = 'sum' | 'avg' | 'count' | 'countDistinct' | 'max' | 'min';

export interface MeasureFormulaField {
  name: string;
  displayName: string;
  dataType: string;
}

export interface MeasureFormulaRef {
  field: string;
  agg: MeasureFormulaAgg;
}

export type MeasureFormulaNode =
  | { type: 'num'; value: number }
  | { type: 'ref'; index: number }
  | { type: 'unary'; op: '+' | '-'; arg: MeasureFormulaNode }
  | { type: 'binary'; op: '+' | '-' | '*' | '/' | '%'; left: MeasureFormulaNode; right: MeasureFormulaNode };

export interface CompiledMeasureFormula {
  ast: MeasureFormulaNode;
  /** 公式引用的「字段 + 聚合方式」清单（已去重），求值时按顺序传入聚合值 */
  refs: MeasureFormulaRef[];
  /** 引用到的字段展示名（去重、按出现顺序），用于校验提示 */
  referenced: string[];
  /** 归一化后的表达式，便于排查 */
  normalized: string;
}

const TOKEN_OPEN = '\uE000';
const TOKEN_CLOSE = '\uE001';
const MAX_FORMULA_LENGTH = 1000;
const UNIT_SUFFIX = /[（(][^（()）]{1,10}[)）]\s*$/;

const AGG_FUNCTIONS: Record<string, { agg: MeasureFormulaAgg; numericOnly: boolean }> = {
  SUM: { agg: 'sum', numericOnly: true },
  AVG: { agg: 'avg', numericOnly: true },
  COUNT: { agg: 'count', numericOnly: false },
  COUNT_DISTINCT: { agg: 'countDistinct', numericOnly: false },
  COUNTDISTINCT: { agg: 'countDistinct', numericOnly: false },
  DISTINCT_COUNT: { agg: 'countDistinct', numericOnly: false },
  MAX: { agg: 'max', numericOnly: true },
  MIN: { agg: 'min', numericOnly: true },
};

/** 全角符号归一 + 去掉开头的 =（旧版 BI 公式同样允许以 = 开头） */
export function normalizeMeasureFormula(source: string): string {
  return String(source ?? '')
    .replace(/^\s*=/, '')
    .replace(/[×\u2715\u2716]/g, '*')
    .replace(/[÷／]/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/＋/g, '+')
    .replace(/[－–—]/g, '-')
    .replace(/，/g, ',')
    .replace(/％/g, '%')
    .replace(/\u3000/g, ' ')
    .trim();
}

function isIdentifierChar(ch: string): boolean {
  return /[A-Za-z0-9_$\u4e00-\u9fff]/.test(ch);
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'field'; field: MeasureFormulaField }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '%' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'eof' };

function buildAliasMap(fields: MeasureFormulaField[]): Map<string, string | null> {
  const aliases = new Map<string, string | null>();
  const add = (rawAlias: string, fieldName: string) => {
    const key = normalizeMeasureFormula(rawAlias);
    if (!key) return;
    const existing = aliases.get(key);
    if (existing === undefined) aliases.set(key, fieldName);
    else if (existing !== fieldName) aliases.set(key, null);
  };
  for (const field of fields) {
    add(field.name, field.name);
    add(field.displayName, field.name);
  }
  // 去掉单位后缀的短名（如 好评数（条）→ 好评数），仅在没有其他字段争抢时补上
  const shortOwners = new Map<string, string[]>();
  for (const field of fields) {
    const normalized = normalizeMeasureFormula(field.displayName || '');
    const short = normalized.replace(UNIT_SUFFIX, '').trim();
    if (!short || short === normalized) continue;
    shortOwners.set(short, [...(shortOwners.get(short) ?? []), field.name]);
  }
  for (const [short, owners] of shortOwners) {
    if (owners.length === 1) add(short, owners[0]);
  }
  return aliases;
}

function resolveBracketField(name: string, fields: MeasureFormulaField[]): MeasureFormulaField {
  const normalized = normalizeMeasureFormula(name);
  const byName = fields.find((field) => normalizeMeasureFormula(field.name) === normalized);
  if (byName) return byName;
  const matches = fields.filter((field) => normalizeMeasureFormula(field.displayName || '') === normalized);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`字段名「${name}」对应多个字段，请改用字段标识`);
  throw new Error(`字段不存在：「${name}」`);
}

/** 把字段引用（[字段名] 与直接写的字段展示名 / 字段名）替换成占位符，同时保留字段元信息 */
function replaceFieldReferences(
  expression: string,
  fields: MeasureFormulaField[],
): { expression: string; fieldTokens: MeasureFormulaField[] } {
  const fieldTokens: MeasureFormulaField[] = [];
  const tokenOf = (field: MeasureFormulaField) => {
    const index = fieldTokens.length;
    fieldTokens.push(field);
    return `${TOKEN_OPEN}${index}${TOKEN_CLOSE}`;
  };

  // 1) 显式字段引用 [字段名]
  let staged = '';
  let cursor = 0;
  while (cursor < expression.length) {
    if (expression[cursor] === '[') {
      const end = expression.indexOf(']', cursor + 1);
      if (end < 0) throw new Error('字段引用缺少「]」');
      const name = expression.slice(cursor + 1, end).trim();
      if (!name) throw new Error('字段引用不能为空');
      staged += tokenOf(resolveBracketField(name, fields));
      cursor = end + 1;
      continue;
    }
    staged += expression[cursor];
    cursor += 1;
  }

  // 2) 直接写字段名 / 字段展示名：长名优先，且两侧不能紧贴标识符字符
  const aliases = [...buildAliasMap(fields).entries()]
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0].length > 0)
    .sort((left, right) => right[0].length - left[0].length);

  let output = '';
  cursor = 0;
  while (cursor < staged.length) {
    if (staged[cursor] === TOKEN_OPEN) {
      const end = staged.indexOf(TOKEN_CLOSE, cursor);
      if (end >= 0) {
        output += staged.slice(cursor, end + 1);
        cursor = end + 1;
        continue;
      }
    }
    let hit: [string, string] | null = null;
    for (const entry of aliases) {
      const alias = entry[0];
      if (!staged.startsWith(alias, cursor)) continue;
      const before = cursor > 0 ? staged[cursor - 1] : '';
      const after = cursor + alias.length < staged.length ? staged[cursor + alias.length] : '';
      if (before && isIdentifierChar(before)) continue;
      if (after && isIdentifierChar(after)) continue;
      hit = entry;
      break;
    }
    if (hit) {
      const field = fields.find((item) => item.name === hit![1])!;
      output += tokenOf(field);
      cursor += hit[0].length;
      continue;
    }
    output += staged[cursor];
    cursor += 1;
  }

  return { expression: output, fieldTokens };
}

function tokenize(expression: string, fieldTokens: MeasureFormulaField[]): Token[] {
  const tokens: Token[] = [];
  let cursor = 0;
  while (cursor < expression.length) {
    const ch = expression[cursor];
    if (/\s/.test(ch)) {
      cursor += 1;
      continue;
    }
    if (ch === TOKEN_OPEN) {
      const end = expression.indexOf(TOKEN_CLOSE, cursor);
      if (end < 0) throw new Error('字段引用格式不正确');
      const index = Number(expression.slice(cursor + 1, end));
      const field = fieldTokens[index];
      if (!field) throw new Error('字段引用格式不正确');
      tokens.push({ type: 'field', field });
      cursor = end + 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && expression[cursor + 1] >= '0' && expression[cursor + 1] <= '9')) {
      let end = cursor;
      let dots = 0;
      while (end < expression.length && ((expression[end] >= '0' && expression[end] <= '9') || expression[end] === '.')) {
        if (expression[end] === '.') dots += 1;
        end += 1;
      }
      const raw = expression.slice(cursor, end);
      const value = Number(raw);
      if (dots > 1 || raw === '.' || !Number.isFinite(value)) {
        throw new Error(`数字格式不正确「${raw}」`);
      }
      tokens.push({ type: 'num', value });
      cursor = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = cursor + 1;
      while (end < expression.length && /[A-Za-z0-9_]/.test(expression[end])) end += 1;
      tokens.push({ type: 'ident', value: expression.slice(cursor, end) });
      cursor = end;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      cursor += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      cursor += 1;
      continue;
    }
    if ('+-*/%'.includes(ch)) {
      tokens.push({ type: 'op', value: ch as '+' | '-' | '*' | '/' | '%' });
      cursor += 1;
      continue;
    }
    // 未知内容：把连续的未知字符一起报出来，方便用户定位写错的字段名
    let end = cursor + 1;
    while (end < expression.length) {
      const nextChar = expression[end];
      if (/\s/.test(nextChar) || '+-*/%()'.includes(nextChar) || nextChar === TOKEN_OPEN) break;
      end += 1;
    }
    throw new Error(`无法识别的字段或符号「${expression.slice(cursor, end)}」`);
  }
  tokens.push({ type: 'eof' });
  return tokens;
}

export function compileMeasureFormula(source: string, fields: MeasureFormulaField[]): CompiledMeasureFormula {
  const normalized = normalizeMeasureFormula(source);
  if (!normalized) throw new Error('公式不能为空');
  if (normalized.length > MAX_FORMULA_LENGTH) throw new Error(`公式不能超过 ${MAX_FORMULA_LENGTH} 个字符`);
  if (!Array.isArray(fields) || fields.length === 0) throw new Error('数据集中没有可用字段');

  const { expression, fieldTokens } = replaceFieldReferences(normalized, fields);
  const tokens = tokenize(expression, fieldTokens);

  const refs: MeasureFormulaRef[] = [];
  const referenced: string[] = [];
  const addRef = (field: MeasureFormulaField, agg: MeasureFormulaAgg): number => {
    const existing = refs.findIndex((ref) => ref.field === field.name && ref.agg === agg);
    if (existing >= 0) return existing;
    refs.push({ field: field.name, agg });
    const label = field.displayName || field.name;
    if (!referenced.includes(label)) referenced.push(label);
    return refs.length - 1;
  };

  let cursor = 0;
  const peek = () => tokens[cursor];
  const next = () => tokens[cursor++];

  function parseExpression(): MeasureFormulaNode {
    let left = parseTerm();
    for (;;) {
      const token = peek();
      if (token.type === 'op' && (token.value === '+' || token.value === '-')) {
        next();
        left = { type: 'binary', op: token.value, left, right: parseTerm() };
      } else break;
    }
    return left;
  }

  function parseTerm(): MeasureFormulaNode {
    let left = parseUnary();
    for (;;) {
      const token = peek();
      if (token.type === 'op' && (token.value === '*' || token.value === '/' || token.value === '%')) {
        next();
        left = { type: 'binary', op: token.value, left, right: parseUnary() };
      } else break;
    }
    return left;
  }

  function parseUnary(): MeasureFormulaNode {
    const token = peek();
    if (token.type === 'op' && (token.value === '+' || token.value === '-')) {
      next();
      return { type: 'unary', op: token.value, arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): MeasureFormulaNode {
    const token = next();
    if (token.type === 'num') return { type: 'num', value: token.value };
    if (token.type === 'field') {
      if (token.field.dataType !== 'number') {
        const label = token.field.displayName || token.field.name;
        throw new Error(`字段「${label}」不是数值字段，请改用 COUNT(${label}) 等计数聚合`);
      }
      return { type: 'ref', index: addRef(token.field, 'sum') };
    }
    if (token.type === 'lparen') {
      const inner = parseExpression();
      const close = next();
      if (close.type !== 'rparen') throw new Error('括号未闭合');
      return inner;
    }
    if (token.type === 'ident') {
      const upper = token.value.toUpperCase();
      const spec = AGG_FUNCTIONS[upper];
      if (!spec) {
        if (peek().type === 'lparen') throw new Error(`不支持的聚合函数「${token.value}」，可用：SUM、AVG、COUNT、COUNT_DISTINCT、MAX、MIN`);
        throw new Error(`无法识别的字段或符号「${token.value}」`);
      }
      const open = next();
      if (open.type !== 'lparen') throw new Error(`聚合函数 ${upper} 后需要括号，例如 ${upper}(销售额)`);
      const arg = next();
      if (arg.type !== 'field') {
        throw new Error(`聚合函数 ${upper} 的参数必须是单个字段，例如 ${upper}(销售额)`);
      }
      const close = next();
      if (close.type !== 'rparen') {
        throw new Error(`聚合函数 ${upper} 只支持单个字段参数，例如 ${upper}(销售额)`);
      }
      if (spec.numericOnly && arg.field.dataType !== 'number') {
        throw new Error(`字段「${arg.field.displayName || arg.field.name}」不是数值字段，不能使用 ${upper}`);
      }
      return { type: 'ref', index: addRef(arg.field, spec.agg) };
    }
    if (token.type === 'eof') throw new Error('公式不完整');
    if (token.type === 'rparen') throw new Error('公式语法有误：多余的右括号');
    if (token.type === 'op') throw new Error(`公式语法有误：运算符「${token.value}」位置不正确`);
    throw new Error('公式语法有误');
  }

  const ast = parseExpression();
  if (peek().type !== 'eof') throw new Error('公式语法有误，请检查运算符与括号');
  return { ast, refs, referenced, normalized };
}

/** 按引用顺序传入各「字段 + 聚合」的聚合值，求公式结果；空值或除以 0 返回 null */
export function evaluateMeasureFormula(
  compiled: CompiledMeasureFormula,
  values: Array<number | null | undefined>,
): number | null {
  const evalNode = (node: MeasureFormulaNode): number | null => {
    switch (node.type) {
      case 'num':
        return node.value;
      case 'ref': {
        const raw = values[node.index];
        if (raw === null || raw === undefined) return null;
        return Number.isFinite(raw) ? raw : null;
      }
      case 'unary': {
        const inner = evalNode(node.arg);
        if (inner === null) return null;
        return node.op === '-' ? -inner : inner;
      }
      case 'binary': {
        const left = evalNode(node.left);
        const right = evalNode(node.right);
        if (left === null || right === null) return null;
        switch (node.op) {
          case '+':
            return left + right;
          case '-':
            return left - right;
          case '*':
            return left * right;
          case '/':
            return right === 0 ? null : left / right;
          case '%':
            return right === 0 ? null : left % right;
          default:
            return null;
        }
      }
      default:
        return null;
    }
  };
  const result = evalNode(compiled.ast);
  if (result === null || !Number.isFinite(result)) return null;
  return Math.abs(result) < 1e-12 ? 0 : result;
}
