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
