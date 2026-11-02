/**
 * 飞书电子表格（sheet）/ 多维表格（bitable）→ HTML 表格。
 * 与 Nest 服务解耦，便于单测。
 */
import { escapeHtml } from './knowledge-docx';

export interface SheetMergeRange {
  start_row_index?: number;
  end_row_index?: number;
  start_column_index?: number;
  end_column_index?: number;
}

export interface SheetTableInput {
  /** sheet 名称 */
  caption?: string;
  /** 二维单元格值（原样取飞书返回） */
  rows: unknown[][];
  /** 合并区域，end 为不包含 */
  merges?: SheetMergeRange[];
  /** 前 N 行作为表头，默认 1 */
  headerRows?: number;
  /** 是否因超限截断 */
  truncated?: boolean;
}

export interface BitableTableInput {
  /** 数据表名称 */
  caption?: string;
  /** 字段顺序与类型（飞书字段 type 枚举） */
  fields: Array<{ name: string; type?: number }>;
  /** 记录，key 为字段名 */
  records: Array<Record<string, unknown>>;
  truncated?: boolean;
}

/** 飞书多维表格字段类型 → 渲染方式 */
const BITABLE_TEXT_TYPE = 1;
const BITABLE_NUMBER_TYPE = 2;
const BITABLE_SINGLE_SELECT_TYPE = 3;
const BITABLE_MULTI_SELECT_TYPE = 4;
const BITABLE_DATE_TYPE = 5;
const BITABLE_CHECKBOX_TYPE = 7;
const BITABLE_USER_TYPE = 11;
const BITABLE_PHONE_TYPE = 13;
const BITABLE_URL_TYPE = 15;
const BITABLE_ATTACHMENT_TYPE = 17;

/**
 * 把飞书返回的任意单元格值压平成可读文本。
 * 覆盖：字符串/数字/布尔、富文本段数组、选项对象、人员、链接、公式值等。
 */
export function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? '是' : '否';

  if (Array.isArray(value)) {
    const parts = value.map(formatCellValue).filter((part) => part !== '');
    // 富文本段（每段带 text）直接拼接，选项/人员等数组用顿号分隔
    const inlineRuns =
      value.length > 0 &&
      value.every(
        (item) =>
          item &&
          typeof item === 'object' &&
          !Array.isArray(item) &&
          typeof (item as Record<string, unknown>).text === 'string',
      );
    return parts.join(inlineRuns ? '' : '、');
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    // 富文本/公式包装：{ type, text } / { type, value }
    for (const key of ['text', 'name', 'en_name', 'link', 'url', 'id']) {
      const item = record[key];
      if (typeof item === 'string' && item.trim()) return item.trim();
    }
    if (record.value !== undefined) {
      // 日期等数值由调用方按字段类型处理，这里只做兜底
      if (typeof record.value === 'object') return formatCellValue(record.value);
      return formatCellValue(record.value);
    }
    return '';
  }

  return String(value);
}

/** 多维表格日期：毫秒/秒时间戳 → 东八区 YYYY-MM-DD[ HH:mm] */
export function formatDateValue(value: unknown): string {
  const raw =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>).value ?? value
      : value;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return formatCellValue(value);
  const ms = num < 1e12 ? num * 1000 : num;
  const shifted = new Date(ms + 8 * 3600 * 1000);
  if (Number.isNaN(shifted.getTime())) return formatCellValue(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
  const hasTime = shifted.getUTCHours() || shifted.getUTCMinutes() || shifted.getUTCSeconds();
  return hasTime ? `${date} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}` : date;
}

/** 按飞书字段类型格式化 */
export function formatFieldValue(value: unknown, type?: number): string {
  if (value === null || value === undefined) return '';
  switch (type) {
    case BITABLE_DATE_TYPE:
      return formatDateValue(value);
    case BITABLE_CHECKBOX_TYPE:
      return value === true || value === 1 || value === 'true' ? '是' : '否';
    case BITABLE_URL_TYPE:
      return formatCellValue(value);
    case BITABLE_ATTACHMENT_TYPE: {
      const list = Array.isArray(value) ? value : [value];
      return list
        .map((item) =>
          item && typeof item === 'object'
            ? String((item as Record<string, unknown>).name ?? '')
            : formatCellValue(item),
        )
        .filter(Boolean)
        .join('、');
    }
    case BITABLE_USER_TYPE:
    case BITABLE_SINGLE_SELECT_TYPE:
    case BITABLE_MULTI_SELECT_TYPE:
    case BITABLE_TEXT_TYPE:
    case BITABLE_NUMBER_TYPE:
    case BITABLE_PHONE_TYPE:
    default:
      return formatCellValue(value);
  }
}

function isBlankRow(row: string[]): boolean {
  return row.every((cell) => cell === '');
}

/** 转文本矩阵，并裁掉尾部全空行/列（飞书默认网格可能远大于真实数据） */
function normalizeMatrix(rows: unknown[][]): string[][] {
  const matrix = rows.map((row) => (Array.isArray(row) ? row.map(formatCellValue) : []));
  let width = matrix.reduce((max, row) => Math.max(max, row.length), 0);
  const padded = matrix.map((row) => {
    const next = row.slice(0, width);
    while (next.length < width) next.push('');
    return next;
  });
  while (padded.length && isBlankRow(padded[padded.length - 1])) padded.pop();
  while (width > 0 && padded.every((row) => row[width - 1] === '')) {
    width -= 1;
    padded.forEach((row) => row.pop());
  }
  return padded;
}

function renderCell(
  value: string,
  tag: 'td' | 'th',
  span: { rowSpan: number; colSpan: number },
): string {
  const attrs: string[] = [];
  if (span.colSpan > 1) attrs.push(` colspan="${span.colSpan}"`);
  if (span.rowSpan > 1) attrs.push(` rowspan="${span.rowSpan}"`);
  // 单元格就是一整条链接时输出可点击的超链接（电子表格里的文档地址很常见）
  const inner = /^https?:\/\/[^\s<>"']+$/i.test(value)
    ? `<a href="${escapeHtml(value)}" target="_blank" rel="noreferrer">${escapeHtml(value)}</a>`
    : escapeHtml(value);
  return `<${tag}${attrs.join('')}>${inner}</${tag}>`;
}

/**
 * 渲染二维表格。merges 的 end 索引为「不包含」，与飞书 sheets v3 一致。
 * 返回空字符串表示整张表没有内容（调用方决定是否提示）。
 */
export function renderGridTable(input: SheetTableInput): string {
  const matrix = normalizeMatrix(input.rows ?? []);
  if (!matrix.length) return '';

  const width = matrix[0].length;
  const headerRows = Math.min(Math.max(input.headerRows ?? 1, 0), matrix.length);
  const merges = (input.merges ?? []).filter((m) => {
    const sr = Number(m.start_row_index);
    const sc = Number(m.start_column_index);
    return Number.isInteger(sr) && Number.isInteger(sc);
  });

  // 合并区域：左上角记录跨度，其余位置标记跳过
  const anchors = new Map<string, { rowSpan: number; colSpan: number }>();
  const covered = new Set<string>();
  for (const merge of merges) {
    const sr = Number(merge.start_row_index);
    const sc = Number(merge.start_column_index);
    const er = Number(merge.end_row_index ?? sr + 1);
    const ec = Number(merge.end_column_index ?? sc + 1);
    const rowSpan = Math.max(1, er - sr);
    const colSpan = Math.max(1, ec - sc);
    anchors.set(`${sr}:${sc}`, { rowSpan: Math.min(rowSpan, matrix.length - sr), colSpan: Math.min(colSpan, width - sc) });
    for (let r = sr; r < sr + rowSpan; r += 1) {
      for (let c = sc; c < sc + colSpan; c += 1) {
        if (r === sr && c === sc) continue;
        covered.add(`${r}:${c}`);
      }
    }
  }

  const renderRows = (from: number, to: number, tag: 'td' | 'th'): string[] => {
    const out: string[] = [];
    for (let r = from; r < to; r += 1) {
      const cells: string[] = [];
      for (let c = 0; c < width; c += 1) {
        if (covered.has(`${r}:${c}`)) continue;
        const span = anchors.get(`${r}:${c}`) ?? { rowSpan: 1, colSpan: 1 };
        cells.push(renderCell(matrix[r]?.[c] ?? '', tag, span));
      }
      if (cells.length) out.push(`<tr>${cells.join('')}</tr>`);
    }
    return out;
  };

  const thead = headerRows ? `<thead>${renderRows(0, headerRows, 'th').join('')}</thead>` : '';
  const tbody = `<tbody>${renderRows(headerRows, matrix.length, 'td').join('')}</tbody>`;
  const caption = input.caption
    ? `<p class="kb-table-caption">${escapeHtml(input.caption)}</p>`
    : '';
  const note = input.truncated
    ? '<p class="kb-table-note">表格较大，平台内仅同步了前面的数据，完整内容请在飞书中查看。</p>'
    : '';
  return `${caption}<div class="kb-table-wrap"><table class="kb-table">${thead}${tbody}</table></div>${note}`;
}

/** 渲染多维表格的一张数据表 */
export function renderBitableTable(input: BitableTableInput): string {
  const records = input.records ?? [];
  const fields = [...(input.fields ?? [])];
  const known = new Set(fields.map((field) => field.name));
  const extra: string[] = [];
  for (const record of records) {
    for (const key of Object.keys(record ?? {})) {
      if (!known.has(key) && !extra.includes(key)) extra.push(key);
    }
  }
  const columns = [...fields.map((field) => field.name), ...extra];
  if (!columns.length) return '';

  const typeOf = new Map(fields.map((field) => [field.name, field.type]));
  const rows: unknown[][] = [columns, ...records.map((record) => columns.map((name) => formatFieldValue(record?.[name], typeOf.get(name))))];
  return renderGridTable({
    caption: input.caption,
    rows,
    headerRows: 1,
    truncated: input.truncated,
  });
}
