/**
 * 在线咨询（客户咨询窗口 / 客服接待窗口）运行配置。
 *
 * 配置统一存在 Setting 表（key = chat.settings，type = json），
 * 访客端「客户咨询窗口」与服务端共用同一份配置；坐席端可在接待台里修改。
 */

export interface ChatWorkingHours {
  /** 服务日：1=周一 … 7=周日 */
  days: number[];
  /** HH:mm */
  start: string;
  /** HH:mm */
  end: string;
}

/** 访客发起咨询前的表单字段类型 */
export type ChatFormFieldType = 'text' | 'phone' | 'email' | 'textarea' | 'select';

/**
 * 访客表单字段：可在接待台「客户窗口设置」中增删改，
 * customerField 指向客户实体（Customer）字段名，填写的值会同步写入/新建客户记录。
 */
export interface ChatFormField {
  key: string;
  label: string;
  type: ChatFormFieldType;
  required: boolean;
  placeholder: string;
  /** type=select 时的候选项 */
  options: string[];
  /** 映射到 Customer 实体字段；为空表示只记录在会话里，不写客户 */
  customerField: string;
}

export interface ChatSettings {
  /** 窗口标题 */
  title: string;
  /** 窗口副标题 / 服务承诺 */
  subtitle: string;
  /** 首条欢迎语（客服发出） */
  welcome: string;
  /** 常见问题快捷提问（访客点选即发送） */
  quickQuestions: string[];
  /** 新会话自动分配给当前负载最低的在线坐席 */
  autoAssign: boolean;
  /** 单个坐席同时接待上限 */
  maxSessionsPerAgent: number;
  /** 人工在线时段 */
  workingHours: ChatWorkingHours;
  /** 非服务时段的留言提示 */
  offlineMessage: string;
  /** 是否开启满意度评价 */
  ratingEnabled: boolean;
  /** 评价标签 */
  ratingTags: string[];
  /** 品牌名（窗口头部） */
  brandName: string;
  /** 品牌标识（窗口头部，相对 public 的路径或完整 URL） */
  brandLogo: string;
  /** 访客发起咨询前的表单字段 */
  formFields: ChatFormField[];
}

export const CHAT_SETTINGS_KEY = 'chat.settings';

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  title: '在线咨询',
  subtitle: '工作日 09:00-21:00 人工在线，其他时间留言必回',
  welcome: '您好，这里是客策 ServHub 客服中心，请问有什么可以帮您？',
  quickQuestions: [
    '产品包含哪些模块？',
    '支持私有化部署吗？',
    '报价怎么算？',
    '能对接现有工单和呼叫中心系统吗？',
  ],
  autoAssign: false,
  maxSessionsPerAgent: 5,
  workingHours: { days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '21:00' },
  offlineMessage:
    '当前不在人工服务时段，您可以先描述问题并留下联系方式，我们会在下一个服务时段第一时间联系您。',
  ratingEnabled: true,
  ratingTags: ['响应及时', '专业耐心', '问题解决', '态度友好'],
  brandName: '客策 ServHub',
  brandLogo: '/brand/logo.png',
  formFields: [
    {
      key: 'name',
      label: '称呼',
      type: 'text',
      required: false,
      placeholder: '怎么称呼您（选填）',
      options: [],
      customerField: 'customerName',
    },
    {
      key: 'phone',
      label: '手机号',
      type: 'phone',
      required: false,
      placeholder: '手机号（选填）',
      options: [],
      customerField: 'phone',
    },
    {
      key: 'company',
      label: '公司',
      type: 'text',
      required: false,
      placeholder: '公司名称（选填）',
      options: [],
      customerField: 'company',
    },
    {
      key: 'message',
      label: '问题描述',
      type: 'textarea',
      required: false,
      placeholder: '请简单描述您的问题，客服接入后会直接看到这段描述',
      options: [],
      customerField: '',
    },
  ],
};

function toStringArray(value: unknown, fallback: string[], limit = 20): string[] {
  if (!Array.isArray(value)) return fallback;
  const list = value
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, limit);
  return list.length > 0 ? list : fallback;
}

function toText(value: unknown, fallback: string, maxLength: number): string {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function toBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fallback;
}

function toInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

const FORM_FIELD_TYPES: ChatFormFieldType[] = ['text', 'phone', 'email', 'textarea', 'select'];

function toFormFields(value: unknown, fallback: ChatFormField[]): ChatFormField[] {
  if (!Array.isArray(value)) return fallback;
  const seen = new Set<string>();
  const fields: ChatFormField[] = [];
  value.slice(0, 12).forEach((item, index) => {
    const raw = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const label = toText(raw.label, '', 20);
    if (!label) return;
    const rawKey = String(raw.key ?? '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 32);
    const key = rawKey || `field${index + 1}`;
    if (seen.has(key)) return;
    seen.add(key);
    const type = FORM_FIELD_TYPES.includes(raw.type as ChatFormFieldType)
      ? (raw.type as ChatFormFieldType)
      : 'text';
    fields.push({
      key,
      label,
      type,
      required: toBool(raw.required, false),
      placeholder: toText(raw.placeholder, '', 60),
      options: Array.isArray(raw.options)
        ? raw.options.map((option) => String(option ?? '').trim()).filter(Boolean).slice(0, 20)
        : [],
      customerField: /^[A-Za-z0-9_]*$/.test(String(raw.customerField ?? ''))
        ? String(raw.customerField ?? '').slice(0, 40)
        : '',
    });
  });
  return fields;
}

/** 前端可能传部分字段（只改欢迎语等），这里逐字段兜底，避免脏配置写坏窗口 */
export function normalizeChatSettings(input: unknown): ChatSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const hoursRaw = (raw.workingHours && typeof raw.workingHours === 'object'
    ? raw.workingHours
    : {}) as Record<string, unknown>;
  const days = Array.isArray(hoursRaw.days)
    ? hoursRaw.days
        .map((day) => Number(day))
        .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7)
    : DEFAULT_CHAT_SETTINGS.workingHours.days;

  return {
    title: toText(raw.title, DEFAULT_CHAT_SETTINGS.title, 30),
    subtitle: toText(raw.subtitle, DEFAULT_CHAT_SETTINGS.subtitle, 120),
    welcome: toText(raw.welcome, DEFAULT_CHAT_SETTINGS.welcome, 500),
    quickQuestions: toStringArray(
      raw.quickQuestions,
      DEFAULT_CHAT_SETTINGS.quickQuestions,
      8,
    ),
    autoAssign: toBool(raw.autoAssign, DEFAULT_CHAT_SETTINGS.autoAssign),
    maxSessionsPerAgent: toInt(
      raw.maxSessionsPerAgent,
      DEFAULT_CHAT_SETTINGS.maxSessionsPerAgent,
      1,
      50,
    ),
    workingHours: {
      days: days.length > 0 ? Array.from(new Set(days)).sort((a, b) => a - b) : DEFAULT_CHAT_SETTINGS.workingHours.days,
      start: /^\d{2}:\d{2}$/.test(String(hoursRaw.start ?? ''))
        ? String(hoursRaw.start)
        : DEFAULT_CHAT_SETTINGS.workingHours.start,
      end: /^\d{2}:\d{2}$/.test(String(hoursRaw.end ?? ''))
        ? String(hoursRaw.end)
        : DEFAULT_CHAT_SETTINGS.workingHours.end,
    },
    offlineMessage: toText(raw.offlineMessage, DEFAULT_CHAT_SETTINGS.offlineMessage, 500),
    ratingEnabled: toBool(raw.ratingEnabled, DEFAULT_CHAT_SETTINGS.ratingEnabled),
    ratingTags: toStringArray(raw.ratingTags, DEFAULT_CHAT_SETTINGS.ratingTags, 8),
    brandName: toText(raw.brandName, DEFAULT_CHAT_SETTINGS.brandName, 30),
    brandLogo: toText(raw.brandLogo, DEFAULT_CHAT_SETTINGS.brandLogo, 500),
    formFields: toFormFields(raw.formFields, DEFAULT_CHAT_SETTINGS.formFields),
  };
}

/** 判断当前时刻是否在人工服务时段内（按服务器本地时区） */
export function isWithinWorkingHours(settings: ChatSettings, at: Date = new Date()): boolean {
  const day = at.getDay() === 0 ? 7 : at.getDay();
  if (!settings.workingHours.days.includes(day)) return false;
  const minutes = at.getHours() * 60 + at.getMinutes();
  const [startH, startM] = settings.workingHours.start.split(':').map(Number);
  const [endH, endM] = settings.workingHours.end.split(':').map(Number);
  const start = startH * 60 + startM;
  const end = endH * 60 + endM;
  if (start === end) return true;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** 在线坐席心跳有效期：超过该时长未活跃视为离线 */
export const AGENT_ONLINE_TTL_MS = 5 * 60 * 1000;

/** 访客消息里最多保留的字符数 */
export const MAX_MESSAGE_LENGTH = 2000;
