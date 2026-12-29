import type { FieldDef, SidebarConfig, SidebarGroupConfig } from '@shared/types';

/** 侧边栏中的特殊字段：渲染该记录的活动记录时间线 */
export const SIDEBAR_ACTIVITY_FIELD = '__activity_log';

/** 侧边栏支持的系统字段 */
export const SIDEBAR_SYSTEM_FIELDS: Array<{ value: string; label: string }> = [
  { value: 'assignedTeam', label: '负责团队' },
  { value: 'assignedTo', label: '指派人员' },
  { value: 'createdBy', label: '创建人' },
  { value: 'createdAt', label: '创建时间' },
  { value: 'updatedAt', label: '更新时间' },
];

const SIDEBAR_SYSTEM_FIELD_LABELS: Record<string, string> = Object.fromEntries(
  SIDEBAR_SYSTEM_FIELDS.map((item) => [item.value, item.label]),
);

/** 未配置侧边栏分组时的默认分组（与旧版详情页右侧展示保持一致） */
export function getDefaultSidebarGroups(): SidebarGroupConfig[] {
  return [
    {
      label: '分配信息',
      fields: ['assignedTeam', 'assignedTo', 'createdBy', 'createdAt', 'updatedAt'],
    },
    {
      label: '活动记录',
      fields: [SIDEBAR_ACTIVITY_FIELD],
    },
  ];
}

export interface ResolvedSidebarConfig {
  enabled: boolean;
  width: number;
  groups: SidebarGroupConfig[];
}

export const SIDEBAR_WIDTH_OPTIONS = [
  { value: 6, label: '窄（6/24）' },
  { value: 8, label: '标准（8/24）' },
  { value: 10, label: '宽（10/24）' },
];

function normalizeWidth(value: unknown): number {
  const num = Number(value);
  return [6, 8, 10].includes(num) ? num : 8;
}

function normalizeGroups(input: unknown): SidebarGroupConfig[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((group) => {
      const raw = group as Partial<SidebarGroupConfig> | null;
      const label = typeof raw?.label === 'string' ? raw.label : '';
      const fields = Array.isArray(raw?.fields)
        ? raw!.fields.filter((field): field is string => typeof field === 'string' && field.length > 0)
        : [];
      return { label, fields };
    })
    .filter((group) => group.label || group.fields.length > 0);
}

/**
 * 解析布局上的侧边栏配置，兼容旧版仅配置 enabled / width / showSystemFields 的数据。
 * - 新配置（groups）：按分组原样渲染；
 * - 旧配置：按 showSystemFields 还原「分配信息 + 活动记录」两张卡片。
 */
export function resolveSidebarConfig(sidebar?: SidebarConfig | null): ResolvedSidebarConfig {
  const raw = (sidebar ?? {}) as SidebarConfig;
  const enabled = raw.enabled ?? true;
  const width = normalizeWidth(raw.width);

  if (Array.isArray(raw.groups)) {
    const groups = normalizeGroups(raw.groups);
    return { enabled, width, groups };
  }

  const defaultGroups = getDefaultSidebarGroups();
  if (raw.showSystemFields === false) {
    return {
      enabled,
      width,
      groups: defaultGroups.filter((group) => !group.fields.includes('assignedTeam')),
    };
  }
  return { enabled, width, groups: defaultGroups };
}

/** 将设计器中的侧边栏配置序列化保存，同时写入旧字段以兼容旧版本前端 */
export function serializeSidebarConfig(config: ResolvedSidebarConfig): SidebarConfig {
  const groups = config.groups.map((group) => ({
    label: group.label.trim() || '未命名分组',
    fields: [...group.fields],
  }));
  const hasSystemFields = groups.some((group) =>
    group.fields.some((field) => field !== SIDEBAR_ACTIVITY_FIELD),
  );
  return {
    enabled: config.enabled,
    width: normalizeWidth(config.width),
    groups,
    showSystemFields: hasSystemFields,
  };
}

export function getSidebarFieldLabel(field: string, fields: FieldDef[]): string {
  if (field === SIDEBAR_ACTIVITY_FIELD) return '活动记录';
  if (SIDEBAR_SYSTEM_FIELD_LABELS[field]) return SIDEBAR_SYSTEM_FIELD_LABELS[field];
  return fields.find((item) => item.name === field)?.label || field;
}

export function isSidebarSystemField(field: string): boolean {
  return Object.prototype.hasOwnProperty.call(SIDEBAR_SYSTEM_FIELD_LABELS, field);
}
