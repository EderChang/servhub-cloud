// 通用工具函数
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.extend(customParseFormat);
dayjs.locale('zh-cn');

// 格式化日期时间
export function formatDateTime(value?: string | Date | null): string {
  if (!value) return '-';
  const d = dayjs(value);
  if (!d.isValid()) return '-';
  return d.format('YYYY-MM-DD HH:mm');
}

export function formatDate(value?: string | Date | null): string {
  if (!value) return '-';
  const d = dayjs(value);
  if (!d.isValid()) return '-';
  return d.format('YYYY-MM-DD');
}

export function fromNow(value?: string | Date | null): string {
  if (!value) return '-';
  const d = dayjs(value);
  if (!d.isValid()) return '-';
  return d.fromNow();
}

// 用户全名
export function fullName(user?: {
  firstName?: string | null;
  lastName?: string | null;
  username?: string;
} | null): string {
  if (!user) return '-';
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  if (!first && !last) return user.username || '-';
  // 中文姓名：库里的 lastName 是姓、firstName 是名，需按「姓名」顺序且不加空格
  const hasCjk = /[\u4e00-\u9fa5]/.test(first + last);
  if (hasCjk) return `${last}${first}`.trim();
  return `${first} ${last}`.trim();
}

// 文件大小格式化
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// 状态颜色映射 (工单) - 与后端种子数据 enumOptions 对齐
export const STATUS_COLORS: Record<string, string> = {
  open: 'warning',
  inProgress: 'processing',
  pending: 'default',
  resolved: 'success',
  closed: 'default',
  reopened: 'error',
};

export const PRIORITY_COLORS: Record<string, string> = {
  low: 'default',
  medium: 'blue',
  high: 'orange',
  urgent: 'red',
};

export const STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  inProgress: '处理中',
  pending: '挂起',
  resolved: '已解决',
  closed: '已关闭',
  reopened: '已重开',
};

export const PRIORITY_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

// 字段类型标签
export const FIELD_TYPE_LABELS: Record<string, string> = {
  varchar: '单行文本',
  text: '多行文本',
  int: '整数',
  float: '浮点数',
  bool: '布尔',
  date: '日期',
  datetime: '日期时间',
  enum: '单选枚举',
  multiEnum: '多选枚举',
  email: '邮箱',
  phone: '电话',
  url: 'URL',
  json: 'JSON',
  link: '关联实体',
  currency: '货币',
  autoNumber: '自动编号',
  formula: '公式',
};

// 数据范围标签
export const DATA_SCOPE_LABELS: Record<string, string> = {
  self: '仅自己',
  team: '团队',
  all: '全部',
};

// 权限操作标签
export const ACTION_LABELS: Record<string, string> = {
  create: '创建',
  read: '查看',
  update: '编辑',
  delete: '删除',
  export: '导出',
  assign: '分配',
  share: '分享',
};

// 工作流触发类型标签
export const WORKFLOW_TRIGGER_LABELS: Record<string, string> = {
  recordCreated: '创建记录后',
  recordUpdated: '更新记录后',
  recordDeleted: '删除记录后',
  fieldChanged: '字段变更后',
  statusChanged: '状态变更后',
  scheduled: '定时触发',
  manual: '手动触发',
};

// 工作流动作类型标签
export const WORKFLOW_ACTION_LABELS: Record<string, string> = {
  updateField: '更新字段',
  assignTo: '分配给用户',
  assignToTeam: '分配给团队',
  sendEmail: '发送邮件',
  createRecord: '创建记录',
  createTask: '创建任务',
  webhook: '调用 Webhook',
  apiCall: '调用外部 API',
  changeStatus: '变更状态',
  addComment: '添加评论',
  notify: '通知用户',
};

// 条件操作符标签
export const OPERATOR_LABELS: Record<string, string> = {
  equals: '等于',
  notEquals: '不等于',
  contains: '包含',
  notContains: '不包含',
  startsWith: '开始于',
  endsWith: '结束于',
  greaterThan: '大于',
  lessThan: '小于',
  greaterThanOrEqual: '大于等于',
  lessThanOrEqual: '小于等于',
  isEmpty: '为空',
  isNotEmpty: '不为空',
  in: '在...之中',
  notIn: '不在...之中',
  between: '介于',
};

// 下载 Blob
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 复制文本到剪贴板（兼容非 HTTPS 环境）
export async function copyToClipboard(text: string): Promise<boolean> {
  // 优先使用 Clipboard API（需 HTTPS 或 localhost）
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回退到 execCommand
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

// 用户头像文字
export function getAvatarText(name?: string): string {
  if (!name) return '?';
  const chars = name.trim().split(/\s+/);
  if (chars.length >= 2) return chars[0][0] + chars[1][0];
  return name[0].toUpperCase();
}

// 颜色生成 (用于头像背景色)
const AVATAR_COLORS = ['#f56a00', '#7265e6', '#ffbf00', '#1677ff', '#1677ff', '#87d068'];
export function getAvatarColor(id?: string): string {
  if (!id) return AVATAR_COLORS[0];
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
