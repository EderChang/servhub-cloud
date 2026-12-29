// 与 Prisma schema 保持一致

import type {
  FieldType,
  LayoutType,
  DataScope,
  PermissionAction,
  WorkflowTriggerType,
  WorkflowActionType,
  ConditionOperator,
  UserStatus,
} from '../constants/index.js';
export interface BaseEntity {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface PaginationQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  orderBy?: string;
  orderDir?: 'asc' | 'desc';
}

export interface FilterRule {
  field: string;
  operator: ConditionOperator;
  value: unknown;
}

export interface QueryParams extends PaginationQuery {
  filters?: FilterRule[];
}
export interface User extends BaseEntity {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  avatar?: string | null;
  status: UserStatus;
  lastLoginAt?: string | null;
  roles: Role[];
  teams: Team[];
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  /** 头像 data URL；后端 /auth/me 与登录响应都会下发 */
  avatar?: string | null;
  /** 性别：/auth/me 从关联员工档案读取的 gender（'male' | 'female' | 'unknown'）；缺失时前端显示中性占位 */
  gender?: string | null;
  roles: string[];
  permissions: Permission[];
  /** 服务端认定的租户归属；single 模式恒为 _default */
  tenantId?: string;
}

export interface Role extends BaseEntity {
  name: string;
  label: string;
  description?: string | null;
  dataScope?: DataScope | null;
  isSystem: boolean;
  isProtected?: boolean;
}

export interface Team extends BaseEntity {
  name: string;
  description?: string | null;
  members: TeamMember[];
}

export interface TeamMember {
  userId: string;
  teamId: string;
  role: 'member' | 'leader';
  user?: User;
}

export interface Permission {
  entity: string;
  action: PermissionAction;
  scope?: DataScope | null;
}
export interface CopyTemplateConfig {
  enabled: boolean;
  template: string;
  fields?: string[];
  separator?: string;
}

export interface EmailTemplateConfig {
  id: string;
  name: string;
  toField?: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
}

/**
 * 工单 OCR 字段映射：键为 OCR 预置字段 key（name/phone/email/company/address/idCard/date/amount/
 * number/url/productName/orderNumber/trackingNumber/expressCompany/sku/platform）或 rawText（完整识别文本），
 * 值为目标工单字段名；null/空 表示不回填。
 */
export interface OcrFieldMappingConfig {
  [presetKey: string]: string | null | undefined;
  rawText?: string | null;
}

export interface EntityDef extends BaseEntity {
  name: string;            // 唯一标识，如 'Ticket', 'Customer'
  label: string;           // 中文标签，如 '工单'
  labelSingular: string;   // 单数形式
  labelPlural: string;     // 复数形式
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  isSystem: boolean;
  isActive: boolean;
  fields: FieldDef[];
  layouts: LayoutDef[];
  options?: {
    copyTemplate?: CopyTemplateConfig;
    emailTemplates?: EmailTemplateConfig[];
    ocrFieldMapping?: OcrFieldMappingConfig;
    [key: string]: unknown;
  } | null;
}

export interface FieldDef extends BaseEntity {
  entityId: string;
  name: string;            // 字段名，如 'subject'
  label: string;           // 显示标签
  type: FieldType;
  isRequired: boolean;
  isUnique: boolean;
  isSearchable: boolean;
  isAudited: boolean;      // 是否记录变更历史
  defaultValue?: unknown;
  options?: FieldOptions | null; // enum 选项、link 实体引用、formula 等
  maxLength?: number | null;
  minLength?: number | null;
  validationPattern?: string | null;
  description?: string | null;
  order: number;
}

export interface FieldOptions {
  // enum / multiEnum 选项
  enumOptions?: Array<{ value: string; label: string; color?: string }>;
  // link 字段关联的实体
  linkEntity?: string;
  // linkMultiple 关联
  linkMultiple?: boolean;
  // currency 货币类型
  currency?: string;
  // autoNumber 自动编号格式
  autoNumberPrefix?: string;
  autoNumberPadding?: number;
  // formula 表达式
  formula?: string;
  // 字段依赖
  dependsOn?: string[];
  // 条件显示
  visibilityRule?: FieldVisibilityRule;
  // 条件筛选选项 (enum/multiEnum 专用)
  optionFilterRule?: OptionFilterRule;
}

export interface OptionFilterMapping {
  whenValue: string;
  showOptions: string[];
}

export interface OptionFilterRule {
  // 控制字段 name
  field: string;
  mappings: OptionFilterMapping[];
  fallback?: 'showAll' | 'showNone';
}

export type FieldVisibilityOperator =
  | 'equals'
  | 'notEquals'
  | 'includes'
  | 'notIncludes'
  | 'isEmpty'
  | 'isNotEmpty';

export interface FieldVisibilityCondition {
  field: string;
  operator: FieldVisibilityOperator;
  value?: unknown;
}

export interface FieldVisibilityRule {
  mode: 'all' | 'any';
  conditions: FieldVisibilityCondition[];
}

export interface LayoutDef extends BaseEntity {
  entityId: string;
  type: LayoutType;
  name: string;
  panels: LayoutPanel[] | ListLayoutConfig;
  isDefault: boolean;
  sidebar?: SidebarConfig;
}

export interface LayoutPanel {
  label?: string;
  columns: number;        // 1, 2, 3 列布局
  rows: LayoutRow[];
}

export interface LayoutRow {
  cells: LayoutCell[];
}

export interface LayoutCell {
  field: string;
  colspan?: number;       // 跨列数
  labelOverride?: string;
  isReadOnly?: boolean;
  isHidden?: boolean;
  isRequiredOverride?: boolean;
}

// 列表视图列
export interface ListColumn {
  field: string;
  label?: string;
  width?: number;
  isSortable?: boolean;
  isLink?: boolean;       // 是否点击跳转详情
}

export interface ListLayoutConfig {
  columns: ListColumn[];
}

// 侧边栏配置
export interface SidebarGroupConfig {
  label: string;
  /** 字段名列表：系统字段、实体业务字段，或 __activity_log（活动记录区块） */
  fields: string[];
}

export interface SidebarConfig {
  enabled: boolean;
  width?: number;
  panelLabels?: string[];
  showSystemFields?: boolean;
  systemFieldGroups?: Array<{
    label: string;
    fields: string[];
  }>;
  /** 侧边栏分组配置（新）：每个分组渲染为一张卡片，可见即所得 */
  groups?: SidebarGroupConfig[];
}
export interface DynamicRecord {
  id: string;
  name: string;
  data: Record<string, unknown>;
  assignedTeamId?: string | null;
  assignedTeam?: Team | null;
  assignedToId?: string | null;
  assignedTo?: User | null;
  createdBy?: User | null;
  createdById?: string | null;
  updatedById?: string | null;
  createdAt: string;
  updatedAt: string;
  syncedRecords?: SyncedRecordSummary[];
}

export interface RecordSyncTarget {
  entityName: string;
  data: Record<string, unknown>;
}

export interface SyncedRecordSummary {
  entityName: string;
  entityLabel: string;
  id: string;
  name: string;
}
export interface Workflow extends BaseEntity {
  name: string;
  description?: string | null;
  entityId: string;
  triggerType: WorkflowTriggerType;
  triggerConditions: WorkflowCondition[];
  conditions: WorkflowCondition[];  // 主条件
  actions: WorkflowAction[];
  isActive: boolean;
  isSystem: boolean;
  executionOrder: number;
}

export interface WorkflowCondition {
  field: string;
  operator: ConditionOperator;
  value: unknown;
  logic?: 'and' | 'or';  // 与上一条件的逻辑关系
}

export interface WorkflowAction {
  type: WorkflowActionType;
  config: WorkflowActionConfig;
  order: number;
}

export interface WorkflowActionConfig {
  // updateField
  field?: string;
  value?: unknown;
  // assignTo
  userId?: string;
  // assignToTeam
  teamId?: string;
  // sendEmail
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  emailBody?: string;
  templateId?: string;
  // createRecord
  entityName?: string;
  recordData?: Record<string, unknown>;
  // webhook
  url?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  // apiCall
  apiConfig?: Record<string, unknown>;
  // changeStatus
  status?: string;
  // addComment
  comment?: string;
  // notify
  userIds?: string[];
  message?: string;
}

export interface WorkflowLog extends BaseEntity {
  workflowId: string;
  workflowName?: string;
  recordId: string;
  entityName: string;
  status: 'success' | 'failed' | 'skipped';
  message?: string;
  actions: WorkflowLogAction[];
  duration: number;
}

export interface WorkflowLogAction {
  type: WorkflowActionType;
  status: 'success' | 'failed' | 'skipped';
  message?: string;
  result?: unknown;
}
export interface ApiUser extends BaseEntity {
  name: string;
  description?: string | null;
  token: string;          // 仅创建时返回完整 token
  tokenPrefix: string;    // 存储 token 前几位用于识别
  isActive: boolean;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  scopes: ApiUserScope[];
}

export interface ApiUserScope {
  entity: string;         // 实体名，'*' 表示全部（含后续新增实体）
  // '*' 表示全部操作：全平台接入用 { entity: '*', actions: ['*'], scope: 'all' }，
  // 之后新增的接口/实体无需重新配置即自动可接入
  actions: Array<PermissionAction | '*'>;
  scope: DataScope;
}
export interface Activity extends BaseEntity {
  entityType: string;
  entityId: string;
  type: string;            // 'create', 'update', 'delete', 'comment', 'assign', 'workflow' 等
  description: string;
  data?: Record<string, unknown> | null;
  userId?: string | null;
  user?: User | null;
}
export interface Attachment extends BaseEntity {
  name: string;
  mimeType: string;
  size: number;
  path: string;
  relatedEntityType: string;
  relatedEntityId: string;
  uploadedById?: string | null;
}
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUser;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ValidationError {
  field: string;
  message: string;
}
