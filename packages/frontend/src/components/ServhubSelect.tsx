import React, { useMemo, useState } from 'react';
import { Select as AntSelect } from 'antd';

interface OptionItem {
  label: React.ReactNode;
  value: React.Key;
  disabled?: boolean;
}

function extractOptionsFromChildren(children: React.ReactNode): OptionItem[] {
  const opts: OptionItem[] = [];
  React.Children.forEach(children, (child) => {
    if (React.isValidElement(child)) {
      const p = child.props as any;
      opts.push({ label: p.children, value: p.value, disabled: p.disabled });
    }
  });
  return opts;
}

/**
 * ServhubSelect — 全部使用原生 <select>，彻底解决所有浏览器兼容性问题。
 * - 简单单选 → 原生 <select>
 * - 多选（mode="multiple" 或 mode="tags"）→ 原生 <select multiple>
 * - showSearch → 原生 <select>（不支持搜索，但保证能打开）
 */
const ServhubSelect = ((props: any) => {
  const {
    mode, showSearch, labelInValue, dropdownRender, tagRender,
    maxTagCount, maxTagTextLength, options, children, value,
    onChange, placeholder, allowClear, disabled, loading, ...rest
  } = props;

  const isMultiple = mode === 'multiple' || mode === 'tags';

  const resolvedOptions = useMemo<OptionItem[]>(() => {
    if (options && options.length > 0) return options as OptionItem[];
    if (children) return extractOptionsFromChildren(children);
    return [];
  }, [options, children]);

  // ── 多选：原生 <select multiple> ──
  if (isMultiple) {
    const currentValues: string[] = Array.isArray(value)
      ? value.map((v: any) => String(v))
      : [];

    return (
      <select
        multiple
        id={rest.id}
        name={rest.name}
        className="servhub-native-select servhub-native-select-multi"
        style={rest.style}
        disabled={disabled || loading}
        value={currentValues}
        onChange={(e) => {
          const selected = Array.from(e.target.selectedOptions).map((o) => o.value);
          onChange?.(selected, undefined);
        }}
        onBlur={rest.onBlur}
        onFocus={rest.onFocus}
        size={Math.min(resolvedOptions.length + 1, 6)}
      >
        {allowClear && (
          <option value="">{placeholder || '清除选择'}</option>
        )}
        {resolvedOptions.map((o) => (
          <option key={o.value} value={o.value as string | number} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  // ── 单选：原生 <select> ──
  return (
    <select
      id={rest.id}
      name={rest.name}
      className="servhub-native-select"
      style={rest.style}
      disabled={disabled || loading}
      value={value ?? ''}
      onChange={(e) => {
        const v = e.target.value || undefined;
        onChange?.(v, undefined);
      }}
      onBlur={rest.onBlur}
      onFocus={rest.onFocus}
    >
      {(placeholder || allowClear) && (
        <option value="" disabled={!allowClear}>
          {placeholder || '请选择'}
        </option>
      )}
      {resolvedOptions.map((o) => (
        <option key={o.value} value={o.value as string | number} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}) as typeof AntSelect;

export default ServhubSelect;
