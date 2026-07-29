// 核心类型定义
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

// ============ 基础类型 ============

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

// ============ 用户系统 ============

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
  roles: string[];
  permissions: Permission[];
}

export interface Role extends BaseEntity {
  name: string;
  label: string;
  description?: string | null;
  dataScope: DataScope;
  isSystem: boolean;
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
  scope: DataScope;
}

// ============ 实体构建器 ============

export interface CopyTemplateConfig {
  /** 是否启用复制功能 */
  enabled: boolean;
  /** 复制模板，支持 {{fieldName}} 占位符，如 "工单: {{subject}}\n状态: {{status}}" */
  template: string;
  /** 要复制的字段列表（用于自动生成模板或校验） */
  fields?: string[];
  /** 字段分隔符（模板为空时使用） */
  separator?: string;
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
  /** 实体级选项配置（复制模板等） */
  options?: {
    copyTemplate?: CopyTemplateConfig;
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
  // 映射: 控制字段值 → 允许显示的选项 value 列表
  mappings: OptionFilterMapping[];
  // 无匹配时: 'showAll' = 显示全部选项, 'showNone' = 不显示任何选项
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
  /** 侧边栏配置（仅 detail/edit 类型布局） */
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
export interface SidebarConfig {
  /** 是否启用侧边栏 */
  enabled: boolean;
  /** 侧边栏宽度（占比，默认 8/24） */
  width?: number;
  /** 侧边栏中显示的面板（引用 panels 中的 label 或 id） */
  panelLabels?: string[];
  /** 是否显示系统字段（状态、优先级、分配信息等） */
  showSystemFields?: boolean;
  /** 系统字段分组配置 */
  systemFieldGroups?: Array<{
    label: string;
    fields: string[];
  }>;
}

// ============ 动态记录 ============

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

// ============ 工作流 ============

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

// ============ API 用户 ============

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
  entity: string;         // 实体名，'*' 表示全部
  actions: PermissionAction[];
  scope: DataScope;
}

// ============ 活动 / 审计 ============

export interface Activity extends BaseEntity {
  entityType: string;
  entityId: string;
  type: string;            // 'create', 'update', 'delete', 'comment', 'assign', 'workflow' 等
  description: string;
  data?: Record<string, unknown> | null;
  userId?: string | null;
  user?: User | null;
}

// ============ 附件 ============

export interface Attachment extends BaseEntity {
  name: string;
  mimeType: string;
  size: number;
  path: string;
  relatedEntityType: string;
  relatedEntityId: string;
  uploadedById?: string | null;
}

// ============ 认证 ============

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

// ============ 通用响应 ============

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
