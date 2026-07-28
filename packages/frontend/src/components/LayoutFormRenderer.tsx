import { Card, Col, Empty, Form, Row, Typography } from 'antd';
import type { FormInstance } from 'antd';
import type { FieldDef, LayoutDef, LayoutPanel } from '@shared/types';
import { DynamicField } from './DynamicField';
import { isFieldVisible } from '../utils/fieldVisibility';

const { Text } = Typography;

interface LayoutFormRendererProps {
  panels: LayoutPanel[];
  fields: FieldDef[];
  /** Form instance for reading current values (for conditional visibility) */
  form?: FormInstance;
  /** Link options for link-type fields, keyed by entity name */
  linkOptionsByEntity?: Record<string, Array<{ label: string; value: string }>>;
  /** System field labels for fields not in the FieldDef list */
  systemFieldLabels?: Record<string, string>;
  /** Whether to render system fields (assignedToId etc.) as static text */
  readOnlySystemFields?: boolean;
}

/**
 * Renders form fields according to a layout configuration.
 * Each panel becomes a Card, fields are arranged in a grid based on panel.columns.
 */
export function LayoutFormRenderer({
  panels,
  fields,
  linkOptionsByEntity,
  systemFieldLabels = {},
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
    cell: { field: string; colspan?: number; labelOverride?: string; isReadOnly?: boolean; isHidden?: boolean },
    panelColumns: number,
  ) => {
    const fieldDef = fieldMap.get(cell.field);

    // System field not in entity fields (e.g. name, createdAt, assignedTeam)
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
          if (!isFieldVisible(fieldDef, currentValues)) return null;

          return (
            <Col xs={24} md={colSpan}>
              <Form.Item
                name={fieldDef.name}
                label={cell.labelOverride || fieldDef.label}
                preserve={false}
                rules={
                  fieldDef.isRequired && fieldDef.type !== 'bool'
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

      {/* Fields not in any panel */}
      {unusedFields.length > 0 && (
        <Card size="small" style={{ marginBottom: 16 }} title="其他字段">
          <Row gutter={[16, 0]}>
            {unusedFields.map((fieldDef) => (
              <Form.Item noStyle shouldUpdate key={fieldDef.id}>
                {({ getFieldsValue }) => {
                  const currentValues = getFieldsValue(true) as Record<string, unknown>;
                  if (!isFieldVisible(fieldDef, currentValues)) return null;
                  const fullWidth =
                    fieldDef.type === 'text' || fieldDef.type === 'json';
                  return (
                    <Col xs={24} md={fullWidth ? 24 : 12}>
                      <Form.Item
                        name={fieldDef.name}
                        label={fieldDef.label}
                        preserve={false}
                        rules={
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

/**
 * Extract the default layout of a given type from an entity's layouts.
 */
export function getDefaultLayout(
  layouts: LayoutDef[] | undefined,
  type: 'detail' | 'edit' | 'list' | 'massUpdate',
): LayoutDef | undefined {
  if (!layouts) return undefined;
  const defaultLayout = layouts.find((l) => l.type === type && l.isDefault);
  if (defaultLayout) return defaultLayout;
  return layouts.find((l) => l.type === type);
}

/**
 * Get panels from a layout (non-list type).
 */
export function getLayoutPanels(layout: LayoutDef | undefined): LayoutPanel[] {
  if (!layout) return [];
  return Array.isArray(layout.panels) ? (layout.panels as LayoutPanel[]) : [];
}
