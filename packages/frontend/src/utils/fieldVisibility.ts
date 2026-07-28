import type {
  FieldDef,
  FieldVisibilityCondition,
  FieldVisibilityRule,
  OptionFilterRule,
} from '@shared/types';

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  if (left === right) return true;
  if (left == null || right == null) return false;
  return String(left) === String(right);
}

function matchesCondition(
  condition: FieldVisibilityCondition,
  values: Record<string, unknown>,
): boolean {
  const currentValue = values[condition.field];

  switch (condition.operator) {
    case 'equals':
      return valuesEqual(currentValue, condition.value);
    case 'notEquals':
      return !valuesEqual(currentValue, condition.value);
    case 'includes':
      return Array.isArray(currentValue)
        ? currentValue.some((item) => valuesEqual(item, condition.value))
        : String(currentValue ?? '').includes(String(condition.value ?? ''));
    case 'notIncludes':
      return Array.isArray(currentValue)
        ? !currentValue.some((item) => valuesEqual(item, condition.value))
        : !String(currentValue ?? '').includes(String(condition.value ?? ''));
    case 'isEmpty':
      return isEmpty(currentValue);
    case 'isNotEmpty':
      return !isEmpty(currentValue);
    default:
      return true;
  }
}

export function isVisibilityRuleMatched(
  rule: FieldVisibilityRule | undefined,
  values: Record<string, unknown>,
): boolean {
  if (!rule || rule.conditions.length === 0) return true;
  const results = rule.conditions.map((condition) =>
    matchesCondition(condition, values),
  );
  return rule.mode === 'any'
    ? results.some(Boolean)
    : results.every(Boolean);
}

export function isFieldVisible(
  field: FieldDef,
  values: Record<string, unknown>,
): boolean {
  return isVisibilityRuleMatched(field.options?.visibilityRule, values);
}

/**
 * 根据条件筛选规则过滤枚举选项
 * 当 optionFilterRule 指定的控制字段值匹配某个映射时，只返回映射中列出的选项
 * 无匹配时根据 fallback 决定: 'showAll'(默认) 返回全部, 'showNone' 返回空数组
 */
export function getFilteredEnumOptions(
  field: FieldDef,
  values: Record<string, unknown>,
): Array<{ value: string; label: string; color?: string }> {
  const allOptions = field.options?.enumOptions ?? [];
  const rule: OptionFilterRule | undefined = field.options?.optionFilterRule;

  if (!rule || !rule.field || !rule.mappings || rule.mappings.length === 0) {
    return allOptions;
  }

  const controlValue = values[rule.field];
  const controlStr = controlValue == null ? '' : String(controlValue);

  // 找到所有匹配的映射, 合并它们的选项 (去重)
  const matched = rule.mappings.filter(
    (m) => m.whenValue === controlStr,
  );

  if (matched.length === 0) {
    return rule.fallback === 'showNone' ? [] : allOptions;
  }

  const allowedValues = new Set<string>();
  for (const m of matched) {
    for (const v of m.showOptions) {
      allowedValues.add(v);
    }
  }

  return allOptions.filter((o) => allowedValues.has(o.value));
}
