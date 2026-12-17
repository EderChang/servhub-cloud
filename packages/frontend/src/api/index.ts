// API 服务模块 - 集中管理所有后端接口调用
import { LONG_REQUEST_TIMEOUT, request } from './client';
import type {
  AuthUser,
  PaginatedResult,
  EntityDef,
  FieldDef,
  LayoutDef,
  ListColumn,
  DynamicRecord,
  RecordSyncTarget,
  SyncedRecordSummary,
  Workflow,
  WorkflowLog,
  Role,
  Team,
  User,
  ApiUser,
  Activity,
  Attachment,
  Permission,
  OcrFieldMappingConfig,
} from '@shared/types';


const BULK_REQUEST_TIMEOUT = 300_000;

/** 上传类请求的可选参数：进度、取消、超时 */
export interface UploadRequestOptions {
  /** 上传进度回调（已上传字节数 / 总字节数） */
  onProgress?: (loaded: number, total: number) => void;
  /** 取消信号，用于「取消上传」 */
  signal?: AbortSignal;
  /** 覆盖默认超时；传 0 表示不限时（由界面自行提供取消） */
  timeout?: number;
  /** 不弹全局错误提示（由上传进度卡片展示原因）。默认在带 onProgress 时启用 */
  silent?: boolean;
}

/** 上传请求的静默策略：带进度条时由卡片展示失败原因，避免重复弹窗 */
function buildUploadHeaders(
  options: UploadRequestOptions | undefined,
  base?: Record<string, string>,
): Record<string, string> | undefined {
  const silent = options?.silent ?? Boolean(options?.onProgress);
  if (!silent) return base;
  return { ...(base ?? {}), 'X-Silent-Error': '1' };
}

function buildUploadProgressHandler(onProgress?: UploadRequestOptions['onProgress']) {
  if (!onProgress) return undefined;
  return (event: { loaded: number; total?: number }) => {
    onProgress(event.loaded, event.total && event.total > 0 ? event.total : event.loaded);
  };
}

export interface QueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  orderBy?: string;
  orderDir?: 'asc' | 'desc';
  filters?: Array<{ field: string; operator: string; value?: unknown }>;
}

// 后端分页结构 (来自 calculatePagination)
export interface ServerPagination {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface ServerListResponse<T> {
  items: T[];
  pagination: ServerPagination;
}

export interface AssignmentOptions {
  scope: 'self' | 'team' | 'all';
  teams: Team[];
  users: Array<{
    id: string;
    username: string;
    firstName?: string | null;
    lastName?: string | null;
    avatar?: string | null;
  }>;
}
export interface TwoFactorChallengePayload {
  twoFactorRequired: true;
  stage: 'verify' | 'bind';
  challengeId: string;
  expiresAt: string;
  methods: Array<'totp' | 'email'>;
  account: string;
  emailHint: string;
}

export interface TwoFactorStatus {
  enabled: boolean;
  method: 'totp' | 'email' | null;
  confirmedAt: string | null;
  email: string;
  remainingRecoveryCodes: number;
  required: boolean;
  policy: {
    mode: 'disabled' | 'optional' | 'required';
    enforcedRoles: string[];
    emailCodeTtlMinutes: number;
    maxAttempts: number;
    emailEnabled?: boolean;
  };
}

export const authApi = {
  login: (username: string, password: string) =>
    request<
      | {
          accessToken: string;
          refreshToken: string;
          expiresIn: number;
          user: AuthUser;
        }
      | TwoFactorChallengePayload
    >({ method: 'POST', url: '/auth/login', data: { username, password } }),
  verifyTwoFactor: (payload: { challengeId: string; code: string; method?: 'totp' | 'email' | 'recovery'; deviceId?: string }) =>
    request<
      | {
          accessToken: string;
          refreshToken: string;
          expiresIn: number;
          sessionExpiresAt: string;
          sessionPolicy: SessionSecuritySettings;
          user: AuthUser;
        }
      | TwoFactorChallengePayload
    >({ method: 'POST', url: '/auth/2fa/verify', data: payload }),
  sendTwoFactorEmailCode: (challengeId: string) =>
    request<{ success: boolean; challengeId: string; expiresAt: string; emailHint: string }>({
      method: 'POST', url: '/auth/2fa/email-code', data: { challengeId },
    }),
  beginTwoFactorBind: (challengeId: string) =>
    request<{ secret: string; otpauthUrl: string; account: string; issuer: string }>({
      method: 'POST', url: '/auth/2fa/bind', data: { challengeId },
    }),
  confirmTwoFactorBind: (payload: { challengeId: string; code: string; deviceId?: string }) =>
    request<{
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      sessionExpiresAt: string;
      sessionPolicy: SessionSecuritySettings;
      user: AuthUser;
      recoveryCodes: string[];
    }>({ method: 'POST', url: '/auth/2fa/bind/confirm', data: payload }),
  twoFactorStatus: () => request<TwoFactorStatus>({ method: 'GET', url: '/auth/2fa/status' }),
  setupTwoFactor: (method: 'totp' | 'email') =>
    request<{ method: 'totp'; secret: string; otpauthUrl: string; account: string }
      | { method: 'email'; emailHint: string }>({
      method: 'POST', url: '/auth/2fa/setup', data: { method },
    }),
  activateTwoFactor: (method: 'totp' | 'email', code: string) =>
    request<{ recoveryCodes: string[] }>({
      method: 'POST', url: '/auth/2fa/activate', data: { method, code },
    }),
  disableTwoFactor: (password: string) =>
    request<{ success: boolean }>({ method: 'POST', url: '/auth/2fa/disable', data: { password } }),
  regenerateRecoveryCodes: (password: string) =>
    request<{ recoveryCodes: string[] }>({
      method: 'POST', url: '/auth/2fa/recovery-codes', data: { password },
    }),
  forgotPassword: (account: string) =>
    request<{ success: boolean; message: string; emailReady: boolean }>({
      method: 'POST', url: '/auth/forgot-password', data: { account },
    }),
  resetPassword: (payload: { account: string; code: string; newPassword: string }) =>
    request<{ success: boolean; message: string }>({
      method: 'POST', url: '/auth/reset-password', data: payload,
    }),
  adminResetPassword: (payload: { userId: string; newPassword?: string }) =>
    request<{ success: boolean; username: string; temporaryPassword: string }>({
      method: 'POST', url: '/auth/admin/reset-password', data: payload,
    }),
  logout: () => request({ method: 'POST', url: '/auth/logout' }),
  refresh: (refreshToken: string) =>
    request<{ accessToken: string; refreshToken: string }>({
      method: 'POST',
      url: '/auth/refresh',
      data: { refreshToken },
    }),
  me: () => request<AuthUser>({ method: 'GET', url: '/auth/me' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request({
      method: 'POST',
      url: '/auth/change-password',
      data: { currentPassword, newPassword },
    }),
};
export interface UserWithRelations extends Omit<User, 'roles' | 'teams'> {
  roles: Array<{
    id: string;
    name: string;
    label: string;
    dataScope?: string | null;
  }>;
  teams: Array<{ id: string; name: string; role: string }>;
}
export const usersApi = {
  list: (params: QueryParams) =>
    request<ServerListResponse<UserWithRelations>>({
      method: 'GET',
      url: '/users',
      params,
    }),
  /**
   * 拉取全部账号（每页 200 自动翻页，最多 20 页 = 4000 个）。
   * 用于人员/接收人下拉：后端单页上限 200，直接传 500 会被校验拒绝。
   */
  listAll: async (
    params: Omit<QueryParams, 'page' | 'pageSize'> = {},
  ): Promise<UserWithRelations[]> => {
    const collected: UserWithRelations[] = [];
    for (let page = 1; page <= 20; page += 1) {
      const result = await request<ServerListResponse<UserWithRelations>>({
        method: 'GET',
        url: '/users',
        params: { ...params, page, pageSize: 200 },
      });
      collected.push(...(result.items ?? []));
      if (!result.pagination?.hasNext) break;
    }
    return collected;
  },
  get: (id: string) => request<UserWithRelations>({ method: 'GET', url: `/users/${id}` }),
  create: (data: Partial<UserWithRelations> & { password?: string }) =>
    request<UserWithRelations>({ method: 'POST', url: '/users', data }),
  update: (id: string, data: Partial<UserWithRelations> & { password?: string }) =>
    request<UserWithRelations>({ method: 'PATCH', url: `/users/${id}`, data }),
  updateStatus: (id: string, status: string) =>
    request({ method: 'PATCH', url: `/users/${id}/status`, data: { status } }),
  updateRoles: (id: string, roleIds: string[]) =>
    request({ method: 'PATCH', url: `/users/${id}/roles`, data: { roleIds } }),
  updateTeams: (id: string, teamIds: string[]) =>
    request({
      method: 'PATCH',
      url: `/users/${id}/teams`,
      data: {
        teams: teamIds.map((tid) => ({ teamId: tid, role: 'member' as const })),
      },
    }),
  remove: (id: string) => request({ method: 'DELETE', url: `/users/${id}` }),
};
export interface RoleWithPermissions extends Role {
  permissions: Array<{
    id: string;
    entity: string;
    action: string;
    scope?: string | null;
  }>;
  userCount?: number;
  permissionCount?: number;
}
export const rolesApi = {
  /** 自动扫描后端所有 @RequirePermissions 生成的权限目录 */
  permissionCatalog: () =>
    request<Array<{ entity: string; actions: string[] }>>({
      method: 'GET',
      url: '/roles/permission-catalog',
    }),
  list: (params: QueryParams) =>
    request<ServerListResponse<RoleWithPermissions>>({
      method: 'GET',
      url: '/roles',
      params,
    }),
  get: (id: string) => request<RoleWithPermissions>({ method: 'GET', url: `/roles/${id}` }),
  create: (data: {
    name: string;
    label: string;
    description?: string;
    dataScope?: string | null;
  }) =>
    request<RoleWithPermissions>({ method: 'POST', url: '/roles', data }),
  update: (id: string, data: Partial<RoleWithPermissions>) =>
    request<RoleWithPermissions>({
      method: 'PATCH',
      url: `/roles/${id}`,
      data,
    }),
  setPermissions: (id: string, permissions: Array<{ entity: string; action: string; scope?: string }>) =>
    request<{ roleId: string; permissions: Permission[] }>({
      method: 'PUT',
      url: `/roles/${id}/permissions`,
      data: { permissions },
    }),
  users: (id: string, params: QueryParams) =>
    request<ServerListResponse<User>>({
      method: 'GET',
      url: `/roles/${id}/users`,
      params,
    }),
  remove: (id: string) => request({ method: 'DELETE', url: `/roles/${id}` }),
};
export const teamsApi = {
  list: (params: QueryParams) =>
    request<ServerListResponse<Team & { memberCount?: number }>>({
      method: 'GET',
      url: '/teams',
      params,
    }),
  get: (id: string) => request<Team>({ method: 'GET', url: `/teams/${id}` }),
  create: (data: { name: string; description?: string }) => request<Team>({ method: 'POST', url: '/teams', data }),
  update: (id: string, data: Partial<Team>) => request<Team>({ method: 'PATCH', url: `/teams/${id}`, data }),
  addMember: (id: string, userId: string, role: 'member' | 'leader' = 'member') =>
    request({
      method: 'POST',
      url: `/teams/${id}/members`,
      data: { userId, role },
    }),
  updateMember: (id: string, userId: string, role: 'member' | 'leader') =>
    request({
      method: 'PATCH',
      url: `/teams/${id}/members/${userId}`,
      data: { role },
    }),
  removeMember: (id: string, userId: string) => request({ method: 'DELETE', url: `/teams/${id}/members/${userId}` }),
  remove: (id: string) => request({ method: 'DELETE', url: `/teams/${id}` }),
};
export const entitiesApi = {
  list: (params?: QueryParams) =>
    request<ServerListResponse<EntityDef>>({
      method: 'GET',
      url: '/entities',
      params,
    }),
  accessible: (params?: QueryParams) =>
    request<ServerListResponse<EntityDef>>({
      method: 'GET',
      url: '/entities/catalog',
      params,
    }),
  get: (id: string) => request<EntityDef>({ method: 'GET', url: `/entities/${id}` }),
  getByName: (name: string) => request<EntityDef>({ method: 'GET', url: `/entities/by-name/${name}` }),
  create: (data: {
    name: string;
    label: string;
    labelSingular?: string;
    labelPlural?: string;
    description?: string;
    icon?: string;
    color?: string;
    options?: Record<string, unknown>;
  }) => request<EntityDef>({ method: 'POST', url: '/entities', data }),
  update: (id: string, data: Partial<EntityDef>) =>
    request<EntityDef>({ method: 'PATCH', url: `/entities/${id}`, data }),
  remove: (id: string) => request({ method: 'DELETE', url: `/entities/${id}` }),
  // 字段
  listFields: (id: string) => request<FieldDef[]>({ method: 'GET', url: `/entities/${id}/fields` }),
  createField: (id: string, data: Partial<FieldDef> & { name: string; label: string; type: string }) =>
    request<FieldDef>({ method: 'POST', url: `/entities/${id}/fields`, data }),
  updateField: (id: string, fieldId: string, data: Partial<FieldDef>) =>
    request<FieldDef>({
      method: 'PATCH',
      url: `/entities/${id}/fields/${fieldId}`,
      data,
    }),
  removeField: (id: string, fieldId: string) => request({ method: 'DELETE', url: `/entities/${id}/fields/${fieldId}` }),
  reorderFields: (id: string, fieldIds: string[]) =>
    request({
      method: 'PATCH',
      url: `/entities/${id}/fields/reorder`,
      data: { fieldIds },
    }),
  // 布局
  listLayouts: (id: string) => request<LayoutDef[]>({ method: 'GET', url: `/entities/${id}/layouts` }),
  createLayout: (id: string, data: Partial<LayoutDef>) =>
    request<LayoutDef>({
      method: 'POST',
      url: `/entities/${id}/layouts`,
      data,
    }),
  updateLayout: (id: string, layoutId: string, data: Partial<LayoutDef>) =>
    request<LayoutDef>({
      method: 'PATCH',
      url: `/entities/${id}/layouts/${layoutId}`,
      data,
    }),
  setDefaultLayout: (id: string, layoutId: string) =>
    request({
      method: 'PATCH',
      url: `/entities/${id}/layouts/${layoutId}/default`,
    }),
  removeLayout: (id: string, layoutId: string) =>
    request({ method: 'DELETE', url: `/entities/${id}/layouts/${layoutId}` }),
};
export const recordsApi = {
  list: (entityName: string, params: QueryParams) => {
    const { filters, ...rest } = params;
    return request<ServerListResponse<DynamicRecord>>({
      method: 'GET',
      url: `/records/${entityName}`,
      params: {
        ...rest,
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
    });
  },
  get: (entityName: string, id: string) =>
    request<DynamicRecord>({
      method: 'GET',
      url: `/records/${entityName}/${id}`,
    }),
  create: (entityName: string, data: Record<string, unknown>) =>
    request<DynamicRecord>({
      method: 'POST',
      url: `/records/${entityName}`,
      data,
    }),
  update: (entityName: string, id: string, data: Record<string, unknown>) =>
    request<DynamicRecord>({
      method: 'PATCH',
      url: `/records/${entityName}/${id}`,
      data,
    }),
  remove: (entityName: string, id: string) => request({ method: 'DELETE', url: `/records/${entityName}/${id}` }),
  assign: (entityName: string, id: string, assignedToId: string | null, assignedTeamId?: string | null) =>
    request({
      method: 'PATCH',
      url: `/records/${entityName}/${id}/assign`,
      data: { assignedToId, assignedTeamId },
    }),
  assignmentOptions: (entityName: string) =>
    request<AssignmentOptions>({
      method: 'GET',
      url: `/records/${entityName}/assignment-options`,
    }),
  batchDelete: (entityName: string, ids: string[]) =>
    request({
      method: 'DELETE',
      url: `/records/${entityName}/batch`,
      data: { ids },
    }),
  export: (
    entityName: string,
    params?: QueryParams & {
      scope?: 'self' | 'team' | 'all';
      fields?: string;
      ids?: string;
    },
  ) => {
    const { filters, ...rest } = params ?? {};
    return request<Blob>({
      method: 'GET',
      url: `/records/${entityName}/export`,
      params: {
        ...rest,
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    });
  },
  importPreview: (entityName: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<{
      headers: string[];
      totalRows: number;
      previewRows: Array<Record<string, unknown>>;
      errors: Array<{ row: number; field?: string; message: string }>;
      canImport: boolean;
    }>({
      method: 'POST',
      url: `/records/${entityName}/import/preview`,
      data: formData,
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: BULK_REQUEST_TIMEOUT,
    });
  },
  import: (entityName: string, file: File, options?: UploadRequestOptions) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<{ success: boolean; count: number; message: string }>({
      method: 'POST',
      url: `/records/${entityName}/import`,
      data: formData,
      headers: buildUploadHeaders(options, { 'Content-Type': 'multipart/form-data' }),
      signal: options?.signal,
      timeout: options?.timeout ?? (options?.onProgress ? 0 : BULK_REQUEST_TIMEOUT),
      onUploadProgress: buildUploadProgressHandler(options?.onProgress),
    });
  },
  activities: (entityName: string, id: string) =>
    request<Activity[]>({
      method: 'GET',
      url: `/records/${entityName}/${id}/activities`,
    }),
  duplicate: (entityName: string, id: string) =>
    request<DynamicRecord>({
      method: 'POST',
      url: `/records/${entityName}/${id}/duplicate`,
    }),
  syncedRecords: (entityName: string, id: string) =>
    request<{ entityName: string; entityLabel: string; count: number }[]>({
      method: 'GET',
      url: `/records/${entityName}/${id}/synced-records`,
    }),
  batchUpdate: (entityName: string, ids: string[], fieldUpdates: Record<string, unknown>) =>
    request<{ total: number; success: number; fail: number; details?: any[] }>({
      method: 'PATCH',
      url: `/records/${entityName}/batch-update`,
      data: { ids, fieldUpdates },
    }),
  remind: (entityName: string, id: string, reason?: string) =>
    request<{ notified: number; receivers: string[] }>({
      method: 'POST',
      url: `/records/${entityName}/${id}/remind`,
      data: { reason },
    }),
};
export const workflowsApi = {
  list: (params: QueryParams) =>
    request<ServerListResponse<Workflow>>({
      method: 'GET',
      url: '/workflows',
      params,
    }),
  get: (id: string) => request<Workflow>({ method: 'GET', url: `/workflows/${id}` }),
  create: (data: Partial<Workflow>) => request<Workflow>({ method: 'POST', url: '/workflows', data }),
  update: (id: string, data: Partial<Workflow>) =>
    request<Workflow>({ method: 'PATCH', url: `/workflows/${id}`, data }),
  toggle: (id: string) => request({ method: 'PATCH', url: `/workflows/${id}/toggle` }),
  execute: (id: string, recordId: string) => request({ method: 'POST', url: `/workflows/${id}/execute/${recordId}` }),
  logs: (id: string, params?: QueryParams) =>
    request<ServerListResponse<WorkflowLog>>({
      method: 'GET',
      url: `/workflows/${id}/logs`,
      params,
    }),
  remove: (id: string) => request({ method: 'DELETE', url: `/workflows/${id}` }),
};
/** 单个可接入的 API 入口，由后端运行时扫描已注册路由自动发现 */
export interface ApiCapabilityRoute {
  method: string;
  path: string;
  summary?: string;
  public?: boolean;
}

/** 一个权限实体对应的能力模块（含该模块下所有入口） */
export interface ApiCapability {
  entity: string;
  label: string;
  modules: string[];
  actions: string[];
  routeCount: number;
  routes: ApiCapabilityRoute[];
}

/** 全平台 API 接入能力清单：新增接口/实体会自动出现在这里 */
export interface ApiCapabilities {
  generatedAt: string;
  globalPrefix: string;
  stats: {
    controllers: number;
    routes: number;
    entities: number;
    actions: number;
    openRoutes: number;
    dynamicRoutes: number;
    publicRoutes: number;
  };
  actions: string[];
  capabilities: ApiCapability[];
  openRoutes: ApiCapabilityRoute[];
  dynamicRoutes: ApiCapabilityRoute[];
}

export const apiUsersApi = {
  /** 全平台可接入能力清单（自动发现，无需手工维护） */
  capabilities: () =>
    request<ApiCapabilities>({ method: 'GET', url: '/api-users/capabilities' }),
  list: (params: QueryParams) =>
    request<ServerListResponse<ApiUser>>({
      method: 'GET',
      url: '/api-users',
      params,
    }),
  get: (id: string) => request<ApiUser>({ method: 'GET', url: `/api-users/${id}` }),
  create: (data: { name: string; description?: string; expiresAt?: string }) =>
    request<ApiUser & { token: string }>({
      method: 'POST',
      url: '/api-users',
      data,
    }),
  update: (id: string, data: Partial<ApiUser>) => request<ApiUser>({ method: 'PATCH', url: `/api-users/${id}`, data }),
  regenerate: (id: string) =>
    request<{ token: string }>({
      method: 'POST',
      url: `/api-users/${id}/regenerate`,
    }),
  toggle: (id: string) => request({ method: 'PATCH', url: `/api-users/${id}/toggle` }),
  setScopes: (id: string, scopes: Array<{ entity: string; actions: string[]; scope?: string }>) =>
    request({ method: 'PUT', url: `/api-users/${id}/scopes`, data: scopes }),
  logs: (id: string) => request({ method: 'GET', url: `/api-users/${id}/logs` }),
  remove: (id: string) => request({ method: 'DELETE', url: `/api-users/${id}` }),
};
export const activitiesApi = {
  list: (params: QueryParams) =>
    request<ServerListResponse<Activity>>({
      method: 'GET',
      url: '/activities',
      params,
    }),
  byEntity: (entityType: string, entityId: string) =>
    request<Activity[]>({
      method: 'GET',
      url: `/activities/entity/${entityType}/${entityId}`,
    }),
};

export interface CommentItem {
  id: string;
  body: string;
  isInternal: boolean;
  entityType: string;
  entityId: string;
  parentId: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: {
    id: string;
    username: string;
    firstName: string;
    lastName: string;
    avatar: string | null;
  } | null;
  replies?: CommentItem[];
  attachments?: Attachment[];
}

export const commentsApi = {
  list: (entityType: string, entityId: string) =>
    request<CommentItem[]>({
      method: 'GET',
      url: `/comments/${entityType}/${entityId}`,
    }),
  create: (entityType: string, entityId: string, body: string, isInternal = false) =>
    request<CommentItem>({
      method: 'POST',
      url: `/comments/${entityType}/${entityId}`,
      data: { body, isInternal },
    }),
  update: (id: string, body: string) => request({ method: 'PATCH', url: `/comments/${id}`, data: { body } }),
  reply: (id: string, body: string, isInternal = false) =>
    request({
      method: 'POST',
      url: `/comments/${id}/reply`,
      data: { body, isInternal },
    }),
  remove: (id: string) => request({ method: 'DELETE', url: `/comments/${id}` }),
};

export const attachmentsApi = {
  getConfig: () =>
    request<{
      maxSizeMb: number;
      hardMaxSizeMb: number;
      maxFilesPerUpload: number;
    }>({
      method: 'GET',
      url: '/attachments/config',
    }),
  updateConfig: (maxSizeMb: number) =>
    request<{
      maxSizeMb: number;
      hardMaxSizeMb: number;
      maxFilesPerUpload: number;
    }>({
      method: 'PATCH',
      url: '/attachments/config',
      data: { maxSizeMb },
    }),
  /**
   * 上传单个附件。
   * 传入 options.onProgress 时默认不设超时（由界面提供取消/继续等待），
   * 避免大文件在慢网络下被超时直接中断。
   */
  upload: (
    file: File,
    relatedEntityType: string,
    relatedEntityId: string,
    options?: UploadRequestOptions,
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('relatedEntityType', relatedEntityType);
    formData.append('relatedEntityId', relatedEntityId);
    return request<Attachment>({
      method: 'POST',
      url: '/attachments/upload',
      data: formData,
      headers: buildUploadHeaders(options, { 'Content-Type': 'multipart/form-data' }),
      timeout: options?.timeout ?? (options?.onProgress ? 0 : LONG_REQUEST_TIMEOUT),
      signal: options?.signal,
      onUploadProgress: buildUploadProgressHandler(options?.onProgress),
    });
  },
  uploadMultiple: (
    files: File[],
    relatedEntityType: string,
    relatedEntityId: string,
    options?: UploadRequestOptions,
  ) => {
    const formData = new FormData();
    files.forEach((f) => formData.append('files', f));
    formData.append('relatedEntityType', relatedEntityType);
    formData.append('relatedEntityId', relatedEntityId);
    return request<Attachment[]>({
      method: 'POST',
      url: '/attachments/upload-multiple',
      data: formData,
      headers: buildUploadHeaders(options, { 'Content-Type': 'multipart/form-data' }),
      timeout: options?.timeout ?? (options?.onProgress ? 0 : LONG_REQUEST_TIMEOUT),
      signal: options?.signal,
      onUploadProgress: buildUploadProgressHandler(options?.onProgress),
    });
  },
  list: (
    params: QueryParams & {
      relatedEntityType?: string;
      relatedEntityId?: string;
      uploadedById?: string;
    },
  ) =>
    request<ServerListResponse<Attachment>>({
      method: 'GET',
      url: '/attachments',
      params,
    }),
  download: (id: string) =>
    request<Blob>({
      method: 'GET',
      url: `/attachments/${id}/download`,
      responseType: 'blob',
    }),
  previewBlob: (id: string) =>
    request<Blob>({
      method: 'GET',
      url: `/attachments/${id}/preview`,
      responseType: 'blob',
    }),
  /** 铃声：服务端转成 96kbps 单声道 mp3，体积小、弱网也能及时响 */
  ringtoneBlob: (id: string) =>
    request<Blob>({
      method: 'GET',
      url: `/attachments/${id}/ringtone`,
      responseType: 'blob',
    }),
  remove: (id: string) => request({ method: 'DELETE', url: `/attachments/${id}` }),
};
export interface TicketsExtractResult {
  orderNumber?: string;
  trackingNumber?: string;
  expressCompany?: string;
  sku?: string;
  platform?: string;
  rawText?: string;
  needsReview?: boolean;
  warnings?: string[];
  candidates?: {
    orderNumbers?: string[];
    trackingNumbers?: string[];
    skuNumbers?: string[];
    platforms?: string[];
  };
}

export const ticketsApi = {
  extractText: (text: string) =>
    request<TicketsExtractResult>({
      method: 'POST',
      url: '/tickets/extract-text',
      data: { text },
    }),
  ocrImage: (file: File) => {
    const fd = new FormData();
    fd.append('image', file);
    return request<TicketsExtractResult>({
      method: 'POST',
      url: '/tickets/ocr',
      data: fd,
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
};
export interface NotificationItem {
  id: string;
  userId: string;
  type: 'ticket_reminder' | 'help_request' | string;
  title: string;
  message: string;
  data: {
    route?: string;
    ticketId?: string;
    ticketName?: string;
    ruleId?: string;
    soundAttachmentId?: string | null;
    requesterId?: string;
    requesterName?: string;
    description?: string;
    sourcePage?: string;
    entity?: string;
    recordId?: string;
    by?: string;
    reason?: string;
    event?: string;
  } | null;
  isRead: boolean;
  createdAt: string;
}

export interface ReminderCondition {
  field: string;
  operator: 'equals' | 'notEquals' | 'includes' | 'notIncludes' | 'isEmpty' | 'isNotEmpty';
  value?: string;
}

/** 通知弹窗显示设置：通用通知固定持久显示，工单提醒可单独配置 */
export interface NotificationPopupSettings {
  ticketReminderMode: 'persistent' | 'timed';
  ticketReminderSeconds: number;
}

export interface TicketReminderRule {
  id: string;
  name: string;
  eventType: 'ticket_created';
  recipientType: 'teams' | 'users';
  teamIds: string[];
  userIds: string[];
  conditionMode: 'all' | 'any';
  conditions: ReminderCondition[];
  soundAttachmentId: string | null;
  toastTitle: string;
  toastMessage: string;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrowserPushSubscriptionPayload {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface OnlineColleague {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  avatar: string | null;
  status: 'online';
  lastSeenAt: string;
  currentPath: string | null;
}

const silentHeaders = { 'X-Silent-Error': '1' };

export const notificationsApi = {
  browserPushConfig: () =>
    request<{ supported: boolean; publicKey: string }>({
      method: 'GET',
      url: '/notifications/push/config',
    }),
  subscribeBrowserPush: (data: BrowserPushSubscriptionPayload) =>
    request<{ subscribed: true }>({
      method: 'POST',
      url: '/notifications/push/subscribe',
      data,
    }),
  unsubscribeBrowserPush: (endpoint: string) =>
    request<{ subscribed: false }>({
      method: 'POST',
      url: '/notifications/push/unsubscribe',
      data: { endpoint },
    }),
  list: (
    params: {
      page?: number;
      pageSize?: number;
      isRead?: boolean;
      type?: string;
    } = {},
  ) =>
    request<ServerListResponse<NotificationItem>>({
      method: 'GET',
      url: '/notifications',
      params,
      headers: silentHeaders,
    }),
  unreadCount: () =>
    request<{ count: number }>({
      method: 'GET',
      url: '/notifications/unread-count',
      headers: silentHeaders,
    }),
  markRead: (id: string) =>
    request<NotificationItem>({
      method: 'PATCH',
      url: `/notifications/${id}/read`,
    }),
  markAllRead: () =>
    request<{ success: true; updated: number }>({
      method: 'PATCH',
      url: '/notifications/read-all',
    }),
  remove: (id: string) => request({ method: 'DELETE', url: `/notifications/${id}` }),
  reminderRules: () =>
    request<TicketReminderRule[]>({
      method: 'GET',
      url: '/notifications/reminder-rules',
    }),
  createReminderRule: (data: Omit<TicketReminderRule, 'id' | 'eventType' | 'createdAt' | 'updatedAt'>) =>
    request<TicketReminderRule>({
      method: 'POST',
      url: '/notifications/reminder-rules',
      data,
    }),
  updateReminderRule: (id: string, data: Omit<TicketReminderRule, 'id' | 'eventType' | 'createdAt' | 'updatedAt'>) =>
    request<TicketReminderRule>({
      method: 'PATCH',
      url: `/notifications/reminder-rules/${id}`,
      data,
    }),
  removeReminderRule: (id: string) => request({ method: 'DELETE', url: `/notifications/reminder-rules/${id}` }),
  popupSettings: () =>
    request<NotificationPopupSettings>({
      method: 'GET',
      url: '/notifications/popup-settings',
    }),
  updatePopupSettings: (data: NotificationPopupSettings) =>
    request<NotificationPopupSettings>({
      method: 'PUT',
      url: '/notifications/popup-settings',
      data,
    }),
  reminderHistory: (params: { page?: number; pageSize?: number } = {}) =>
    request<
      ServerListResponse<
        NotificationItem & {
          user?: {
            id: string;
            username: string;
            firstName: string;
            lastName: string;
          };
        }
      >
    >({
      method: 'GET',
      url: '/notifications/reminder-history',
      params,
    }),
  heartbeat: (currentPath: string) =>
    request({
      method: 'POST',
      url: '/notifications/presence/heartbeat',
      data: { currentPath },
      headers: silentHeaders,
    }),
  onlineColleagues: () =>
    request<OnlineColleague[]>({
      method: 'GET',
      url: '/notifications/presence/online',
      headers: silentHeaders,
    }),
  sendHelp: (data: { recipientUserId: string; description: string; sourcePage: string }) =>
    request<NotificationItem>({
      method: 'POST',
      url: '/notifications/help',
      data,
    }),
};
export interface NavigationItemSetting {
  key: string;
  label: string;
  visible: boolean;
  sortOrder: number;
}

export interface HeaderAnnouncement {
  id: string;
  text: string;
  enabled: boolean;
  createdAt: string;
}

export interface IframePageSetting {
  key: string;
  name: string;
  url: string;
  icon: 'link' | 'global' | 'file' | 'app' | 'dashboard';
  group: 'root' | 'entities' | 'bi' | 'hrms' | 'admin' | string;
  sortOrder: number;
  enabled: boolean;
  adminOnly: boolean;
  accessMode: 'all' | 'admin' | 'roles';
  allowedRoles: string[];
  sandbox: boolean;
  allowFullscreen: boolean;
  compatibilityMode?: boolean;
}

/** iframe 页面 Excel 导入结果：按行返回新增 / 更新 / 跳过 */
export interface IframeImportRow {
  row: number;
  key: string;
  name: string;
  action: 'created' | 'updated' | 'skipped';
  message?: string;
}

export interface IframeImportResult {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  rows: IframeImportRow[];
}

export interface NavigationSettings {
  brandTitle: string;
  collapsedTitle: string;
  logoUrl?: string;
  logoDarkUrl?: string;
  logoSize?: number;
  browserTitle?: string;
  faviconUrl?: string;
  announcements: HeaderAnnouncement[];
  sidebarWidth: number;
  collapsedWidth: number;
  defaultCollapsed: boolean;
  items: NavigationItemSetting[];
  iframePages: IframePageSetting[];
  loginSubtitle?: string;
  loginBackgroundUrl?: string;
  loginShowDefaultHint?: boolean;
  loginButtonText?: string;
  agreementVersion?: string;
  userAgreementContent?: string;
  privacyPolicyContent?: string;
  copyrightStatementContent?: string;
  helpNotificationSoundAttachmentId?: string;
  ticketNotificationSoundAttachmentId?: string;
  announcementNotificationSoundAttachmentId?: string;
  todoNotificationSoundAttachmentId?: string;
  ticketReminderSoundAttachmentId?: string;
  callRingtoneSoundAttachmentId?: string;
  callHoldSoundAttachmentId?: string;
  copyright?: string;
}

export interface SessionSecuritySettings {
  accessTokenMinutes: number;
  sessionValidityDays: number;
  autoRefreshEnabled: boolean;
  idleLogoutEnabled: boolean;
  idleTimeoutMinutes: number;
  allowExternalPasswordLogin: boolean;
  /** 同时在线设备数上限，0 表示不限制 */
  maxDevicesPerUser?: number;
}

/** 登录设备（会话） */
export interface LoginSession {
  id: string;
  deviceId: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  current: boolean;
}

export const sessionsApi = {
  list: () => request<LoginSession[]>({ method: 'GET', url: '/auth/sessions' }),
  revoke: (id: string) =>
    request<{ success: boolean; current: boolean }>({
      method: 'DELETE',
      url: `/auth/sessions/${id}`,
    }),
  revokeOthers: () =>
    request<{ success: boolean; revoked: number }>({
      method: 'DELETE',
      url: '/auth/sessions',
    }),
};

/** 三套方案：cmcc（CMCC 品牌主题，默认） / original / meta；历史值由 normalizeScheme 回落 */
export type ThemeScheme = 'cmcc' | 'original' | 'meta';

/** 两步验证策略（管理员配置） */
export interface TwoFactorPolicy {
  mode: 'disabled' | 'optional' | 'required';
  enforcedRoles: string[];
  emailCodeTtlMinutes: number;
  maxAttempts: number;
  emailEnabled?: boolean;
}

export interface ThemeSettings {
  scheme: ThemeScheme;
  /** 是否显示左侧导航栏的 SVG 图标；管理员设置，全员生效。旧数据缺字段时前端按 true 处理 */
  svgIconsEnabled?: boolean;
}

export const settingsApi = {
  /** 下载 iframe 页面导入模板（xlsx） */
  iframeTemplate: () =>
    request<Blob>({
      method: 'GET',
      url: '/settings/navigation/iframe/template',
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    }),
  /** 从 Excel 批量导入 iframe 页面配置 */
  importIframePages: (file: File, options?: UploadRequestOptions) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<IframeImportResult>({
      method: 'POST',
      url: '/settings/navigation/iframe/import',
      data: formData,
      headers: buildUploadHeaders(options, { 'Content-Type': 'multipart/form-data' }),
      signal: options?.signal,
      timeout: options?.timeout ?? (options?.onProgress ? 0 : LONG_REQUEST_TIMEOUT),
      onUploadProgress: buildUploadProgressHandler(options?.onProgress),
    });
  },
  public: () =>
    request<Record<string, unknown>>({
      method: 'GET',
      url: '/settings/public',
    }),
  publicBranding: () =>
    request<
      Pick<
        NavigationSettings,
        | 'brandTitle'
        | 'browserTitle'
        | 'logoUrl'
        | 'logoDarkUrl'
        | 'faviconUrl'
        | 'loginSubtitle'
        | 'loginBackgroundUrl'
        | 'loginShowDefaultHint'
        | 'loginButtonText'
        | 'agreementVersion'
        | 'userAgreementContent'
        | 'privacyPolicyContent'
        | 'copyrightStatementContent'
        | 'copyright'
      >
    >({ method: 'GET', url: '/settings/branding' }),
  list: () =>
    request<Array<{ key: string; value: unknown; type: string }>>({
      method: 'GET',
      url: '/settings',
    }),
  get: (key: string) =>
    request<{ key: string; value: unknown; type: string }>({
      method: 'GET',
      url: `/settings/${key}`,
    }),
  set: (key: string, value: string, type?: string) =>
    request({ method: 'PUT', url: `/settings/${key}`, data: { value, type } }),
  remove: (key: string) => request({ method: 'DELETE', url: `/settings/${key}` }),
  getNavigation: () =>
    request<NavigationSettings>({
      method: 'GET',
      url: '/settings/navigation/layout',
    }),
  updateNavigation: (data: NavigationSettings, options?: UploadRequestOptions) =>
    request<NavigationSettings>({
      method: 'PUT',
      url: '/settings/navigation/layout',
      data,
      headers: buildUploadHeaders(options),
      signal: options?.signal,
      timeout: options?.timeout ?? (options?.onProgress ? 0 : undefined),
      onUploadProgress: buildUploadProgressHandler(options?.onProgress),
    }),
  getSessionSecurity: () =>
    request<SessionSecuritySettings>({
      method: 'GET',
      url: '/settings/security/session',
    }),
  updateSessionSecurity: (data: SessionSecuritySettings) =>
    request<SessionSecuritySettings>({
      method: 'PUT',
      url: '/settings/security/session',
      data,
    }),
  getTwoFactorPolicy: () =>
    request<TwoFactorPolicy>({
      method: 'GET',
      url: '/settings/security/two-factor',
    }),
  updateTwoFactorPolicy: (data: TwoFactorPolicy) =>
    request<TwoFactorPolicy>({
      method: 'PUT',
      url: '/settings/security/two-factor',
      data,
    }),
  getTheme: () =>
    request<ThemeSettings>({
      method: 'GET',
      url: '/settings/theme',
    }),
  updateTheme: (data: ThemeSettings) =>
    request<ThemeSettings>({
      method: 'PUT',
      url: '/settings/theme',
      data,
    }),
};

export const embedApi = {
  createSession: (pageKey: string) =>
    request<{
      url: string;
      proxied: boolean;
      reason: string;
      expiresAt?: string;
    }>({
      method: 'POST',
      url: `/embed/${pageKey}/session`,
    }),
};

export interface MailServerSettings {
  host: string;
  port: number;
  secure: boolean;
  rejectUnauthorized: boolean;
  username: string;
  password: string;
  passwordConfigured?: boolean;
}

export interface SharedMailSettings {
  enabled: boolean;
  fromName: string;
  fromAddress: string;
  smtp: MailServerSettings;
  imap: MailServerSettings;
  pop3: MailServerSettings;
}

export const mailApi = {
  getSettings: () => request<SharedMailSettings>({ method: 'GET', url: '/mail/settings' }),
  updateSettings: (data: SharedMailSettings) =>
    request<SharedMailSettings>({ method: 'PUT', url: '/mail/settings', data }),
  test: (protocol: 'smtp' | 'imap' | 'pop3') =>
    request<{ success: boolean; message: string; elapsedMs: number }>({
      method: 'POST',
      url: '/mail/test',
      data: { protocol },
    }),
  send: (data: {
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    entityName?: string;
    recordId?: string;
  }) =>
    request<{ sent: boolean; messageId: string }>({
      method: 'POST',
      url: '/mail/send',
      data,
    }),
};
// 清理
export const cleanupApi = {
  run: () =>
    request<{
      activities: { deleted: number };
      notifications: { deleted: number };
      tickets: { archived: number };
      images: { deleted: number };
    }>({ method: 'POST', url: '/cleanup/run' }),
  cleanActivities: (retentionDays?: number) =>
    request<{ deleted: number }>({
      method: 'POST',
      url: '/cleanup/activities',
      data: { retentionDays },
    }),
  cleanNotifications: (retentionDays?: number) =>
    request<{ deleted: number }>({
      method: 'POST',
      url: '/cleanup/notifications',
      data: { retentionDays },
    }),
  archiveTickets: (retentionDays?: number) =>
    request<{ archived: number }>({
      method: 'POST',
      url: '/cleanup/tickets',
      data: { retentionDays },
    }),
  cleanImages: () =>
    request<{ deleted: number }>({
      method: 'POST',
      url: '/cleanup/attachments/images',
    }),
  cleanByCategory: (category: string, olderThanDays?: number) =>
    request<{ deleted: number }>({
      method: 'POST',
      url: '/cleanup/attachments/category',
      data: { category, olderThanDays },
    }),
};
// 店铺
export interface BiShop {
  id: string;
  name: string;
  shopKey: string;
  platform: string;
  status: string;
  projectId?: string | null;
  projectName?: string | null;
  // 由上传流程按项目自动创建的承载店铺：真实店铺维度来自上传表格的店铺列
  autoCreated?: boolean;
  config?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

// BI 项目总览（项目下挂多个店铺）
export interface BiProjectOverviewItem {
  id: string;
  name: string;
  shopCount: number;
  datasetCount: number;
  recordCount: number;
}

// 数据集
export interface BiDataset {
  id: string;
  shopId: string;
  dashboardType: string;
  name: string;
  sourceType: string;
  sourceName?: string;
  rowCount: number;
  status: 'processing' | 'completed' | 'failed';
  errorMsg?: string;
  uploadById?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BiUploadPreviewField {
  sourceField: string;
  targetField: string;
  fieldType: string;
  formatHint?: string;
  isRequired?: boolean;
  isDateField?: boolean;
  isSubjectKey?: boolean;
  isSubjectName?: boolean;
  isGroupKey?: boolean;
}

export interface BiUploadPreviewFile {
  fileName: string;
  totalRows: number;
  previewRows: Array<Record<string, unknown>>;
  fields: BiUploadPreviewField[];
  skippedRows: number;
}

export interface BiUploadPreviewResult {
  files: BiUploadPreviewFile[];
  allFields: BiUploadPreviewField[];
}

// 数据记录
export interface BiDataRecord {
  id: string;
  shopId: string;
  datasetId: string;
  recordDate: string;
  subjectKey?: string;
  subjectName?: string;
  groupKey?: string;
  data: Record<string, unknown>;
  createdAt: string;
}

// 字段映射
export interface BiFieldMapping {
  id: string;
  shopId: string;
  dashboardType: string;
  sourceField: string;
  targetField: string;
  fieldType: string;
  formatHint?: string;
  isRequired: boolean;
  sortOrder: number;
}
export interface BiAnomalyRule {
  id: string;
  shopId: string;
  dashboardType: string;
  fieldKey: string;
  ruleName: string;
  conditionType: 'change_percent' | 'absolute' | 'threshold';
  threshold: number;
  direction: 'up' | 'down' | 'both';
  minValue: number;
  isEnabled: boolean;
  sortOrder: number;
}

// 看板布局
export interface BiDashboardLayout {
  id: string;
  shopId: string;
  userId?: string | null;
  dashboardType: string;
  name: string;
  isDefault: boolean;
  isTemplate?: boolean;
  layout?: Record<string, unknown>;
  widgets?: BiWidgetConfig[];
  createdAt: string;
  updatedAt: string;
}

export interface BiWidgetConfig {
  id: string;
  title: string;
  widgetType: 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'horizontalBar' | 'area' | 'stackedBar' | 'number';
  position: { x: number; y: number; w: number; h: number };
  config: {
    metricField?: string;
    groupField?: string;
    chartStyle?: string;
    [key: string]: unknown;
  };
}

// KPI结果
export interface BiKpiSummary {
  periodType: 'daily' | 'weekly' | 'monthly';
  totalRows: number;
  currentPeriodRows: number;
  previousPeriodRows: number;
  metrics: Record<
    string,
    {
      sum: number;
      avg: number;
      max: number;
      min: number;
      count: number;
      prevSum: number;
      prevAvg: number;
      prevMax: number;
      prevMin: number;
      prevCount: number;
      changePercent: number | null;
      changeStatus: 'up' | 'down' | 'no_data';
    }
  >;
}

// 趋势数据
export interface BiTrendData {
  periodType: string;
  metricField: string;
  groupField?: string;
  categories: string[];
  series: Array<{ name: string; data: number[] }>;
}

// 主体排行
export interface BiSubjectList {
  items: Array<{
    subjectKey: string;
    subjectName: string;
    totalCount: number;
    metrics: Record<string, number>;
  }>;
  total: number;
  limit: number;
  offset: number;
}
export interface BiAnomalyResult {
  anomalies: Array<{
    date: string;
    field: string;
    currentValue: number;
    previousValue: number;
    changePercent: number;
    direction: 'up' | 'down';
    subjectKey?: string;
    subjectName?: string;
  }>;
  total: number;
  threshold: number;
  hasSpendNoConversion: boolean;
}

// 看板元数据
export interface BiDashboardMeta {
  subjectCount: number;
  dateRange: { start: string; end: string };
  dataSourceInfo: { datasetCount: number; lastUpdate: string };
  generatedAt: string;
}

/** BI 数据总结：AI 增强解读的返回结构 */
export interface BiSummaryResponse {
  available: boolean;
  text?: string;
  model?: string;
  /** not_configured = 未配置 LLM；llm_error = 调用失败；disabled = 服务端未启用 */
  reason?: 'not_configured' | 'llm_error' | 'disabled' | string;
}

export interface BiAnalysisFieldProfile {
  field: string;
  label: string;
  type: 'number' | 'string' | 'date' | 'boolean';
  role: 'metric' | 'dimension';
  nonNullCount: number;
  nullRate: number;
  distinctCount: number;
  samples: unknown[];
  numericStats: { min: number; max: number; avg: number } | null;
  sourceField?: string | null;
  /** 字段映射里配置的原始类型（percent / currency / number …），用于明细表按口径渲染 */
  fieldType?: string | null;
  required: boolean;
  filterControl?: 'select' | 'number' | 'date' | 'input';
  options?: Array<{ value: string; label: string }>;
  optionsTruncated?: boolean;
  recommendedAggregation?: 'sum' | 'avg' | null;
}

export interface BiAnalysisSchema {
  shop: { id: string; name: string };
  dashboardType: string;
  datasetId?: string | null;
  fields: BiAnalysisFieldProfile[];
  datasets: Array<{
    id: string;
    name: string;
    sourceType: string;
    sourceName?: string | null;
    rowCount: number;
    updatedAt: string;
    apiSource?: { id: string; name: string; sourceType: string } | null;
  }>;
  quality: {
    totalRows: number;
    fieldCount: number;
    completeness: number;
    duplicateRows: number;
    newestRecordAt?: string | null;
    freshnessDays?: number | null;
    warningCount: number;
    warnings: string[];
  };
  generatedAt: string;
}

export type BiAnalysisAggregation = 'sum' | 'avg' | 'count' | 'distinct_count' | 'max' | 'min';

export interface BiAnalysisRequest {
  shopId: string;
  dashboardType: string;
  datasetId?: string;
  startDate?: string;
  endDate?: string;
  dimensions?: string[];
  metrics: Array<{
    field: string;
    aggregation: BiAnalysisAggregation;
    alias?: string;
  }>;
  filters?: Array<{
    field: string;
    operator: 'eq' | 'ne' | 'gt' | 'lt' | 'gte' | 'lte' | 'in' | 'contains';
    value: string | number | string[];
  }>;
  dateGranularity?: 'daily' | 'weekly' | 'monthly';
  orderBy?: string;
  orderDir?: 'asc' | 'desc';
  limit?: number;
}

export interface BiAnalysisResult {
  columns: Array<{
    key: string;
    field: string;
    kind: 'dimension' | 'metric';
    aggregation?: BiAnalysisAggregation;
  }>;
  rows: Array<Record<string, unknown>>;
  totals: Record<string, number | null>;
  meta: {
    sourceRowCount: number;
    totalGroups: number;
    returnedRows: number;
    truncated: boolean;
    dimensions: string[];
    dateGranularity: 'daily' | 'weekly' | 'monthly';
    generatedAt: string;
  };
}

// 外部数据源
export interface BiApiSource {
  id: string;
  shopId: string;
  dashboardType: string;
  sourceType: 'feishu_base' | 'feishu_cn' | 'lark_global' | 'tencent_docs' | 'dingtalk_docs' | 'http_api' | 'internal_entity';
  name: string;
  config: Record<string, unknown>;
  syncField?: Array<{
    sourceField: string;
    targetField: string;
    fieldType?: string;
  }>;
  syncStatus: 'idle' | 'syncing' | 'success' | 'failed';
  lastSyncAt?: string;
  lastSyncCount: number;
  lastError?: string;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BiDashboardMetric {
  field: string;
  title: string;
  color?: string;
  aliases?: string[];
  aggregation?: 'sum' | 'avg' | 'count' | 'max' | 'min';
  showInOverview?: boolean;
}

export interface BiDashboardDefinition {
  id: string;
  key: string;
  name: string;
  description?: string;
  icon: string;
  color: string;
  primaryMetric?: string;
  metrics: BiDashboardMetric[];
  isActive: boolean;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BiOverviewSummary {
  totals: {
    datasetCount: number;
    recordCount: number;
    subjectCount: number;
    dashboardCount: number;
    shopCount: number;
  };
  dateRange: { start: string | null; end: string | null };
  dashboardDistribution: Array<{
    key: string;
    name: string;
    color: string;
    datasetCount: number;
    recordCount: number;
  }>;
  dashboardCards: Array<{
    key: string;
    name: string;
    color: string;
    cards: Array<{
      field: string;
      title: string;
      color: string;
      value: number;
      avg: number;
      count: number;
      aggregation: 'sum' | 'avg' | 'count' | 'max' | 'min';
      changePercent: number | null;
      changeStatus: 'up' | 'down' | 'no_data';
    }>;
  }>;
  recordTrend: {
    categories: string[];
    series: Array<{ key: string; name: string; color: string; data: number[] }>;
  };
  options: {
    dashboards: Array<{
      key: string;
      name: string;
      color: string;
      isSystem: boolean;
    }>;
    shops: Array<{ id: string; name: string; platform: string }>;
  };
  generatedAt: string;
}

export interface BiOverviewDataset {
  id: string;
  name: string;
  dashboardType: string;
  dashboardName: string;
  shopId: string;
  shopName: string;
  platform: string;
  sourceType: string;
  sourceName?: string | null;
  apiSourceName?: string | null;
  rowCount: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface BiOverviewRecord {
  id: string;
  dashboardType: string;
  dashboardName: string;
  shopId: string;
  shopName: string;
  platform: string;
  datasetId: string;
  datasetName: string;
  sourceType: string;
  sourceName?: string | null;
  recordDate: string;
  subjectKey?: string | null;
  subjectName?: string | null;
  groupKey?: string | null;
  data: Record<string, unknown>;
}

export interface BiOverviewLayoutWidget {
  id: string;
  type: 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'horizontalBar' | 'area' | 'stackedBar';
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config?: unknown;
}

export interface DashboardLayoutWidget {
  id: string;
  type: 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'horizontalBar' | 'area' | 'stackedBar';
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config?: unknown;
}

export const biApi = {
  // 店铺
  /**
   * 项目下出现过的数据店铺（店铺名称来自上传表格的店铺列，不在系统里维护）
   */
  getShopOptions: (params: { dashboardType: string; projectId?: string }) =>
    request<{ options: Array<{ value: string; label: string }>; total: number }>({
      method: 'GET',
      url: '/bi/data/filter-options',
      params: { shopId: '__all__', field: '__bi_shopName', ...params },
    }),
  getShops: (params?: any) =>
    request<{ items: BiShop[]; total: number; limit: number; offset: number }>({
      method: 'GET',
      url: '/bi/shops',
      params,
    }),
  getShop: (id: string) => request<BiShop>({ method: 'GET', url: `/bi/shops/${id}` }),
  getProjectOptions: () => request<Array<{ value: string; label: string }>>({ method: 'GET', url: '/bi/shops/project-options' }),
  getProjectOverview: () => request<BiProjectOverviewItem[]>({ method: 'GET', url: '/bi/shops/projects' }),
  createShop: (data: any) => request<BiShop>({ method: 'POST', url: '/bi/shops', data }),
  updateShop: (id: string, data: any) => request<BiShop>({ method: 'PATCH', url: `/bi/shops/${id}`, data }),
  deleteShop: (id: string) => request({ method: 'DELETE', url: `/bi/shops/${id}` }),

  // 上传
  uploadPreview: (formData: FormData) =>
    request<BiUploadPreviewResult>({
      method: 'POST',
      url: '/bi/upload/preview',
      data: formData,
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: BULK_REQUEST_TIMEOUT,
    }),
  uploadConfirm: (formData: FormData) =>
    request<BiDataset>({
      method: 'POST',
      url: '/bi/upload/confirm',
      data: formData,
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: BULK_REQUEST_TIMEOUT,
    }),
  getDatasets: (params: any) =>
    request<{
      items: BiDataset[];
      total: number;
      limit: number;
      offset: number;
    }>({ method: 'GET', url: '/bi/upload/datasets', params }),
  getDataset: (id: string) => request<BiDataset>({ method: 'GET', url: `/bi/upload/datasets/${id}` }),
  deleteDataset: (id: string) => request({ method: 'DELETE', url: `/bi/upload/datasets/${id}` }),
  getDataRecords: (datasetId: string, params?: any) =>
    request<{
      items: BiDataRecord[];
      total: number;
      limit: number;
      offset: number;
    }>({
      method: 'GET',
      url: `/bi/upload/datasets/${datasetId}/records`,
      params,
    }),
  updateDataRecord: (id: string, data: any) =>
    request<BiDataRecord>({
      method: 'PATCH',
      url: `/bi/upload/records/${id}`,
      data,
    }),
  deleteDataRecord: (id: string) => request({ method: 'DELETE', url: `/bi/upload/records/${id}` }),

  // 数据查询
  getKpi: (params: any) => {
    const { filters, datasetId, ...rest } = params;
    return request<BiKpiSummary>({
      method: 'GET',
      url: '/bi/data/kpi',
      params: {
        ...rest,
        ...(datasetId ? { datasetId } : {}),
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
    });
  },
  getTrend: (params: any) => {
    const { filters, datasetId, ...rest } = params;
    return request<BiTrendData>({
      method: 'GET',
      url: '/bi/data/trend',
      params: {
        ...rest,
        ...(datasetId ? { datasetId } : {}),
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
    });
  },
  getSubjectList: (params: any) => {
    const { filters, datasetId, ...rest } = params;
    return request<BiSubjectList>({
      method: 'GET',
      url: '/bi/data/subject-list',
      params: {
        ...rest,
        ...(datasetId ? { datasetId } : {}),
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
    });
  },
  getAnomalies: (params: any) => {
    const { filters, datasetId, ...rest } = params;
    return request<BiAnomalyResult>({
      method: 'GET',
      url: '/bi/data/anomalies',
      params: {
        ...rest,
        ...(datasetId ? { datasetId } : {}),
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
    });
  },
  getDetailRecords: (params: any) => {
    const { filters, datasetId, ...rest } = params;
    return request<{
      items: any[];
      total: number;
      limit: number;
      offset: number;
    }>({
      method: 'GET',
      url: '/bi/data/detail-records',
      params: {
        ...rest,
        ...(datasetId ? { datasetId } : {}),
        ...(filters?.length ? { filters: JSON.stringify(filters) } : {}),
      },
    });
  },
  getMeta: (params: any) => request<BiDashboardMeta>({ method: 'GET', url: '/bi/data/meta', params }),
  getAnalysisSchema: (params: { shopId: string; dashboardType: string; datasetId?: string; projectId?: string }) =>
    request<BiAnalysisSchema>({ method: 'GET', url: '/bi/data/schema', params }),
  getFilterOptions: (params: { shopId: string; dashboardType: string; datasetId?: string; projectId?: string; field: string; search?: string }) =>
    request<{ options: Array<{ value: string; label: string }>; total: number }>({ method: 'GET', url: '/bi/data/filter-options', params }),
  analyze: (data: BiAnalysisRequest) =>
    request<BiAnalysisResult>({ method: 'POST', url: '/bi/data/analyze', data }),
  /** 数据总结（可选 AI）：后端未部署该接口或未配置 LLM 时返回 available=false，前端自动回退内置规则分析 */
  generateSummary: (data: { facts: Record<string, unknown>; focus?: string }) =>
    request<BiSummaryResponse>({
      method: 'POST',
      url: '/bi/data/summary',
      data,
      timeout: LONG_REQUEST_TIMEOUT,
    }),
  exportData: (data: any) =>
    request<Blob>({
      method: 'POST',
      url: '/bi/export/data',
      data,
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    }),
  exportSnapshot: (data: any) =>
    request<Blob>({
      method: 'POST',
      url: '/bi/export/snapshot',
      data,
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    }),

  // 布局
  getLayouts: (params: any) =>
    request<{
      items: BiDashboardLayout[];
      total: number;
      limit: number;
      offset: number;
    }>({ method: 'GET', url: '/bi/layouts', params }),
  getDefaultLayout: (params: any) =>
    request<BiDashboardLayout>({
      method: 'GET',
      url: '/bi/layouts/default',
      params,
    }),
  getLayout: (id: string) => request<BiDashboardLayout>({ method: 'GET', url: `/bi/layouts/${id}` }),
  createLayout: (data: any) => request<BiDashboardLayout>({ method: 'POST', url: '/bi/layouts', data }),
  updateLayout: (id: string, data: any) =>
    request<BiDashboardLayout>({
      method: 'PATCH',
      url: `/bi/layouts/${id}`,
      data,
    }),
  deleteLayout: (id: string) => request({ method: 'DELETE', url: `/bi/layouts/${id}` }),
  setDefaultLayout: (id: string) => request({ method: 'POST', url: `/bi/layouts/${id}/default` }),
  getLayoutSettings: () =>
    request<{ adminTemplateEnabled: boolean; updatedAt: string | null }>({
      method: 'GET',
      url: '/bi/layouts/settings',
    }),
  updateLayoutSettings: (adminTemplateEnabled: boolean) =>
    request<{ adminTemplateEnabled: boolean; updatedAt: string | null }>({
      method: 'PATCH',
      url: '/bi/layouts/settings',
      data: { adminTemplateEnabled },
    }),
  publishLayoutTemplate: (data: {
    shopId?: string;
    projectId?: string;
    dashboardType: string;
    name?: string;
    layout?: Record<string, unknown>;
    widgets: BiWidgetConfig[];
  }) => request<BiDashboardLayout>({ method: 'POST', url: '/bi/layouts/publish', data }),
  getFieldMappings: (params: any) =>
    request<BiFieldMapping[]>({
      method: 'GET',
      url: '/bi/config/field-mappings',
      params,
    }),
  getDatasetFields: (params: any) =>
    request<{ items: any[]; total: number }>({
      method: 'GET',
      url: '/bi/config/field-mappings/by-dataset',
      params,
    }),
  createFieldMapping: (data: any) =>
    request<BiFieldMapping>({
      method: 'POST',
      url: '/bi/config/field-mappings',
      data,
    }),
  updateFieldMapping: (id: string, data: any) =>
    request<BiFieldMapping>({
      method: 'PATCH',
      url: `/bi/config/field-mappings/${id}`,
      data,
    }),
  deleteFieldMapping: (id: string) => request({ method: 'DELETE', url: `/bi/config/field-mappings/${id}` }),
  batchFieldMappings: (data: any) =>
    request<BiFieldMapping[]>({
      method: 'POST',
      url: '/bi/config/field-mappings/batch',
      data,
    }),
  // 维度字段映射：店铺名称 / 客服名称 / 客服工号 对应表格里的哪一列
  getDimensionMappings: (params: { dashboardType: string; projectId?: string }) =>
    request<{
      dashboardType: string;
      projectId: string;
      mapping: Record<string, string>;
      fields: string[];
    }>({
      method: 'GET',
      url: '/bi/config/dimension-mappings',
      params,
    }),
  saveDimensionMappings: (data: {
    dashboardType: string;
    projectId?: string;
    mapping: Record<string, string | null>;
  }) =>
    request<{
      dashboardType: string;
      projectId: string;
      mapping: Record<string, string>;
      fields: string[];
    }>({
      method: 'PUT',
      url: '/bi/config/dimension-mappings',
      data,
    }),
  getAnomalyRules: (params: any) =>
    request<BiAnomalyRule[]>({
      method: 'GET',
      url: '/bi/config/anomaly-rules',
      params,
    }),
  createAnomalyRule: (data: any) =>
    request<BiAnomalyRule>({
      method: 'POST',
      url: '/bi/config/anomaly-rules',
      data,
    }),
  updateAnomalyRule: (id: string, data: any) =>
    request<BiAnomalyRule>({
      method: 'PATCH',
      url: `/bi/config/anomaly-rules/${id}`,
      data,
    }),
  deleteAnomalyRule: (id: string) => request({ method: 'DELETE', url: `/bi/config/anomaly-rules/${id}` }),

  // 外部数据源
  getApiSources: (params: any) =>
    request<{
      items: BiApiSource[];
      total: number;
      limit: number;
      offset: number;
    }>({ method: 'GET', url: '/bi/api-sources', params }),
  getApiSource: (id: string) => request<BiApiSource>({ method: 'GET', url: `/bi/api-sources/${id}` }),
  createApiSource: (data: any) => request<BiApiSource>({ method: 'POST', url: '/bi/api-sources', data }),
  updateApiSource: (id: string, data: any) =>
    request<BiApiSource>({
      method: 'PATCH',
      url: `/bi/api-sources/${id}`,
      data,
    }),
  deleteApiSource: (id: string) => request({ method: 'DELETE', url: `/bi/api-sources/${id}` }),
  syncApiSource: (id: string) =>
    request<{
      syncStatus: string;
      recordCount: number;
      skippedRows: number;
      message: string;
    }>({ method: 'POST', url: `/bi/api-sources/${id}/sync`, timeout: BULK_REQUEST_TIMEOUT }),
  /**
   * 打开看板时调用：只有超过最小间隔（默认 30 分钟）未同步的数据源才会真正拉取。
   * 避免每次刷新页面都去打飞书接口，同时也免去手动点「同步」。
   */
  syncStaleApiSources: (data: { shopId?: string; dashboardType?: string; minIntervalMinutes?: number }) =>
    request<{
      items: Array<{
        id: string;
        name: string;
        synced: boolean;
        recordCount?: number;
        message?: string;
        reason?: string;
        lastSyncAt?: string;
      }>;
      checked: number;
      synced: number;
      intervalMinutes: number;
    }>({ method: 'POST', url: '/bi/api-sources/sync-stale', data, timeout: BULK_REQUEST_TIMEOUT }),
  testApiSource: (id: string) =>
    request<{
      success: boolean;
      provider: string;
      recordCount: number;
      fields: string[];
      preview: Array<Record<string, unknown>>;
    }>({ method: 'POST', url: `/bi/api-sources/${id}/test`, timeout: BULK_REQUEST_TIMEOUT }),

  // 看板实体
  getDashboardDefinitions: (params?: { includeInactive?: boolean }) =>
    request<BiDashboardDefinition[]>({
      method: 'GET',
      url: '/bi/dashboard-definitions',
      params,
    }),
  getDashboardDefinition: (key: string) =>
    request<BiDashboardDefinition>({
      method: 'GET',
      url: `/bi/dashboard-definitions/${key}`,
    }),
  createDashboardDefinition: (data: any) =>
    request<BiDashboardDefinition>({
      method: 'POST',
      url: '/bi/dashboard-definitions',
      data,
    }),
  updateDashboardDefinition: (id: string, data: any) =>
    request<BiDashboardDefinition>({
      method: 'PATCH',
      url: `/bi/dashboard-definitions/${id}`,
      data,
    }),
  deleteDashboardDefinition: (id: string) => request({ method: 'DELETE', url: `/bi/dashboard-definitions/${id}` }),

  // 数据纵览
  getOverviewSummary: (params?: any) =>
    request<BiOverviewSummary>({
      method: 'GET',
      url: '/bi/overview/summary',
      params,
    }),
  getOverviewDatasets: (params?: any) =>
    request<{
      items: BiOverviewDataset[];
      total: number;
      page: number;
      pageSize: number;
    }>({
      method: 'GET',
      url: '/bi/overview/datasets',
      params,
    }),
  getOverviewRecords: (params?: any) =>
    request<{
      items: BiOverviewRecord[];
      fields: string[];
      total: number;
      page: number;
      pageSize: number;
    }>({
      method: 'GET',
      url: '/bi/overview/records',
      params,
    }),
  getOverviewLayout: () =>
    request<{ widgets: BiOverviewLayoutWidget[] }>({
      method: 'GET',
      url: '/bi/overview/layout',
    }),
  updateOverviewLayout: (widgets: BiOverviewLayoutWidget[]) =>
    request<{ widgets: BiOverviewLayoutWidget[] }>({
      method: 'PUT',
      url: '/bi/overview/layout',
      data: { widgets },
    }),
  exportOverview: (data: any) =>
    request<Blob>({
      method: 'POST',
      url: '/bi/overview/export',
      data,
      responseType: 'blob',
    }),
};
export type HrmsSourceKind = 'bi_dashboard' | 'external_api';
export type HrmsMetricRole = 'business' | 'reception' | 'combined';
export type HrmsShopScope = 'all' | 'selected';
export type HrmsDimension = 'daily' | 'weekly' | 'monthly';

export interface HrmsDataBinding {
  id: string;
  name: string;
  sourceKind: HrmsSourceKind;
  metricRole: HrmsMetricRole;
  shopScope: HrmsShopScope;
  shopId: string;
  dashboardType: string;
  apiSourceId?: string | null;
  dateField?: string | null;
  brandField?: string | null;
  salesField: string;
  ordersField?: string | null;
  receptionField: string;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
  shop?: { id: string; name: string; platform: string } | null;
  dashboard?: { key: string; name: string } | null;
  apiSource?: {
    id: string;
    name: string;
    sourceType: string;
    syncStatus: string;
    lastSyncAt?: string | null;
    lastSyncCount: number;
    lastError?: string | null;
  } | null;
}

export interface HrmsSourceField {
  key: string;
  label: string;
  sample?: unknown;
  numeric: boolean;
}

export interface HrmsHistorySummary {
  dimension: HrmsDimension;
  sourceCount: number;
  recordCount: number;
  dayCount: number;
  dateRange: { start: string | null; end: string | null };
  totals: { sales: number; orders: number; reception: number };
  trend: Array<{
    date: string;
    sales: number;
    orders: number;
    reception: number;
  }>;
}

export interface HrmsPredictionSettings {
  id: string;
  dailyHistoryDays: number;
  monthlyHistoryDays: number;
  maxPerPerson: number;
  capacityDays: number;
  bufferRate: number;
  priceWeight: number;
  updatedAt: string;
}

export interface CalculationStepValue {
  label: string;
  value: string;
  highlight?: boolean;
}

export interface CalculationStep {
  id: string;
  title: string;
  description: string;
  formula?: string;
  values?: CalculationStepValue[];
  subSteps?: CalculationStep[];
}

export interface HrmsPredictionResult {
  dimension: HrmsDimension;
  periods: number;
  estimatedSales: number;
  historyWindowDays: number;
  historyDays: number;
  maxPerPerson: number;
  capacityDays: number;
  priceWeight: number;
  receptionWeight: number;
  bufferRate: number;
  brands: Array<{
    brand: string;
    historyDays: number;
    salesSharePercent: number;
    avgPrice: number | null;
    receptionPerOrder: number | null;
    receptionSalesRatio: number | null;
    estimatedSales: number;
    estimatedOrders: number;
    receptionByPrice: number | null;
    receptionByRatio: number | null;
    estimatedReception: number;
  }>;
  shops: Array<{
    shop: string;
    bindingId: string;
    historyDays: number;
    salesSharePercent: number;
    avgPrice: number | null;
    receptionPerOrder: number | null;
    receptionSalesRatio: number | null;
    estimatedSales: number;
    estimatedOrders: number;
    receptionByPrice: number | null;
    receptionByRatio: number | null;
    estimatedReception: number;
  }>;
  estimatedOrders: number;
  receptionByPrice: number;
  receptionByRatio: number;
  estimatedReception: number;
  baseManpower: number;
  bufferedManpower: number;
  coverageExtra: number;
  finalManpower: number;
  confidence95: { low: number; high: number; margin: number };
  manpowerRange: { low: number; high: number };
  byPeriod: Array<{
    key: string;
    label: string;
    sharePercent: number;
    estimatedSales: number;
    estimatedReception: number;
    baseManpower: number;
    bufferedManpower: number;
    coverageExtra: number;
    finalManpower: number;
  }>;
  calculationSteps: CalculationStep[];
  formula: {
    pathA: string;
    pathB: string;
    blend: string;
    manpower: string;
  };
  generatedAt: string;
}

export type HrmsAttendanceStatus = 'online' | 'away' | 'break' | 'lunch' | 'meeting' | 'coaching' | 'training' | 'offline';

export interface HrmsTeamRef {
  id: string;
  name: string;
}

export interface HrmsEmployee {
  id: string;
  username?: string | null;
  name: string;
  employeeNo?: string | null;
  department?: string | null;
  employmentType: 'internal' | 'outsourced';
  userId?: string | null;
  isActive: boolean;
  teams: HrmsTeamRef[];
}

export interface HrmsShiftTemplate {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  color: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HrmsSchedule {
  id: string;
  employeeId: string;
  userId?: string | null;
  shiftTemplateId?: string | null;
  workDate: string;
  startAt: string;
  endAt: string;
  scheduledMinutes: number;
  expectedMinutes: number;
  status: 'scheduled' | 'completed' | 'cancelled';
  note?: string | null;
  employee?: HrmsEmployee;
  shiftTemplate?: HrmsShiftTemplate | null;
}

export interface HrmsAttendanceCurrent {
  status: HrmsAttendanceStatus;
  session: null | {
    id: string;
    checkInAt: string;
    lastHeartbeatAt: string;
    lastActivityAt: string;
    status: HrmsAttendanceStatus;
    liveSeconds: number;
  };
  todaySeconds: number;
  nextSchedule?: HrmsSchedule | null;
  awayAfterSeconds: number;
  checkoutAfterSeconds: number;
  inactivityMinutes: number;
  inactivityDeadline?: string | null;
  requiresCheckIn: boolean;
  lastCheckoutReason?: string | null;
  serverTime: string;
}

export interface HrmsOnlineBoard {
  serverTime: string;
  summary: { total: number; online: number; away: number; break?: number; lunch?: number; meeting?: number; coaching?: number; training?: number; offline: number };
  employees: Array<
    HrmsEmployee & {
      avatar?: string | null;
      status: HrmsAttendanceStatus;
      checkInAt?: string | null;
      lastHeartbeatAt?: string | null;
      liveSeconds: number;
      todaySeconds: number;
    }
  >;
}

export interface HrmsMonthlyStats {
  month: string;
  range: { start: string; end: string };
  totals: {
    actualMinutes: number;
    scheduledMinutes: number;
    expectedMinutes: number;
    leaveMinutes: number;
    attendanceRate: number | null;
  };
  rows: Array<
    HrmsEmployee & {
      employeeId: string;
      actualMinutes: number;
      scheduledMinutes: number;
      expectedMinutes: number;
      leaveMinutes: number;
      scheduleDays: number;
      attendanceRate: number | null;
      varianceMinutes: number;
    }
  >;
}

export interface HrmsAttendanceLog {
  id: string;
  checkInAt: string;
  lastHeartbeatAt: string;
  checkOutAt?: string | null;
  status: HrmsAttendanceStatus;
  durationSeconds: number;
  autoCheckedOut: boolean;
  checkoutReason?: 'manual' | 'heartbeat_timeout' | 'inactivity_timeout' | 'day_end_timeout' | 'admin' | null;
  source?: 'system' | 'portal';
  attendanceStatus?: 'normal' | 'late' | 'off_schedule';
  hasCheckInImage?: boolean;
  hasCheckOutImage?: boolean;
  user: HrmsEmployee | null;
  employee?: { id: string; name: string; employeeNo?: string | null } | null;
  schedule?: HrmsSchedule | null;
}

export type HrmsAuditAction =
  'page_view' | 'interaction' | 'check_in' | 'recheck_in' | 'check_out' | 'inactivity_checkout';

export interface HrmsOperationAudit {
  id: string;
  userId?: string | null;
  sessionId?: string | null;
  actionType: HrmsAuditAction;
  route?: string | null;
  target?: string | null;
  metadata?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  user: HrmsEmployee | null;
}

export interface HrmsAttendanceSetting {
  id: string;
  inactivityMinutes: number;
  updatedAt: string;
}

export const hrmsApi = {
  getBindings: () => request<HrmsDataBinding[]>({ method: 'GET', url: '/hrms/bindings' }),
  createBinding: (data: Partial<HrmsDataBinding>) =>
    request<HrmsDataBinding>({ method: 'POST', url: '/hrms/bindings', data }),
  updateBinding: (id: string, data: Partial<HrmsDataBinding>) =>
    request<HrmsDataBinding>({
      method: 'PATCH',
      url: `/hrms/bindings/${id}`,
      data,
    }),
  deleteBinding: (id: string) => request({ method: 'DELETE', url: `/hrms/bindings/${id}` }),
  syncBinding: (id: string) =>
    request<{
      bindingId: string;
      syncStatus: string;
      recordCount: number;
      skippedRows: number;
      message: string;
    }>({ method: 'POST', url: `/hrms/bindings/${id}/sync`, timeout: BULK_REQUEST_TIMEOUT }),
  getSourceFields: (params: {
    sourceKind: HrmsSourceKind;
    shopScope?: HrmsShopScope;
    shopId?: string;
    dashboardType?: string;
    apiSourceId?: string;
  }) =>
    request<{
      fields: HrmsSourceField[];
      preview: Array<Record<string, unknown>>;
      recordCount: number;
      shopCount: number;
      sourceName: string;
      hasData: boolean;
    }>({ method: 'GET', url: '/hrms/source-fields', params }),
  getHistory: (dimension: HrmsDimension) =>
    request<HrmsHistorySummary>({
      method: 'GET',
      url: '/hrms/history',
      params: { dimension },
    }),
  predict: (data: {
    dimension: HrmsDimension;
    periods: number;
    estimatedSales: number;
    maxPerPerson?: number;
    priceWeight?: number;
    bufferRate?: number;
  }) =>
    request<HrmsPredictionResult>({
      method: 'POST',
      url: '/hrms/predict',
      data,
    }),
  getPredictionRuns: () =>
    request<
      Array<{
        id: string;
        dimension: HrmsDimension;
        periods: number;
        estimatedSales: number;
        result: HrmsPredictionResult;
        createdAt: string;
      }>
    >({ method: 'GET', url: '/hrms/prediction-runs' }),
  getSettings: () =>
    request<HrmsPredictionSettings>({
      method: 'GET',
      url: '/hrms/settings',
    }),
  updateSettings: (data: Partial<HrmsPredictionSettings>) =>
    request<HrmsPredictionSettings>({
      method: 'PATCH',
      url: '/hrms/settings',
      data,
    }),
  getAttendanceCurrent: () =>
    request<HrmsAttendanceCurrent>({
      method: 'GET',
      url: '/hrms/attendance/me',
      headers: silentHeaders,
    }),
  checkIn: () =>
    request<HrmsAttendanceCurrent>({
      method: 'POST',
      url: '/hrms/attendance/check-in',
    }),
  heartbeat: () =>
    request<HrmsAttendanceCurrent>({
      method: 'POST',
      url: '/hrms/attendance/heartbeat',
      headers: silentHeaders,
    }),
  updateAttendanceStatus: (status: Exclude<HrmsAttendanceStatus, 'offline'>) =>
    request<{ status: HrmsAttendanceStatus; session: HrmsAttendanceCurrent['session'] }>({
      method: 'PATCH',
      url: '/hrms/attendance/status',
      data: { status },
    }),
  reportActivity: (data: {
    actionType: 'page_view' | 'interaction';
    route?: string;
    target?: string;
    metadata?: string;
  }) =>
    request<HrmsAttendanceCurrent>({
      method: 'POST',
      url: '/hrms/attendance/activity',
      data,
      headers: silentHeaders,
    }),
  checkOut: () =>
    request<HrmsAttendanceCurrent>({
      method: 'POST',
      url: '/hrms/attendance/check-out',
    }),
  getOnlineBoard: (teamId?: string) =>
    request<HrmsOnlineBoard>({
      method: 'GET',
      url: '/hrms/attendance/online',
      params: { teamId },
    }),
  getAttendanceEmployees: () =>
    request<HrmsEmployee[]>({
      method: 'GET',
      url: '/hrms/attendance/employees',
    }),
  getMonthlyStats: (params?: { month?: string; userId?: string; teamId?: string }) =>
    request<HrmsMonthlyStats>({
      method: 'GET',
      url: '/hrms/attendance/monthly-stats',
      params,
    }),
  getOperationAudits: (params?: {
    startDate?: string;
    endDate?: string;
    userId?: string;
    teamId?: string;
    actionType?: HrmsAuditAction;
    limit?: number;
  }) =>
    request<{
      range: { start: string; end: string };
      items: HrmsOperationAudit[];
    }>({
      method: 'GET',
      url: '/hrms/attendance/audits',
      params,
    }),
  getAttendanceSetting: () =>
    request<HrmsAttendanceSetting>({
      method: 'GET',
      url: '/hrms/attendance/inactivity-settings',
    }),
  updateAttendanceSetting: (inactivityMinutes: number) =>
    request<HrmsAttendanceSetting>({
      method: 'PATCH',
      url: '/hrms/attendance/inactivity-settings',
      data: { inactivityMinutes },
    }),
  getWorkHoursCalculationMode: () =>
    request<{ mode: 'session_based' | 'first_last_check' }>({
      method: 'GET',
      url: '/hrms/attendance/work-hours-mode',
    }),
  updateWorkHoursCalculationMode: (mode: 'session_based' | 'first_last_check') =>
    request<{ mode: 'session_based' | 'first_last_check' }>({
      method: 'PUT',
      url: '/hrms/attendance/work-hours-mode',
      data: { mode },
    }),
  getAttendanceLogs: (params?: { startDate?: string; endDate?: string; userId?: string; teamId?: string }) =>
    request<{
      range: { start: string; end: string };
      items: HrmsAttendanceLog[];
    }>({
      method: 'GET',
      url: '/hrms/attendance/logs',
      params,
    }),
  exportAttendanceLogs: (params?: { startDate?: string; endDate?: string; userId?: string; teamId?: string }) =>
    request<Blob>({
      method: 'GET',
      url: '/hrms/attendance/export',
      params,
      responseType: 'blob',
    }),
  importSchedules: (file: File) => {
    const data = new FormData();
    data.append('file', file);
    return request<{
      totalRows: number;
      created: number;
      updated: number;
      skipped: number;
      errors: Array<{ row: number; message: string }>;
    }>({
      method: 'POST',
      url: '/hrms/management/schedules/import',
      data,
      timeout: BULK_REQUEST_TIMEOUT,
    });
  },
  downloadScheduleImportTemplate: () =>
    request<Blob>({
      method: 'GET',
      url: '/hrms/management/schedules/import-template',
      responseType: 'blob',
    }),
};
export interface LicenseStatus {
  activated: boolean;
  status: 'active' | 'expired' | 'revoked' | 'none' | 'config_invalid' | 'config_locked';
  codeType?: string;
  seatsLimit?: number;
  usedSeats?: number;
  remainingSeats?: number;
  expiresAt?: string;
  expiresInDays?: number;
  lockedAt?: string;
  unlockRequired?: boolean;
}

export interface LicenseSyncResult {
  valid: boolean;
  remainingSeconds: number;
  needReactivate: boolean;
  seatLimit?: number;
  usedSeats?: number;
  remainingSeats?: number;
}

export interface EmergencyLicenseChallenge {
  installationId: string;
  durationDays: number;
  redeemWindowHours: number;
  requiresServerUnreachable: boolean;
}

export const licenseApi = {
  getStatus: () => request<LicenseStatus>({ method: 'GET', url: '/license/status' }),
  unlockConfig: (maintenancePassword: string) =>
    request<{ success: boolean; unlocked: boolean }>({
      method: 'POST',
      url: '/license/config/unlock',
      data: { maintenancePassword },
      headers: { 'X-Silent-Error': '1' },
    }),
  activate: (code: string, deviceInfo?: string) =>
    request<{
      success: boolean;
      codeType: string;
      seatsLimit: number;
      usedSeats: number;
      remainingSeats: number;
      expiresAt: string;
    }>({
      method: 'POST',
      url: '/license/activate',
      data: { code, deviceInfo },
    }),
  getEmergencyChallenge: () =>
    request<EmergencyLicenseChallenge>({
      method: 'GET',
      url: '/license/emergency/challenge',
    }),
  activateEmergency: (code: string) =>
    request<{
      success: boolean;
      codeType: string;
      seatsLimit: number;
      usedSeats: number;
      remainingSeats: number;
      expiresAt: string;
    }>({
      method: 'POST',
      url: '/license/emergency/activate',
      data: { code },
    }),
  sync: () => request<LicenseSyncResult>({ method: 'POST', url: '/license/verify' }),
};

// Re-export common types
export type {
  AuthUser,
  PaginatedResult,
  EntityDef,
  FieldDef,
  LayoutDef,
  ListColumn,
  DynamicRecord,
  RecordSyncTarget,
  SyncedRecordSummary,
  Workflow,
  WorkflowLog,
  Role,
  Team,
  User,
  ApiUser,
  Activity,
  Attachment,
  Permission,
  OcrFieldMappingConfig,
};

// 订单来源平台枚举（与后端 tickets.service.ts PLATFORM_KEYWORDS 保持一致）
export const PLATFORM_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'jd', label: '京东' },
  { value: 'douyin', label: '抖音' },
  { value: 'pdd', label: '拼多多' },
  { value: 'tb', label: '淘宝' },
  { value: 'tmall', label: '天猫' },
  { value: 'wechat', label: '微信视频号' },
  { value: 'meituan', label: '美团' },
  { value: 'eleme', label: '饿了么' },
  { value: 'kuaishou', label: '快手' },
  { value: 'other', label: '其他' },
];

export const PLATFORM_VALUE_LABEL: Record<string, string> = PLATFORM_OPTIONS.reduce(
  (acc, o) => ({ ...acc, [o.value]: o.label }),
  {},
);

// 分级审批
export interface ApprovalLevel {
  level: number;
  name?: string;
  approverType: 'user' | 'team';
  approverIds: string[];
}

export interface ApprovalFlow {
  id: string;
  name: string;
  description?: string;
  levels: ApprovalLevel[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalStep {
  level: number;
  action: 'submit' | 'approve' | 'reject' | 'rollback';
  userId: string;
  userName: string;
  comment?: string;
  at: string;
}

export interface ApprovalInstance {
  id: string;
  flowId: string;
  flowName: string;
  title: string;
  content?: string;
  entityId?: string;
  entityName?: string;
  currentLevel: number;
  status: 'pending' | 'approved' | 'rejected';
  levels: ApprovalLevel[];
  steps: ApprovalStep[];
  submittedById: string;
  submittedByName: string;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
}

export const approvalApi = {
  getFlows: () => request<ApprovalFlow[]>({ method: 'GET', url: '/approval/flows' }),
  saveFlow: (data: any) => request<ApprovalFlow>({ method: 'POST', url: '/approval/flows', data }),
  submit: (data: any) =>
    request<ApprovalInstance>({
      method: 'POST',
      url: '/approval/submit',
      data,
    }),
  approve: (id: string, comment?: string) =>
    request<ApprovalInstance>({
      method: 'POST',
      url: `/approval/${id}/approve`,
      data: { comment },
    }),
  reject: (id: string, comment?: string) =>
    request<ApprovalInstance>({
      method: 'POST',
      url: `/approval/${id}/reject`,
      data: { comment },
    }),
  rollback: (id: string, comment?: string) =>
    request<ApprovalInstance>({
      method: 'POST',
      url: `/approval/${id}/rollback`,
      data: { comment },
    }),
  pending: () => request<ApprovalInstance[]>({ method: 'GET', url: '/approval/pending' }),
  submitted: () => request<ApprovalInstance[]>({ method: 'GET', url: '/approval/submitted' }),
  deleteFlow: (id: string) =>
    request<{ success: true }>({
      method: 'DELETE',
      url: `/approval/flows/${id}`,
    }),
};

export interface KnowledgeTreeNode {
  id: string;
  title: string;
  type: 'folder' | 'document';
  parentId: string | null;
  sortOrder: number;
  projectId: string | null;
  icon: string | null;
  isPinned: boolean;
  category?: string;
  tags?: string[];
  /** 版本号：保存时回传做乐观锁 */
  version?: number;
  excerpt?: string;
  source: 'local' | 'feishu' | string;
  sourceUrl: string | null;
  sourceObjType: string | null;
  syncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  children: KnowledgeTreeNode[];
}

export interface KnowledgeDocDetail extends KnowledgeTreeNode {
  content: string;
}

export interface KnowledgeProjectStat {
  id: string;
  name: string;
  shortName?: string;
  color?: string;
  status?: string;
  count: number;
  updatedAt?: string | null;
}

export interface KnowledgeProjectOverview {
  shared: { id: string; name: string; count: number };
  feishuCount: number;
  projects: KnowledgeProjectStat[];
}

export interface KnowledgeListItem extends KnowledgeTreeNode {
  excerpt: string;
}

/** 工单侧知识速查返回项 */
export interface KnowledgeSuggestItem {
  id: string;
  title: string;
  snippet: string;
  category: string | null;
  tags: string[];
  projectId: string | null;
  pinned: boolean;
  version: number;
  updatedAt: string;
  score: number;
}

export interface KnowledgeInsights {
  days: number;
  docs: { total: number; updatedInRange: number; freshness: number };
  usage: {
    exposes: number;
    clicks: number;
    inserts: number;
    clickRate: number;
    insertRate: number;
    misses: number;
  };
  topMisses: Array<{ query: string; count: number }>;
  topInserted: Array<{ docId: string | null; title: string; count: number }>;
}

export interface KnowledgeAskResult {
  answer: string;
  sources: Array<{ id: string; title: string; snippet: string; score: number }>;
  model?: string;
  reason?: 'no_knowledge';
}

export interface KnowledgeVersionItem {
  id: string;
  version: number;
  title: string;
  editorId: string | null;
  editorName: string | null;
  createdAt: string;
}

export interface KnowledgeVersionDetail extends KnowledgeVersionItem {
  content: string;
  excerpt: string;
}

export interface KnowledgeTrashItem extends KnowledgeTreeNode {
  deletedAt: string | null;
  /** 父节点也一起进了回收站 */
  withParent: boolean;
}

export interface FeishuKnowledgeConfig {
  appId: string;
  hasSecret: boolean;
  apiBase: 'feishu' | 'larksuite';
  webBase: string;
  status: string;
  lastError: string | null;
  lastTestAt: string | null;
  updatedAt: string | null;
}

export interface FeishuSpace {
  spaceId: string;
  name: string;
  description: string;
  spaceType: string;
  visibility: string;
}

export interface FeishuTreeNode {
  token: string;
  title: string;
  objType: string;
  hasChild: boolean;
  url: string | null;
}

export interface FeishuImportResult {
  created: number;
  updated: number;
  failed: number;
  total: number;
  truncated: boolean;
  failures: Array<{ title: string; error: string }>;
}

export const knowledgeApi = {
  tree: (projectId?: string) =>
    request<KnowledgeTreeNode[]>({
      method: 'GET',
      url: '/knowledge/tree',
      params: projectId ? { projectId } : undefined,
    }),
  projects: () => request<KnowledgeProjectOverview>({ method: 'GET', url: '/knowledge/projects' }),
  list: (params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    category?: string;
    tags?: string[];
    parentId?: string | null;
    projectId?: string;
    source?: string;
  }) =>
    request<{ items: KnowledgeListItem[]; pagination: any }>({
      method: 'GET',
      url: '/knowledge',
      params,
    }),
  get: (id: string) => request<KnowledgeDocDetail>({ method: 'GET', url: `/knowledge/${id}` }),
  create: (data: {
    title: string;
    content?: string;
    category?: string;
    tags?: string[];
    parentId?: string | null;
    projectId?: string | null;
    icon?: string;
    type?: 'folder' | 'document';
  }) => request<KnowledgeTreeNode>({ method: 'POST', url: '/knowledge', data }),
  update: (
    id: string,
    data: Partial<{
      title: string;
      content: string;
      category: string;
      tags: string[];
      parentId: string | null;
      projectId: string | null;
      icon: string | null;
      isPinned: boolean;
      type: 'folder' | 'document';
      sortOrder: number;
      expectedVersion?: number;
    }>,
  ) => request<KnowledgeTreeNode>({ method: 'PUT', url: `/knowledge/${id}`, data }),
  move: (id: string, parentId: string | null, sortOrder?: number) =>
    request<KnowledgeTreeNode>({
      method: 'PUT',
      url: `/knowledge/${id}/move`,
      data: { parentId, sortOrder },
    }),
  duplicate: (id: string) =>
    request<KnowledgeTreeNode>({ method: 'POST', url: `/knowledge/${id}/duplicate` }),
  remove: (id: string) => request({ method: 'DELETE', url: `/knowledge/${id}` }),
  import: (text: string) =>
    request({
      method: 'POST',
      url: '/knowledge/import',
      data: { text },
      timeout: LONG_REQUEST_TIMEOUT,
    }),
  categories: () => request<string[]>({ method: 'GET', url: '/knowledge/categories' }),
  tags: () => request<Array<{ tag: string; count: number }>>({ method: 'GET', url: '/knowledge/tags' }),

  /** 工单侧知识速查 */
  suggest: (params: {
    q: string;
    projectId?: string;
    limit?: number;
    ticketId?: string;
    scene?: string;
  }) => request<KnowledgeSuggestItem[]>({ method: 'GET', url: '/knowledge/suggest', params }),

  /** 使用埋点：曝光 / 点击 / 插入 / 反馈 */
  usage: (data: {
    event: 'expose' | 'click' | 'insert' | 'feedback';
    docId?: string;
    query?: string;
    scene?: string;
    ticketId?: string;
    helpful?: boolean;
  }) => request({ method: 'POST', url: '/knowledge/usage', data }),

  /** 知识运营概览 */
  insights: (days = 30) =>
    request<KnowledgeInsights>({ method: 'GET', url: '/knowledge/insights', params: { days } }),

  /** 基于知识库的 AI 问答 / 建议回复 */
  ask: (data: { q: string; projectId?: string; ticketId?: string; mode?: 'answer' | 'reply' }) =>
    request<KnowledgeAskResult>({
      method: 'POST',
      url: '/knowledge/ask',
      data,
      timeout: LONG_REQUEST_TIMEOUT,
    }),

  /** 正文图片上传（替代 base64 内嵌） */
  uploadImage: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<{ name: string; url: string }>({
      method: 'POST',
      url: '/knowledge/upload',
      data: formData,
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: LONG_REQUEST_TIMEOUT,
    });
  },

  versions: (id: string) =>
    request<KnowledgeVersionItem[]>({ method: 'GET', url: `/knowledge/${id}/versions` }),
  versionDetail: (id: string, versionId: string) =>
    request<KnowledgeVersionDetail>({
      method: 'GET',
      url: `/knowledge/${id}/versions/${versionId}`,
    }),
  rollback: (id: string, versionId: string) =>
    request<KnowledgeDocDetail>({
      method: 'POST',
      url: `/knowledge/${id}/rollback/${versionId}`,
    }),

  trash: (params?: { page?: number; pageSize?: number }) =>
    request<{ items: KnowledgeTrashItem[]; pagination: any }>({
      method: 'GET',
      url: '/knowledge/trash',
      params,
    }),
  restore: (ids: string[]) =>
    request<{ success: boolean; restored: number }>({
      method: 'POST',
      url: '/knowledge/restore',
      data: { ids },
    }),
  purge: (id: string) => request({ method: 'DELETE', url: `/knowledge/trash/${id}` }),

  feishu: {
    getConfig: () => request<FeishuKnowledgeConfig>({ method: 'GET', url: '/knowledge/feishu/config' }),
    saveConfig: (data: {
      appId?: string;
      appSecret?: string;
      apiBase?: 'feishu' | 'larksuite';
      webBase?: string;
      clearSecret?: boolean;
    }) => request<FeishuKnowledgeConfig>({ method: 'PUT', url: '/knowledge/feishu/config', data }),
    test: () =>
      request<{ ok: boolean; spaceCount: number; message: string }>({
        method: 'POST',
        url: '/knowledge/feishu/test',
        timeout: LONG_REQUEST_TIMEOUT,
      }),
    spaces: () =>
      request<FeishuSpace[]>({
        method: 'GET',
        url: '/knowledge/feishu/spaces',
        timeout: LONG_REQUEST_TIMEOUT,
      }),
    nodes: (spaceId: string, parentToken?: string) =>
      request<FeishuTreeNode[]>({
        method: 'GET',
        url: '/knowledge/feishu/nodes',
        params: { spaceId, parentToken },
        timeout: LONG_REQUEST_TIMEOUT,
      }),
    import: (data: {
      spaceId: string;
      tokens: string[];
      parentId?: string | null;
      projectId?: string | null;
      includeDescendants?: boolean;
    }) =>
      request<FeishuImportResult>({
        method: 'POST',
        url: '/knowledge/feishu/import',
        data,
        timeout: BULK_REQUEST_TIMEOUT,
      }),
    importLink: (data: {
      url: string;
      parentId?: string | null;
      projectId?: string | null;
      includeDescendants?: boolean;
    }) =>
      request<FeishuImportResult>({
        method: 'POST',
        url: '/knowledge/feishu/import-link',
        data,
        timeout: BULK_REQUEST_TIMEOUT,
      }),
    syncAll: () =>
      request<{ total: number; synced: number; failures: Array<{ title: string; error: string }> }>({
        method: 'POST',
        url: '/knowledge/feishu/sync-all',
        timeout: BULK_REQUEST_TIMEOUT,
      }),
    syncDoc: (id: string) =>
      request<{ success: boolean; title: string; updatedAt: string }>({
        method: 'POST',
        url: `/knowledge/${id}/sync-feishu`,
        timeout: LONG_REQUEST_TIMEOUT,
      }),
  },
};

export interface CostComparisonInput {
  calculationMode?: 'comparison' | 'mixed';
  headcount?: number;
  selfOperatedHeadcount?: number;
  monthlyPayDays?: number;
  dailyWorkHours?: number;
  scheduleFactor?: number;
  annualAttritionRate?: number;
  outsourcedMonthlyFee?: number;
  fixedSalary?: number;
  socialInsuranceHousingFund?: number;
  employeeBenefits?: number;
  annualBonusAllocation?: number;
  recruitmentAllocation?: number;
  trainingAllocation?: number;
  managementAllocation?: number;
  computerEquipment?: number;
  systemCrmFee?: number;
  phoneSupplies?: number;
  workstationRent?: number;
  utilitiesProperty?: number;
  foodAccommodationSubsidy?: number;
  outsourceCoordinationManagement?: number;
  outsourceFacilitySystemSupport?: number;
  customCategories?: CostComparisonCustomCategory[];
}

export interface CostComparisonCustomItem {
  key: string;
  label: string;
  perCapita: number;
}

export interface CostComparisonCustomCategory {
  key: string;
  label: string;
  side: 'self' | 'outsourced';
  items: CostComparisonCustomItem[];
}

export interface CostComparisonSetting extends Required<
  Omit<CostComparisonInput, 'customCategories' | 'calculationMode' | 'selfOperatedHeadcount'>
> {
  id: string;
  outsourcedServiceFee: number;
  customCategories: CostComparisonCustomCategory[];
  updatedAt: string;
}

export interface CostComparisonCategory {
  key: string;
  label: string;
  items: Array<{ key: string; label: string; perCapita: number }>;
  subtotal: number;
}

export interface CostComparisonSideResult {
  categories: CostComparisonCategory[];
  perCapita: number;
  monthlyTotal: number;
  annualTotal: number;
}

export interface CostComparisonResult {
  params: Required<
    Pick<
      CostComparisonInput,
      | 'calculationMode'
      | 'headcount'
      | 'selfOperatedHeadcount'
      | 'monthlyPayDays'
      | 'dailyWorkHours'
      | 'scheduleFactor'
      | 'annualAttritionRate'
      | 'outsourcedMonthlyFee'
    >
  > & {
    outsourcedHeadcount: number;
  };
  selfOperated: CostComparisonSideResult;
  outsourced: CostComparisonSideResult;
  comparison: Array<{
    metric: string;
    selfOperated: number;
    outsourced: number;
    difference: number;
    diffRate: number;
  }>;
  customCategories: CostComparisonCustomCategory[];
  mixedSummary?: {
    totalHeadcount: number;
    selfOperatedHeadcount: number;
    outsourcedHeadcount: number;
    selfOperatedRate: number;
    outsourcedRate: number;
    selfMonthlyTotal: number;
    outsourcedMonthlyTotal: number;
    combinedMonthlyTotal: number;
    combinedAnnualTotal: number;
    blendedPerCapita: number;
  };
  conclusion: string;
  generatedAt: string;
}

export interface CostComparisonRun {
  id: string;
  headcount: number;
  paramsSnapshot: CostComparisonInput;
  periodYear: number;
  periodMonth: string;
  label?: string | null;
  notes?: string | null;
  selfPerCapita: number;
  selfMonthlyTotal: number;
  selfAnnualTotal: number;
  outsourcePerCapita: number;
  outsourceMonthlyTotal: number;
  outsourceAnnualTotal: number;
  diffPerCapita: number;
  diffMonthlyTotal: number;
  diffAnnualTotal: number;
  diffRate: number;
  conclusion: string;
  result?: CostComparisonResult;
  createdById?: string | null;
  createdAt: string;
}

export interface CostComparisonCompareResult {
  months: string[];
  missingMonths: string[];
  rows: Array<{ metric: string; values: Array<number | string | null> }>;
  trends: {
    selfAnnualTotal: Array<number | null>;
    outsourceAnnualTotal: Array<number | null>;
    diffRate: Array<number | null>;
  };
}

export const costComparisonApi = {
  getSettings: () =>
    request<CostComparisonSetting>({
      method: 'GET',
      url: '/cost-comparison/settings',
    }),
  updateSettings: (data: CostComparisonInput) =>
    request<CostComparisonSetting>({
      method: 'PATCH',
      url: '/cost-comparison/settings',
      data,
    }),
  calc: (data: CostComparisonInput) =>
    request<CostComparisonResult>({
      method: 'POST',
      url: '/cost-comparison/calc',
      data,
    }),
  exportCalculation: (data: CostComparisonInput) =>
    request<Blob>({
      method: 'POST',
      url: '/cost-comparison/export',
      data,
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    }),
  createRun: (
    data: CostComparisonInput & {
      periodMonth: string;
      label?: string;
      notes?: string;
    },
  ) =>
    request<CostComparisonRun>({
      method: 'POST',
      url: '/cost-comparison/runs',
      data,
    }),
  listRuns: (params?: { periodMonth?: string; periodYear?: number }) =>
    request<CostComparisonRun[]>({
      method: 'GET',
      url: '/cost-comparison/runs',
      params,
    }),
  getRun: (id: string) =>
    request<CostComparisonRun>({
      method: 'GET',
      url: `/cost-comparison/runs/${id}`,
    }),
  deleteRun: (id: string) =>
    request<{ id: string; deleted: boolean }>({
      method: 'DELETE',
      url: `/cost-comparison/runs/${id}`,
    }),
  listAvailableMonths: () => request<string[]>({ method: 'GET', url: '/cost-comparison/runs/months' }),
  compare: (months: string[]) =>
    request<CostComparisonCompareResult>({
      method: 'GET',
      url: '/cost-comparison/compare',
      params: { months: months.join(',') },
    }),
  exportCompare: (months: string[]) =>
    request<Blob>({
      method: 'GET',
      url: '/cost-comparison/compare/export',
      params: { months: months.join(',') },
      responseType: 'blob',
      timeout: LONG_REQUEST_TIMEOUT,
    }),
};


// ─────────────────────────── 个人工作台 ───────────────────────────

export interface WorkbenchDepartmentOption {
  id: string;
  name: string;
  headcount: number;
  manager: boolean;
}

export interface WorkbenchProfile {
  id: string;
  name: string;
  username: string;
  email: string;
  avatar: string | null;
  employeeId: string | null;
  employeeNo: string | null;
  employmentType: string | null;
  hireDate: string | null;
  departmentId: string | null;
  departmentName: string;
  positionName: string;
  teams: Array<{ id: string; name: string; role: string }>;
  roles: string[];
  isAdmin: boolean;
  canViewDepartmentAttendance: boolean;
  departments: WorkbenchDepartmentOption[];
}

export interface WorkbenchTicketItem {
  id: string;
  name: string;
  ticketNumber: string;
  status: string;
  priority: string;
  dueDate: string | null;
  overdue: boolean;
  updatedAt: string;
}

export interface WorkbenchApprovalItem {
  id: string;
  title: string;
  applicantName: string;
  currentLevel: number;
  totalLevels: number;
  submittedAt: string;
  status: string;
}

export interface WorkbenchTodos {
  tickets: {
    total: number;
    overdue: number;
    byStatus: Record<string, number>;
    items: WorkbenchTicketItem[];
  };
  approvals: { total: number; items: WorkbenchApprovalItem[] };
}

export interface WorkbenchAttendanceMember {
  employeeId: string;
  name: string;
  avatar: string | null;
  employeeNo: string;
  todayStatus: 'online' | 'offline' | 'not_checked_in';
  actualMinutes: number;
  expectedMinutes: number;
  attendanceDays: number;
  scheduledDays: number;
  lateDays: number;
  attendanceRate: number | null;
}

export interface WorkbenchAttendance {
  month: string;
  scope: 'self' | 'department';
  canSwitch: boolean;
  self: {
    hasEmployee: boolean;
    today: {
      checkedIn: boolean;
      online: boolean;
      checkInAt: string | null;
      checkOutAt: string | null;
      status: string;
      todayMinutes: number;
      late: boolean;
    };
    month: {
      month: string;
      actualMinutes: number;
      expectedMinutes: number;
      attendanceDays: number;
      scheduledDays: number;
      lateDays: number;
      attendanceRate: number | null;
    };
  };
  departments: WorkbenchDepartmentOption[];
  department: {
    id: string;
    name: string;
    month: string;
    headcount: number;
    online: number;
    checkedIn: number;
    summary: {
      actualMinutes: number;
      expectedMinutes: number;
      attendanceRate: number | null;
      lateDays: number;
    };
    members: WorkbenchAttendanceMember[];
  } | null;
}

export interface WorkbenchKnowledgeItem {
  id: string;
  title: string;
  category: string;
  source: string;
  projectId: string | null;
  updatedAt: string;
  isNew: boolean;
  editor: string;
}

export interface WorkbenchSchedule {
  id: string;
  userId: string;
  title: string;
  note: string | null;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  color: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkbenchNote {
  id: string;
  userId: string;
  content: string;
  color: string;
  pinned: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AnnouncementActiveItem {
  id: string;
  title: string;
  summary: string;
  level: 'normal' | 'important' | 'urgent';
  requireAck: boolean;
  pinned: boolean;
  publishAt: string;
  expireAt: string | null;
  createdById: string | null;
  notificationId: string;
  isRead: boolean;
  acknowledgedAt: string | null;
}

export interface AnnouncementPendingItem {
  id: string;
  notificationId: string;
  title: string;
  content: string;
  summary: string;
  level: 'normal' | 'important' | 'urgent';
  requireAck: boolean;
  publishAt: string;
}

export interface AnnouncementManageItem {
  id: string;
  title: string;
  content: string;
  summary: string | null;
  level: string;
  requireAck: boolean;
  audienceType: string;
  teamIds: string[];
  userIds: string[];
  status: string;
  pinned: boolean;
  publishAt: string;
  expireAt: string | null;
  createdById: string | null;
  recipientCount: number;
  ackCount: number;
}

export interface AnnouncementStats {
  announcement: AnnouncementManageItem;
  total: number;
  acked: number;
  pending: number;
  ackRate: number;
  items: Array<{
    id: string;
    userId: string;
    name: string;
    username: string;
    avatar: string | null;
    department: string;
    isRead: boolean;
    acknowledgedAt: string | null;
    createdAt: string;
  }>;
  page: number;
  pageSize: number;
}

export interface WorkbenchHrScheduleItem {
  id: string;
  date: string;
  shiftName: string;
  startTime: string | null;
  endTime: string | null;
  color: string;
  isRest: boolean;
  status: string;
  note: string | null;
  expectedMinutes: number;
}

export interface WorkbenchHrToday {
  date: string | null;
  checkedIn: boolean;
  online: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  status: string;
  late: boolean;
  minutes: number;
  leaveName: string | null;
  hasCheckInImage: boolean;
  hasCheckOutImage: boolean;
  checkInSessionId: string | null;
  checkOutSessionId: string | null;
  schedule: {
    id: string;
    shiftName: string;
    startTime: string | null;
    endTime: string | null;
    color: string;
    isRest: boolean;
    status: string;
    expectedMinutes: number;
  } | null;
}

export interface WorkbenchAttendanceDay {
  date: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  // 请假当天没有打卡会话时 sessionId 为 null
  checkInSessionId: string | null;
  checkOutSessionId: string | null;
  minutes: number;
  status: string;
  source: string | null;
  hasCheckInImage: boolean;
  hasCheckOutImage: boolean;
  distance: number | null;
  inRange: boolean | null;
  shiftName: string | null;
  shiftColor: string | null;
  leaveName: string | null;
  expectedMinutes: number;
}

export interface WorkbenchAttendanceDaily {
  month: string;
  hasEmployee: boolean;
  employee: { id: string; name: string; employeeNo: string | null } | null;
  days: WorkbenchAttendanceDay[];
  summary: { days: number; minutes: number; lateDays: number; leaveDays?: number; missingScreenshots: number };
}

export interface WorkbenchLeaveType {
  id: string;
  code: string;
  name: string;
  paid: boolean;
  payRatio: number;
  deductMethod: 'none' | 'ratio' | 'full' | string;
  deductDays: number;
  maxDaysPerYear: number;
  color: string;
  description: string;
  isActive: boolean;
  usedDays: number;
  remainingDays: number | null;
}

export interface WorkbenchLeaveItem {
  id: string;
  typeId: string | null;
  typeName: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | string;
  approvalId: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface WorkbenchPayroll {
  id: string;
  month: string;
  baseSalary: number;
  overtime: number;
  bonus: number;
  deduction: number;
  leaveDeduction: number;
  insurance: number;
  tax: number;
  netSalary: number;
  status: string;
}

export interface WorkbenchHr {
  hasEmployee: boolean;
  employee: {
    id: string;
    name: string;
    employeeNo: string | null;
    employmentType: string;
    hireDate: string | null;
    departmentName: string;
    positionName: string;
    projectName: string;
  } | null;
  today: WorkbenchHrToday | null;
  week: WorkbenchHrScheduleItem[];
  leaves: WorkbenchLeaveItem[];
  leaveTypes: WorkbenchLeaveType[];
  payroll: WorkbenchPayroll | null;
  performance: {
    id: string;
    month: string;
    totalScore: number;
    rating: string;
    scores: Record<string, number>;
  } | null;
  settings: {
    companyName: string;
    requireLocation: boolean;
    radius: number;
    graceMinutes: number;
  };
}

export const workbenchApi = {
  profile: () => request<WorkbenchProfile>({ method: 'GET', url: '/workbench/profile' }),
  todos: (limit = 6) =>
    request<WorkbenchTodos>({ method: 'GET', url: '/workbench/todos', params: { limit } }),
  attendance: (params: { scope?: 'self' | 'department'; month?: string; departmentId?: string } = {}) =>
    request<WorkbenchAttendance>({ method: 'GET', url: '/workbench/attendance', params }),
  knowledge: (limit = 6) =>
    request<WorkbenchKnowledgeItem[]>({ method: 'GET', url: '/workbench/knowledge', params: { limit } }),
  schedules: (params: { from?: string; to?: string } = {}) =>
    request<WorkbenchSchedule[]>({ method: 'GET', url: '/workbench/schedules', params }),
  createSchedule: (data: {
    title: string;
    note?: string;
    startAt: string;
    endAt?: string | null;
    allDay?: boolean;
    color?: string;
  }) => request<WorkbenchSchedule>({ method: 'POST', url: '/workbench/schedules', data }),
  updateSchedule: (
    id: string,
    data: Partial<{
      title: string;
      note: string;
      startAt: string;
      endAt: string | null;
      allDay: boolean;
      color: string;
      done: boolean;
    }>,
  ) => request<WorkbenchSchedule>({ method: 'PATCH', url: `/workbench/schedules/${id}`, data }),
  removeSchedule: (id: string) =>
    request<{ success: boolean }>({ method: 'DELETE', url: `/workbench/schedules/${id}` }),
  notes: () => request<WorkbenchNote[]>({ method: 'GET', url: '/workbench/notes' }),
  createNote: (data: { content: string; color?: string }) =>
    request<WorkbenchNote>({ method: 'POST', url: '/workbench/notes', data }),
  updateNote: (id: string, data: { content?: string; color?: string; pinned?: boolean }) =>
    request<WorkbenchNote>({ method: 'PATCH', url: `/workbench/notes/${id}`, data }),
  removeNote: (id: string) =>
    request<{ success: boolean }>({ method: 'DELETE', url: `/workbench/notes/${id}` }),
  hr: () => request<WorkbenchHr>({ method: 'GET', url: '/workbench/hr' }),
  clock: (data: {
    action: 'in' | 'out';
    image: string;
    latitude?: number;
    longitude?: number;
    accuracy?: number;
  }) => request<Record<string, unknown>>({ method: 'POST', url: '/workbench/clock', data }),
  updateAvatar: (avatar: string | null) =>
    request<{ avatar: string | null }>({
      method: 'PATCH',
      url: '/workbench/profile/avatar',
      data: { avatar },
    }),
  attendanceDaily: (month?: string) =>
    request<WorkbenchAttendanceDaily>({
      method: 'GET',
      url: '/workbench/attendance/daily',
      params: month ? { month } : undefined,
    }),
  attendanceImage: (sessionId: string, action: 'in' | 'out') =>
    request<{ image: string | null }>({
      method: 'GET',
      url: `/workbench/attendance/image/${sessionId}/${action}`,
    }),
  retakeImage: (data: { action: 'in' | 'out'; image: string }) =>
    request<{ sessionId: string; action: string }>({
      method: 'POST',
      url: '/workbench/clock/image',
      data,
    }),
};

/** 请假：类型配置 + 我的请假（申请后自动进入审批中心并同步班表） */
export const leaveApi = {
  types: () => request<WorkbenchLeaveType[]>({ method: 'GET', url: '/hrms/leave/types' }),
  mine: () =>
    request<{
      employee: { id: string; name: string; employeeNo: string | null; departmentName: string; positionName: string };
      types: WorkbenchLeaveType[];
      leaves: WorkbenchLeaveItem[];
    }>({ method: 'GET', url: '/hrms/leave/mine' }),
  apply: (data: { typeId: string; startDate: string; endDate: string; reason: string; handover?: string }) =>
    request<WorkbenchLeaveItem & { approval: unknown }>({
      method: 'POST',
      url: '/hrms/leave/apply',
      data,
    }),
  cancel: (id: string) =>
    request<WorkbenchLeaveItem>({ method: 'POST', url: `/hrms/leave/${id}/cancel` }),
  createType: (data: Record<string, unknown>) =>
    request<WorkbenchLeaveType>({ method: 'POST', url: '/hrms/leave/types', data }),
  updateType: (id: string, data: Record<string, unknown>) =>
    request<WorkbenchLeaveType>({ method: 'PATCH', url: `/hrms/leave/types/${id}`, data }),
  removeType: (id: string) =>
    request<{ id: string }>({ method: 'DELETE', url: `/hrms/leave/types/${id}` }),
};

export const announcementsApi = {
  active: (limit = 20) =>
    request<AnnouncementActiveItem[]>({ method: 'GET', url: '/announcements/active', params: { limit } }),
  pending: () => request<AnnouncementPendingItem[]>({ method: 'GET', url: '/announcements/pending' }),
  detail: (id: string) =>
    request<
      AnnouncementManageItem & {
        notificationId: string | null;
        isRead: boolean;
        acknowledgedAt: string | null;
      }
    >({ method: 'GET', url: `/announcements/${id}` }),
  ack: (id: string) =>
    request<{ success: boolean; acknowledgedAt: string }>({
      method: 'POST',
      url: `/announcements/${id}/ack`,
    }),
  list: (params: { page?: number; pageSize?: number; status?: string } = {}) =>
    request<{ items: AnnouncementManageItem[]; total: number; page: number; pageSize: number }>({
      method: 'GET',
      url: '/announcements',
      params,
    }),
  create: (data: {
    title: string;
    content: string;
    summary?: string;
    level?: string;
    requireAck?: boolean;
    audienceType?: 'all' | 'teams' | 'users';
    teamIds?: string[];
    userIds?: string[];
    pinned?: boolean;
    expireAt?: string | null;
  }) => request<AnnouncementManageItem>({ method: 'POST', url: '/announcements', data }),
  stats: (
    id: string,
    params: { page?: number; pageSize?: number; status?: 'all' | 'acked' | 'pending'; search?: string } = {},
  ) => request<AnnouncementStats>({ method: 'GET', url: `/announcements/${id}/stats`, params }),
  update: (id: string, data: Partial<{ title: string; content: string; pinned: boolean }>) =>
    request<AnnouncementManageItem>({ method: 'PATCH', url: `/announcements/${id}`, data }),
  revoke: (id: string) =>
    request<AnnouncementManageItem>({ method: 'POST', url: `/announcements/${id}/revoke` }),
  remove: (id: string) =>
    request<{ success: boolean }>({ method: 'DELETE', url: `/announcements/${id}` }),
};

export * from './customerOperations';
export * from './training';

// ─────────────── 多租户（平台租户管理，仅 DEPLOY_MODE=multi 时可用） ───────────────

export interface TenantSummary {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'suspended' | 'archived' | string;
  createdAt: string;
  updatedAt: string;
  subscription: {
    plan: string;
    seatsLimit: number;
    modules: string[];
    status: string;
    expiresAt: string | null;
  } | null;
  activeUsers: number;
}

export interface CreateTenantResult {
  id: string;
  code: string;
  name: string;
  status: string;
  createdAt: string;
  subscription: { plan: string; seatsLimit: number; expiresAt: string | null };
  admin: { username: string; password: string; generated: boolean };
}

export const tenantsApi = {
  /** 运行模式探测：登录页据此决定是否显示租户标识输入 */
  mode: () => request<{ multi: boolean }>({ method: 'GET', url: '/auth/tenant-mode' }),
  list: () => request<TenantSummary[]>({ method: 'GET', url: '/tenants' }),
  create: (data: {
    code: string;
    name: string;
    plan?: string;
    seatsLimit?: number;
    expiresAt?: string;
    adminUsername?: string;
    adminPassword?: string;
    adminEmail?: string;
  }) => request<CreateTenantResult>({ method: 'POST', url: '/tenants', data }),
  update: (id: string, data: { name?: string; status?: string }) =>
    request<TenantSummary>({ method: 'PATCH', url: `/tenants/${id}`, data }),
  updateSubscription: (
    id: string,
    data: {
      plan?: string;
      seatsLimit?: number;
      modules?: string;
      status?: string;
      expiresAt?: string;
    },
  ) =>
    request<TenantSummary['subscription']>({
      method: 'PATCH',
      url: `/tenants/${id}/subscription`,
      data,
    }),
  resetAdminPassword: (id: string, newPassword?: string) =>
    request<{ username: string; password: string; generated: boolean }>({
      method: 'POST',
      url: `/tenants/${id}/reset-admin-password`,
      data: { newPassword },
    }),
};

// ─────────────── 平台控制台（运行模式 / 平台总览） ───────────────

export interface PlatformRuntime {
  mode: 'single' | 'multi';
  modeLabel: string;
  envMode: 'single' | 'multi';
  pendingMode: 'single' | 'multi' | null;
  restartRequired: boolean;
  startedAt: string;
  uptimeSeconds: number;
  version: string;
  tenants: { total: number; active: number };
  seats: { used: number; limit: number; platformAccounts: number };
}

export interface PlatformOverview {
  tenants: { total: number; active: number; suspended: number; archived: number };
  seats: {
    used: number;
    limit: number;
    /** 平台主租户账号数：不占租户席位 */
    platformAccounts: number;
    byTenant: Array<{
      tenantId: string;
      code: string;
      name: string;
      used: number;
      limit: number;
      plan: string;
    }>;
  };
  users: { total: number; platform: number; tenants: number };
  data: { biRecords: number; bizRecords: number; shops: number };
  expiringSoon: Array<{
    id: string;
    code: string;
    name: string;
    expiresAt: string | null;
    expired: boolean;
  }>;
  recentTenants: Array<{
    id: string;
    code: string;
    name: string;
    status: string;
    createdAt: string;
  }>;
}

export interface TenantDetail {
  id: string;
  code: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  subscription: {
    plan: string;
    seatsLimit: number;
    modules: string[];
    status: string;
    expiresAt: string | null;
  } | null;
  stats: {
    users: number;
    activeUsers: number;
    biRecords: number;
    bizRecords: number;
    shops: number;
    roles: number;
  };
  admins: Array<{ id: string; username: string; email: string; status: string }>;
}

export interface TenantUserRow {
  id: string;
  username: string;
  email: string;
  name: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
  twoFactorEnabled: boolean;
  roles: string[];
}

export const platformApi = {
  runtime: () => request<PlatformRuntime>({ method: 'GET', url: '/platform/runtime' }),
  setMode: (mode: 'single' | 'multi') =>
    request<PlatformRuntime>({ method: 'PATCH', url: '/platform/runtime/mode', data: { mode } }),
  restart: () =>
    request<{ restarting: boolean; mode: 'single' | 'multi' }>({
      method: 'POST',
      url: '/platform/runtime/restart',
    }),
  overview: () => request<PlatformOverview>({ method: 'GET', url: '/platform/overview' }),
};

export const tenantsApiDetail = {
  detail: (id: string) => request<TenantDetail>({ method: 'GET', url: `/tenants/${id}` }),
  users: (id: string, keyword?: string) =>
    request<TenantUserRow[]>({
      method: 'GET',
      url: `/tenants/${id}/users`,
      params: keyword ? { keyword } : undefined,
    }),
  setUserStatus: (id: string, userId: string, status: string) =>
    request<{ id: string; status: string }>({
      method: 'PATCH',
      url: `/tenants/${id}/users/${userId}`,
      data: { status },
    }),
};

// ─────────────── 授权运行时信息（设置页「授权管理」） ───────────────

export interface LicenseRuntime {
  activated: boolean;
  status: string;
  codeType: string | null;
  seats: { limit: number; used: number; remaining: number };
  expiresAt: string | null;
  expiresInDays: number | null;
  activatedAt: string | null;
  lastHeartbeatAt: string | null;
  deviceId: string | null;
  instanceId: string | null;
  licenseCode: string;
  licenseCodeMasked: string;
  server: {
    licenseBaseUrl: string;
    outboundIp: string | null;
    localIps: string[];
    serverTime: string;
    nodeEnv: string;
  };
  activeAccounts: number;
}

export const licenseRuntimeApi = {
  get: () => request<LicenseRuntime>({ method: 'GET', url: '/license/runtime' }),
};

// ─────────────── 文件存储设置（实例级） ───────────────

export interface StorageInfo {
  root: string;
  source: 'platform' | 'env' | 'default';
  exists: boolean;
  writable: boolean;
  totalBytes: number | null;
  freeBytes: number | null;
  usedBytes: number;
  fileCount: number;
  truncated: boolean;
  mounts: Array<{ path: string; fs: string; totalBytes: number | null; freeBytes: number | null }>;
  inContainer: boolean;
  envRoot: string;
  /** 所在挂载点 */
  mount: { path: string; fs: string; source: string } | null;
  /** 是否位于持久化存储（否则为容器可写层或 tmpfs，禁止保存） */
  persists: boolean;
  persistReason: string | null;
  suggestions: Array<{
    path: string;
    label: string;
    hint: string;
    totalBytes: number | null;
    freeBytes: number | null;
    persists: boolean;
    current: boolean;
  }>;
}

export interface StorageMigrationState {
  status: 'idle' | 'running' | 'done' | 'failed';
  from?: string;
  to?: string;
  copiedFiles: number;
  copiedBytes: number;
  skippedFiles: number;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export const storageApi = {
  info: () => request<StorageInfo>({ method: 'GET', url: '/system/storage' }),
  validate: (path: string) =>
    request<{ ok: boolean; message: string; info?: StorageInfo }>({
      method: 'POST',
      url: '/system/storage/validate',
      data: { path },
    }),
  set: (path: string, migrate: boolean) =>
    request<{ info: StorageInfo; migration?: StorageMigrationState }>({
      method: 'PUT',
      url: '/system/storage',
      data: { path, migrate },
    }),
  migration: () =>
    request<StorageMigrationState>({ method: 'GET', url: '/system/storage/migration' }),
};

// ─────────────── 待办任务 ───────────────

export interface TodoItemRecord {
  id: string;
  taskId: string;
  title: string;
  description: string;
  status: 'pending' | 'done';
  scheduledDate: string;
  completedAt: string | null;
  /** 当日目标次数（每日检查清单可 > 1） */
  targetCount: number;
  /** 当日已完成次数 */
  completedCount: number;
  recurrence: TodoRecurrence;
}

/** 待办循环方式：单次 / 每日 / 每周 / 每月 */
export type TodoRecurrence = 'once' | 'daily' | 'weekly' | 'monthly';

export interface TodoLogItem {
  id: string;
  taskId: string;
  itemId: string | null;
  action: 'created' | 'stopped' | 'deleted' | 'completed' | 'reopened' | string;
  detail: string;
  operatorName: string;
  createdAt: string;
}

export interface TodoDayResult {
  date: string;
  counts: { total: number; pending: number; done: number };
  items: TodoItemRecord[];
}

export interface TodoTaskSummary {
  id: string;
  title: string;
  description: string;
  recurrence: TodoRecurrence;
  dailyRepeat: number;
  startDate: string;
  endDate: string | null;
  status: 'active' | 'stopped';
  assigneeCount: number;
  todayDone: number;
  todayTotal: number;
  doneTotal: number;
  itemTotal: number;
  createdAt: string;
}

export interface CreateTodoPayload {
  title: string;
  description?: string;
  assigneeIds: string[];
  recurrence: TodoRecurrence;
  /** 当日循环次数，仅 recurrence=daily 生效 */
  dailyRepeat?: number;
  startDate?: string;
  endDate?: string | null;
}

export const todoApi = {
  my: (date?: string) =>
    request<TodoDayResult>({ method: 'GET', url: '/todos/my', params: date ? { date } : undefined }),
  toggle: (id: string, done: boolean) =>
    request<{
      id: string;
      status: string;
      completedAt: string | null;
      completedCount: number;
      targetCount: number;
    }>({
      method: 'PATCH',
      url: `/todos/items/${id}`,
      data: { done },
    }),
  tasks: () => request<TodoTaskSummary[]>({ method: 'GET', url: '/todos/tasks' }),
  create: (data: CreateTodoPayload) =>
    request<TodoTaskSummary>({ method: 'POST', url: '/todos/tasks', data }),
  /** 批量下发：一行一条，后端合并通知 */
  createBatch: (items: CreateTodoPayload[]) =>
    request<{ created: number; assigneeCount: number; tasks: Array<{ id: string; title: string }> }>({
      method: 'POST',
      url: '/todos/tasks/batch',
      data: { items },
    }),
  stop: (id: string) =>
    request<{ success: boolean }>({ method: 'POST', url: `/todos/tasks/${id}/stop` }),
  remove: (id: string) =>
    request<{ success: boolean; removed: number }>({ method: 'DELETE', url: `/todos/tasks/${id}` }),
  logs: (taskId?: string, params?: { page?: number; pageSize?: number }) =>
    request<{ items: TodoLogItem[]; total: number }>({
      method: 'GET',
      url: '/todos/logs',
      params: { ...(taskId ? { taskId } : {}), ...(params ?? {}) },
    }),
};

// ────────────────────── 流程编排 ──────────────────────

export interface GuideFlowStep {
  id?: string;
  sortOrder?: number;
  title: string;
  content?: string;
  route?: string;
  target?: string;
  externalUrl?: string;
  advanceOn?: 'next' | 'click';
  placement?: string;
}

export interface GuideFlowItem {
  id: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  icon: string;
  status: 'draft' | 'published' | 'archived';
  version: number;
  targetAll: boolean;
  targetRoles: string[];
  targetTeams: string[];
  steps: GuideFlowStep[];
  updatedAt: string;
  stats?: {
    total: number;
    completed: number;
    active: number;
    abandoned: number;
    completionRate: number;
  };
  progress?: {
    runId: string;
    status: 'active' | 'completed' | 'abandoned';
    currentIndex: number;
    totalSteps: number;
  } | null;
}

export interface GuideFlowStats {
  total: number;
  completed: number;
  active: number;
  abandoned: number;
  completionRate: number;
  avgSeconds: number;
  steps: Array<{ index: number; title: string; reached: number; dropped: number }>;
  dropOff: Array<{ index: number; stepTitle: string; count: number }>;
}

export const guideApi = {
  /** 我能用的流程（按全员/角色/团队下发） */
  available: () => request<GuideFlowItem[]>({ method: 'GET', url: '/guide/available' }),

  options: () =>
    request<{
      roles: Array<{ value: string; label: string }>;
      teams: Array<{ value: string; label: string }>;
      categories: Array<{ value: string; label: string }>;
      tags: Array<{ value: string; label: string }>;
    }>({
      method: 'GET',
      url: '/guide/options',
    }),

  /** 下载 Excel 导入模板 */
  template: () =>
    request<Blob>({ method: 'GET', url: '/guide/template', responseType: 'blob' }),

  /** 导入流程：一行一个步骤，同名合并为一条 */
  importFlows: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<{
      created: number;
      flows: Array<{ id: string; name: string; steps: number }>;
      errors: Array<{ row: number; message: string }>;
      hint: string;
    }>({
      method: 'POST',
      url: '/guide/import',
      data: formData,
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },

  list: (params?: { status?: string; search?: string }) =>
    request<GuideFlowItem[]>({ method: 'GET', url: '/guide/flows', params }),

  detail: (id: string) => request<GuideFlowItem>({ method: 'GET', url: `/guide/flows/${id}` }),

  create: (data: Partial<GuideFlowItem>) =>
    request<GuideFlowItem>({ method: 'POST', url: '/guide/flows', data }),

  update: (id: string, data: Partial<GuideFlowItem>) =>
    request<GuideFlowItem>({ method: 'PUT', url: `/guide/flows/${id}`, data }),

  remove: (id: string) => request({ method: 'DELETE', url: `/guide/flows/${id}` }),

  publish: (id: string, published: boolean) =>
    request<{ success: boolean; status: string }>({
      method: 'POST',
      url: `/guide/flows/${id}/publish`,
      data: { published },
    }),

  /** 批量发布 / 下架 */
  batchPublish: (ids: string[], published: boolean) =>
    request<{ total: number; updated: number; skipped: number; status: string }>({
      method: 'POST',
      url: '/guide/flows/batch/publish',
      data: { ids, published },
    }),

  /** 批量删除（软删） */
  batchRemove: (ids: string[]) =>
    request<{ total: number; updated: number; skipped: number }>({
      method: 'POST',
      url: '/guide/flows/batch/delete',
      data: { ids },
    }),

  stats: (id: string) => request<GuideFlowStats>({ method: 'GET', url: `/guide/flows/${id}/stats` }),

  start: (flowId: string) =>
    request<{ id: string; totalSteps: number; currentIndex: number }>({
      method: 'POST',
      url: `/guide/flows/${flowId}/start`,
      data: {},
    }),

  advance: (runId: string, index: number) =>
    request({ method: 'POST', url: `/guide/runs/${runId}/advance`, data: { index } }),

  finish: (runId: string, status: 'completed' | 'abandoned') =>
    request({ method: 'POST', url: `/guide/runs/${runId}/finish`, data: { status } }),
};
