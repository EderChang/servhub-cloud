import type {
  FieldDef,
  FieldVisibilityCondition,
  FieldVisibilityRule,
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
