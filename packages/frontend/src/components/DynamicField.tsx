// 动态字段渲染器
// 根据 FieldDef 生成对应的表单控件
import {
  DatePicker,
  Input,
  InputNumber,
  Select,
  Switch,
} from 'antd';
import type { FieldDef } from '@shared/types';
import dayjs from 'dayjs';
import { useEffect, useMemo, type ClipboardEvent as ReactClipboardEvent } from 'react';
import { getFilteredEnumOptions, isFieldVisible } from '../utils/fieldVisibility';
import { extractClipboardImageFiles } from '../utils/clipboardFiles';
import { getServhubPopupContainer } from '../utils/popupContainer';
import EmailFieldValue, { type MailFieldContext } from './EmailFieldValue';

const { TextArea } = Input;

// Select 类型的字段
const SELECT_TYPES = new Set(['enum', 'multiEnum', 'link']);

interface DynamicFieldProps {
  field: FieldDef;
  // Form.Item 注入的 props (透传给内部控件)
  value?: unknown;
  onChange?: (value: unknown) => void;
  id?: string;
  disabled?: boolean;
  onBlur?: () => void;
  // 关联实体的选项加载 (link 字段)
  linkOptions?: Array<{ label: string; value: string }>;
  // 当前表单所有值 (用于条件筛选枚举选项)
  formValues?: Record<string, unknown>;
  // 在文本字段粘贴图片时，将图片交给记录附件面板处理
  onPasteFiles?: (files: File[], field: FieldDef) => void;
}

// 根据 FieldDef 渲染对应的输入控件
export function DynamicField({
  field,
  value,
  onChange,
  id,
  disabled,
  onBlur,
  linkOptions,
  formValues,
  onPasteFiles,
}: DynamicFieldProps) {
  const opts = field.options;

  // 根据字段类型选择合适的 placeholder
  const isSelectType = SELECT_TYPES.has(field.type);
  const placeholder = isSelectType
    ? `请选择${field.label}`
    : `请输入${field.label}`;
  const isEnumType = field.type === 'enum' || field.type === 'multiEnum';
  const filteredOptions = isEnumType
    ? getFilteredEnumOptions(field, formValues ?? {})
    : [];
  const allowedValueSet = new Set(filteredOptions.map((o) => o.value));
  // 用于 useEffect 依赖比较的稳定字符串
  const allowedKey = [...allowedValueSet].sort().join(',');

  // 字段不可见 (visibilityRule) 或选项被过滤 (optionFilterRule) 时，
  // 自动清理不在允许范围内的已选值，避免前后端校验不一致
  const fieldVisible = useMemo(
    () => isFieldVisible(field, formValues ?? {}),
    [field, formValues],
  );
  useEffect(() => {
    if (!isEnumType || !onChange) return;

    if (field.type === 'enum') {
      const currentValue = value as string | undefined;
      const shouldClear =
        !fieldVisible || (currentValue && !allowedValueSet.has(currentValue));
      if (currentValue && shouldClear) {
        onChange(undefined);
      }
    } else if (field.type === 'multiEnum') {
      const currentValues = Array.isArray(value) ? (value as string[]) : [];
      const validValues = fieldVisible
        ? currentValues.filter((v) => allowedValueSet.has(v))
        : [];
      if (validValues.length !== currentValues.length) {
        onChange(validValues);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedKey, value, fieldVisible]);
  let displayValue = value;
  if (isEnumType) {
    if (field.type === 'enum') {
      const currentValue = value as string | undefined;
      displayValue =
        currentValue && allowedValueSet.has(currentValue)
          ? currentValue
          : undefined;
    } else {
      const currentValues = Array.isArray(value) ? (value as string[]) : [];
      displayValue = currentValues.filter((v) => allowedValueSet.has(v));
    }
  }

  // Form.Item 注入的公共 props, 直接透传给内部控件
  // 这样可以确保 Ant Design Form 的 value/onChange/id/onBlur 等机制正常工作
  const formProps = {
    id,
    disabled,
    placeholder,
    value: displayValue as never,
    onChange: onChange as never,
    onBlur,
  };
  const handleImagePaste = (event: ReactClipboardEvent<HTMLElement>) => {
    if (!onPasteFiles || disabled) return;
    const imageFiles = extractClipboardImageFiles(event.clipboardData);
    if (imageFiles.length === 0) return;
    event.preventDefault();
    onPasteFiles(imageFiles, field);
  };

  switch (field.type) {
    case 'varchar':
    case 'email':
    case 'phone':
    case 'url':
    case 'autoNumber':
      return (
        <Input
          {...formProps}
          maxLength={field.maxLength ?? undefined}
          onPaste={handleImagePaste}
        />
      );
    case 'text':
      return (
        <TextArea
          {...formProps}
          placeholder={
            onPasteFiles
              ? `${placeholder}，可直接粘贴图片添加到附件`
              : placeholder
          }
          autoSize={{ minRows: 3, maxRows: 8 }}
          maxLength={field.maxLength ?? undefined}
          showCount={!!field.maxLength}
          onPaste={handleImagePaste}
        />
      );
    case 'int':
      return (
        <InputNumber
          {...formProps}
          precision={0}
          style={{ width: '100%' }}
          min={field.minLength ?? undefined}
          max={field.maxLength ?? undefined}
        />
      );
    case 'float':
    case 'currency':
      return (
        <InputNumber
          {...formProps}
          precision={2}
          style={{ width: '100%' }}
          min={field.minLength ?? undefined}
          max={field.maxLength ?? undefined}
        />
      );
    case 'bool':
      return (
        <Switch
          checked={!!value}
          onChange={onChange}
          disabled={disabled}
        />
      );
    case 'date':
      return (
        <DatePicker
          value={value ? dayjs(value as string) : null}
          onChange={(_, ds) => onChange?.(ds as string)}
          style={{ width: '100%' }}
          disabled={disabled}
        />
      );
    case 'datetime':
      return (
        <DatePicker
          showTime
          value={value ? dayjs(value as string) : null}
          onChange={(_, ds) => onChange?.(ds as string)}
          style={{ width: '100%' }}
          disabled={disabled}
        />
      );
    case 'enum': {
      return (
        <Select
          {...formProps}
          getPopupContainer={getServhubPopupContainer}
          listHeight={256}
          options={filteredOptions.map((o) => ({
            label: o.label,
            value: o.value,
          }))}
          allowClear={!field.isRequired}
        />
      );
    }
    case 'multiEnum': {
      return (
        <Select
          {...formProps}
          mode="multiple"
          getPopupContainer={getServhubPopupContainer}
          listHeight={256}
          options={filteredOptions.map((o) => ({
            label: o.label,
            value: o.value,
          }))}
          allowClear={!field.isRequired}
        />
      );
    }
    case 'link':
      return (
        <Select
          {...formProps}
          getPopupContainer={getServhubPopupContainer}
          listHeight={256}
          options={linkOptions ?? []}
          showSearch
          optionFilterProp="label"
          allowClear={!field.isRequired}
        />
      );
    case 'json':
      return (
        <TextArea
          id={id}
          disabled={disabled}
          placeholder={placeholder}
          value={typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
          onChange={(e) => {
            try {
              onChange?.(JSON.parse(e.target.value));
            } catch {
              onChange?.(e.target.value);
            }
          }}
          autoSize={{ minRows: 4, maxRows: 12 }}
          style={{ fontFamily: 'monospace' }}
        />
      );
    case 'formula':
      // 公式字段为只读
      return (
        <Input
          value={typeof value === 'string' ? value : JSON.stringify(value)}
          disabled
          placeholder="公式字段 (自动计算)"
        />
      );
    default:
      return (
        <Input
          {...formProps}
          maxLength={field.maxLength ?? undefined}
          onPaste={handleImagePaste}
        />
      );
  }
}

// 显示字段值 (用于列表/详情只读展示)
export function FieldValue({
  field,
  value,
  linkOptions,
  mailContext,
}: {
  field: FieldDef;
  value: unknown;
  linkOptions?: Array<{ label: string; value: string }>;
  mailContext?: MailFieldContext;
}) {
  if (value === null || value === undefined || value === '') {
    return <span style={{ color: '#999' }}>-</span>;
  }

  switch (field.type) {
    case 'email':
      return <EmailFieldValue email={String(value)} context={mailContext} />;
    case 'bool':
      return <span>{value ? '是' : '否'}</span>;
    case 'date':
    case 'datetime':
      return <span>{String(value)}</span>;
    case 'enum':
    case 'multiEnum': {
      const opts = field.options?.enumOptions ?? [];
      const arr = Array.isArray(value) ? value : [value];
      return (
        <span>
          {arr
            .map((v) => opts.find((o) => o.value === v)?.label ?? v)
            .join(', ')}
        </span>
      );
    }
    case 'link': {
      const opt = linkOptions?.find((o) => o.value === value);
      return <span>{opt?.label ?? String(value)}</span>;
    }
    case 'currency': {
      const num = Number(value);
      return <span>{isNaN(num) ? '-' : `¥${num.toFixed(2)}`}</span>;
    }
    case 'json':
      return (
        <pre
          style={{
            margin: 0,
            padding: 8,
            background: '#f5f5f5',
            borderRadius: 4,
            fontSize: 12,
            maxHeight: 200,
            overflow: 'auto',
          }}
        >
          {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
        </pre>
      );
    case 'text':
      return <div style={{ whiteSpace: 'pre-wrap' }}>{String(value)}</div>;
    default:
      return <span>{String(value)}</span>;
  }
}

export default DynamicField;
