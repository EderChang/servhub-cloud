// 通用工具函数
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.extend(customParseFormat);
dayjs.locale('zh-cn');

let uuidFallbackCounter = 0;

/** 旧浏览器回退：基于时间、计数与 xorshift 生成字节，避免使用 Math.random */
function fillFallbackBytes(bytes: Uint8Array): void {
  uuidFallbackCounter = (uuidFallbackCounter + 1) % 65535;
  const perf = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? Math.floor(performance.now() * 1000)
    : 0;
  let state = (Date.now() ^ (perf << 8) ^ (uuidFallbackCounter * 2654435761)) >>> 0;
  if (state === 0) state = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    bytes[i] = state & 0xff;
  }
}

// 生成 UUID：优先原生 randomUUID，旧版浏览器/非安全上下文使用 getRandomValues 或确定性回退
export function createUuid(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch { /* 回退 */ }
  const bytes = new Uint8Array(16);
  try {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      fillFallbackBytes(bytes);
    }
  } catch {
    fillFallbackBytes(bytes);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 动态视口高度表达式：支持 dvh 的浏览器用 dvh，旧浏览器回退 100vh */
export function viewportHeightCss(offset = '0px'): string {
  let supportsDvh = false;
  try {
    supportsDvh = typeof CSS !== 'undefined'
      && typeof CSS.supports === 'function'
      && CSS.supports('height', '100dvh');
  } catch { supportsDvh = false; }
  return supportsDvh ? `calc(100dvh - ${offset})` : `calc(100vh - ${offset})`;
}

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

// 常见复姓：拆分姓名时优先按复姓切分
const COMPOUND_SURNAMES = [
  '欧阳', '太史', '端木', '上官', '司马', '东方', '独孤', '南宫', '万俟', '闻人',
  '夏侯', '诸葛', '尉迟', '公羊', '赫连', '澹台', '皇甫', '宗政', '濮阳', '公冶',
  '太叔', '申屠', '公孙', '慕容', '仲孙', '钟离', '长孙', '宇文', '司徒', '鲜于',
  '司空', '闾丘', '子车', '亓官', '司寇', '巫马', '公西', '颛孙', '壤驷', '公良',
  '漆雕', '乐正', '宰父', '谷梁', '拓跋', '夹谷', '轩辕', '令狐', '段干', '百里',
  '呼延', '东郭', '南门', '羊舌', '微生', '梁丘', '左丘', '东门', '西门', '南荣',
  '第五', '公乘', '即墨', '达奚', '褚师',
];

/** 把合写的姓名拆成「姓 / 名」：支持常见复姓，单字姓名名部分为空 */
export function splitFullName(fullName?: string | null): { surname: string; givenName: string } {
  const value = (fullName ?? '').trim();
  if (!value) return { surname: '', givenName: '' };
  // 英文 / 外文姓名按空格拆分（最后一段为姓），中文按复姓优先拆
  if (/\s/.test(value)) {
    const parts = value.split(/\s+/);
    return { surname: parts[parts.length - 1], givenName: parts.slice(0, -1).join(' ') };
  }
  const compound = COMPOUND_SURNAMES.find((item) => value.startsWith(item) && value.length > item.length);
  if (compound) return { surname: compound, givenName: value.slice(compound.length) };
  return { surname: value.slice(0, 1), givenName: value.slice(1) };
}

/** 把「姓 / 名」合并成完整姓名：中文直接相连，外文按「名 姓」用空格连接 */
export function joinFullName(surname?: string | null, givenName?: string | null): string {
  const last = (surname ?? '').trim();
  const first = (givenName ?? '').trim();
  if (!first) return last;
  if (!last) return first;
  if (/[A-Za-z]/.test(last + first)) return `${first} ${last}`;
  return `${last}${first}`;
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

const VI_TAG_PRESETS = new Set([
  'blue', 'geekblue', 'cyan', 'processing',
  'green', 'success', 'lime',
  'gold', 'orange', 'warning', 'volcano',
  'red', 'error', 'magenta',
  'purple', 'default',
]);

/**
 * 将十六进制 / 预设颜色统一收敛为 VI 标签的语义色名。
 * 默认 AntD 调色板（#faad14、#52c41a、#1677ff 等）会按色相归入蓝 / 绿 / 琥珀 / 砖红 / 紫。
 */
export function viTagColor(color?: string | null): string {
  const value = String(color ?? '').trim();
  if (!value) return 'default';
  const lower = value.toLowerCase();
  if (VI_TAG_PRESETS.has(lower)) return lower;
  const hex = lower.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!hex) return 'default';
  const raw = hex[1].length === 3 ? hex[1].split('').map((ch) => ch + ch).join('') : hex[1];
  const r = Number.parseInt(raw.slice(0, 2), 16) / 255;
  const g = Number.parseInt(raw.slice(2, 4), 16) / 255;
  const b = Number.parseInt(raw.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.08) return 'default';
  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 340) return 'red';
  if (hue < 70) return 'warning';
  if (hue < 170) return 'success';
  if (hue < 250) return 'blue';
  return 'purple';
}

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
const AVATAR_COLORS = ['#f56a00', '#7265e6', '#ffbf00', '#0085d0', '#0085d0', '#87d068'];
export function getAvatarColor(id?: string): string {
  if (!id) return AVATAR_COLORS[0];
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
