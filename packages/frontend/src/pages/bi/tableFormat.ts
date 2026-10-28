import dayjs from 'dayjs';

/**
 * BI 明细表格单元格格式化：经典看板与新版看板共用，保证同一份数据在两版里的显示口径一致。
 */
export function formatTableValue(value: unknown): string | number {
  if (value == null || value === '') return '-';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '-';
    return Number.isInteger(value) ? value : Number(value.toFixed(4));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const isPercent = trimmed.endsWith('%');
    const normalized = trimmed.replace(/[,，\s]/g, '').replace(/%$/, '');
    if (/[.eE]/.test(normalized) && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(normalized)) {
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) {
        const rounded = Number(parsed.toFixed(4));
        return isPercent ? `${rounded}%` : rounded;
      }
      return '-';
    }
    return value;
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value instanceof Date) return dayjs(value).format('YYYY-MM-DD HH:mm:ss');

  if (typeof value === 'object') {
    const cellObject = value as Record<string, unknown>;
    if ('result' in cellObject) return formatTableValue(cellObject.result);
    if (Array.isArray(cellObject.richText)) {
      return cellObject.richText
        .map((part) => (
          part && typeof part === 'object' && 'text' in part
            ? String((part as Record<string, unknown>).text ?? '')
            : String(part ?? '')
        ))
        .join('');
    }
    if (typeof cellObject.text === 'string') return cellObject.text;
    try {
      return JSON.stringify(cellObject);
    } catch {
      return String(cellObject);
    }
  }

  return String(value);
}

export function isNumericTableValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'string') return false;
  const cleaned = value.replace(/[,，\s]/g, '').replace(/%$/, '');
  return cleaned !== '' && Number.isFinite(Number(cleaned));
}

/** 把后端 detail records 拍平：把 record.data 里的字段展开到顶层，去掉 __bi_ 前缀的内部字段。
 * 画布视图的 DataTable widget 和分析视图的明细数据共用，保证两边列结构一致。 */
export function flattenDetailRecord(record: any): Record<string, unknown> {
  const data = record?.data ?? {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('__bi_')) continue;
    if (key === 'data') continue;
    result[key] = value;
  }
  if (record?.recordDate) result['日期'] = record.recordDate;
  if (record?.subjectName) result['主体名称'] = record.subjectName;
  if (record?.subjectKey) result['主体ID'] = record.subjectKey;
  if (record?.groupKey) result['分组'] = record.groupKey;
  if (record?.id) result['原始ID'] = record.id;
  return result;
}
