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

const ServhubSelect = ((props: any) => {
  const {
    mode, showSearch, labelInValue, dropdownRender, tagRender,
    maxTagCount, maxTagTextLength, options, children, value,
    onChange, placeholder, allowClear, disabled, loading, ...rest
  } = props;

  const isSimple = !mode && !showSearch && !labelInValue && !dropdownRender
    && !tagRender && !maxTagCount && !maxTagTextLength;

  const resolvedOptions = useMemo<OptionItem[]>(() => {
    if (options && options.length > 0) return options as OptionItem[];
    if (children) return extractOptionsFromChildren(children);
    return [];
  }, [options, children]);

  if (isSimple) {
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
  }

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
}) as typeof AntSelect;

export default ServhubSelect;
