import { recordsApi } from '../api';
import type { FieldDef } from '../api';

export interface LinkOption {
  label: string;
  value: string;
}

/**
 * 收集实体里所有「关联（link）」字段指向的目标实体，并一次性拉取它们的可选项。
 * 关联字段在库里只存目标记录 id，详情/列表渲染时必须靠这份映射换成名称，
 * 否则会直接显示一串 cuid（看起来就是乱码）。
 *
 * extraIds 用于补拉超出首屏数量的记录，避免目标记录不在前 N 条时又退化成 id。
 */
export async function loadLinkOptions(
  fields: FieldDef[],
  extraIds?: Record<string, string[]>,
): Promise<Record<string, LinkOption[]>> {
  const entityNames = new Set<string>();
  fields.forEach((field) => {
    const name = field.type === 'link' ? field.options?.linkEntity : undefined;
    if (name) entityNames.add(name);
  });
  if (entityNames.size === 0) return {};

  const entries = await Promise.all(
    Array.from(entityNames).map(async (entityName) => {
      const options: LinkOption[] = [];
      const seen = new Set<string>();
      try {
        const result = await recordsApi.list(entityName, { page: 1, pageSize: 200 });
        result.items.forEach((record) => {
          const value = String(record.id);
          seen.add(value);
          options.push({ value, label: record.name || '(未命名)' });
        });
      } catch {
        /* 目标实体无权限或不存在时降级为显示原始值 */
      }
      const missing = Array.from(new Set(extraIds?.[entityName] ?? [])).filter(
        (id) => id && !seen.has(id),
      );
      await Promise.all(
        missing.map(async (id) => {
          try {
            const record = await recordsApi.get(entityName, id);
            options.unshift({ value: String(record.id), label: record.name || '(未命名)' });
          } catch {
            /* 目标记录已被删除时保留原始值 */
          }
        }),
      );
      return [entityName, options] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * 把「关联（link）」字段里存的目标记录 id 换成记录名称，用于复制文本、导出等纯文本场景。
 * 不做这一步，复制出来的就是 cuid（看起来就是乱码）。
 */
export function formatLinkValue(
  field: FieldDef,
  value: unknown,
  optionsByEntity: Record<string, LinkOption[]>,
): string {
  const entityName = field.type === 'link' ? field.options?.linkEntity : undefined;
  const raw = Array.isArray(value) ? value : [value];
  const ids = raw.map((item) => String(item)).filter(Boolean);
  if (!entityName) return ids.join(', ');
  const options = optionsByEntity[entityName] ?? [];
  return ids
    .map((id) => options.find((option) => option.value === id)?.label ?? id)
    .join('、');
}

/** 从一批记录里收集某实体关联字段引用的目标记录 id，供 loadLinkOptions 补拉 */
export function collectLinkIds(
  fields: FieldDef[],
  rows: Array<{ data?: Record<string, unknown> }>,
): Record<string, string[]> {
  const ids: Record<string, string[]> = {};
  fields.forEach((field) => {
    const entityName = field.type === 'link' ? field.options?.linkEntity : undefined;
    if (!entityName) return;
    ids[entityName] = ids[entityName] ?? [];
    rows.forEach((row) => {
      const value = row.data?.[field.name];
      if (Array.isArray(value)) {
        value.forEach((item) => {
          if (typeof item === 'string' && item) ids[entityName].push(item);
        });
      } else if (typeof value === 'string' && value) {
        ids[entityName].push(value);
      }
    });
  });
  return ids;
}
