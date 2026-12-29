import { Collapse, Empty, Tag, Timeline } from 'antd';
import type { Activity, EntityDef } from '@shared/types';
import { fromNow, fullName } from '../utils';

/** 活动按天分组用的日期键（本地时区 YYYY-MM-DD） */
function activityDayKey(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

/** 活动日期标题：今天 / 昨天 / 月日（跨年补年份） */
function activityDayLabel(key: string): string {
  const [year, month, day] = key.split('-');
  const monthDay = `${Number(month)}月${Number(day)}日`;
  const today = activityDayKey(new Date().toISOString());
  if (key === today) return `今天 · ${monthDay}`;
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  if (key === activityDayKey(yesterdayDate.toISOString())) return `昨天 · ${monthDay}`;
  return Number(year) === new Date().getFullYear() ? monthDay : `${year}年${monthDay}`;
}

interface ActivityTimelineProps {
  activities: Activity[];
  /** 当前实体，用于把字段名 / 枚举值翻译成中文字段名与选项文案 */
  entity?: EntityDef | null;
  emptyText?: string;
}

/**
 * 活动记录时间线：按天折叠 + 字段变更前后值。
 * 客户、工单等详情页共用，保证各处活动记录的详细程度一致。
 */
export default function ActivityTimeline({
  activities,
  entity,
  emptyText = '暂无活动',
}: ActivityTimelineProps) {
  if (activities.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
  }

  const fieldLabel = (name: string) =>
    entity?.fields?.find((f) => f.name === name)?.label || name;
  const renderValue = (fieldName: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return '-';
    const field = entity?.fields?.find((x) => x.name === fieldName);
    if ((field?.type === 'enum' || field?.type === 'multiEnum') && field.options?.enumOptions) {
      const list = Array.isArray(value) ? value : [value];
      return list
        .map((item) => field.options!.enumOptions!.find((o) => o.value === item)?.label ?? item)
        .join(', ');
    }
    if (field?.type === 'bool') return value ? '是' : '否';
    return String(value);
  };

  const buildItem = (act: Activity) => {
    // 接口返回的 data 可能是 JSON 字符串（历史记录存库形态），统一解析成对象再取 changes
    let payload = act.data as unknown as {
      changes?: Record<string, { from: unknown; to: unknown }>;
      batch?: boolean;
    } | null;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = null;
      }
    }
    const changes = payload?.changes;
    return {
      color: act.type === 'delete' ? 'red' : act.type === 'create' ? 'green' : 'blue',
      children: (
        <div>
          <div>
            {act.description}
            {payload?.batch ? (
              <Tag color="orange" style={{ marginLeft: 8 }}>
                批量操作
              </Tag>
            ) : null}
          </div>
          {changes && Object.keys(changes).length > 0 && (
            <div
              style={{
                marginTop: 6,
                fontSize: 13,
                background: 'var(--servhub-fill-soft)',
                padding: '8px 12px',
                borderRadius: 6,
              }}
            >
              {Object.entries(changes).map(([field, change]) => (
                <div key={field} style={{ lineHeight: '22px' }}>
                  <strong>{fieldLabel(field)}：</strong>
                  <span style={{ color: '#999', textDecoration: 'line-through' }}>
                    {renderValue(field, change.from)}
                  </span>
                  {' → '}
                  <span style={{ color: '#0085d0' }}>{renderValue(field, change.to)}</span>
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>
            {fullName(act.user)} · {fromNow(act.createdAt)}
          </div>
        </div>
      ),
    };
  };

  const groups: Array<{ key: string; label: string; items: Activity[] }> = [];
  const groupIndex = new Map<string, (typeof groups)[number]>();
  activities.forEach((act) => {
    const key = activityDayKey(act.createdAt);
    let group = groupIndex.get(key);
    if (!group) {
      group = { key, label: activityDayLabel(key), items: [] };
      groupIndex.set(key, group);
      groups.push(group);
    }
    group.items.push(act);
  });

  return (
    <Collapse
      size="small"
      ghost
      defaultActiveKey={groups.length > 0 ? [groups[0].key] : []}
      items={groups.map((group) => ({
        key: group.key,
        label: (
          <span
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span style={{ fontWeight: 500 }}>{group.label}</span>
            <Tag style={{ marginInlineEnd: 0 }}>{group.items.length} 条</Tag>
          </span>
        ),
        children: <Timeline items={group.items.map(buildItem)} />,
      }))}
    />
  );
}
