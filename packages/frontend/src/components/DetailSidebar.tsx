import type { ReactNode } from 'react';
import { Card, Descriptions, Empty } from 'antd';
import type { FieldDef, SidebarGroupConfig } from '@shared/types';
import { FieldValue } from './DynamicField';
import type { MailFieldContext } from './EmailFieldValue';
import { isFieldVisible } from '../utils/fieldVisibility';
import {
  getSidebarFieldLabel,
  isSidebarSystemField,
  SIDEBAR_ACTIVITY_FIELD,
} from '../utils/layoutSidebar';

interface DetailSidebarProps {
  groups: SidebarGroupConfig[];
  fields: FieldDef[];
  data: Record<string, unknown>;
  /** 系统字段已渲染好的展示值（负责团队、指派人员、创建人、创建/更新时间等） */
  systemValues?: Record<string, ReactNode>;
  mailContext?: MailFieldContext;
  /** 渲染活动记录内容（由具体详情页提供时间线） */
  renderActivity?: () => ReactNode;
}

/**
 * 详情/编辑页右侧栏渲染器：按布局中配置的分组依次渲染卡片。
 * 分组可混合系统字段、实体业务字段和活动记录区块。
 */
export default function DetailSidebar({
  groups,
  fields,
  data,
  systemValues = {},
  mailContext,
  renderActivity,
}: DetailSidebarProps) {
  const fieldMap = new Map(fields.map((field) => [field.name, field]));

  return (
    <>
      {groups.map((group, groupIndex) => {
        const fieldItems: ReactNode[] = [];
        let hasActivity = false;

        for (const fieldName of group.fields) {
          if (fieldName === SIDEBAR_ACTIVITY_FIELD) {
            hasActivity = true;
            continue;
          }
          if (isSidebarSystemField(fieldName)) {
            fieldItems.push(
              <Descriptions.Item key={fieldName} label={getSidebarFieldLabel(fieldName, fields)}>
                {systemValues[fieldName] ?? '-'}
              </Descriptions.Item>,
            );
            continue;
          }
          const fieldDef = fieldMap.get(fieldName);
          if (!fieldDef || !isFieldVisible(fieldDef, data)) continue;
          fieldItems.push(
            <Descriptions.Item key={fieldName} label={fieldDef.label}>
              <FieldValue
                field={fieldDef}
                value={data[fieldName]}
                mailContext={mailContext}
              />
            </Descriptions.Item>,
          );
        }

        return (
          <Card
            key={`${groupIndex}-${group.label}`}
            title={group.label || `分组 ${groupIndex + 1}`}
            size="small"
            style={{ marginBottom: 16 }}
          >
            {fieldItems.length > 0 && (
              <Descriptions column={1} size="small">
                {fieldItems}
              </Descriptions>
            )}
            {hasActivity && (
              <div style={{ marginTop: fieldItems.length > 0 ? 8 : 0 }}>
                {renderActivity ? (
                  renderActivity()
                ) : (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无活动" />
                )}
              </div>
            )}
            {fieldItems.length === 0 && !hasActivity && (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无内容" />
            )}
          </Card>
        );
      })}
    </>
  );
}
