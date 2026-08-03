// Zod 校验 schema
// 用于前后端共享校验逻辑

import { z } from 'zod';

// 用户
export const loginSchema = z.object({
  username: z.string().min(1, '用户名不能为空').max(50),
  password: z.string().min(1, '密码不能为空'),
});

export const createUserSchema = z.object({
  username: z.string().min(3, '用户名至少3个字符').max(50).regex(/^[a-zA-Z0-9_]+$/, '用户名只能包含字母数字下划线'),
  email: z.string().email('邮箱格式不正确'),
  firstName: z.string().min(1, '名字不能为空').max(50),
  lastName: z.string().min(1, '姓氏不能为空').max(50),
  password: z.string().min(8, '密码至少8个字符').max(128),
  roleIds: z.array(z.string()).optional(),
  teamIds: z.array(z.string()).optional(),
  status: z.enum(['active', 'inactive', 'suspended']).optional().default('active'),
});

export const updateUserSchema = createUserSchema.partial().omit({ password: true });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, '新密码至少8个字符').max(128),
});

// 角色
export const createRoleSchema = z.object({
  name: z.string().min(1, '角色名不能为空').max(50).regex(/^[a-zA-Z0-9_]+$/),
  label: z.string().min(1, '显示名不能为空').max(100),
  description: z.string().max(500).optional(),
  dataScope: z.enum(['self', 'team', 'all']).nullable().optional(),
  permissions: z.array(z.object({
    entity: z.string(),
    action: z.enum(['create', 'read', 'update', 'delete', 'export', 'assign', 'share']),
    scope: z.enum(['self', 'team', 'all']).nullable().optional(),
  })).optional(),
});

// 团队
export const createTeamSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  members: z.array(z.object({
    userId: z.string(),
    role: z.enum(['member', 'leader']).default('member'),
  })).optional(),
});
export const createEntitySchema = z.object({
  name: z.string().min(1).max(50).regex(/^[A-Z][a-zA-Z0-9]*$/, '名称必须以大写字母开头'),
  label: z.string().min(1).max(100),
  labelSingular: z.string().min(1).max(100),
  labelPlural: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  icon: z.string().optional(),
  color: z.string().optional(),
});

// 字段
export const createFieldSchema = z.object({
  name: z.string().min(1).max(50).regex(/^[a-z][a-zA-Z0-9]*$/, '字段名必须以小写字母开头'),
  label: z.string().min(1).max(100),
  type: z.enum([
    'varchar', 'text', 'int', 'float', 'bool', 'date', 'datetime',
    'enum', 'multiEnum', 'email', 'phone', 'url', 'json',
    'link', 'currency', 'autoNumber', 'formula',
  ]),
  isRequired: z.boolean().default(false),
  isUnique: z.boolean().default(false),
  isSearchable: z.boolean().default(false),
  isAudited: z.boolean().default(false),
  defaultValue: z.any().optional(),
  options: z.any().optional(),
  maxLength: z.number().int().positive().optional(),
  minLength: z.number().int().positive().optional(),
  validationPattern: z.string().optional(),
  description: z.string().max(500).optional(),
  order: z.number().int().default(0),
});

// 布局
export const createLayoutSchema = z.object({
  type: z.enum(['detail', 'edit', 'list', 'massUpdate']),
  name: z.string().min(1).max(100),
  panels: z.array(z.object({
    label: z.string().optional(),
    columns: z.number().int().min(1).max(4).default(2),
    rows: z.array(z.object({
      cells: z.array(z.object({
        field: z.string(),
        colspan: z.number().int().min(1).max(4).optional(),
        labelOverride: z.string().optional(),
        isReadOnly: z.boolean().optional(),
        isHidden: z.boolean().optional(),
        isRequiredOverride: z.boolean().optional(),
      })),
    })),
  })),
  isDefault: z.boolean().default(false),
});

// 列表视图列
export const listColumnSchema = z.object({
  field: z.string(),
  label: z.string().optional(),
  width: z.number().optional(),
  isSortable: z.boolean().optional(),
  isLink: z.boolean().optional(),
});

// 工作流
export const createWorkflowSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  entityId: z.string(),
  triggerType: z.enum([
    'recordCreated', 'recordUpdated', 'recordDeleted',
    'fieldChanged', 'statusChanged', 'scheduled', 'manual',
  ]),
  triggerConditions: z.array(z.object({
    field: z.string(),
    operator: z.enum([
      'equals', 'notEqual', 'contains', 'notContains',
      'startsWith', 'endsWith', 'greaterThan', 'lessThan',
      'greaterThanOrEqual', 'lessThanOrEqual',
      'isEmpty', 'isNotEmpty', 'in', 'notIn', 'between',
    ]),
    value: z.any(),
    logic: z.enum(['and', 'or']).optional(),
  })).optional(),
  conditions: z.array(z.object({
    field: z.string(),
    operator: z.enum([
      'equals', 'notEqual', 'contains', 'notContains',
      'startsWith', 'endsWith', 'greaterThan', 'lessThan',
      'greaterThanOrEqual', 'lessThanOrEqual',
      'isEmpty', 'isNotEmpty', 'in', 'notIn', 'between',
    ]),
    value: z.any(),
    logic: z.enum(['and', 'or']).optional(),
  })).optional(),
  actions: z.array(z.object({
    type: z.enum([
      'updateField', 'assignTo', 'assignToTeam', 'sendEmail',
      'createRecord', 'createTask', 'webhook', 'apiCall',
      'changeStatus', 'addComment', 'notify',
    ]),
    config: z.record(z.any()),
    order: z.number().int().default(0),
  })),
  isActive: z.boolean().default(true),
  executionOrder: z.number().int().default(0),
});

// API 用户
export const createApiUserSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  expiresAt: z.string().datetime().optional(),
  scopes: z.array(z.object({
    entity: z.string(),
    actions: z.array(z.enum(['create', 'read', 'update', 'delete', 'export', 'assign', 'share'])),
    scope: z.enum(['self', 'team', 'all']),
  })),
});

// 动态记录
export const createRecordSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(200),
  data: z.record(z.any()),
  assignedTeamId: z.string().optional(),
  assignedToId: z.string().optional(),
  syncTargets: z.array(z.object({
    entityName: z.string().min(1),
    data: z.record(z.any()),
  })).max(10).optional(),
});

export const updateRecordSchema = createRecordSchema.partial();
export const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().optional(),
  orderBy: z.string().optional(),
  orderDir: z.enum(['asc', 'desc']).default('desc'),
  filters: z.array(z.object({
    field: z.string(),
    operator: z.enum([
      'equals', 'notEqual', 'contains', 'notContains',
      'startsWith', 'endsWith', 'greaterThan', 'lessThan',
      'greaterThanOrEqual', 'lessThanOrEqual',
      'isEmpty', 'isNotEmpty', 'in', 'notIn', 'between',
    ]),
    value: z.any(),
  })).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type CreateEntityInput = z.infer<typeof createEntitySchema>;
export type CreateFieldInput = z.infer<typeof createFieldSchema>;
export type CreateLayoutInput = z.infer<typeof createLayoutSchema>;
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type CreateApiUserInput = z.infer<typeof createApiUserSchema>;
export type CreateRecordInput = z.infer<typeof createRecordSchema>;
export type UpdateRecordInput = z.infer<typeof updateRecordSchema>;
export type QueryInput = z.infer<typeof querySchema>;
