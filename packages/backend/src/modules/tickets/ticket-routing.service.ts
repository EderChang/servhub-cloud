import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  evaluateCondition,
  fromJsonString,
  toJsonString,
} from '../../common/utils';

const OPERATORS = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'in',
  'notIn',
  'isEmpty',
  'isNotEmpty',
] as const;

type RoutingOperator = (typeof OPERATORS)[number];

const ASSIGNMENT_MODES = [
  'team_only',
  'fixed_user',
  'round_robin',
  'least_load',
] as const;

type AssignmentMode = (typeof ASSIGNMENT_MODES)[number];

interface RoutingCondition {
  field: string;
  operator: RoutingOperator;
  value?: unknown;
}

interface RoutingRuleRecord {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  isFallback: boolean;
  logic: string;
  conditions: string;
  assignmentMode: string;
  teamId: string | null;
  userId: string | null;
  lastAssignedUserId: string | null;
  matchCount: number;
  lastMatchedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RouteTicketInput {
  ticketId: string;
  triggerType: 'create' | 'batch_create' | 'manual';
  skipIfAssigned?: boolean;
  operator?: { id?: string | null; name?: string | null } | null;
}

export interface RouteTicketResult {
  ticketId: string;
  ticketName: string;
  matched: boolean;
  skipped?: boolean;
  ruleId?: string | null;
  ruleName?: string | null;
  assignmentMode?: string | null;
  assignedTeamId?: string | null;
  assignedTeamName?: string | null;
  assignedToId?: string | null;
  assignedToName?: string | null;
  message: string;
  logId?: string | null;
}

interface UserLike {
  id?: string;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

/** 与前端 fullName 保持一致的姓名展示：中文按「姓+名」，英文按「名 姓」 */
export function displayUser(user?: UserLike | null): string {
  if (!user) return '';
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  if (!first && !last) return user.username || '';
  const hasCjk = /[\u4e00-\u9fa5]/.test(`${first}${last}`);
  return hasCjk ? `${last}${first}`.trim() : `${first} ${last}`.trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

@Injectable()
export class TicketRoutingService {
  private readonly logger = new Logger(TicketRoutingService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ── 规则管理 ─────────────────────────────────────────────

  async listRules() {
    const [rules, teams, users] = await Promise.all([
      this.prisma.ticketRoutingRule.findMany({
        orderBy: [{ isFallback: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.team.findMany({ select: { id: true, name: true } }),
      this.prisma.user.findMany({
        where: { status: 'active', deletedAt: null },
        select: { id: true, username: true, firstName: true, lastName: true },
      }),
    ]);
    const teamName = new Map(teams.map((team) => [team.id, team.name]));
    const userName = new Map(users.map((user) => [user.id, displayUser(user)]));
    return rules
      .slice()
      .sort(
        (left, right) =>
          Number(left.isFallback) - Number(right.isFallback) ||
          left.sortOrder - right.sortOrder ||
          left.createdAt.getTime() - right.createdAt.getTime(),
      )
      .map((rule) => this.transformRule(rule, teamName, userName));
  }

  async createRule(input: unknown) {
    const raw = asRecord(input);
    const validated = await this.validateRuleInput(raw);
    const sortOrder =
      raw.sortOrder !== undefined
        ? validated.sortOrder
        : await this.nextSortOrder();
    const rule = await this.prisma.ticketRoutingRule.create({
      data: {
        name: validated.name,
        description: validated.description,
        sortOrder,
        isActive: validated.isActive,
        isFallback: validated.isFallback,
        logic: validated.logic,
        conditions: toJsonString(validated.conditions),
        assignmentMode: validated.assignmentMode,
        teamId: validated.teamId,
        userId: validated.userId,
      },
    });
    return (await this.listRules()).find((item) => item.id === rule.id);
  }

  async updateRule(id: string, input: unknown) {
    const existing = await this.prisma.ticketRoutingRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('路由规则不存在');
    const raw = asRecord(input);
    const merged = {
      name: raw.name !== undefined ? raw.name : existing.name,
      description: raw.description !== undefined ? raw.description : existing.description,
      sortOrder: raw.sortOrder !== undefined ? raw.sortOrder : existing.sortOrder,
      isActive: raw.isActive !== undefined ? raw.isActive : existing.isActive,
      isFallback: raw.isFallback !== undefined ? raw.isFallback : existing.isFallback,
      logic: raw.logic !== undefined ? raw.logic : existing.logic,
      conditions:
        raw.conditions !== undefined
          ? raw.conditions
          : fromJsonString<RoutingCondition[]>(existing.conditions, []),
      assignmentMode:
        raw.assignmentMode !== undefined ? raw.assignmentMode : existing.assignmentMode,
      teamId: raw.teamId !== undefined ? raw.teamId : existing.teamId,
      userId: raw.userId !== undefined ? raw.userId : existing.userId,
    };
    const validated = await this.validateRuleInput(merged);
    await this.prisma.ticketRoutingRule.update({
      where: { id },
      data: {
        name: validated.name,
        description: validated.description,
        sortOrder: validated.sortOrder,
        isActive: validated.isActive,
        isFallback: validated.isFallback,
        logic: validated.logic,
        conditions: toJsonString(validated.conditions),
        assignmentMode: validated.assignmentMode,
        teamId: validated.teamId,
        userId: validated.userId,
      },
    });
    return (await this.listRules()).find((item) => item.id === id);
  }

  async deleteRule(id: string) {
    const existing = await this.prisma.ticketRoutingRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('路由规则不存在');
    await this.prisma.ticketRoutingRule.delete({ where: { id } });
    return { success: true };
  }

  async reorderRules(input: unknown) {
    const raw = asRecord(input);
    const ids = Array.isArray(raw.ids)
      ? raw.ids.map((item) => String(item)).filter(Boolean)
      : [];
    if (ids.length === 0) throw new BadRequestException('规则顺序不能为空');
    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.ticketRoutingRule.update({
          where: { id },
          data: { sortOrder: (index + 1) * 10 },
        }),
      ),
    );
    return this.listRules();
  }

  // ── 路由日志 ─────────────────────────────────────────────

  async listLogs(query: Record<string, unknown>) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const where: Record<string, unknown> = {};
    if (query.ruleId) where.ruleId = String(query.ruleId);
    if (query.ticketId) where.ticketId = String(query.ticketId);
    if (query.triggerType) where.triggerType = String(query.triggerType);
    if (query.matched === 'true' || query.matched === true) where.matched = true;
    if (query.matched === 'false' || query.matched === false) where.matched = false;
    const search = String(query.search ?? '').trim();
    if (search) {
      where.OR = [
        { ticketName: { contains: search } },
        { ticketNumber: { contains: search } },
        { ruleName: { contains: search } },
        { assignedTeamName: { contains: search } },
        { assignedToName: { contains: search } },
        { operatorName: { contains: search } },
      ];
    }
    const [total, items] = await Promise.all([
      this.prisma.ticketRoutingLog.count({ where }),
      this.prisma.ticketRoutingLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, total, page, pageSize };
  }

  // ── 规则配置选项（字段 / 团队 / 成员） ───────────────────

  async getOptions() {
    const [entity, teams, users] = await Promise.all([
      this.prisma.entityDef.findFirst({
        where: { name: 'Ticket' },
        include: { fields: { orderBy: { order: 'asc' } } },
      }),
      this.prisma.team.findMany({
        orderBy: { name: 'asc' },
        include: {
          members: {
            where: { user: { status: 'active', deletedAt: null } },
            include: {
              user: {
                select: { id: true, username: true, firstName: true, lastName: true },
              },
            },
          },
        },
      }),
      this.prisma.user.findMany({
        where: { status: 'active', deletedAt: null },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { username: 'asc' }],
        select: { id: true, username: true, firstName: true, lastName: true },
      }),
    ]);
    const conditionTypes = new Set([
      'varchar',
      'text',
      'enum',
      'multiEnum',
      'bool',
      'number',
    ]);
    const fields = (entity?.fields ?? [])
      .filter((field) => conditionTypes.has(field.type))
      .map((field) => {
        const options = fromJsonString<{
          enumOptions?: Array<{ value: string; label: string; color?: string }>;
        }>(field.options as string | null, {});
        return {
          name: field.name,
          label: field.label,
          type: field.type,
          enumOptions: options.enumOptions ?? [],
        };
      });
    return {
      fields,
      teams: teams.map((team) => ({
        id: team.id,
        name: team.name,
        members: team.members
          .filter((member) => member.user)
          .map((member) => ({
            id: member.user.id,
            name: displayUser(member.user),
            username: member.user.username,
            role: member.role,
          }))
          .sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN')),
      })),
      users: users
        .map((user) => ({
          id: user.id,
          name: displayUser(user),
          username: user.username,
        }))
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN')),
    };
  }

  // ── 执行路由 ─────────────────────────────────────────────

  async routeTicket(input: RouteTicketInput): Promise<RouteTicketResult> {
    const ticketId = String(input?.ticketId ?? '').trim();
    if (!ticketId) throw new BadRequestException('缺少工单 ID');
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      select: { id: true },
    });
    if (!entity) throw new NotFoundException('工单实体不存在');
    const record = await this.prisma.record.findFirst({
      where: { id: ticketId, entityId: entity.id, deletedAt: null },
    });
    if (!record) throw new NotFoundException('工单不存在或已删除');
    const data = fromJsonString<Record<string, unknown>>(record.data as string | null, {});
    const ticketName = record.name || '未命名工单';
    const ticketNumber =
      typeof data.ticketNumber === 'string' ? data.ticketNumber : undefined;

    if (input.skipIfAssigned && (record.assignedTeamId || record.assignedToId)) {
      return {
        ticketId,
        ticketName,
        matched: false,
        skipped: true,
        message: '工单已有分配，跳过自动路由',
      };
    }

    const rules = await this.prisma.ticketRoutingRule.findMany({
      where: { isActive: true },
      orderBy: [{ isFallback: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    rules.sort(
      (left, right) =>
        Number(left.isFallback) - Number(right.isFallback) ||
        left.sortOrder - right.sortOrder ||
        left.createdAt.getTime() - right.createdAt.getTime(),
    );
    const values: Record<string, unknown> = {
      ...data,
      id: record.id,
      name: record.name,
      createdById: record.createdById ?? undefined,
      createdAt: record.createdAt.toISOString(),
    };

    let lastError = '';
    for (const rule of rules) {
      if (!rule.isFallback && !this.matchesRule(rule, values)) continue;
      const resolved = await this.resolveAssignment(rule, entity.id);
      if ('error' in resolved) {
        lastError = `规则「${rule.name}」无法分配：${resolved.error}`;
        this.logger.warn(lastError);
        continue;
      }
      const teamName = resolved.teamId
        ? (
            await this.prisma.team.findUnique({
              where: { id: resolved.teamId },
              select: { name: true },
            })
          )?.name ?? null
        : null;
      const userName = resolved.userId
        ? displayUser(
            await this.prisma.user.findUnique({
              where: { id: resolved.userId },
              select: { username: true, firstName: true, lastName: true },
            }),
          ) || null
        : null;
      const targetText = [
        teamName ? `团队「${teamName}」` : '',
        userName ? `成员「${userName}」` : '',
      ]
        .filter(Boolean)
        .join(' / ');
      const message = `命中规则「${rule.name}」→ ${targetText || '分配完成'}${
        resolved.note ? `（${resolved.note}）` : ''
      }`;

      const now = new Date();
      await this.prisma.record.update({
        where: { id: record.id },
        data: {
          assignedTeamId: resolved.teamId,
          assignedToId: resolved.userId,
          ...(input.operator?.id ? { updatedById: input.operator.id } : {}),
        },
      });
      await this.prisma.ticketRoutingRule
        .update({
          where: { id: rule.id },
          data: {
            matchCount: { increment: 1 },
            lastMatchedAt: now,
            ...(resolved.userId ? { lastAssignedUserId: resolved.userId } : {}),
          },
        })
        .catch(() => undefined);
      const actorId = input.operator?.id ?? record.createdById ?? null;
      await this.prisma.activity
        .create({
          data: {
            entityType: 'Ticket',
            entityId: record.id,
            type: 'assign',
            description: `工单路由：${message}`,
            data: toJsonString({
              routing: true,
              ruleId: rule.id,
              ruleName: rule.name,
              triggerType: input.triggerType,
              team: { from: record.assignedTeamId, to: resolved.teamId },
              user: { from: record.assignedToId, to: resolved.userId },
            }),
            userId: actorId,
          },
        })
        .catch(() => undefined);
      const log = await this.prisma.ticketRoutingLog.create({
        data: {
          ticketId,
          ticketName,
          ticketNumber: ticketNumber ?? null,
          ruleId: rule.id,
          ruleName: rule.name,
          triggerType: input.triggerType,
          matched: true,
          assignedTeamId: resolved.teamId,
          assignedTeamName: teamName,
          assignedToId: resolved.userId,
          assignedToName: userName,
          message,
          operatorId: input.operator?.id ?? null,
          operatorName: input.operator?.name ?? null,
        },
      });
      return {
        ticketId,
        ticketName,
        matched: true,
        ruleId: rule.id,
        ruleName: rule.name,
        assignmentMode: rule.assignmentMode,
        assignedTeamId: resolved.teamId,
        assignedTeamName: teamName,
        assignedToId: resolved.userId,
        assignedToName: userName,
        message,
        logId: log.id,
      };
    }

    const message = lastError || (rules.length === 0 ? '尚未配置启用中的路由规则' : '未命中任何路由规则');
    const log = await this.prisma.ticketRoutingLog.create({
      data: {
        ticketId,
        ticketName,
        ticketNumber: ticketNumber ?? null,
        triggerType: input.triggerType,
        matched: false,
        message,
        operatorId: input.operator?.id ?? null,
        operatorName: input.operator?.name ?? null,
      },
    });
    return {
      ticketId,
      ticketName,
      matched: false,
      message,
      logId: log.id,
    };
  }

  // ── 内部辅助 ─────────────────────────────────────────────

  private matchesRule(rule: RoutingRuleRecord, values: Record<string, unknown>) {
    if (rule.isFallback) return true;
    const conditions = fromJsonString<RoutingCondition[]>(rule.conditions, []);
    if (conditions.length === 0) return true;
    const results = conditions.map((condition) =>
      evaluateCondition(
        values[condition.field],
        condition.operator,
        condition.value,
      ),
    );
    return rule.logic === 'or' ? results.some(Boolean) : results.every(Boolean);
  }

  private async resolveAssignment(
    rule: RoutingRuleRecord,
    ticketEntityId: string,
  ): Promise<
    | { teamId: string | null; userId: string | null; note?: string }
    | { error: string }
  > {
    const mode = rule.assignmentMode as AssignmentMode;
    if (mode === 'fixed_user') {
      if (!rule.userId) return { error: '规则未指定成员' };
      const user = await this.prisma.user.findFirst({
        where: { id: rule.userId, status: 'active', deletedAt: null },
        select: { id: true },
      });
      if (!user) return { error: '指定成员不存在或已停用' };
      let teamId: string | null = rule.teamId ?? null;
      if (teamId) {
        const membership = await this.prisma.teamMember.findFirst({
          where: { userId: user.id, teamId },
          select: { teamId: true },
        });
        if (!membership) teamId = null;
      }
      if (!teamId) {
        const firstMembership = await this.prisma.teamMember.findFirst({
          where: { userId: user.id },
          orderBy: { joinedAt: 'asc' },
          select: { teamId: true },
        });
        teamId = firstMembership?.teamId ?? null;
      }
      return { teamId, userId: user.id };
    }

    if (!rule.teamId) return { error: '规则未指定团队' };
    const team = await this.prisma.team.findFirst({
      where: { id: rule.teamId },
      select: { id: true },
    });
    if (!team) return { error: '指定团队不存在' };
    if (mode === 'team_only') return { teamId: team.id, userId: null };

    const memberships = await this.prisma.teamMember.findMany({
      where: {
        teamId: team.id,
        user: { status: 'active', deletedAt: null },
      },
      orderBy: { joinedAt: 'asc' },
      include: {
        user: {
          select: { id: true, username: true, firstName: true, lastName: true },
        },
      },
    });
    const members = memberships
      .filter((item) => item.user)
      .map((item) => item.user);
    if (members.length === 0) {
      return { teamId: team.id, userId: null, note: '团队暂无可用成员，仅分配团队' };
    }

    if (mode === 'round_robin') {
      const lastIndex = rule.lastAssignedUserId
        ? members.findIndex((member) => member.id === rule.lastAssignedUserId)
        : -1;
      const next = members[(lastIndex + 1) % members.length];
      return { teamId: team.id, userId: next.id };
    }

    if (mode === 'least_load') {
      const memberIds = members.map((member) => member.id);
      const records = await this.prisma.record.findMany({
        where: {
          entityId: ticketEntityId,
          deletedAt: null,
          assignedToId: { in: memberIds },
        },
        select: { assignedToId: true, data: true },
      });
      const loads = new Map<string, number>(memberIds.map((id) => [id, 0]));
      for (const row of records) {
        if (!row.assignedToId) continue;
        const rowData = fromJsonString<Record<string, unknown>>(row.data as string | null, {});
        const status = typeof rowData.status === 'string' ? rowData.status : 'open';
        if (status === 'resolved' || status === 'closed') continue;
        loads.set(row.assignedToId, (loads.get(row.assignedToId) ?? 0) + 1);
      }
      const minLoad = Math.min(...memberIds.map((id) => loads.get(id) ?? 0));
      const candidates = members.filter((member) => (loads.get(member.id) ?? 0) === minLoad);
      const lastIndex = rule.lastAssignedUserId
        ? members.findIndex((member) => member.id === rule.lastAssignedUserId)
        : -1;
      const orderedCandidates = members.filter(
        (member, index) =>
          (loads.get(member.id) ?? 0) === minLoad && index > lastIndex,
      );
      const chosen =
        orderedCandidates.find((member) =>
          candidates.some((candidate) => candidate.id === member.id),
        ) ?? candidates[0];
      return { teamId: team.id, userId: chosen.id };
    }

    return { error: '不支持的分配方式' };
  }

  private transformRule(
    rule: RoutingRuleRecord,
    teamName: Map<string, string>,
    userName: Map<string, string>,
  ) {
    return {
      ...rule,
      conditions: fromJsonString<RoutingCondition[]>(rule.conditions, []),
      teamName: rule.teamId ? teamName.get(rule.teamId) ?? null : null,
      userName: rule.userId ? userName.get(rule.userId) ?? null : null,
      lastAssignedUserName: rule.lastAssignedUserId
        ? userName.get(rule.lastAssignedUserId) ?? null
        : null,
    };
  }

  private async nextSortOrder() {
    const last = await this.prisma.ticketRoutingRule.findFirst({
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    return (last?.sortOrder ?? 0) + 10;
  }

  private async validateRuleInput(payload: Record<string, unknown>) {
    const name = String(payload.name ?? '').trim();
    if (!name) throw new BadRequestException('规则名称不能为空');
    if (name.length > 100) throw new BadRequestException('规则名称不能超过 100 个字符');
    const descriptionRaw = payload.description;
    const description =
      descriptionRaw === null || descriptionRaw === undefined
        ? null
        : String(descriptionRaw).trim().slice(0, 500) || null;
    const logic = payload.logic === 'or' ? 'or' : 'and';
    const isFallback = payload.isFallback === true || payload.isFallback === 'true';
    const isActive = payload.isActive === undefined ? true : payload.isActive !== false && payload.isActive !== 'false';
    const sortOrderRaw = Number(payload.sortOrder);
    const sortOrder = Number.isFinite(sortOrderRaw)
      ? Math.max(0, Math.min(99999, Math.trunc(sortOrderRaw)))
      : 100;
    const assignmentMode = String(payload.assignmentMode ?? 'team_only');
    if (!(ASSIGNMENT_MODES as readonly string[]).includes(assignmentMode)) {
      throw new BadRequestException('不支持的分配方式');
    }
    const teamId = payload.teamId ? String(payload.teamId) : null;
    const userId = payload.userId ? String(payload.userId) : null;

    const entity = await this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      include: { fields: { select: { name: true, type: true } } },
    });
    const fieldMap = new Map((entity?.fields ?? []).map((field) => [field.name, field]));

    let conditions: RoutingCondition[] = [];
    if (!isFallback) {
      const rawConditions = Array.isArray(payload.conditions) ? payload.conditions : [];
      if (rawConditions.length > 30) {
        throw new BadRequestException('条件数量不能超过 30 条');
      }
      conditions = rawConditions.map((item, index) => {
        const condition = asRecord(item);
        const field = String(condition.field ?? '').trim();
        const operator = String(condition.operator ?? 'equals');
        if (!field) throw new BadRequestException(`第 ${index + 1} 条条件缺少字段`);
        if (fieldMap.size > 0 && !fieldMap.has(field)) {
          throw new BadRequestException(`第 ${index + 1} 条条件字段 ${field} 不存在`);
        }
        if (!(OPERATORS as readonly string[]).includes(operator)) {
          throw new BadRequestException(`第 ${index + 1} 条条件操作符不支持`);
        }
        const needsValue = !['isEmpty', 'isNotEmpty'].includes(operator);
        let value = condition.value;
        if (needsValue) {
          if (operator === 'in' || operator === 'notIn') {
            if (typeof value === 'string') value = [value];
            if (!Array.isArray(value) || value.length === 0) {
              throw new BadRequestException(`第 ${index + 1} 条条件至少选择一个值`);
            }
          } else if (value === undefined || value === null || value === '') {
            throw new BadRequestException(`第 ${index + 1} 条条件缺少匹配值`);
          }
        } else {
          value = undefined;
        }
        return { field, operator: operator as RoutingOperator, value };
      });
    }

    if (isFallback) {
      // 兜底规则不参与条件判断：只要求有可用的分配目标
      if (['team_only', 'round_robin', 'least_load'].includes(assignmentMode) && !teamId) {
        throw new BadRequestException('该分配方式需要选择路由团队');
      }
    }

    if (['team_only', 'round_robin', 'least_load'].includes(assignmentMode)) {
      if (!teamId) throw new BadRequestException('该分配方式需要选择路由团队');
      const team = await this.prisma.team.findFirst({
        where: { id: teamId },
        select: { id: true },
      });
      if (!team) throw new BadRequestException('路由团队不存在');
    }
    if (assignmentMode === 'fixed_user') {
      if (!userId) throw new BadRequestException('指定成员模式需要选择指派人员');
      const user = await this.prisma.user.findFirst({
        where: { id: userId, status: 'active', deletedAt: null },
        select: { id: true },
      });
      if (!user) throw new BadRequestException('指定成员不存在或已停用');
    }
    if (teamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: teamId },
        select: { id: true },
      });
      if (!team) throw new BadRequestException('路由团队不存在');
    }

    return {
      name,
      description,
      sortOrder,
      isActive,
      isFallback,
      logic,
      conditions,
      assignmentMode,
      teamId,
      userId: assignmentMode === 'fixed_user' ? userId : null,
    };
  }
}
