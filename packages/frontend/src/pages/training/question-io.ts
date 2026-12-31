// 题库导入 / 导出：JSON 与 CSV 互转。CSV 带 BOM，方便 Excel 直接打开中文不乱码。
import type { QuestionTransferItem } from '../../api/training';

const CSV_HEADERS = ['type', 'stem', 'options', 'answer', 'explanation', 'difficulty', 'skillTag', 'status', 'sourceDocTitle'] as const;

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 标准 CSV 解析（支持引号包裹、双写引号转义、字段内换行） */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let skipNext = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    if (skipNext) { skipNext = false; continue; }
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; skipNext = true; }
        else quoted = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') skipNext = true;
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function toTransferItem(raw: Record<string, unknown>): QuestionTransferItem {
  let options: Array<{ key: string; text: string }> = [];
  const rawOptions = raw.options;
  try {
    const parsed = typeof rawOptions === 'string' ? JSON.parse(rawOptions) : rawOptions;
    if (Array.isArray(parsed)) {
      options = parsed.map((o, i) => {
        const obj = (o && typeof o === 'object' ? o : { text: String(o) }) as Record<string, unknown>;
        return { key: String(obj.key ?? 'ABCD'[i] ?? i + 1), text: String(obj.text ?? '') };
      }).filter((o) => o.text);
    }
  } catch { /* 非法 options 交给后端校验并报错 */ }
  return {
    type: String(raw.type ?? '').trim(),
    stem: String(raw.stem ?? '').trim(),
    options,
    answer: String(raw.answer ?? '').trim(),
    explanation: String(raw.explanation ?? '').trim(),
    difficulty: Number(raw.difficulty) || 1,
    skillTag: String(raw.skillTag ?? '').trim() || '通用',
    status: String(raw.status ?? 'draft').trim() || 'draft',
    sourceType: String(raw.sourceType ?? 'import').trim() || 'import',
    sourceDocTitle: raw.sourceDocTitle ? String(raw.sourceDocTitle) : null,
  };
}

function toCsv(items: QuestionTransferItem[]): string {
  const lines = [CSV_HEADERS.join(',')];
  for (const q of items) {
    lines.push([
      q.type,
      q.stem,
      JSON.stringify(q.options ?? []),
      q.answer,
      q.explanation ?? '',
      q.difficulty ?? 1,
      q.skillTag ?? '',
      q.status ?? 'draft',
      q.sourceDocTitle ?? '',
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadQuestions(items: QuestionTransferItem[], format: 'json' | 'csv') {
  const stamp = new Date().toISOString().slice(0, 10);
  const content = format === 'json'
    ? JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), count: items.length, items }, null, 2)
    : toCsv(items);
  const blob = new Blob([content], {
    type: format === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `题库导出_${stamp}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 解析用户上传 / 粘贴的内容；JSON 支持数组或 { items } 包，CSV 按表头映射 */
export function parseTransferText(text: string, filename = ''): QuestionTransferItem[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new Error('文件内容为空');
  const looksJson = trimmed.startsWith('[') || trimmed.startsWith('{') || /\.json$/i.test(filename);
  if (looksJson) {
    let parsed: unknown;
    try { parsed = JSON.parse(trimmed); } catch { throw new Error('JSON 格式错误，无法解析'); }
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' ? (parsed as { items?: unknown }).items : undefined);
    if (!Array.isArray(list)) throw new Error('JSON 需要是题目数组，或包含 items 数组的对象');
    return list.map((r) => toTransferItem((r ?? {}) as Record<string, unknown>));
  }
  const rows = parseCsv(trimmed);
  if (rows.length < 2) throw new Error('CSV 至少需要表头和一行数据');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  if (idx('type') < 0 || idx('stem') < 0 || idx('answer') < 0) {
    throw new Error('CSV 缺少必要列：type / stem / answer（可从系统导出一份作为模板）');
  }
  return rows.slice(1).map((cells) => {
    const raw: Record<string, unknown> = {};
    for (const h of CSV_HEADERS) {
      const p = idx(h);
      if (p >= 0) raw[h] = cells[p] ?? '';
    }
    return toTransferItem(raw);
  });
}
