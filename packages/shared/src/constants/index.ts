// 系统常量定义

// 字段类型枚举
export const FIELD_TYPES = [
  'varchar',      // 单行文本
  'text',         // 多行文本
  'int',          // 整数
  'float',        // 浮点数
  'bool',         // 布尔
  'date',         // 日期
  'datetime',     // 日期时间
  'enum',         // 单选枚举
  'multiEnum',    // 多选枚举
  'email',        // 邮箱
  'phone',        // 电话
  'url',          // URL
  'json',         // JSON 对象
  'link',         // 关联其他实体
  'currency',     // 货币
  'autoNumber',   // 自动编号
  'formula',      // 公式字段
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

// 布局类型
export const LAYOUT_TYPES = ['detail', 'edit', 'list', 'massUpdate'] as const;
export type LayoutType = (typeof LAYOUT_TYPES)[number];

// 数据范围
export const DATA_SCOPES = ['self', 'team', 'all'] as const;
export type DataScope = (typeof DATA_SCOPES)[number];

// 操作类型
export const PERMISSION_ACTIONS = ['create', 'read', 'update', 'delete', 'export', 'assign', 'share'] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

// 工作流触发类型
export const WORKFLOW_TRIGGERS = [
  'recordCreated',       // 创建记录后
  'recordUpdated',       // 更新记录后
  'recordDeleted',       // 删除记录后
  'fieldChanged',        // 字段变更后
  'statusChanged',       // 状态变更后
  'scheduled',           // 定时触发
  'manual',              // 手动触发
] as const;
export type WorkflowTriggerType = (typeof WORKFLOW_TRIGGERS)[number];

// 工作流动作类型
export const WORKFLOW_ACTIONS = [
  'updateField',         // 更新字段
  'assignTo',            // 分配给
  'assignToTeam',        // 分配给团队
  'sendEmail',           // 发送邮件
  'createRecord',        // 创建记录
  'createTask',          // 创建任务
  'webhook',             // 调用 Webhook
  'apiCall',             // 调用外部 API
  'changeStatus',        // 变更状态
  'addComment',          // 添加评论
  'notify',              // 通知用户
] as const;
export type WorkflowActionType = (typeof WORKFLOW_ACTIONS)[number];

// 条件操作符
export const CONDITION_OPERATORS = [
  'equals',              // 等于
  'notEquals',           // 不等于
  'contains',            // 包含
  'notContains',         // 不包含
  'startsWith',          // 开始于
  'endsWith',            // 结束于
  'greaterThan',         // 大于
  'lessThan',            // 小于
  'greaterThanOrEqual',  // 大于等于
  'lessThanOrEqual',     // 小于等于
  'isEmpty',             // 为空
  'isNotEmpty',          // 不为空
  'in',                  // 在...之中
  'notIn',               // 不在...之中
  'between',             // 介于
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

// 系统预置实体
export const SYSTEM_ENTITIES = [
  'User',
  'Role',
  'Team',
  'Entity',
  'Field',
  'Layout',
  'Workflow',
  'ApiUser',
  'Ticket',
  'Customer',
  'Attachment',
  'Activity',
] as const;
export type SystemEntity = (typeof SYSTEM_ENTITIES)[number];

// 用户状态
export const USER_STATUS = ['active', 'inactive', 'suspended'] as const;
export type UserStatus = (typeof USER_STATUS)[number];

// API Token 权限范围
export const API_TOKEN_SCOPES = PERMISSION_ACTIONS;
