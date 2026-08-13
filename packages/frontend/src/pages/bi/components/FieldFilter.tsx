import { useState, useEffect } from 'react';
import { Input, Button, Space, Tag, Popover, Empty, InputNumber } from 'antd';
import { FilterOutlined, PlusOutlined, CloseOutlined, DownOutlined } from '@ant-design/icons';
import ServhubSelect from '../../../components/ServhubSelect';

export interface FilterCondition {
  field: string;
  operator: 'eq' | 'ne' | 'gt' | 'lt' | 'gte' | 'lte' | 'in' | 'contains';
  value: string | number | string[];
}

interface FieldFilterProps {
  fields: Array<{ value: string; label: string; type?: 'number' | 'string' }>;
  value?: FilterCondition[];
  onChange?: (filters: FilterCondition[]) => void;
  compact?: boolean;
}

const OPERATOR_OPTIONS = [
  { value: 'eq', label: '等于 (=)' },
  { value: 'ne', label: '不等于 (≠)' },
  { value: 'gt', label: '大于 (>)' },
  { value: 'lt', label: '小于 (<)' },
  { value: 'gte', label: '大于等于 (≥)' },
  { value: 'lte', label: '小于等于 (≤)' },
  { value: 'contains', label: '包含' },
  { value: 'in', label: '属于 (多值)' },
];

const NUMERIC_OPERATORS = ['eq', 'ne', 'gt', 'lt', 'gte', 'lte'];
const STRING_OPERATORS = ['eq', 'ne', 'contains', 'in'];

function isNumericField(fields: FieldFilterProps['fields'], fieldName: string): boolean {
  return fields.find((f) => f.value === fieldName)?.type === 'number';
}

function FilterEditor({
  fields,
  filters,
  onChange,
}: {
  fields: FieldFilterProps['fields'];
  filters: FilterCondition[];
  onChange: (filters: FilterCondition[]) => void;
}) {
  const addFilter = () => {
    if (fields.length === 0) return;
    const newFilter: FilterCondition = {
      field: fields[0].value,
      operator: 'eq',
      value: '',
    };
    onChange([...filters, newFilter]);
  };

  const updateFilter = (index: number, patch: Partial<FilterCondition>) => {
    const updated = filters.map((f, i) => (i === index ? { ...f, ...patch } : f));
    // 如果字段类型变化，调整 operator
    if (patch.field) {
      const isNumeric = isNumericField(fields, patch.field);
      const validOps = isNumeric ? NUMERIC_OPERATORS : STRING_OPERATORS;
      if (!validOps.includes(updated[index].operator)) {
        updated[index].operator = isNumeric ? 'eq' : 'contains';
      }
      updated[index].value = '';
    }
    onChange(updated);
  };

  const removeFilter = (index: number) => {
    onChange(filters.filter((_, i) => i !== index));
  };

  return (
    <div style={{ minWidth: 420 }}>
      {filters.length === 0 && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无筛选条件"
          style={{ marginBottom: 12 }}
        />
      )}
      {filters.map((filter, index) => {
        const isNumeric = isNumericField(fields, filter.field);
        const isIn = filter.operator === 'in';
        return (
          <div
            key={index}
            style={{
              display: 'flex',
              gap: 8,
              marginBottom: 8,
              alignItems: 'center',
            }}
          >
            <ServhubSelect
              size="small"
              value={filter.field}
              onChange={(v) => updateFilter(index, { field: v })}
              style={{ width: 130 }}
              showSearch
              optionFilterProp="label"
              options={fields}
              placeholder="选择字段"
            />
            <ServhubSelect
              size="small"
              value={filter.operator}
              onChange={(v) => updateFilter(index, { operator: v })}
              style={{ width: 110 }}
              options={
                isNumeric
                  ? OPERATOR_OPTIONS.filter((o) => NUMERIC_OPERATORS.includes(o.value))
                  : OPERATOR_OPTIONS.filter((o) => STRING_OPERATORS.includes(o.value))
              }
            />
            {isIn ? (
              <Input
                size="small"
                style={{ flex: 1 }}
                placeholder="多值用逗号分隔"
                value={Array.isArray(filter.value) ? filter.value.join(',') : String(filter.value)}
                onChange={(e) =>
                  updateFilter(index, {
                    value: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                  })
                }
              />
            ) : isNumeric ? (
              <InputNumber
                size="small"
                style={{ flex: 1 }}
                placeholder="输入数值"
                value={typeof filter.value === 'number' ? filter.value : Number(filter.value) || undefined}
                onChange={(v) => updateFilter(index, { value: v ?? '' })}
              />
            ) : (
              <Input
                size="small"
                style={{ flex: 1 }}
                placeholder="输入值"
                value={String(filter.value)}
                onChange={(e) => updateFilter(index, { value: e.target.value })}
              />
            )}
            <Button
              size="small"
              type="text"
              danger
              icon={<CloseOutlined />}
              onClick={() => removeFilter(index)}
            />
          </div>
        );
      })}
      <Button
        size="small"
        type="dashed"
        icon={<PlusOutlined />}
        onClick={addFilter}
        style={{ width: '100%' }}
        disabled={fields.length === 0}
      >
        添加筛选条件
      </Button>
    </div>
  );
}

export default function FieldFilter({
  fields,
  value = [],
  onChange,
  compact = false,
}: FieldFilterProps) {
  const [open, setOpen] = useState(false);
  const [localFilters, setLocalFilters] = useState<FilterCondition[]>(value);

  useEffect(() => {
    setLocalFilters(value);
  }, [value]);

  const handleApply = () => {
    // 过滤掉空值的条件
    const valid = localFilters.filter(
      (f) => f.value !== '' && f.value != null && !(Array.isArray(f.value) && f.value.length === 0),
    );
    onChange?.(valid);
    setOpen(false);
  };

  const activeCount = value.length;

  if (compact) {
    return (
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger="click"
        placement="bottomLeft"
        title="字段筛选器"
        content={
          <div>
            <FilterEditor fields={fields} filters={localFilters} onChange={setLocalFilters} />
            <div style={{ marginTop: 12, textAlign: 'right' }}>
              <Space>
                <Button size="small" onClick={() => setLocalFilters(value)}>
                  重置
                </Button>
                <Button size="small" type="primary" onClick={handleApply}>
                  应用
                </Button>
              </Space>
            </div>
          </div>
        }
      >
        <Button
          size="middle"
          icon={<FilterOutlined />}
          type={activeCount > 0 ? 'primary' : 'default'}
          ghost={activeCount > 0}
        >
          筛选 {activeCount > 0 && <Tag color="blue" style={{ marginLeft: 4 }}>{activeCount}</Tag>}
          <DownOutlined style={{ fontSize: 10, marginLeft: 4 }} />
        </Button>
      </Popover>
    );
  }

  // 非紧凑模式：直接展开渲染
  return (
    <div>
      <FilterEditor fields={fields} filters={localFilters} onChange={setLocalFilters} />
      <div style={{ marginTop: 8, textAlign: 'right' }}>
        <Space>
          <Button size="small" onClick={() => setLocalFilters(value)}>
            重置
          </Button>
          <Button size="small" type="primary" onClick={handleApply}>
            应用筛选
          </Button>
        </Space>
      </div>
    </div>
  );
}
