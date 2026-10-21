import React, { useMemo } from 'react';
import { Select as AntSelect } from 'antd';
import { getServhubPopupContainer } from '../utils/popupContainer';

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
 * ServhubSelect — 单选用原生 <select>，多选用 Ant Design Select
 *
 * 单选：浏览器原生下拉，零兼容性问题
 * 多选：Ant Design Select + getPopupContainer + virtual=false
 *       保留标签式多选交互，不用原生 <select multiple>（会展开挤在一起）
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

  // ── 多选：Ant Design Select（保留下拉标签式交互）──
  if (isMultiple) {
    return (
      <AntSelect
        {...props}
        getPopupContainer={getServhubPopupContainer}
        virtual={false}
        dropdownClassName={
          props.dropdownClassName
            ? `${props.dropdownClassName} servhub-dropdown`
            : 'servhub-dropdown'
        }
      />
    );
  }

  // ── 单选：需要下拉搜索时走 Ant Design Select，其余保持原生 <select> ──
  // 原实现单选一律渲染原生 select，showSearch/optionFilterProp 等被静默丢弃，
  // 员工、字段等长列表无法按关键字筛选。此处放行搜索场景。
  if (showSearch || labelInValue || dropdownRender) {
    return (
      <AntSelect
        {...props}
        getPopupContainer={getServhubPopupContainer}
        virtual={false}
        dropdownClassName={
          props.dropdownClassName
            ? `${props.dropdownClassName} servhub-dropdown`
            : 'servhub-dropdown'
        }
        onChange={(v: any, option: any) => onChange?.(v, option)}
      />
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
