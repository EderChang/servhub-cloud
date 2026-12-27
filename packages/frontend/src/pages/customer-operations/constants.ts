import dayjs from 'dayjs';
import type {
  AcceptanceResult,
  MemberRole,
  MilestoneStatus,
  ProjectHealth,
  ProjectStage,
  TaskPriority,
  TaskStatus,
} from '../../api';

export const PROJECT_STAGE_META: Record<ProjectStage, { label: string; color: string; order: number }> = {
  initiation: { label: '启动', color: 'default', order: 1 },
  planning: { label: '规划', color: 'blue', order: 2 },
  execution: { label: '执行', color: 'processing', order: 3 },
  acceptance: { label: '验收', color: 'purple', order: 4 },
  closure: { label: '收尾', color: 'success', order: 5 },
};
export const PROJECT_STAGE_OPTIONS = Object.entries(PROJECT_STAGE_META)
  .sort((a, b) => a[1].order - b[1].order)
  .map(([value, meta]) => ({ value, label: meta.label }));

export const PROJECT_HEALTH_META: Record<ProjectHealth, { label: string; color: string }> = {
  healthy: { label: '健康', color: 'success' },
  watch: { label: '需关注', color: 'warning' },
  at_risk: { label: '有风险', color: 'error' },
  done: { label: '已完成', color: 'default' },
};

export const TASK_STATUS_META: Record<TaskStatus, { label: string; color: string }> = {
  todo: { label: '待开始', color: 'default' },
  in_progress: { label: '进行中', color: 'processing' },
  review: { label: '评审中', color: 'purple' },
  done: { label: '已完成', color: 'success' },
};
export const TASK_STATUS_ORDER: TaskStatus[] = ['todo', 'in_progress', 'review', 'done'];
export const TASK_STATUS_OPTIONS = TASK_STATUS_ORDER.map((value) => ({ value, label: TASK_STATUS_META[value].label }));

export const TASK_PRIORITY_META: Record<TaskPriority, { label: string; color: string }> = {
  low: { label: '低', color: 'blue' },
  medium: { label: '中', color: 'gold' },
  high: { label: '高', color: 'orange' },
  urgent: { label: '紧急', color: 'red' },
};
export const TASK_PRIORITY_OPTIONS = (Object.keys(TASK_PRIORITY_META) as TaskPriority[]).map((value) => ({
  value,
  label: TASK_PRIORITY_META[value].label,
}));

export const MEMBER_ROLE_META: Record<MemberRole, { label: string; color: string }> = {
  manager: { label: '项目经理', color: 'blue' },
  lead: { label: '负责人', color: 'geekblue' },
  member: { label: '项目成员', color: 'default' },
  qa: { label: '质量/质检', color: 'purple' },
  stakeholder: { label: '干系人', color: 'gold' },
};
export const MEMBER_ROLE_OPTIONS = (Object.keys(MEMBER_ROLE_META) as MemberRole[]).map((value) => ({
  value,
  label: MEMBER_ROLE_META[value].label,
}));

export const ACCEPTANCE_RESULT_META: Record<AcceptanceResult, { label: string; color: string }> = {
  passed: { label: '通过', color: 'success' },
  conditional: { label: '有条件通过', color: 'warning' },
  failed: { label: '未通过', color: 'error' },
};
export const ACCEPTANCE_RESULT_OPTIONS = (Object.keys(ACCEPTANCE_RESULT_META) as AcceptanceResult[]).map((value) => ({
  value,
  label: ACCEPTANCE_RESULT_META[value].label,
}));

export const MILESTONE_STATUS_META: Record<MilestoneStatus, { label: string; color: string }> = {
  completed: { label: '已完成', color: 'success' },
  overdue: { label: '已逾期', color: 'error' },
  in_progress: { label: '进行中', color: 'processing' },
  pending: { label: '待开始', color: 'default' },
};

export function formatMoney(value?: number | null) {
  return `¥${Math.round(Number(value) || 0).toLocaleString('zh-CN')}`;
}

export function formatDate(value?: string | null, fallback = '-') {
  return value ? dayjs(value).format('YYYY-MM-DD') : fallback;
}

export function hoursText(minutes?: number | null) {
  return `${Math.round(((Number(minutes) || 0) / 60) * 10) / 10}h`;
}

export function userNameOf(user: { lastName?: string | null; firstName?: string | null; username?: string } | null | undefined) {
  if (!user) return '';
  return [user.lastName, user.firstName].filter(Boolean).join('') || user.username || '';
}
