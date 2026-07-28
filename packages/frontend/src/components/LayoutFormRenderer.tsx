import { Card, Col, Empty, Form, Row, Typography } from 'antd';
import type { FormInstance } from 'antd';
import type { FieldDef, LayoutCell, LayoutDef, LayoutPanel } from '@shared/types';
import { DynamicField, FieldValue } from './DynamicField';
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

interface LayoutDetailRendererProps {
  panels: LayoutPanel[];
  fields: FieldDef[];
  data: Record<string, unknown>;
  systemValues?: Record<string, unknown>;
  systemFieldLabels?: Record<string, string>;
}

/**
 * Renders a read-only detail page using the same layout definition as the
 * editor. Keeping this separate from Descriptions ensures detail settings are
 * actually consumed and preserves panel/column/colspan configuration.
 */
export function LayoutDetailRenderer({
  panels,
  fields,
  data,
  systemValues = {},
  systemFieldLabels = {},
}: LayoutDetailRendererProps) {
  const fieldMap = new Map(fields.map((field) => [field.name, field]));

  const renderCell = (cell: LayoutCell, columns: number) => {
    if (cell.isHidden) return null;
    const field = fieldMap.get(cell.field);
    const value = field ? data[field.name] : systemValues[cell.field];
    if (field && !isFieldVisible(field, data)) return null;
    const span = Math.min(columns, Math.max(1, cell.colspan ?? 1));
    const label = cell.labelOverride || field?.label || systemFieldLabels[cell.field] || cell.field;

    return (
      <div
        key={cell.field}
        style={{
          gridColumn: `span ${span}`,
          minWidth: 0,
          padding: '10px 12px',
          border: '1px solid #f0f0f0',
          borderRadius: 4,
          background: '#fafafa',
          opacity: cell.isReadOnly ? 0.8 : 1,
        }}
      >
        <div style={{ color: '#8c8c8c', fontSize: 12, marginBottom: 4 }}>{label}</div>
        <div style={{ wordBreak: 'break-word' }}>
          {field ? <FieldValue field={field} value={value} /> : String(value ?? '-')}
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
