import { Card, Col, Empty, Form, Row, Typography } from 'antd';
import type { ReactNode } from 'react';
import type { FormInstance } from 'antd';
import type { FieldDef, LayoutCell, LayoutDef, LayoutPanel } from '@shared/types';
import { DynamicField, FieldValue } from './DynamicField';
import type { MailFieldContext } from './EmailFieldValue';
import { isFieldVisible } from '../utils/fieldVisibility';

const { Text } = Typography;

interface LayoutFormRendererProps {
  panels: LayoutPanel[];
  fields: FieldDef[];
  form?: FormInstance;
  linkOptionsByEntity?: Record<string, Array<{ label: string; value: string }>>;
  systemFieldLabels?: Record<string, string>;
  readOnlySystemFields?: boolean;
  onPasteFiles?: (files: File[], field: FieldDef) => void;
}

export function LayoutFormRenderer({
  panels,
  fields,
  linkOptionsByEntity,
  systemFieldLabels = {},
  onPasteFiles,
}: LayoutFormRendererProps) {
  const fieldMap = new Map<string, FieldDef>(
    fields.map((f) => [f.name, f]),
  );

  // Collect all field names used in the layout
  const usedFieldNames = new Set<string>();
  for (const panel of panels) {
    for (const row of panel.rows) {
      for (const cell of row.cells) {
        usedFieldNames.add(cell.field);
      }
    }
  }

  // Fields not in any panel
  const unusedFields = fields.filter((f) => !usedFieldNames.has(f.name));

  const renderCell = (
    cell: {
      field: string;
      colspan?: number;
      labelOverride?: string;
      isReadOnly?: boolean;
      isHidden?: boolean;
      isRequiredOverride?: boolean;
    },
    panelColumns: number,
  ) => {
    const fieldDef = fieldMap.get(cell.field);
    if (!fieldDef) {
      if (cell.isHidden) return null;
      return (
        <Col
          key={`sys-${cell.field}`}
          xs={24}
          md={cell.colspan ? (24 / panelColumns) * cell.colspan : 24 / panelColumns}
        >
          <Form.Item label={cell.labelOverride || systemFieldLabels[cell.field] || cell.field}>
            <Text type="secondary">(系统字段)</Text>
          </Form.Item>
        </Col>
      );
    }

    if (cell.isHidden) return null;

    const colSpan = cell.colspan
      ? Math.min(24, (24 / panelColumns) * cell.colspan)
      : 24 / panelColumns;

    return (
      <Form.Item noStyle shouldUpdate key={fieldDef.id}>
        {({ getFieldsValue }) => {
          const currentValues = getFieldsValue(true) as Record<string, unknown>;
          // [Windows 兼容] 禁止 return null + preserve=false，
          // Ant Design Form shouldUpdate 触发瞬态渲染时字段会被瞬间从 DOM 卸载，
          // 造成 body 高度变化→滚动条闪烁→Select open state 丢失→"枚举点不开"。
          // 改用 preserve=true + display:none 让 DOM 始终挂载，只是不可见。
          const cellFieldVisible = isFieldVisible(fieldDef, currentValues);

          return (
            <Col
              xs={24}
              md={colSpan}
              style={cellFieldVisible ? undefined : { display: 'none' }}
            >
              <Form.Item
                name={fieldDef.name}
                label={cell.labelOverride || fieldDef.label}
                preserve={true}
                rules={
                  cellFieldVisible &&
                  (cell.isRequiredOverride ?? fieldDef.isRequired) &&
                  fieldDef.type !== 'bool'
                    ? [{ required: true, message: `请填写${fieldDef.label}` }]
                    : []
                }
                tooltip={fieldDef.description ?? undefined}
              >
                <DynamicField
                  field={fieldDef}
                  formValues={currentValues}
                  disabled={cell.isReadOnly}
                  linkOptions={
                    fieldDef.options?.linkEntity
                      ? linkOptionsByEntity?.[fieldDef.options.linkEntity]
                      : undefined
                  }
                  onPasteFiles={onPasteFiles}
                />
              </Form.Item>
            </Col>
          );
        }}
      </Form.Item>
    );
  };

  return (
    <>
      {panels.map((panel, panelIndex) => (
        <Card
          key={panelIndex}
          size="small"
          style={{ marginBottom: 16 }}
          title={panel.label || `面板 ${panelIndex + 1}`}
        >
          {panel.rows.length === 0 ? (
            <Empty description="暂无字段" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            <Row gutter={[16, 0]}>
              {panel.rows.flatMap((row, rowIndex) =>
                row.cells.map((cell, cellIndex) =>
                  renderCell(cell, panel.columns ?? 1),
                ),
              )}
            </Row>
          )}
        </Card>
      ))}

      {unusedFields.length > 0 && (
        <Card size="small" style={{ marginBottom: 16 }} title="其他字段">
          <Row gutter={[16, 0]}>
            {unusedFields.map((fieldDef) => (
              <Form.Item noStyle shouldUpdate key={fieldDef.id}>
                {({ getFieldsValue }) => {
                  const currentValues = getFieldsValue(true) as Record<string, unknown>;
                  // [Windows 兼容] 同上：禁止 return null + preserve=false 的瞬态卸载
                  const unusedFieldVisible = isFieldVisible(fieldDef, currentValues);
                  const fullWidth =
                    fieldDef.type === 'text' || fieldDef.type === 'json';
                  return (
                    <Col
                      xs={24}
                      md={fullWidth ? 24 : 12}
                      style={unusedFieldVisible ? undefined : { display: 'none' }}
                    >
                      <Form.Item
                        name={fieldDef.name}
                        label={fieldDef.label}
                        preserve={true}
                        rules={
                          unusedFieldVisible &&
                          fieldDef.isRequired && fieldDef.type !== 'bool'
                            ? [{ required: true, message: `请填写${fieldDef.label}` }]
                            : []
                        }
                        tooltip={fieldDef.description ?? undefined}
                      >
                        <DynamicField
                          field={fieldDef}
                          formValues={currentValues}
                          linkOptions={
                            fieldDef.options?.linkEntity
                              ? linkOptionsByEntity?.[fieldDef.options.linkEntity]
                              : undefined
                          }
                          onPasteFiles={onPasteFiles}
                        />
                      </Form.Item>
                    </Col>
                  );
                }}
              </Form.Item>
            ))}
          </Row>
        </Card>
      )}
    </>
  );
}

interface LayoutDetailRendererProps {
  panels: LayoutPanel[];
  fields: FieldDef[];
  data: Record<string, unknown>;
  systemValues?: Record<string, unknown>;
  systemFieldLabels?: Record<string, string>;
  mailContext?: MailFieldContext;
  /** 关联字段的可选项：值只存目标记录 id，渲染时需换成名称 */
  linkOptionsByEntity?: Record<string, Array<{ label: string; value: string }>>;
  renderFieldValue?: (field: FieldDef, value: unknown) => ReactNode | undefined;
  renderCellValue?: (
    cell: LayoutCell,
    field: FieldDef | undefined,
    value: unknown,
  ) => ReactNode | undefined;
}

export function LayoutDetailRenderer({
  panels,
  fields,
  data,
  systemValues = {},
  systemFieldLabels = {},
  mailContext,
  linkOptionsByEntity,
  renderFieldValue,
  renderCellValue,
}: LayoutDetailRendererProps) {
  const fieldMap = new Map(fields.map((field) => [field.name, field]));

  const renderCell = (cell: LayoutCell, columns: number) => {
    if (cell.isHidden) return null;
    const field = fieldMap.get(cell.field);
    const value = field ? data[field.name] : systemValues[cell.field];
    if (field && !isFieldVisible(field, data)) return null;
    const span = Math.min(columns, Math.max(1, cell.colspan ?? 1));
    const label = cell.labelOverride || field?.label || systemFieldLabels[cell.field] || cell.field;
    const customValue =
      renderCellValue?.(cell, field, value) ??
      (field ? renderFieldValue?.(field, value) : undefined);

    return (
      <div
        key={cell.field}
        style={{
          gridColumn: `span ${span}`,
          minWidth: 0,
          padding: '6px 0',
          opacity: cell.isReadOnly ? 0.8 : 1,
        }}
      >
        <div style={{ color: '#8c8c8c', fontSize: 14, lineHeight: 1.5, marginBottom: 4 }}>{label}</div>
        <div style={{ wordBreak: 'break-word', fontSize: 14, lineHeight: 1.6 }}>
          {customValue !== undefined
            ? customValue
            : field
              ? <FieldValue
                  field={field}
                  value={value}
                  linkOptions={
                    field.options?.linkEntity ? linkOptionsByEntity?.[field.options.linkEntity] : undefined
                  }
                  mailContext={mailContext}
                />
              : String(value ?? '-')}
        </div>
      </div>
    );
  };

  return (
    <>
      {panels.map((panel, panelIndex) => (
        <Card
          key={`${panel.label ?? 'panel'}-${panelIndex}`}
          size="small"
          title={panel.label || `面板 ${panelIndex + 1}`}
          style={{ marginBottom: 16 }}
        >
          {panel.rows.length === 0 ? (
            <Empty description="暂无字段" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.max(1, panel.columns || 1)}, minmax(0, 1fr))`,
                gap: 12,
              }}
            >
              {panel.rows.flatMap((row) => row.cells.map((cell) => renderCell(cell, panel.columns || 1)))}
            </div>
          )}
        </Card>
      ))}
    </>
  );
}

export function getDefaultLayout(
  layouts: LayoutDef[] | undefined,
  type: 'detail' | 'edit' | 'list' | 'massUpdate',
): LayoutDef | undefined {
  if (!layouts) return undefined;
  const defaultLayout = layouts.find((l) => l.type === type && l.isDefault);
  if (defaultLayout) return defaultLayout;
  return layouts.find((l) => l.type === type);
}

export function getLayoutPanels(layout: LayoutDef | undefined): LayoutPanel[] {
  if (!layout) return [];
  return Array.isArray(layout.panels) ? (layout.panels as LayoutPanel[]) : [];
}
