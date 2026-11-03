import { useState, useEffect, useRef } from 'react';
import { Input, Button, Space, Tag, Popover, Empty, InputNumber, DatePicker, Select } from 'antd';
import dayjs from 'dayjs';
import { FilterOutlined, PlusOutlined, CloseOutlined, DownOutlined } from '@ant-design/icons';
import ServhubSelect from '../../../components/ServhubSelect';

export interface FilterCondition {
  field: string;
  operator: 'eq' | 'ne' | 'gt' | 'lt' | 'gte' | 'lte' | 'in' | 'contains';
  value: string | number | string[];
}

export interface FilterField {
  value: string;
  label: string;
  type?: 'number' | 'string' | 'date' | 'boolean';
  role?: 'metric' | 'dimension';
  filterControl?: 'select' | 'number' | 'date' | 'input';
  options?: Array<{ value: string; label: string }>;
  optionsTruncated?: boolean;
  recommendedAggregation?: 'sum' | 'avg' | null;
  /** 字段映射里的原始类型，percent 表示该列按百分比展示 */
  fieldType?: string | null;
  /** 数值列的取值区间，用于判断百分比列存的是比例（0~1）还是百分数（0~100） */
  numericStats?: { min: number; max: number; avg: number } | null;
}
export type FilterOptionsLoader = (field: string, search: string) => Promise<Array<{ value: string; label: string }>>;
interface FieldFilterProps {
  fields: FilterField[];
  value?: FilterCondition[];
  onChange?: (filters: FilterCondition[]) => void;
  compact?: boolean;
  loadOptions?: FilterOptionsLoader;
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
const SELECT_OPERATORS = ['eq', 'ne', 'in'];

function validOperators(field?: FilterField) {
  return field?.filterControl === 'select' || field?.type === 'boolean' ? SELECT_OPERATORS
    : field?.type === 'number' || field?.type === 'date' ? NUMERIC_OPERATORS : STRING_OPERATORS;
}

function ChoiceValue({ field, filter, onChange, loadOptions }: {
  field: FilterField; filter: FilterCondition; onChange: (value: FilterCondition['value']) => void; loadOptions?: FilterOptionsLoader;
}) {
  const [options, setOptions] = useState(field.options ?? []);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestRef = useRef(0);
  const [search, setSearch] = useState('');
  useEffect(() => { setOptions(field.options ?? []); setSearch(''); }, [field]);
  useEffect(() => {
    if (!loadOptions || !field.optionsTruncated) return;
    const id = ++requestRef.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setFailed(false);
      loadOptions(field.value, search).then((next) => {
        if (id === requestRef.current) setOptions(next);
      }).catch(() => { if (id === requestRef.current) setFailed(true); }).finally(() => {
        if (id === requestRef.current) setLoading(false);
      });
    }, 250);
    return () => { window.clearTimeout(timer); requestRef.current++; };
  }, [field.value, field.optionsTruncated, search, loadOptions]);
  const values = (Array.isArray(filter.value) ? filter.value : filter.value === '' ? [] : [String(filter.value)]);
  const merged = new Map(options.map((option) => [option.value, option]));
  values.forEach((value) => { if (!merged.has(value)) merged.set(value, field.options?.find((option) => option.value === value) ?? { value, label: value }); });
  return <Select
    size="small" style={{ flex: 1, minWidth: 160 }} showSearch allowClear
    mode={filter.operator === 'in' ? 'multiple' : undefined}
    value={filter.operator === 'in' ? values : values[0]}
    onChange={(value) => onChange(value ?? '')}
    onSearch={setSearch} loading={loading} optionFilterProp="label"
    filterOption={field.optionsTruncated && loadOptions ? false : undefined}
    options={[...merged.values()]} placeholder="选择值"
    notFoundContent={failed ? '选项加载失败，请重新搜索' : loading ? '加载中' : '无匹配选项'}
    maxTagCount="responsive"
  />;
}

function isNumericField(fields: FieldFilterProps['fields'], fieldName: string): boolean {
  return fields.find((f) => f.value === fieldName)?.type === 'number';
}

function FilterEditor({
  fields,
  filters,
  onChange,
  loadOptions,
}: {
  fields: FieldFilterProps['fields'];
  filters: FilterCondition[];
  onChange: (filters: FilterCondition[]) => void;
  loadOptions?: FilterOptionsLoader;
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
      const validOps = validOperators(fields.find((field) => field.value === patch.field));
      if (!validOps.includes(updated[index].operator)) {
        updated[index].operator = 'eq';
      }
      updated[index].value = '';
    }
    if (patch.operator) {
      if (patch.operator === 'in') updated[index].value = Array.isArray(filters[index].value) ? filters[index].value : filters[index].value === '' ? [] : [String(filters[index].value)];
      else if (Array.isArray(filters[index].value)) updated[index].value = filters[index].value[0] ?? '';
    }
    onChange(updated);
  };

  const removeFilter = (index: number) => {
    onChange(filters.filter((_, i) => i !== index));
  };

  return (
    <div style={{ minWidth: 'min(480px, 100%)' }}>
      {filters.length === 0 && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无筛选条件"
          style={{ marginBottom: 12 }}
        />
      )}
      {filters.map((filter, index) => {
        const field = fields.find((field) => field.value === filter.field);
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
              style={{ width: 170 }}
              showSearch
              optionFilterProp="label"
              options={fields.map((item) => ({ value: item.value, label: item.label }))}
              placeholder="选择字段"
            />
            <ServhubSelect
              size="small"
              value={filter.operator}
              onChange={(v) => updateFilter(index, { operator: v })}
              style={{ width: 110 }}
              options={
                OPERATOR_OPTIONS.filter((o) => validOperators(field).includes(o.value))
              }
            />
            {field && (field.filterControl === 'select' || field.type === 'boolean') ? (
              <ChoiceValue field={field} filter={filter} loadOptions={loadOptions} onChange={(value) => updateFilter(index, { value })} />
            ) : field?.type === 'date' ? (
              <DatePicker size="small" style={{ flex: 1 }} value={filter.value && !Array.isArray(filter.value) && dayjs(filter.value).isValid() ? dayjs(filter.value) : null} onChange={(date) => updateFilter(index, { value: date?.format('YYYY-MM-DD') ?? '' })} />
            ) : isIn ? (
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
                value={filter.value === '' ? null : typeof filter.value === 'number' ? filter.value : Number(filter.value)}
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
  loadOptions,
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
            <FilterEditor fields={fields} filters={localFilters} onChange={setLocalFilters} loadOptions={loadOptions} />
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
      <FilterEditor fields={fields} filters={localFilters} onChange={setLocalFilters} loadOptions={loadOptions} />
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
