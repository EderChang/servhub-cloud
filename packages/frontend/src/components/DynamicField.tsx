// 动态字段渲染器
// 根据 FieldDef 生成对应的表单控件
import { Checkbox,
  DatePicker,
  Input,
  InputNumber,
  Switch, } from 'antd';
import { Link } from 'react-router-dom';
import type { FieldDef } from '@shared/types';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, type ClipboardEvent as ReactClipboardEvent } from 'react';
import { getFilteredEnumOptions, isFieldVisible } from '../utils/fieldVisibility';
import { extractClipboardImageFiles } from '../utils/clipboardFiles';
import { getServhubPopupContainer } from '../utils/popupContainer';
import EmailFieldValue, { type MailFieldContext } from './EmailFieldValue';
import ServhubSelect from './ServhubSelect';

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
  const allowedKey = [...allowedValueSet].sort((a, b) => String(a).localeCompare(String(b))).join(',');

  // 字段不可见 (visibilityRule) 或选项被过滤 (optionFilterRule) 时，
  // 自动清理不在允许范围内的已选值，避免前后端校验不一致
  const fieldVisible = useMemo(
    () => isFieldVisible(field, formValues ?? {}),
    [field, formValues],
  );
  // [Windows 兼容] 枚举/多选枚举值清理必须延迟 300ms 再执行。
  // LayoutFormRenderer 的 Form.Item shouldUpdate 会在点击 Select、聚焦/失焦等时刻
  // 高频触发渲染，期间 visibilityRule / optionFilterRule 可能出现瞬态 false，
  // 导致 useEffect 立即把用户当前选中值清掉，进而出现：
  //   "点了之后边框闪一下 → 下拉不出来 / 选中又被清空 / 弹层收不回去"
  // 300ms 延迟确保是"用户真的改了控制字段导致条件变了"，而不是瞬态抖动。
  // 同时加了 meaningfulChange 守卫：如果可见性/选项集没变就直接 skip。
  const clearTimerRef = useRef<number | null>(null);
  const lastFieldVisibleRef = useRef(fieldVisible);
  const lastAllowedKeyRef = useRef(allowedKey);
  useEffect(() => {
    if (!isEnumType || !onChange) return;

    const meaningfulChange =
      lastFieldVisibleRef.current !== fieldVisible ||
      lastAllowedKeyRef.current !== allowedKey;
    lastFieldVisibleRef.current = fieldVisible;
    lastAllowedKeyRef.current = allowedKey;

    if (!meaningfulChange) return;

    if (clearTimerRef.current != null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }

    const runClear = () => {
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
    };
    // 字段仍可见 & 当前值都合法 → 不需要任何清理，直接跳过
    if (fieldVisible) {
      if (field.type === 'enum') {
        const cv = value as string | undefined;
        if (!cv || allowedValueSet.has(cv)) return;
      } else if (field.type === 'multiEnum') {
        const cvs = Array.isArray(value) ? (value as string[]) : [];
        if (cvs.every((v) => allowedValueSet.has(v))) return;
      }
    }
    clearTimerRef.current = window.setTimeout(runClear, 300);

    return () => {
      if (clearTimerRef.current != null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
    };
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
      // [兼容性] 用原生 <select> 替代 Ant Design Select，
      // 彻底解决部分 Windows/国产浏览器中下拉面板打不开、选项点不上、
      // 弹层收不回去等问题。原生 select 的下拉由浏览器渲染，不依赖任何 JS/CSS。
      return (
        <select
          id={id}
          disabled={disabled}
          value={(displayValue as string) ?? ''}
          onChange={(e) => onChange?.(e.target.value || undefined)}
          onBlur={onBlur}
          className="servhub-native-select"
        >
          <option value="" disabled={field.isRequired}>
            {placeholder}
          </option>
          {filteredOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case 'multiEnum': {
      // [兼容性] 用 Checkbox.Group 替代 Ant Design Select multiple，
      // 不需要弹层，彻底避免下拉面板兼容性问题。
      const currentValues = Array.isArray(displayValue)
        ? (displayValue as string[])
        : [];
      return (
        <Checkbox.Group
          value={currentValues}
          onChange={(checkedValues) => onChange?.(checkedValues as string[])}
          disabled={disabled}
          className="servhub-multienum-group"
        >
          <div className="servhub-multienum-options">
            {filteredOptions.map((o) => (
              <Checkbox key={o.value} value={o.value}>
                {o.label}
              </Checkbox>
            ))}
          </div>
        </Checkbox.Group>
      );
    }
    case 'link':
      return (
        <ServhubSelect
          {...formProps}
          getPopupContainer={getServhubPopupContainer}
          dropdownClassName="servhub-dropdown"
          listHeight={256}
          virtual={false}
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
          style={{ fontFamily: 'inherit' }}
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
      const label = opt?.label ?? String(value);
      const linkEntity = field.options?.linkEntity;
      if (!linkEntity) return <span>{label}</span>;
      // 关联字段直接做成可点击的超链接，点开就是被关联记录的详情
      return (
        <Link
          to={`/record/${encodeURIComponent(linkEntity)}/${encodeURIComponent(String(value))}`}
          style={{ color: '#0085d0' }}
        >
          {label}
        </Link>
      );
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
            background: 'var(--servhub-fill)',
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
