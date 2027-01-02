import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId } from '../../common/tenant';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { formatPersonName, fromJsonString, toJsonString } from '../../common/utils';
import { ApprovalEffectsService } from './approval-effects.service';

export type ApprovalFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'amount'
  | 'date'
  | 'datetime'
  | 'select'
  | 'multiselect'
  | 'radio'
  | 'checkbox'
  | 'switch'
  | 'user'
  | 'userMulti'
  | 'divider'
  | 'description';

export interface ApprovalFieldOption {
  label: string;
  value: string;
}

export interface ApprovalField {
  id: string;
  label: string;
  type: ApprovalFieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  defaultValue?: unknown;
  options?: ApprovalFieldOption[];
}

export interface ApprovalLevel {
  level: number;
  name?: string;
  approverType: 'user' | 'team' | 'role';
  approverIds: string[];
  /** any=或签（任一人通过即可）/ all=会签（全部审批人通过） */
  mode?: 'any' | 'all';
  /** 是否允许当前节点退回上一级，默认允许 */
  allowRollback?: boolean;
}

export interface ApprovalFlowSettings {
  allowWithdraw?: boolean;
  allowTransfer?: boolean;
  allowAddSign?: boolean;
  allowUrge?: boolean;
  allowRollback?: boolean;
}

export interface ApprovalFlow {
  id: string;
  name: string;
  description?: string;
  category?: string;
  levels: ApprovalLevel[];
  formFields: ApprovalField[];
  settings: ApprovalFlowSettings;
  createdAt: string;
  updatedAt: string;
}

export type ApprovalAction =
  | 'submit'
  | 'approve'
  | 'reject'
  | 'rollback'
  | 'cancel'
  | 'transfer'
  | 'add_sign'
  | 'comment'
  | 'urge'
  | 'draft';

export interface ApprovalStep {
  level: number;
  action: ApprovalAction;
  userId: string;
  userName: string;
  comment?: string;
  at: string;
  targetUserId?: string;
  targetUserName?: string;
}

export interface ApprovalInstanceData {
  flowId: string;
  flowName: string;
  serialNo?: string;
  title: string;
  content?: string;
  priority: 'normal' | 'urgent';
  entityId?: string;
  entityName?: string;
  currentLevel: number;
  totalLevels: number;
  status: 'draft' | 'pending' | 'approved' | 'rejected' | 'rolled_back' | 'cancelled';
  levels: ApprovalLevel[];
  formSchema?: ApprovalField[];
  formData?: Record<string, unknown>;
  ccUserIds?: string[];
  steps: ApprovalStep[];
  /** 待审实例：当前环节的 实际处理人 名单与环节名（供列表/详情直接展示） */
  currentLevelName?: string;
  currentHandlers?: Array<{ userId: string; userName: string }>;
  submittedById: string;
  submittedByName: string;
  submittedAt: string;
  finishedAt?: string;
  /** 业务来源，审批结束后回写业务实体 */
  bizType?: string;
  bizId?: string;
}

export interface ApprovalInstance extends ApprovalInstanceData {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

const FIELD_TYPES: ApprovalFieldType[] = [
  'text', 'textarea', 'number', 'amount', 'date', 'datetime',
  'select', 'multiselect', 'radio', 'checkbox', 'switch',
  'user', 'userMulti', 'divider', 'description',
];
const DEFAULT_FLOW_SETTINGS: Required<ApprovalFlowSettings> = {
  allowWithdraw: true,
  allowTransfer: true,
  allowAddSign: true,
  allowUrge: true,
  allowRollback: true,
};

function displayName(user: { id?: string; username?: string; firstName?: string | null; lastName?: string | null }): string {
  return formatPersonName(user as AuthenticatedUser, user.username || '未知用户');
}

function isTruthyRoleAdmin(user: AuthenticatedUser): boolean {
  return Boolean((user as any)?.roles?.includes?.('admin') || (user as any)?.role === 'admin');
}

function normalizeOptions(raw: unknown): ApprovalFieldOption[] {
  if (!Array.isArray(raw)) return [];
  const result: ApprovalFieldOption[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      result.push({ label: item.trim(), value: item.trim() });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const label = String(obj.label ?? obj.value ?? '').trim();
      const value = String(obj.value ?? obj.label ?? '').trim();
      if (label && value) result.push({ label, value });
    }
  }
  return result;
}

export function normalizeFormFields(raw: unknown): ApprovalField[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > 40) throw new BadRequestException('自定义字段最多 40 个');
  const ids = new Set<string>();
  const fields: ApprovalField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = String(r.id ?? '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(id)) {
      throw new BadRequestException('字段标识需以字母/下划线开头，仅支持字母数字下划线（最多 32 位）');
    }
    if (ids.has(id)) throw new BadRequestException(`字段标识重复：${id}`);
    ids.add(id);
    const type = String(r.type ?? 'text') as ApprovalFieldType;
    if (!FIELD_TYPES.includes(type)) throw new BadRequestException(`字段「${id}」类型不支持`);
    const label = String(r.label ?? '').trim() || id;
    if (label.length > 40) throw new BadRequestException(`字段「${label}」名称最多 40 个字符`);
    const field: ApprovalField = { id, label, type };
    if (r.required === true && !['divider', 'description'].includes(type)) field.required = true;
    if (typeof r.placeholder === 'string' && r.placeholder.trim()) field.placeholder = r.placeholder.trim().slice(0, 100);
    if (typeof r.help === 'string' && r.help.trim()) field.help = r.help.trim().slice(0, 160);
    if (r.defaultValue !== undefined) field.defaultValue = r.defaultValue;
    if (['select', 'multiselect', 'radio'].includes(type)) {
      const options = normalizeOptions(r.options);
      if (options.length === 0) throw new BadRequestException(`字段「${label}」至少需要 1 个选项`);
      field.options = options.slice(0, 50);
    }
    fields.push(field);
  }
  return fields;
}

/** 提交时按流程表单定义校验并清洗自定义字段数据 */
export function normalizeFormData(
  fields: ApprovalField[],
  raw: unknown,
): Record<string, unknown> {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.type === 'divider' || field.type === 'description') continue;
    let value = input[field.id];
    if (value === undefined && field.defaultValue !== undefined) value = field.defaultValue;
    const empty =
      value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0);
    if (empty) {
      if (field.required) throw new BadRequestException(`请填写「${field.label}」`);
      continue;
    }
    switch (field.type) {
      case 'text': {
        const text = String(value).trim();
        if (text.length > 500) throw new BadRequestException(`「${field.label}」最多 500 字`);
        result[field.id] = text;
        break;
      }
      case 'textarea': {
        const text = String(value).trim();
        if (text.length > 5000) throw new BadRequestException(`「${field.label}」最多 5000 字`);
        result[field.id] = text;
        break;
      }
      case 'number':
      case 'amount': {
        const num = Number(value);
        if (!Number.isFinite(num)) throw new BadRequestException(`「${field.label}」必须为数字`);
        result[field.id] = num;
        break;
      }
      case 'date': {
        const text = String(value).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new BadRequestException(`「${field.label}」日期格式应为 YYYY-MM-DD`);
        result[field.id] = text;
        break;
      }
      case 'datetime': {
        const text = String(value).trim();
        if (Number.isNaN(Date.parse(text))) throw new BadRequestException(`「${field.label}」日期时间格式不正确`);
        result[field.id] = text;
        break;
      }
      case 'select':
      case 'radio': {
        const text = String(value);
        const values = (field.options ?? []).map((o) => o.value);
        if (!values.includes(text)) throw new BadRequestException(`「${field.label}」选项不合法`);
        result[field.id] = text;
        break;
      }
      case 'multiselect': {
        const list = Array.isArray(value) ? value.map((v) => String(v)) : [];
        const allowed = new Set((field.options ?? []).map((o) => o.value));
        if (list.some((item) => !allowed.has(item))) throw new BadRequestException(`「${field.label}」包含非法选项`);
        result[field.id] = Array.from(new Set(list));
        break;
      }
      case 'checkbox':
      case 'switch': {
        result[field.id] = Boolean(value);
        break;
      }
      case 'user': {
        result[field.id] = String(value).trim().slice(0, 64);
        break;
      }
      case 'userMulti': {
        const list = Array.isArray(value) ? value.map((v) => String(v).trim()).filter(Boolean).slice(0, 30) : [];
        result[field.id] = list;
        break;
      }
      default:
        result[field.id] = value;
    }
  }
  return result;
}

function normalizeFlowSettings(raw: unknown): ApprovalFlowSettings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const settings: ApprovalFlowSettings = {};
  for (const key of Object.keys(DEFAULT_FLOW_SETTINGS) as Array<keyof ApprovalFlowSettings>) {
    settings[key] = typeof input[key] === 'boolean' ? Boolean(input[key]) : DEFAULT_FLOW_SETTINGS[key];
  }
  return settings;
}

function normalizeLevels(raw: unknown): ApprovalLevel[] {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) throw new BadRequestException('审批流程至少需要 1 个级别');
  if (list.length > 10) throw new BadRequestException('审批流程最多 10 个级别');
  const sorted = list
    .map((item, idx) => {
      const lv = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const approverType = ['user', 'team', 'role'].includes(String(lv.approverType))
        ? (String(lv.approverType) as ApprovalLevel['approverType'])
        : 'user';
      const ids = Array.isArray(lv.approverIds)
        ? Array.from(new Set(lv.approverIds.map((v) => String(v).trim()).filter(Boolean)))
        : [];
      if (!ids.length) throw new BadRequestException(`第 ${idx + 1} 级必须配置至少 1 个审批人`);
      const name = typeof lv.name === 'string' && lv.name.trim() ? lv.name.trim().slice(0, 30) : undefined;
      return {
        level: idx + 1,
        ...(name ? { name } : {}),
        approverType,
        approverIds: ids,
        mode: lv.mode === 'all' ? ('all' as const) : ('any' as const),
        allowRollback: lv.allowRollback !== false,
      } as ApprovalLevel;
    })
    .sort((a, b) => a.level - b.level);
  return sorted;
}

function generateSerialNo(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `OA-${ymd}-${randomBytes(2).toString('hex').toUpperCase()}`;
}

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);
  private migrated = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly effects: ApprovalEffectsService,
  ) {}

  /** 一次性数据迁移：旧 Setting/Record 审批数据 → ApprovalFlow/ApprovalInstance */
  private async migrateFromLegacy(): Promise<void> {
    if (this.migrated) return;
    this.migrated = true;
    const flowSetting = await this.prisma.setting.findFirst({ where: { key: 'approval.flow' } });
    if (flowSetting) {
      const oldFlows = fromJsonString<ApprovalFlow[]>(flowSetting.value, []);
      for (const flow of oldFlows) {
        const exists = await this.prisma.approvalFlow.findFirst({ where: { code: flow.id } });
        if (!exists) {
          await this.prisma.approvalFlow.create({
            data: {
              name: flow.name,
              code: flow.id,
              description: flow.description || null,
              config: toJsonString(flow.levels),
              isActive: true,
              createdAt: flow.createdAt ? new Date(flow.createdAt) : new Date(),
              updatedAt: flow.updatedAt ? new Date(flow.updatedAt) : new Date(),
            },
          });
        }
      }
      await this.prisma.setting.deleteMany({ where: { key: 'approval.flow' } }).catch(() => {});
    }
    const oldEntity = await this.prisma.entityDef.findFirst({ where: { name: 'Approval' } });
    if (oldEntity) {
      const oldRecords = await this.prisma.record.findMany({
        where: { entityId: oldEntity.id, deletedAt: null },
      });
      for (const record of oldRecords) {
        const data = fromJsonString<ApprovalInstanceData>(record.data, {} as ApprovalInstanceData);
        const levels = data.levels || [];
        const steps = data.steps || [];
        const exists = await this.prisma.approvalInstance.findUnique({ where: { id: record.id } });
        if (!exists) {
          await this.prisma.approvalInstance.create({
            data: {
              id: record.id,
              flowId: data.flowId || '',
              title: data.title || record.name,
              status: data.status || 'pending',
              currentLevel: data.currentLevel || 1,
              totalLevels: levels.length || 1,
              levels: toJsonString(levels),
              applicantId: data.submittedById || record.createdById || '',
              applicantName: data.submittedByName || null,
              submittedAt: data.submittedAt ? new Date(data.submittedAt) : record.createdAt,
              currentComment: toJsonString(steps),
              createdAt: record.createdAt,
              updatedAt: record.updatedAt,
            },
          });
        }
      }
      await this.prisma.record
        .updateMany({ where: { entityId: oldEntity.id }, data: { deletedAt: new Date() } })
        .catch(() => {});
      await this.prisma.entityDef.delete({ where: { id: oldEntity.id } }).catch(() => {});
    }
  }

  // ---------- 流程定义 ----------

  private flowTransform(row: any): ApprovalFlow {
    return {
      id: row.code,
      name: row.name,
      description: row.description || undefined,
      category: row.category || undefined,
      levels: normalizeLevelsSafe(fromJsonString<ApprovalLevel[]>(row.config, [])),
      formFields: fromJsonString<ApprovalField[]>(row.formFields || '[]', []),
      settings: normalizeFlowSettings(fromJsonString<Record<string, unknown>>(row.settings || '{}', {})),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getFlows(): Promise<ApprovalFlow[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalFlow.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.flowTransform(r));
  }

  async createFlow(data: Partial<ApprovalFlow> & { name: string; levels: ApprovalLevel[] }): Promise<ApprovalFlow> {
    await this.migrateFromLegacy();
    if (!String(data.name ?? '').trim()) throw new BadRequestException('流程名称不能为空');
    const levels = normalizeLevels(data.levels ?? []);
    const formFields = normalizeFormFields(data.formFields ?? []);
    const settings = normalizeFlowSettings(data.settings ?? {});
    const code = data.id || `flow_${Date.now()}`;
    const description = String(data.description ?? '').trim().slice(0, 500) || null;
    const category = String(data.category ?? '').trim().slice(0, 30) || null;
    await this.prisma.approvalFlow.upsert({
      where: { tenantId_code: { tenantId: currentTenantId(), code } },
      create: {
        name: String(data.name).trim(),
        code,
        description,
        category,
        config: toJsonString(levels),
        formFields: toJsonString(formFields),
        settings: toJsonString(settings),
        isActive: true,
      },
      update: {
        name: String(data.name).trim(),
        description,
        category,
        config: toJsonString(levels),
        formFields: toJsonString(formFields),
        settings: toJsonString(settings),
        isActive: true,
        deletedAt: null,
      },
    });
    const flow = await this.prisma.approvalFlow.findFirst({ where: { code } });
    return this.flowTransform(flow!);
  }

  async deleteFlow(id: string): Promise<{ success: true }> {
    await this.migrateFromLegacy();
    const flow = await this.prisma.approvalFlow.findFirst({ where: { code: id } });
    if (!flow || flow.deletedAt) throw new NotFoundException(`审批流程 '${id}' 不存在`);
    await this.prisma.approvalFlow.updateMany({
      where: { code: id },
      data: { deletedAt: new Date(), isActive: false },
    });
    return { success: true };
  }

  // ---------- 审批实例 ----------

  private instanceTransform(row: any, flowName?: string): ApprovalInstance {
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    const data: ApprovalInstanceData = {
      flowId: row.flowId,
      flowName: flowName || '',
      serialNo: row.serialNo || undefined,
      title: row.title,
      content: row.content || undefined,
      priority: row.priority === 'urgent' ? 'urgent' : 'normal',
      currentLevel: row.currentLevel,
      totalLevels: row.totalLevels,
      status: row.status as ApprovalInstanceData['status'],
      levels,
      formSchema: row.formSchema ? fromJsonString<ApprovalField[]>(row.formSchema, []) : undefined,
      formData: row.formData ? fromJsonString<Record<string, unknown>>(row.formData, {}) : undefined,
      ccUserIds: row.ccUserIds ? fromJsonString<string[]>(row.ccUserIds, []) : undefined,
      steps,
      submittedById: row.applicantId,
      submittedByName: row.applicantName || undefined,
      submittedAt: row.submittedAt.toISOString(),
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : undefined,
      bizType: row.bizType || undefined,
      bizId: row.bizId || undefined,
    };
    return { id: row.id, ...data, createdAt: row.createdAt, updatedAt: row.updatedAt };
  }

  /** 原地补齐审批流名称（复用传入数组，避免无意义的引用返回） */
  private async hydrateFlowNamesInPlace(instances: ApprovalInstance[]): Promise<void> {
    if (!instances.length) return;
    const codes = Array.from(new Set(instances.map((item) => item.flowId).filter(Boolean)));
    const flows = await this.prisma.approvalFlow.findMany({
      where: { code: { in: codes } },
      select: { code: true, name: true },
    });
    const map = new Map(flows.map((f) => [f.code, f.name]));
    for (const inst of instances) {
      inst.flowName = map.get(inst.flowId) || inst.flowName || '';
    }
  }

  private async getInstanceRow(id: string) {
    const row = await this.prisma.approvalInstance.findFirst({ where: { id, deletedAt: null } });
    if (!row) throw new NotFoundException('审批实例不存在');
    return row;
  }

  /** 展开某节点的全部审批人 userId（用户 / 团队 / 角色） */
  private async resolveApproverUserIds(level: ApprovalLevel): Promise<string[]> {
    const ids = Array.isArray(level?.approverIds) ? level.approverIds : [];
    if (!ids.length) return [];
    if (level.approverType === 'user') return Array.from(new Set(ids));
    if (level.approverType === 'team') {
      const members = await this.prisma.teamMember.findMany({
        where: { teamId: { in: ids } },
        select: { userId: true },
      });
      return Array.from(new Set(members.map((m) => m.userId)));
    }
    if (level.approverType === 'role') {
      const users = await this.prisma.user.findMany({
        where: {
          deletedAt: null,
          status: 'active',
          OR: [
            { roles: { some: { roleId: { in: ids } } } },
            { roles: { some: { role: { name: { in: ids } } } } },
          ],
        },
        select: { id: true },
      });
      return Array.from(new Set(users.map((u) => u.id)));
    }
    return [];
  }

  private async isApprover(user: AuthenticatedUser, level: ApprovalLevel): Promise<boolean> {
    if (!level?.approverIds?.length) return false;
    const ids = await this.resolveApproverUserIds(level);
    return ids.includes(user.id);
  }

  private async notifyUsers(
    userIds: string[],
    title: string,
    message: string,
    data: Record<string, unknown>,
    level: 'normal' | 'important' | 'urgent' = 'normal',
  ): Promise<void> {
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    if (!unique.length) return;
    try {
      await this.prisma.notification.createMany({
        data: unique.map((userId) => ({
          userId,
          type: 'approval',
          title,
          message,
          data: toJsonString(data),
          level,
        })),
      });
    } catch (error) {
      this.logger.warn(`审批通知发送失败: ${error instanceof Error ? error.message : error}`);
    }
  }

  private async notifyLevelApprovers(instance: { id: string; title: string; serialNo?: string | null; applicantName?: string | null; priority?: string; levels: ApprovalLevel[]; currentLevel: number }) {
    const level = instance.levels.find((l) => l.level === instance.currentLevel);
    if (!level) return;
    const userIds = await this.resolveApproverUserIds(level);
    await this.notifyUsers(
      userIds,
      instance.priority === 'urgent' ? '【加急审批】待您处理' : '待您审批',
      `${instance.applicantName || '同事'} 提交了「${instance.title}」${instance.serialNo ? `（${instance.serialNo}）` : ''}`,
      { approvalId: instance.id, approvalTitle: instance.title, route: '/approval' },
      instance.priority === 'urgent' ? 'urgent' : 'normal',
    );
  }

  async submitApproval(
    dto: {
      flowId: string;
      title: string;
      content?: string;
      entityId?: string;
      entityName?: string;
      bizType?: string;
      bizId?: string;
      priority?: 'normal' | 'urgent';
      formData?: Record<string, unknown>;
      ccUserIds?: string[];
      draft?: boolean;
    },
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    if (!dto?.flowId) throw new BadRequestException('flowId 不能为空');
    if (!dto?.title?.trim()) throw new BadRequestException('审批标题不能为空');
    if (dto.title.trim().length > 100) throw new BadRequestException('审批标题最多 100 字');
    const flow = await this.prisma.approvalFlow.findFirst({ where: { code: dto.flowId, deletedAt: null } });
    if (!flow) throw new NotFoundException(`审批流程 '${dto.flowId}' 不存在`);
    const levels = normalizeLevels(fromJsonString<ApprovalLevel[]>(flow.config, []));
    if (!levels.length) throw new BadRequestException('审批流程未配置级别');
    const formFields = fromJsonString<ApprovalField[]>(flow.formFields || '[]', []);
    const isDraft = dto.draft === true;
    const formData = isDraft ? (dto.formData ?? {}) : normalizeFormData(formFields, dto.formData);
    const ccUserIds = Array.isArray(dto.ccUserIds)
      ? Array.from(new Set(dto.ccUserIds.map(String).filter(Boolean))).slice(0, 50)
      : [];
    const priority = dto.priority === 'urgent' ? 'urgent' : 'normal';
    const now = new Date();
    const steps: ApprovalStep[] = isDraft
      ? []
      : [{ level: levels[0].level, action: 'submit', userId: user.id, userName: displayName(user), at: now.toISOString() }];
    const row = await this.prisma.approvalInstance.create({
      data: {
        flowId: flow.code,
        serialNo: generateSerialNo(),
        title: dto.title.trim(),
        content: dto.content?.trim() || null,
        priority,
        formSchema: toJsonString(formFields),
        formData: toJsonString(formData),
        ccUserIds: ccUserIds.length ? toJsonString(ccUserIds) : null,
        status: isDraft ? 'draft' : 'pending',
        currentLevel: levels[0].level,
        totalLevels: levels.length,
        levels: toJsonString(levels),
        applicantId: user.id,
        applicantName: displayName(user),
        bizType: dto.bizType || null,
        bizId: dto.bizId || null,
        submittedAt: now,
        currentComment: toJsonString(steps),
      },
    });
    const instance = this.instanceTransform(row, flow.name);
    if (!isDraft) {
      await this.notifyLevelApprovers({ ...row, levels });
      if (ccUserIds.length) {
        await this.notifyUsers(ccUserIds, '审批抄送通知', `${displayName(user)} 提交了「${row.title}」（抄送给您）`, { approvalId: row.id, route: '/approval' });
      }
    }
    return instance;
  }

  async submitDraft(id: string, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'draft') throw new BadRequestException('仅草稿可以提交');
    if (row.applicantId !== user.id && !isTruthyRoleAdmin(user)) {
      throw new ForbiddenException('只有申请人可以提交该草稿');
    }
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const fields = fromJsonString<ApprovalField[]>(row.formSchema || '[]', []);
    const formData = normalizeFormData(fields, fromJsonString<Record<string, unknown>>(row.formData || '{}', {}));
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: levels[0]?.level ?? 1, action: 'submit', userId: user.id, userName: displayName(user), at: new Date().toISOString() });
    const updated = await this.prisma.approvalInstance.update({
      where: { id },
      data: { status: 'pending', currentLevel: levels[0]?.level ?? 1, formData: toJsonString(formData), currentComment: toJsonString(steps) },
    });
    await this.notifyLevelApprovers({ ...updated, levels });
    return this.instanceTransform(updated);
  }

  private async saveInstance(
    id: string,
    data: { status: string; currentLevel: number; steps: ApprovalStep[]; finishedAt?: Date; levels?: ApprovalLevel[] },
  ): Promise<ApprovalInstance> {
    const row = await this.prisma.approvalInstance.update({
      where: { id },
      data: {
        status: data.status,
        currentLevel: data.currentLevel,
        currentComment: toJsonString(data.steps),
        finishedAt: data.finishedAt || null,
        ...(data.levels ? { levels: toJsonString(data.levels) } : {}),
      },
    });
    return this.instanceTransform(row);
  }

  /** 当前节点是否已完成（会签需全部审批人通过；或签任一人通过） */
  private isCurrentLevelSatisfied(level: ApprovalLevel, required: string[], steps: ApprovalStep[]): boolean {
    if ((level.mode ?? 'any') !== 'all') return true;
    // 只统计本轮（最近一次流转/退回/转交之后）的通过记录
    let resetIdx = -1;
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const action = steps[i].action;
      if (action === 'rollback' || action === 'submit' || action === 'transfer') {
        resetIdx = i;
        break;
      }
    }
    const approved = new Set(
      steps
        .slice(resetIdx + 1)
        .filter((s) => s.action === 'approve' && s.level === level.level)
        .map((s) => s.userId),
    );
    return required.every((uid) => approved.has(uid));
  }

  async approve(id: string, comment: string | undefined, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束');
    const levels = normalizeLevelsSafe(fromJsonString<ApprovalLevel[]>(row.levels, []));
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) throw new BadRequestException('当前审批级别配置异常');
    if (!(await this.isApprover(user, currentLevel))) throw new ForbiddenException('您不是当前级别的审批人');
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    if ((currentLevel.mode ?? 'any') === 'all') {
      const already = steps.some((s) => s.action === 'approve' && s.level === currentLevel.level && s.userId === user.id && s.at > (steps.filter((x) => x.action === 'rollback' || x.action === 'submit' || x.action === 'transfer').slice(-1)[0]?.at || ''));
      if (already) throw new BadRequestException('您已审批过该节点，等待其他审批人处理');
    }
    steps.push({ level: row.currentLevel, action: 'approve', userId: user.id, userName: displayName(user), comment, at: new Date().toISOString() });
    const required = await this.resolveApproverUserIds(currentLevel);
    const satisfied = this.isCurrentLevelSatisfied(currentLevel, required, steps);
    if (!satisfied) {
      return this.saveInstance(id, { status: 'pending', currentLevel: row.currentLevel, steps });
    }
    const nextLevels = levels.filter((l) => l.level > row.currentLevel).sort((a, b) => a.level - b.level);
    const isFinished = nextLevels.length === 0;
    const result = await this.saveInstance(id, {
      status: isFinished ? 'approved' : 'pending',
      currentLevel: isFinished ? row.currentLevel : nextLevels[0].level,
      steps,
      finishedAt: isFinished ? new Date() : undefined,
    });
    if (isFinished) {
      await this.effects.sync(row.bizType, row.bizId, 'approved', { id: user.id, name: displayName(user) });
      await this.notifyUsers([row.applicantId], '审批已通过', `您提交的「${row.title}」已全部审批通过`, { approvalId: row.id, route: '/approval' });
    } else {
      await this.notifyLevelApprovers({ ...row, levels, currentLevel: nextLevels[0].level });
    }
    return result;
  }

  async reject(id: string, comment: string | undefined, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束');
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) throw new BadRequestException('当前审批级别配置异常');
    if (!(await this.isApprover(user, currentLevel))) throw new ForbiddenException('您不是当前级别的审批人');
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: row.currentLevel, action: 'reject', userId: user.id, userName: displayName(user), comment, at: new Date().toISOString() });
    const result = await this.saveInstance(id, { status: 'rejected', currentLevel: row.currentLevel, steps, finishedAt: new Date() });
    await this.effects.sync(row.bizType, row.bizId, 'rejected', { id: user.id, name: displayName(user) });
    await this.notifyUsers([row.applicantId], '审批被拒绝', `您提交的「${row.title}」被 ${displayName(user)} 拒绝${comment ? `：${comment}` : ''}`, { approvalId: row.id, route: '/approval' });
    return result;
  }

  async decideAsAdmin(id: string, status: 'approved' | 'rejected', comment: string | undefined, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending' && row.status !== 'draft') throw new BadRequestException('该审批已结束');
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: row.currentLevel, action: status === 'approved' ? 'approve' : 'reject', userId: user.id, userName: displayName(user), comment: comment || '人事管理直接处理', at: new Date().toISOString() });
    const result = await this.saveInstance(id, { status, currentLevel: row.currentLevel, steps, finishedAt: new Date() });
    await this.effects.sync(row.bizType, row.bizId, status, { id: user.id, name: displayName(user) });
    await this.notifyUsers([row.applicantId], status === 'approved' ? '审批已通过' : '审批被拒绝', `您提交的「${row.title}」已由管理员直接处理`, { approvalId: row.id, route: '/approval' });
    return result;
  }

  async rollback(id: string, comment: string | undefined, user: AuthenticatedUser, targetLevel?: number): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束');
    const levels = normalizeLevelsSafe(fromJsonString<ApprovalLevel[]>(row.levels, []));
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) throw new BadRequestException('当前审批级别配置异常');
    if (!(await this.isApprover(user, currentLevel))) throw new ForbiddenException('您不是当前级别的审批人');
    if (currentLevel.allowRollback === false) throw new BadRequestException('当前节点不允许退回');
    const prevLevels = levels.filter((l) => l.level < row.currentLevel).sort((a, b) => b.level - a.level);
    if (prevLevels.length === 0) throw new BadRequestException('已是第一级，无法退回');
    const target = targetLevel && prevLevels.some((l) => l.level === targetLevel)
      ? prevLevels.find((l) => l.level === targetLevel)!
      : prevLevels[0];
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: row.currentLevel, action: 'rollback', userId: user.id, userName: displayName(user), comment, at: new Date().toISOString() });
    const result = await this.saveInstance(id, { status: 'pending', currentLevel: target.level, steps });
    await this.notifyLevelApprovers({ ...row, levels, currentLevel: target.level });
    return result;
  }

  /** 转交当前审批节点给其他人 */
  async transfer(id: string, toUserId: string, comment: string | undefined, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束');
    const levels = normalizeLevelsSafe(fromJsonString<ApprovalLevel[]>(row.levels, []));
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) throw new BadRequestException('当前审批级别配置异常');
    if (!(await this.isApprover(user, currentLevel))) throw new ForbiddenException('您不是当前级别的审批人');
    if (!toUserId || toUserId === user.id) throw new BadRequestException('请选择其他成员进行转交');
    const target = await this.prisma.user.findFirst({ where: { id: toUserId, deletedAt: null, status: 'active' }, select: { id: true, username: true, firstName: true, lastName: true } });
    if (!target) throw new BadRequestException('转交对象不存在或已停用');
    const nextLevels = levels.map((lv) => lv.level === currentLevel.level ? { ...lv, approverType: 'user' as const, approverIds: [target.id], mode: 'any' as const } : lv);
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: row.currentLevel, action: 'transfer', userId: user.id, userName: displayName(user), comment, at: new Date().toISOString(), targetUserId: target.id, targetUserName: displayName(target) });
    const updated = await this.prisma.approvalInstance.update({
      where: { id },
      data: { levels: toJsonString(nextLevels), currentComment: toJsonString(steps) },
    });
    await this.notifyUsers([target.id], '审批转交给您', `${displayName(user)} 将「${row.title}」转交给您审批`, { approvalId: row.id, route: '/approval' });
    return this.instanceTransform(updated);
  }

  /** 加签：before=加入当前节点（共同审批）；after=加入下一节点（无下一节点时追加新节点） */
  async addSign(id: string, userIds: string[], position: 'before' | 'after', comment: string | undefined, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束');
    const levels = normalizeLevelsSafe(fromJsonString<ApprovalLevel[]>(row.levels, []));
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) throw new BadRequestException('当前审批级别配置异常');
    if (!(await this.isApprover(user, currentLevel)) && !isTruthyRoleAdmin(user)) throw new ForbiddenException('只有当前审批人可以加签');
    const ids = Array.from(new Set((userIds ?? []).map(String).filter((v) => v && v !== user.id)));
    if (!ids.length) throw new BadRequestException('请选择加签人');
    const targets = await this.prisma.user.findMany({
      where: { id: { in: ids }, deletedAt: null, status: 'active' },
      select: { id: true, username: true, firstName: true, lastName: true },
    });
    if (!targets.length) throw new BadRequestException('加签人不存在或已停用');
    const names = targets.map((t) => displayName(t)).join('、');
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    let nextLevels: ApprovalLevel[];
    if (position === 'after') {
      const next = levels.filter((l) => l.level > row.currentLevel).sort((a, b) => a.level - b.level)[0];
      if (next) {
        next.approverIds = Array.from(new Set([...next.approverIds, ...targets.map((t) => t.id)]));
        next.mode = next.mode ?? 'any';
      } else {
        const newLevel = levels.reduce((max, l) => Math.max(max, l.level), 0) + 1;
        levels.push({ level: newLevel, name: '加签节点', approverType: 'user', approverIds: targets.map((t) => t.id), mode: 'any', allowRollback: true });
      }
      nextLevels = levels;
    } else {
      currentLevel.approverType = 'user';
      currentLevel.approverIds = Array.from(new Set([...currentLevel.approverIds, ...targets.map((t) => t.id)]));
      currentLevel.mode = 'all';
      nextLevels = levels;
    }
    steps.push({ level: row.currentLevel, action: 'add_sign', userId: user.id, userName: displayName(user), comment: `${position === 'before' ? '当前节点加签' : '下一节点加签'}：${names}${comment ? `；${comment}` : ''}`, at: new Date().toISOString() });
    const updated = await this.prisma.approvalInstance.update({
      where: { id },
      data: { levels: toJsonString(nextLevels), totalLevels: nextLevels.length, currentComment: toJsonString(steps) },
    });
    await this.notifyUsers(targets.map((t) => t.id), '审批加签', `${displayName(user)} 邀请您参与审批「${row.title}」`, { approvalId: row.id, route: '/approval' });
    return this.instanceTransform(updated);
  }

  async addComment(id: string, content: string, user: AuthenticatedUser): Promise<ApprovalInstance> {
    const text = String(content ?? '').trim();
    if (!text) throw new BadRequestException('评论内容不能为空');
    if (text.length > 500) throw new BadRequestException('评论最多 500 字');
    const row = await this.getInstanceRow(id);
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const cc = fromJsonString<string[]>(row.ccUserIds || '[]', []);
    const participant = row.applicantId === user.id || cc.includes(user.id) || isTruthyRoleAdmin(user) || (await Promise.all(levels.map((lv) => this.isApprover(user, lv)))).some(Boolean);
    if (!participant) throw new ForbiddenException('只有参与该审批的人员可以评论');
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: row.currentLevel, action: 'comment', userId: user.id, userName: displayName(user), comment: text, at: new Date().toISOString() });
    const updated = await this.prisma.approvalInstance.update({ where: { id }, data: { currentComment: toJsonString(steps) } });
    return this.instanceTransform(updated);
  }

  async urge(id: string, user: AuthenticatedUser): Promise<{ success: true }> {
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束，无法催办');
    if (row.applicantId !== user.id && !isTruthyRoleAdmin(user)) throw new ForbiddenException('只有申请人或管理员可以催办');
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) return { success: true };
    const userIds = await this.resolveApproverUserIds(currentLevel);
    await this.notifyUsers(userIds, '审批催办提醒', `${displayName(user)} 催办「${row.title}」，请尽快处理`, { approvalId: row.id, route: '/approval' }, 'important');
    return { success: true };
  }

  async cancel(id: string, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status === 'draft') {
      if (row.applicantId !== user.id && !isTruthyRoleAdmin(user)) throw new ForbiddenException('只有申请人可以删除草稿');
      const updated = await this.prisma.approvalInstance.update({ where: { id }, data: { status: 'cancelled', finishedAt: new Date(), deletedAt: new Date() } });
      return this.instanceTransform(updated);
    }
    if (row.status !== 'pending') throw new BadRequestException('该审批已结束');
    if (row.applicantId !== user.id && !isTruthyRoleAdmin(user)) throw new ForbiddenException('只有申请人可以撤回该申请');
    const flow = await this.prisma.approvalFlow.findFirst({ where: { code: row.flowId } });
    const settings = normalizeFlowSettings(fromJsonString<Record<string, unknown>>(flow?.settings || '{}', {}));
    if (settings.allowWithdraw === false) throw new BadRequestException('该流程不允许撤回');
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({ level: row.currentLevel, action: 'cancel', userId: user.id, userName: displayName(user), comment: '申请人撤回', at: new Date().toISOString() });
    return this.saveInstance(id, { status: 'cancelled', currentLevel: row.currentLevel, steps, finishedAt: new Date() });
  }

  async getInstance(id: string, user: AuthenticatedUser): Promise<ApprovalInstance> {
    const row = await this.getInstanceRow(id);
    const hydrated = [this.instanceTransform(row)];
    await this.hydrateFlowNamesInPlace(hydrated);
    await this.attachCurrentHandlers(hydrated);
    const [inst] = hydrated;
    const participant =
      row.applicantId === user.id ||
      isTruthyRoleAdmin(user) ||
      (inst.ccUserIds ?? []).includes(user.id) ||
      (await Promise.all(inst.levels.map((lv) => this.isApprover(user, lv)))).some(Boolean);
    if (!participant) throw new ForbiddenException('无权查看该审批');
    return inst;
  }

  async getMyPending(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalInstance.findMany({
      where: { deletedAt: null, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    const result: ApprovalInstance[] = [];
    for (const row of rows) {
      const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
      const currentLevel = levels.find((l) => l.level === row.currentLevel);
      if (!currentLevel) continue;
      // 「待我审批」语义 = 我必须是当前环节的实际处理人；管理员视角的全量列表请走 listInstances
      if (await this.isApprover(user, currentLevel)) result.push(this.instanceTransform(row));
    }
    await this.hydrateFlowNamesInPlace(result);
    await this.attachCurrentHandlers(result);
    return result;
  }

  /**
   * 为待审实例补充当前环节的 实际处理人 名单（解析 user/team/role 三种配置），
   * 供前端直接展示「当前环节处理人」，避免出现「列表里有、点进去说不是审批人」的错位。
   */
  private async attachCurrentHandlers(list: ApprovalInstance[]): Promise<void> {
    for (const inst of list) {
      inst.currentHandlers = [];
      inst.currentLevelName = '';
      if (inst.status !== 'pending') continue;
      const cur = (inst.levels ?? []).find((l) => l.level === inst.currentLevel);
      if (!cur) continue;
      inst.currentLevelName = cur.name ?? '';
      const ids = await this.resolveApproverUserIds(cur);
      if (!ids.length) continue;
      const users = await this.prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, lastName: true, firstName: true, username: true },
      });
      inst.currentHandlers = users.map((u) => ({
        userId: u.id,
        userName: `${u.lastName ?? ''}${u.firstName ?? ''}`.trim() || u.username,
      }));
    }
  }

  async getMySubmitted(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalInstance.findMany({
      where: { deletedAt: null, applicantId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    const list = rows.map((r) => this.instanceTransform(r));
    await this.hydrateFlowNamesInPlace(list);
    return list;
  }

  async getCcToMe(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalInstance.findMany({
      where: { deletedAt: null, ccUserIds: { contains: `"${user.id}"` } },
      orderBy: { createdAt: 'desc' },
    });
    const mine = rows.filter((r) => fromJsonString<string[]>(r.ccUserIds || '[]', []).includes(user.id)).map((r) => this.instanceTransform(r));
    await this.hydrateFlowNamesInPlace(mine);
    return mine;
  }

  async listInstances(query: { status?: string; keyword?: string }): Promise<ApprovalInstance[]> {
    await this.migrateFromLegacy();
    const where: Record<string, unknown> = { deletedAt: null };
    if (query?.status) where.status = query.status;
    if (query?.keyword?.trim()) {
      const kw = query.keyword.trim();
      where.OR = [
        { title: { contains: kw } },
        { serialNo: { contains: kw } },
        { applicantName: { contains: kw } },
      ];
    }
    const rows = await this.prisma.approvalInstance.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    const list = rows.map((r) => this.instanceTransform(r));
    await this.hydrateFlowNamesInPlace(list);
    await this.attachCurrentHandlers(list);
    return list;
  }
}

/** 读取历史配置时容错：旧数据 approverType 只有 user/team，缺省字段补齐 */
function normalizeLevelsSafe(raw: ApprovalLevel[]): ApprovalLevel[] {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((item, idx) => ({
      level: Number(item?.level) || idx + 1,
      ...(item?.name ? { name: item.name } : {}),
      approverType: (['user', 'team', 'role'].includes(String(item?.approverType)) ? item.approverType : 'user') as ApprovalLevel['approverType'],
      approverIds: Array.isArray(item?.approverIds) ? item.approverIds.map(String) : [],
      mode: item?.mode === 'all' ? ('all' as const) : ('any' as const),
      allowRollback: item?.allowRollback !== false,
    }))
    .sort((a, b) => a.level - b.level);
}
