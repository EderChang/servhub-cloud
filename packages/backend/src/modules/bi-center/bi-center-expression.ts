/**
 * 计算字段表达式：安全的行级表达式解析与求值（不使用 eval / new Function）。
 *
 * 支持语法：
 *  - 四则运算 + - * / % 与括号（除数为 0 返回 null）
 *  - 比较 = == != <> > >= < <=  与逻辑 && || AND OR
 *  - 字段引用：[字段展示名] 或直接写字段名 / 计算字段名
 *  - 函数：IF / IFNULL / COALESCE / NULLIF / ROUND / ABS / CEIL / FLOOR / SQRT / POWER / MOD
 *          CONCAT / LOWER / UPPER / LENGTH / TRIM / LEFT / RIGHT
 *          YEAR / MONTH / DAY / DATEDIFF
 */

type TokenType = 'num' | 'str' | 'ident' | 'field' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

export type ExprNode =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'bool'; value: boolean }
  | { type: 'null' }
  | { type: 'field'; name: string }
  | { type: 'unary'; op: string; arg: ExprNode }
  | { type: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { type: 'logical'; op: 'and' | 'or'; left: ExprNode; right: ExprNode }
  | { type: 'call'; fn: string; args: ExprNode[] };

export interface CompiledExpression {
  ast: ExprNode;
  referenced: string[];
}

export interface ExpressionField {
  name: string;
  displayName: string;
}

const FUNCTIONS: Record<string, { min: number; max: number }> = {
  IF: { min: 3, max: 3 },
  IFNULL: { min: 2, max: 2 },
  COALESCE: { min: 1, max: 32 },
  NULLIF: { min: 2, max: 2 },
  ISNULL: { min: 1, max: 1 },
  ROUND: { min: 1, max: 2 },
  ABS: { min: 1, max: 1 },
  CEIL: { min: 1, max: 1 },
  CEILING: { min: 1, max: 1 },
  FLOOR: { min: 1, max: 1 },
  SQRT: { min: 1, max: 1 },
  POWER: { min: 2, max: 2 },
  MOD: { min: 2, max: 2 },
  CONCAT: { min: 1, max: 32 },
  LOWER: { min: 1, max: 1 },
  UPPER: { min: 1, max: 1 },
  LENGTH: { min: 1, max: 1 },
  TRIM: { min: 1, max: 1 },
  LEFT: { min: 2, max: 2 },
  RIGHT: { min: 2, max: 2 },
  YEAR: { min: 1, max: 1 },
  MONTH: { min: 1, max: 1 },
  DAY: { min: 1, max: 1 },
  DATEDIFF: { min: 2, max: 2 },
};

function isDigit(ch: string) {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch: string) {
  return /[A-Za-z_$\u4e00-\u9fff]/.test(ch);
}

function isIdentPart(ch: string) {
  return /[A-Za-z0-9_$\u4e00-\u9fff]/.test(ch);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (isDigit(ch)) {
      const start = i;
      while (i < len && (isDigit(source[i]) || source[i] === '.')) i += 1;
      const raw = source.slice(start, i);
      if (Number.isNaN(Number(raw)) || raw.split('.').length > 2) {
        throw new Error(`数字格式不正确（第 ${start + 1} 个字符处）`);
      }
      tokens.push({ type: 'num', value: raw, pos: start });
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      let text = '';
      let closed = false;
      while (i < len) {
        const cur = source[i];
        if (cur === '\\' && i + 1 < len) {
          text += source[i + 1];
          i += 2;
          continue;
        }
        if (cur === quote) {
          closed = true;
          i += 1;
          break;
        }
        text += cur;
        i += 1;
      }
      if (!closed) throw new Error(`字符串缺少结束引号（第 ${start + 1} 个字符处）`);
      tokens.push({ type: 'str', value: text, pos: start });
      continue;
    }
    if (ch === '[') {
      const start = i;
      const end = source.indexOf(']', i + 1);
      if (end < 0) throw new Error(`字段引用缺少「]」（第 ${start + 1} 个字符处）`);
      const name = source.slice(i + 1, end).trim();
      if (!name) throw new Error(`字段引用不能为空（第 ${start + 1} 个字符处）`);
      tokens.push({ type: 'field', value: name, pos: start });
      i = end + 1;
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(source[i])) i += 1;
      tokens.push({ type: 'ident', value: source.slice(start, i), pos: start });
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ch, pos: i });
      i += 1;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (['>=', '<=', '!=', '<>', '==', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/%=<>!'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i += 1;
      continue;
    }
    throw new Error(`不支持的字符「${ch}」（第 ${i + 1} 个字符处）`);
  }
  tokens.push({ type: 'eof', value: '', pos: len });
  return tokens;
}

function buildFieldResolver(fields: ExpressionField[]) {
  const byName = new Map<string, string>();
  const byDisplay = new Map<string, string>();
  for (const field of fields) {
    byName.set(field.name, field.name);
    byName.set(field.name.toLowerCase(), field.name);
    if (field.displayName) {
      if (!byDisplay.has(field.displayName)) byDisplay.set(field.displayName, field.name);
      byDisplay.set(field.displayName.toLowerCase(), field.name);
    }
  }
  return (raw: string): string => {
    const found = byName.get(raw) ?? byName.get(raw.toLowerCase())
      ?? byDisplay.get(raw) ?? byDisplay.get(raw.toLowerCase());
    if (!found) throw new Error(`字段不存在：「${raw}」`);
    return found;
  };
}

export function compileExpression(source: string, fields: ExpressionField[]): CompiledExpression {
  const text = String(source ?? '').trim();
  if (!text) throw new Error('表达式不能为空');
  if (text.length > 1000) throw new Error('表达式不能超过 1000 个字符');
  const tokens = tokenize(text);
  const resolveField = buildFieldResolver(fields);
  const referenced = new Set<string>();
  let cursor = 0;

  const peek = () => tokens[cursor];
  const next = () => tokens[cursor++];
  const isKeyword = (token: Token, word: string) =>
    token.type === 'ident' && token.value.toLowerCase() === word;

  function parseLogicalOr(): ExprNode {
    let left = parseLogicalAnd();
    for (;;) {
      const token = peek();
      if ((token.type === 'op' && token.value === '||') || isKeyword(token, 'or')) {
        next();
        left = { type: 'logical', op: 'or', left, right: parseLogicalAnd() };
      } else break;
    }
    return left;
  }

  function parseLogicalAnd(): ExprNode {
    let left = parseComparison();
    for (;;) {
      const token = peek();
      if ((token.type === 'op' && token.value === '&&') || isKeyword(token, 'and')) {
        next();
        left = { type: 'logical', op: 'and', left, right: parseComparison() };
      } else break;
    }
    return left;
  }

  function parseComparison(): ExprNode {
    let left = parseAdditive();
    const token = peek();
    if (token.type === 'op' && ['=', '==', '!=', '<>', '>', '>=', '<', '<='].includes(token.value)) {
      next();
      const op = token.value === '==' ? '=' : token.value === '<>' ? '!=' : token.value;
      left = { type: 'binary', op, left, right: parseAdditive() };
    }
    return left;
  }

  function parseAdditive(): ExprNode {
    let left = parseMultiplicative();
    for (;;) {
      const token = peek();
      if (token.type === 'op' && (token.value === '+' || token.value === '-')) {
        next();
        left = { type: 'binary', op: token.value, left, right: parseMultiplicative() };
      } else break;
    }
    return left;
  }

  function parseMultiplicative(): ExprNode {
    let left = parseUnary();
    for (;;) {
      const token = peek();
      if (token.type === 'op' && ['*', '/', '%'].includes(token.value)) {
        next();
        left = { type: 'binary', op: token.value, left, right: parseUnary() };
      } else break;
    }
    return left;
  }

  function parseUnary(): ExprNode {
    const token = peek();
    if (token.type === 'op' && (token.value === '-' || token.value === '!' || token.value === '+')) {
      next();
      return { type: 'unary', op: token.value, arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): ExprNode {
    const token = next();
    if (token.type === 'num') return { type: 'num', value: Number(token.value) };
    if (token.type === 'str') return { type: 'str', value: token.value };
    if (token.type === 'field') {
      const name = resolveField(token.value);
      referenced.add(name);
      return { type: 'field', name };
    }
    if (token.type === 'lparen') {
      const inner = parseLogicalOr();
      const close = next();
      if (close.type !== 'rparen') throw new Error(`括号未闭合（第 ${close.pos + 1} 个字符处）`);
      return inner;
    }
    if (token.type === 'ident') {
      const upper = token.value.toUpperCase();
      if (upper === 'TRUE') return { type: 'bool', value: true };
      if (upper === 'FALSE') return { type: 'bool', value: false };
      if (upper === 'NULL') return { type: 'null' };
      if (peek().type === 'lparen') {
        const spec = FUNCTIONS[upper];
        if (!spec) throw new Error(`不支持的函数「${token.value}」`);
        next(); // consume '('
        const args: ExprNode[] = [];
        if (peek().type !== 'rparen') {
          args.push(parseLogicalOr());
          while (peek().type === 'comma') {
            next();
            args.push(parseLogicalOr());
          }
        }
        const close = next();
        if (close.type !== 'rparen') throw new Error(`函数 ${upper} 缺少右括号`);
        if (args.length < spec.min || args.length > spec.max) {
          const expected = spec.min === spec.max ? `${spec.min}` : `${spec.min}-${spec.max}`;
          throw new Error(`函数 ${upper} 需要 ${expected} 个参数，实际 ${args.length} 个`);
        }
        return { type: 'call', fn: upper, args };
      }
      const name = resolveField(token.value);
      referenced.add(name);
      return { type: 'field', name };
    }
    if (token.type === 'eof') throw new Error('表达式不完整');
    throw new Error(`无法解析的符号「${token.value}」（第 ${token.pos + 1} 个字符处）`);
  }

  const ast = parseLogicalOr();
  if (peek().type !== 'eof') {
    const token = peek();
    throw new Error(`多余的内容「${token.value}」（第 ${token.pos + 1} 个字符处）`);
  }
  return { ast, referenced: [...referenced] };
}

function isNil(value: unknown): value is null | undefined {
  return value === null || value === undefined || value === '';
}

function toNumber(value: unknown): number | null {
  if (isNil(value)) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toDate(value: unknown): Date | null {
  if (isNil(value)) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const normalized = /^\d{4}-\d{1,2}-\d{1,2}$/.test(raw)
    ? `${raw}T00:00:00`
    : raw.replace(' ', 'T');
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

function compareValues(a: unknown, b: unknown): number | null {
  if (isNil(a) || isNil(b)) return null;
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na === nb ? 0 : na > nb ? 1 : -1;
  return String(a).localeCompare(String(b), 'zh-CN', { numeric: true });
}

function truthy(value: unknown): boolean {
  if (isNil(value)) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return true;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** Math.max(0, Math.min(10, digits));
  return Math.round(value * factor) / factor;
}

export function evaluateExpression(node: ExprNode, row: Record<string, any>): any {
  switch (node.type) {
    case 'num':
      return node.value;
    case 'str':
      return node.value;
    case 'bool':
      return node.value;
    case 'null':
      return null;
    case 'field':
      return row[node.name] ?? null;
    case 'unary': {
      if (node.op === '!') return !truthy(evaluateExpression(node.arg, row));
      const num = toNumber(evaluateExpression(node.arg, row));
      if (num === null) return null;
      return node.op === '-' ? -num : num;
    }
    case 'logical': {
      const left = truthy(evaluateExpression(node.left, row));
      if (node.op === 'and') {
        return left ? truthy(evaluateExpression(node.right, row)) : false;
      }
      return left ? true : truthy(evaluateExpression(node.right, row));
    }
    case 'binary': {
      const leftRaw = evaluateExpression(node.left, row);
      const rightRaw = evaluateExpression(node.right, row);
      if (['=', '!=', '>', '>=', '<', '<='].includes(node.op)) {
        const cmp = compareValues(leftRaw, rightRaw);
        if (cmp === null) return false;
        switch (node.op) {
          case '=':
            return cmp === 0;
          case '!=':
            return cmp !== 0;
          case '>':
            return cmp > 0;
          case '>=':
            return cmp >= 0;
          case '<':
            return cmp < 0;
          default:
            return cmp <= 0;
        }
      }
      const left = toNumber(leftRaw);
      const right = toNumber(rightRaw);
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
    case 'call': {
      const args = node.args.map((arg) => evaluateExpression(arg, row));
      switch (node.fn) {
        case 'IF':
          return truthy(args[0]) ? args[1] : args[2];
        case 'IFNULL':
          return isNil(args[0]) ? args[1] : args[0];
        case 'COALESCE':
          return args.find((item) => !isNil(item)) ?? null;
        case 'NULLIF':
          return compareValues(args[0], args[1]) === 0 ? null : args[0];
        case 'ISNULL':
          return isNil(args[0]);
        case 'ROUND': {
          const num = toNumber(args[0]);
          if (num === null) return null;
          return roundTo(num, toNumber(args[1]) ?? 0);
        }
        case 'ABS': {
          const num = toNumber(args[0]);
          return num === null ? null : Math.abs(num);
        }
        case 'CEIL':
        case 'CEILING': {
          const num = toNumber(args[0]);
          return num === null ? null : Math.ceil(num);
        }
        case 'FLOOR': {
          const num = toNumber(args[0]);
          return num === null ? null : Math.floor(num);
        }
        case 'SQRT': {
          const num = toNumber(args[0]);
          return num === null || num < 0 ? null : Math.sqrt(num);
        }
        case 'POWER': {
          const a = toNumber(args[0]);
          const b = toNumber(args[1]);
          return a === null || b === null ? null : a ** b;
        }
        case 'MOD': {
          const a = toNumber(args[0]);
          const b = toNumber(args[1]);
          return a === null || b === null || b === 0 ? null : a % b;
        }
        case 'CONCAT':
          return args.filter((item) => !isNil(item)).map((item) => String(item)).join('');
        case 'LOWER':
          return isNil(args[0]) ? null : String(args[0]).toLowerCase();
        case 'UPPER':
          return isNil(args[0]) ? null : String(args[0]).toUpperCase();
        case 'LENGTH':
          return isNil(args[0]) ? null : String(args[0]).length;
        case 'TRIM':
          return isNil(args[0]) ? null : String(args[0]).trim();
        case 'LEFT': {
          const n = toNumber(args[1]);
          return isNil(args[0]) || n === null ? null : String(args[0]).slice(0, Math.max(0, n));
        }
        case 'RIGHT': {
          const n = toNumber(args[1]);
          if (isNil(args[0]) || n === null) return null;
          const text = String(args[0]);
          return n <= 0 ? '' : text.slice(Math.max(0, text.length - n));
        }
        case 'YEAR': {
          const d = toDate(args[0]);
          return d ? d.getFullYear() : null;
        }
        case 'MONTH': {
          const d = toDate(args[0]);
          return d ? d.getMonth() + 1 : null;
        }
        case 'DAY': {
          const d = toDate(args[0]);
          return d ? d.getDate() : null;
        }
        case 'DATEDIFF': {
          const a = toDate(args[0]);
          const b = toDate(args[1]);
          if (!a || !b) return null;
          return Math.floor((a.getTime() - b.getTime()) / 86400000);
        }
        default:
          return null;
      }
    }
    default:
      return null;
  }
}

export function validateExpression(source: string, fields: ExpressionField[]) {
  try {
    const compiled = compileExpression(source, fields);
    return { valid: true, referenced: compiled.referenced, error: undefined as string | undefined };
  } catch (err) {
    return { valid: false, referenced: [] as string[], error: (err as Error).message };
  }
}
