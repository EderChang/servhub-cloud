import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  buildWhereClause,
  calculatePagination,
  evaluateCondition,
  normalizeFilterOperator,
  validateFieldValue,
  toJsonString,
  fromJsonString,
} from '../../common/utils';
import { loadExcelWorkbook } from '../../common/utils/excel';
import type { FilterRuleDto } from '../../common/dto/pagination.dto';
import {
  CreateRecordDto,
  UpdateRecordDto,
  QueryRecordsDto,
  BatchCreateRecordsDto,
  BatchDeleteRecordsDto,
  AssignRecordDto,
  SyncRecordTargetDto,
} from './dto';
import { NotificationsService } from '../notifications/notifications.service';
import { TicketRoutingService, displayUser } from '../tickets/ticket-routing.service';
import { Workbook } from 'exceljs';

// FieldDef 本地类型 (Prisma 客户端为环境问题生成的 stub, 暂用本地接口)
interface FieldDef {
  id: string;
  entityId: string;
  name: string;
  label: string;
  type: string;
  isRequired: boolean;
  isUnique: boolean;
  isSearchable: boolean;
  isAudited: boolean;
  defaultValue: unknown;
  options: unknown;
  maxLength: number | null;
  minLength: number | null;
  validationPattern: string | null;
  description: string | null;
  order: number;
}
type RecordWhereInput = Record<string, unknown>;
type InputJsonValue = unknown;
type RecordOrderByWithRelationInput = Record<string, 'asc' | 'desc'>;

// 字段选项结构 (与 entities 模块约定一致)
interface FieldOptions {
  isSystem?: boolean;
  enumOptions?: Array<{ value: string; label: string; color?: string }>;
  linkEntity?: string;
  autoNumberPrefix?: string;
  autoNumberPadding?: number;
  visibilityRule?: {
    mode: 'all' | 'any';
    conditions: Array<{
      field: string;
      operator:
        | 'equals'
        | 'notEquals'
        | 'includes'
        | 'notIncludes'
        | 'isEmpty'
        | 'isNotEmpty';
      value?: unknown;
    }>;
  };
  optionFilterRule?: {
    field: string;
    mappings: Array<{
      whenValue: string;
      showOptions: string[];
    }>;
    fallback?: 'showAll' | 'showNone';
  };
  [key: string]: unknown;
}

interface PreparedSyncTarget {
  entityDef: {
    id: string;
    name: string;
    labelSingular: string;
    fields: FieldDef[];
  };
  prepared: {
    name: string;
    namePending: boolean;
    data: Record<string, unknown>;
  };
}

// 记录的系统字段 (不存于 data JSON)
const SYSTEM_FIELDS = new Set([
  'id',
  'name',
  'assignedTeamId',
  'assignedToId',
  'createdById',
  'updatedById',
  'createdAt',
  'updatedAt',
  'entityId',
  'deletedAt',
]);

@Injectable()
export class RecordsService {
  private readonly logger = new Logger(RecordsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly ticketRoutingService: TicketRoutingService,
  ) {}
async findRecords(entityName: string, query: QueryRecordsDto, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    // 累积 AND 条件, 最后统一赋值
    const conditions: RecordWhereInput[] = [];

    // 数据范围
    await this.applyDataScope(conditions, user, entityName, 'export', query.scope);

    // 认领池过滤：池内（有团队、未认领）与已认领
    if (query.poolState === 'unclaimed') {
      conditions.push({ assignedTeamId: { not: null }, assignedToId: null });
    } else if (query.poolState === 'claimed') {
      conditions.push({ assignedToId: { not: null } });
    }

    // 系统字段过滤器 + 数据字段过滤器
    const systemFilters: FilterRuleDto[] = [];
    const dataFilters: FilterRuleDto[] = [];
    if (query.filters && query.filters.length > 0) {
      for (const f of query.filters) {
        if (SYSTEM_FIELDS.has(f.field)) {
          systemFilters.push(f);
        } else {
          dataFilters.push(f);
        }
      }
    }

    // 系统字段过滤 (复用 buildWhereClause, 仅作用于系统字段)
    if (systemFilters.length > 0) {
      const systemWhere = buildWhereClause(systemFilters) as Record<string, unknown>;
      if (systemWhere && Object.keys(systemWhere).length > 0) {
        conditions.push(systemWhere as RecordWhereInput);
      }
    }

    // SQLite 下 data 为 String 类型, 使用 contains 进行子串匹配
    if (query.search) {
      const orParts: RecordWhereInput[] = [{ name: { contains: query.search } }];
      // SQLite 下直接对 JSON 字符串做 contains 搜索 (简化实现)
      orParts.push({
        data: { contains: query.search },
      } as RecordWhereInput);
      conditions.push({ OR: orParts });
    }

    const where: RecordWhereInput = {
      entityId: entityDef.id,
      deletedAt: null,
      ...(conditions.length > 0 ? { AND: conditions } : {}),
    };
    const orderBy = this.buildOrderBy(query.orderBy, query.orderDir ?? 'desc');
    const include = {
      assignedTeam: { select: { id: true, name: true, description: true } },
      assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
      createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
      updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
    } as const;

    let total: number;
    let records: any[];
    if (dataFilters.length > 0) {
      // 自定义字段存储在 SQLite 的 JSON 字符串列中，数值/日期不能可靠地用
      // Prisma contains 比较；先应用系统条件，再在应用层按真实值过滤并分页。
      const candidates = await this.prisma.record.findMany({
        where,
        orderBy,
        include,
      });
      const filtered = candidates.filter((record: { data: unknown }) =>
        dataFilters.every((filter) => this.matchesDataFilter(record.data, filter, entityDef.fields)),
      );
      total = filtered.length;
      records = filtered.slice((page - 1) * pageSize, page * pageSize);
    } else {
      [total, records] = await Promise.all([
        this.prisma.record.count({ where }),
        this.prisma.record.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
          include,
        }),
      ]);
    }

    const pagination = calculatePagination(total, page, pageSize);

    return {
      items: records.map((r: any) => this.transformRecord(r)),
      pagination,
    };
  }

  async findRecord(entityName: string, id: string, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    const record = await this.getRecordForUser(entityDef, id, user, 'read');
    return this.transformRecord(record);
  }

  async getAssignmentOptions(entityName: string, user: AuthenticatedUser) {
    await this.getEntityDef(entityName);
    this.assertEntityActionPermission(user, entityName, 'assign');
    const scope = this.getPermissionScope(user, entityName, 'assign');
    const ownTeamIds = scope === 'all' || user.type !== 'user'
      ? []
      : await this.getUserTeamIds(user.id);

    const teams = await this.prisma.team.findMany({
      where: scope === 'all' ? {} : { id: { in: ownTeamIds } },
      orderBy: { name: 'asc' },
      include: {
        members: {
          where: {
            user: { status: 'active', deletedAt: null },
            ...(scope === 'self' && user.type === 'user'
              ? { userId: user.id }
              : {}),
          },
          include: {
            user: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
                status: true,
              },
            },
          },
        },
      },
    });

    const users = await this.prisma.user.findMany({
      where: {
        status: 'active',
        deletedAt: null,
        ...(scope === 'self'
          ? { id: user.type === 'user' ? user.id : '__none__' }
          : scope === 'team'
            ? { teams: { some: { teamId: { in: ownTeamIds } } } }
            : {}),
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { username: 'asc' }],
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        avatar: true,
      },
    });

    return {
      scope,
      teams: teams.map((team) => ({
        id: team.id,
        name: team.name,
        description: team.description,
        createdAt: team.createdAt,
        updatedAt: team.updatedAt,
        members: team.members.map((membership) => ({
          userId: membership.userId,
          teamId: membership.teamId,
          role: membership.role,
          user: membership.user,
        })),
      })),
      users,
    };
  }

  async assertRecordAccess(
    entityName: string,
    id: string,
    user: AuthenticatedUser,
    action = 'read',
  ): Promise<void> {
    const entityDef = await this.getEntityDef(entityName);
    await this.getRecordForUser(entityDef, id, user, action);
  }
async createRecord(entityName: string, dto: CreateRecordDto, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    return this.createRecordInternal(entityDef, dto, user);
  }

  async batchCreateRecords(
    entityName: string,
    dto: BatchCreateRecordsDto,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('批量创建列表不能为空');
    }

    if (
      dto.items.some(
        (item) => item.assignedTeamId !== undefined || item.assignedToId !== undefined,
      )
    ) {
      this.assertEntityActionPermission(user, entityName, 'assign');
    }

    const created = await this.prisma.$transaction(async (tx: any) => {
      const results: Array<Record<string, unknown>> = [];
      for (const item of dto.items) {
        if (item.assignedTeamId !== undefined || item.assignedToId !== undefined) {
          await this.validateAssignmentForUser(
            entityName,
            item.assignedTeamId,
            item.assignedToId,
            user,
          );
        }
        // 校验与准备数据 (复用内部逻辑, 但使用 tx)
        const prepared = await this.prepareCreateData(entityDef, item, user);
        const record = await tx.record.create({
          data: {
            entityId: entityDef.id,
            name: prepared.name,
            data: toJsonString(prepared.data),
            createdById: this.getActorUserId(user),
            updatedById: this.getActorUserId(user),
            assignedTeamId: item.assignedTeamId ?? null,
            assignedToId: item.assignedToId ?? null,
          },
        });
        if (prepared.namePending) {
          await tx.record.update({
            where: { id: record.id },
            data: { name: record.id },
          });
          record.name = record.id;
        }
        await tx.activity.create({
          data: {
            entityType: entityName,
            entityId: record.id,
            type: 'create',
            description: `创建${entityDef.labelSingular}`,
            userId: this.getActorUserId(user),
          },
        });
        results.push(this.transformRecord(record));
      }
      return results;
    });

    if (entityDef.name === 'Ticket') {
      const operator = {
        id: this.getActorUserId(user),
        name: displayUser(user) || user.username || null,
      };
      // 新建工单自动路由（仅在未手工指定负责团队/人员时执行）
      for (let index = 0; index < created.length; index += 1) {
        const item = created[index] as Record<string, unknown>;
        try {
          const routing = await this.ticketRoutingService.routeTicket({
            ticketId: String(item.id),
            triggerType: 'batch_create',
            skipIfAssigned: true,
            operator,
          });
          if (routing.matched) {
            const refreshed = await this.prisma.record.findUnique({
              where: { id: String(item.id) },
              include: {
                assignedTeam: { select: { id: true, name: true, description: true } },
                assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
                createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
                updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
              },
            });
            if (refreshed) created[index] = this.transformRecord(refreshed) as unknown as Record<string, unknown>;
          }
        } catch (error) {
          this.logger.warn(
            `批量创建工单 ${String(item.id)} 自动路由失败: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      for (const record of created) {
        await this.notificationsService.notifyTicketCreated({
          id: String(record.id),
          name: String(record.name),
          data: (record.data ?? {}) as Record<string, unknown>,
          assignedTeamId: (record.assignedTeamId as string | null | undefined) ?? null,
          assignedToId: (record.assignedToId as string | null | undefined) ?? null,
        });
      }
    }

    return { items: created, count: created.length };
  }
  async updateRecord(
    entityName: string,
    id: string,
    dto: UpdateRecordDto,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);
    const record = await this.getRecordForUser(entityDef, id, user, 'update');
    const changesAssignment =
      dto.assignedTeamId !== undefined || dto.assignedToId !== undefined;
    if (changesAssignment) {
      this.assertEntityActionPermission(user, entityName, 'assign');
    }
    const effectiveTeamId =
      dto.assignedTeamId === undefined
        ? record.assignedTeamId
        : dto.assignedTeamId ?? null;
    const effectiveUserId =
      dto.assignedToId === undefined
        ? record.assignedToId
        : dto.assignedToId ?? null;
    if (changesAssignment) {
      await this.validateAssignmentForUser(
        entityName,
        effectiveTeamId,
        effectiveUserId,
        user,
      );
    }

    // 合并 data (仅保留已定义字段, 不允许修改 autoNumber)
    const existingData = fromJsonString<Record<string, unknown>>(record.data as string, {});
    let mergedData = existingData;
    if (dto.data) {
      const fieldMap = this.buildFieldMap(entityDef);
      mergedData = { ...existingData };
      for (const [key, value] of Object.entries(dto.data)) {
        const field = fieldMap.get(key);
        if (!field) continue; // 忽略未定义字段
        if (field.type === 'autoNumber') continue; // 不允许修改自动编号
        mergedData[key] = value;
      }
    }

    if (dto.data && Object.keys(dto.data).length > 0) {
      const errors = this.validateDataFields(entityDef, mergedData, false);
      if (errors.length > 0) {
        throw new BadRequestException({ message: '字段校验失败', errors });
      }
      const uniqueErrors = await this.validateUniqueFields(entityDef, mergedData, id);
      if (uniqueErrors.length > 0) {
        throw new BadRequestException({ message: '字段校验失败', errors: uniqueErrors });
      }
    }

    const preparedSyncTargets = await this.prepareSyncTargets(
      entityName,
      dto.syncTargets,
      user,
    );

    const { updated, syncedRecords } = await this.prisma.$transaction(
      async (tx: any) => {
        const result = await tx.record.update({
          where: { id },
          data: {
            ...(dto.data ? { data: toJsonString(mergedData) } : {}),
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.assignedTeamId !== undefined
              ? { assignedTeamId: dto.assignedTeamId ?? null }
              : {}),
            ...(dto.assignedToId !== undefined
              ? { assignedToId: dto.assignedToId ?? null }
              : {}),
            updatedById: this.getActorUserId(user),
          },
          include: {
            assignedTeam: {
              select: { id: true, name: true, description: true },
            },
            assignedTo: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
            createdBy: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
            updatedBy: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
          },
        });

        // 记录活动
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        if (dto.data) {
          for (const key of Object.keys(dto.data)) {
            changes[key] = { from: existingData[key], to: dto.data[key] };
          }
        }
        await tx.activity.create({
          data: {
            entityType: entityName,
            entityId: id,
            type: 'update',
            description: `更新${entityDef.labelSingular}`,
            data: toJsonString({
              changes,
              syncedEntities: preparedSyncTargets.map(
                (target) => target.entityDef.name,
              ),
            }),
            userId: this.getActorUserId(user),
          },
        });

        const createdSyncRecords = await this.createSynchronizedRecords(
          tx,
          preparedSyncTargets,
          user,
          {
            entityName,
            entityLabel: entityDef.labelSingular,
            recordId: id,
          },
        );

        return { updated: result, syncedRecords: createdSyncRecords };
      },
    );

    return {
      ...this.transformRecord(updated),
      syncedRecords,
    };
  }
async deleteRecord(entityName: string, id: string, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    await this.getRecordForUser(entityDef, id, user, 'delete');

    await this.prisma.$transaction(async (tx: any) => {
      await tx.record.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await tx.activity.create({
        data: {
          entityType: entityName,
          entityId: id,
          type: 'delete',
          description: `删除${entityDef.labelSingular}`,
          userId: this.getActorUserId(user),
        },
      });
    });

    return { success: true, message: '记录已删除' };
  }

  async batchDeleteRecords(
    entityName: string,
    dto: BatchDeleteRecordsDto,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);

    if (!dto.ids || dto.ids.length === 0) {
      throw new BadRequestException('ID 列表不能为空');
    }

    for (const id of dto.ids) {
      await this.getRecordForUser(entityDef, id, user, 'delete');
    }

    const result = await this.prisma.$transaction(async (tx: any) => {
      // 仅删除当前实体且未删除的记录
      const updateResult = await tx.record.updateMany({
        where: {
          id: { in: dto.ids },
          entityId: entityDef.id,
          deletedAt: null,
        },
        data: { deletedAt: new Date() },
      });

      // 记录活动
      if (updateResult.count > 0) {
        await tx.activity.create({
          data: {
            entityType: entityName,
            entityId: dto.ids.join(','),
            type: 'delete',
            description: `批量删除 ${updateResult.count} 条${entityDef.labelPlural}`,
            data: toJsonString({ ids: dto.ids }),
            userId: this.getActorUserId(user),
          },
        });
      }

      return updateResult.count;
    });

    return { success: true, count: result };
  }
async assignRecord(
    entityName: string,
    id: string,
    dto: AssignRecordDto,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);
    const record = await this.getRecordForUser(entityDef, id, user, 'assign');

    const effectiveTeamId =
      dto.assignedTeamId === undefined
        ? record.assignedTeamId
        : dto.assignedTeamId ?? null;
    const effectiveUserId =
      dto.assignedToId === undefined
        ? record.assignedToId
        : dto.assignedToId ?? null;
    await this.validateAssignmentForUser(
      entityName,
      effectiveTeamId,
      effectiveUserId,
      user,
    );

    const updated = await this.prisma.$transaction(async (tx: any) => {
      const result = await tx.record.update({
        where: { id },
        data: {
          ...(dto.assignedTeamId !== undefined
            ? { assignedTeamId: dto.assignedTeamId ?? null }
            : {}),
          ...(dto.assignedToId !== undefined
            ? { assignedToId: dto.assignedToId ?? null }
            : {}),
          updatedById: this.getActorUserId(user),
        },
        include: {
          assignedTeam: { select: { id: true, name: true, description: true } },
          assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
          createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
          updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        },
      });

      await tx.activity.create({
        data: {
          entityType: entityName,
          entityId: id,
          type: 'assign',
          description: dto.assignedTeamId
            ? `分配${entityDef.labelSingular}给团队`
            : dto.assignedToId
              ? `指派${entityDef.labelSingular}给用户`
              : `取消分配${entityDef.labelSingular}`,
          data: toJsonString({
            team: {
              from: record.assignedTeamId,
              to:
                dto.assignedTeamId === undefined
                  ? record.assignedTeamId
                  : dto.assignedTeamId ?? null,
            },
            user: {
              from: record.assignedToId,
              to: effectiveUserId,
            },
          }),
          userId: this.getActorUserId(user),
        },
      });

      return result;
    });

    return this.transformRecord(updated);
  }

  /**
   * 认领池内工单：指派团队（assignedTeamId 非空）且未认领（assignedToId 为空）时，
   * 该团队成员可自行认领，认领后 assignedToId = 认领人。
   * 权限：实体 update + 必须是指派团队的成员。
   */
  async claimRecord(entityName: string, id: string, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    const record = await this.getRecordForUser(entityDef, id, user, 'update');
    if (!record.assignedTeamId) {
      throw new BadRequestException(`${entityDef.labelSingular}未指派团队，不在认领池内`);
    }
    if (record.assignedToId) {
      throw new BadRequestException(`${entityDef.labelSingular}已被认领`);
    }
    const membership = await this.prisma.teamMember.findFirst({
      where: { teamId: record.assignedTeamId, userId: user.id },
      select: { userId: true },
    });
    if (!membership) throw new ForbiddenException('只有该团队的成员才能认领');

    const updated = await this.prisma.$transaction(async (tx: any) => {
      const result = await tx.record.update({
        where: { id },
        data: { assignedToId: user.id, updatedById: this.getActorUserId(user) },
        include: {
          assignedTeam: { select: { id: true, name: true, description: true } },
          assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
          createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
          updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        },
      });
      await tx.activity.create({
        data: {
          entityType: entityName,
          entityId: id,
          type: 'claim',
          description: `认领了${entityDef.labelSingular}`,
          data: toJsonString({ claimedBy: user.id }),
          userId: this.getActorUserId(user),
        },
      });
      return result;
    });
    return this.transformRecord(updated);
  }

  /**
   * 转派：认领人或具备 assign 权限的用户，把工单转派给同团队其他成员（或改派团队回池）。
   */
  async transferRecord(
    entityName: string,
    id: string,
    dto: AssignRecordDto,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);
    const record = await this.getRecordForUser(entityDef, id, user, 'update');
    const canAssignDirect = this.hasEntityActionPermission(user, entityName, 'assign');
    const isCurrentAssignee = !!record.assignedToId && record.assignedToId === this.getActorUserId(user);
    if (!canAssignDirect && !isCurrentAssignee) {
      throw new ForbiddenException('只有当前处理人或具备分配权限的用户才能转派');
    }
    if (record.assignedTeamId && dto.assignedToId) {
      const membership = await this.prisma.teamMember.findFirst({
        where: { teamId: record.assignedTeamId, userId: dto.assignedToId },
        select: { userId: true },
      });
      if (!membership) throw new ForbiddenException('转派目标必须是指派团队的成员');
    }
    const nextTeamId = dto.assignedTeamId === undefined ? record.assignedTeamId : dto.assignedTeamId ?? null;
    const nextUserId = dto.assignedToId === undefined ? record.assignedToId : dto.assignedToId ?? null;
    await this.validateAssignment(nextTeamId, nextUserId);

    const updated = await this.prisma.$transaction(async (tx: any) => {
      const result = await tx.record.update({
        where: { id },
        data: {
          ...(dto.assignedTeamId !== undefined ? { assignedTeamId: dto.assignedTeamId ?? null } : {}),
          ...(dto.assignedToId !== undefined ? { assignedToId: dto.assignedToId ?? null } : {}),
          updatedById: this.getActorUserId(user),
        },
        include: {
          assignedTeam: { select: { id: true, name: true, description: true } },
          assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
          createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
          updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        },
      });
      let transferTarget: string;
      if (dto.assignedTeamId) {
        transferTarget = `转派${entityDef.labelSingular}到团队`;
      } else if (dto.assignedToId) {
        transferTarget = `转派${entityDef.labelSingular}给成员`;
      } else {
        transferTarget = `转派${entityDef.labelSingular}回认领池`;
      }
      await tx.activity.create({
        data: {
          entityType: entityName,
          entityId: id,
          type: 'transfer',
          description: transferTarget,
          data: toJsonString({ user: { from: record.assignedToId, to: nextUserId }, team: { from: record.assignedTeamId, to: nextTeamId } }),
          userId: this.getActorUserId(user),
        },
      });
      return result;
    });
    return this.transformRecord(updated);
  }

  /** 是否具备实体动作权限（不抛错版本） */
  private hasEntityActionPermission(user: AuthenticatedUser, entityName: string, action: string): boolean {
    try {
      this.assertEntityActionPermission(user, entityName, action);
      return true;
    } catch {
      return false;
    }
  }
async rerouteRecord(
    entityName: string,
    id: string,
    user: AuthenticatedUser,
  ) {
    if (entityName !== 'Ticket') {
      throw new BadRequestException('仅工单支持路由重算');
    }
    const entityDef = await this.getEntityDef(entityName);
    await this.getRecordForUser(entityDef, id, user, 'assign');
    const result = await this.ticketRoutingService.routeTicket({
      ticketId: id,
      triggerType: 'manual',
      skipIfAssigned: false,
      operator: {
        id: this.getActorUserId(user),
        name: displayUser(user) || user.username || null,
      },
    });
    const refreshed = await this.prisma.record.findUnique({
      where: { id },
      include: {
        assignedTeam: { select: { id: true, name: true, description: true } },
        assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
      },
    });
    return {
      ...result,
      record: refreshed ? this.transformRecord(refreshed) : null,
    };
  }
async getRecordActivities(entityName: string, id: string, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    await this.getRecordForUser(entityDef, id, user, 'read');

    const activities = await this.prisma.activity.findMany({
      where: {
        entityType: entityName,
        entityId: id,
      },
      include: {
        user: {
          select: { id: true, username: true, firstName: true, lastName: true, avatar: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    // 客户 / 工单的活动记录额外串上关联方与在线咨询，看到的是完整往来而不是孤立字段变更
    const entityKey = String(entityDef.name).toLowerCase();
    if (entityKey === 'customer' || entityKey === 'ticket') {
      const linked =
        entityKey === 'customer'
          ? await this.getCustomerLinkedActivities(id)
          : await this.getTicketLinkedActivities(id);
      if (linked.length > 0) {
        return [...linked, ...activities]
          .sort(
            (a: any, b: any) =>
              new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          )
          .slice(0, 100);
      }
    }
    return activities;
  }

  /**
   * 客户关联活动：工单（创建/状态/状态变更）与在线咨询（发起/接入/结束/评价）。
   * 返回结构与 Activity 一致，直接并进活动时间线。
   */
  private async getCustomerLinkedActivities(customerId: string): Promise<any[]> {
    const entries: any[] = [];
    const labelOf = (
      fields: any[],
      fieldName: string,
      value: unknown,
    ): string => {
      const field = fields.find((item: any) => item.name === fieldName);
      const options = fromJsonString<{
        enumOptions?: Array<{ value: string; label: string }>;
      }>(field?.options ?? null, {});
      const matched = options.enumOptions?.find(
        (option) => option.value === String(value ?? ''),
      );
      return matched?.label ?? String(value ?? '');
    };

    const ticketEntity = await this.prisma.entityDef.findFirst({
      where: { name: 'Ticket' },
      include: { fields: true },
    });
    const tickets = ticketEntity
      ? await this.prisma.record.findMany({
          where: {
            entityId: ticketEntity.id,
            deletedAt: null,
            data: { contains: `"customerId":"${customerId}"` },
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      : [];
    const ticketFields: any[] = ticketEntity?.fields ?? [];
    const ticketNumberMap = new Map<string, string>();
    tickets.forEach((ticket: any) => {
      const data = fromJsonString<Record<string, any>>(ticket.data, {});
      const number = String(data.ticketNumber ?? '');
      ticketNumberMap.set(ticket.id, number);
      entries.push({
        id: `customer-ticket-create-${ticket.id}`,
        entityType: 'Customer',
        entityId: customerId,
        type: 'create',
        description: `创建工单 ${number}「${ticket.name}」· 状态：${labelOf(ticketFields, 'status', data.status)}`,
        data: null,
        userId: null,
        user: { username: '工单' },
        createdAt: ticket.createdAt,
      });
    });
    if (tickets.length > 0) {
      const ticketLogs = await this.prisma.activity.findMany({
        where: {
          entityType: 'Ticket',
          entityId: { in: tickets.map((ticket: any) => ticket.id) },
          type: 'update',
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
      });
      ticketLogs.forEach((log: any) => {
        const payload = fromJsonString<Record<string, any>>(log.data, {});
        const change = payload?.changes?.status as
          | { from?: unknown; to?: unknown }
          | undefined;
        if (!change) return;
        entries.push({
          id: `customer-ticket-status-${log.id}`,
          entityType: 'Customer',
          entityId: customerId,
          type: 'update',
          description: `工单 ${ticketNumberMap.get(log.entityId) ?? ''} 状态：${labelOf(
            ticketFields,
            'status',
            change.from,
          )} → ${labelOf(ticketFields, 'status', change.to)}`,
          data: null,
          userId: null,
          user: { username: '工单' },
          createdAt: log.createdAt,
        });
      });
    }

    const sessionWhere: any = tickets.length
      ? {
          OR: [
            { customerId },
            { ticketId: { in: tickets.map((ticket: any) => ticket.id) } },
          ],
        }
      : { customerId };
    const sessions = await this.prisma.chatSession.findMany({
      where: sessionWhere,
      orderBy: { queuedAt: 'desc' },
      take: 20,
      include: { agent: true },
    });
    entries.push(...this.sessionActivityEntries(sessions, 'Customer', customerId));
    return entries;
  }

  /**
   * 工单关联活动：与工单相关的在线咨询（发起/接入/结束/评价）+ 客户资料变更，
   * 让工单的活动记录和客户视图一样能看到完整往来。
   */
  private async getTicketLinkedActivities(ticketId: string): Promise<any[]> {
    const entries: any[] = [];
    const ticket = await this.prisma.record.findUnique({ where: { id: ticketId } });
    const ticketData = ticket
      ? fromJsonString<Record<string, any>>(ticket.data, {})
      : {};
    const customerId = ticketData.customerId ? String(ticketData.customerId) : '';

    const sessionWhere: any = customerId
      ? { OR: [{ ticketId }, { customerId }] }
      : { ticketId };
    const sessions = await this.prisma.chatSession.findMany({
      where: sessionWhere,
      orderBy: { queuedAt: 'desc' },
      take: 20,
      include: { agent: true },
    });
    entries.push(...this.sessionActivityEntries(sessions, 'Ticket', ticketId));

    if (customerId) {
      const customerEntity = await this.prisma.entityDef.findFirst({
        where: { name: 'Customer', tenantId: ticket?.tenantId ?? undefined },
        include: { fields: true },
      });
      const customer = await this.prisma.record.findUnique({ where: { id: customerId } });
      const customerName = customer?.name ?? '';
      const customerLogs = await this.prisma.activity.findMany({
        where: {
          entityType: 'Customer',
          entityId: customerId,
          type: { in: ['create', 'update', 'delete'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });
      entries.push({
        id: `ticket-customer-ref-${customerId}`,
        entityType: 'Ticket',
        entityId: ticketId,
        type: 'create',
        description: `关联客户「${customerName}」`,
        data: null,
        userId: null,
        user: { username: '客户' },
        createdAt: customer?.createdAt ?? (ticket?.createdAt ?? new Date()),
      });
      customerLogs.forEach((log: any) => {
        const payload = fromJsonString<Record<string, any>>(log.data, {});
        const changes = payload?.changes as
          | Record<string, { from?: unknown; to?: unknown }>
          | undefined;
        const diffText = changes
          ? Object.entries(changes)
              .map(
                ([fieldName, change]) =>
                  `${this.fieldLabelOf(customerEntity?.fields ?? [], fieldName)} ${
                    this.fieldValueText(customerEntity?.fields ?? [], fieldName, change.from)
                  } → ${this.fieldValueText(customerEntity?.fields ?? [], fieldName, change.to)}`,
              )
              .join('，')
          : '';
        const description =
          log.type === 'create'
            ? `客户资料：新建客户「${customerName}」`
            : log.type === 'delete'
              ? `客户资料：删除客户「${customerName}」`
              : `客户资料更新${diffText ? `：${diffText}` : ''}`;
        entries.push({
          id: `ticket-customer-log-${log.id}`,
          entityType: 'Ticket',
          entityId: ticketId,
          type: log.type === 'delete' ? 'delete' : 'update',
          description,
          data: null,
          userId: null,
          user: { username: '客户' },
          createdAt: log.createdAt,
        });
      });
    }
    return entries;
  }

  /** 在线咨询事件（发起 / 接入 / 结束 / 评价）转成活动条目 */
  private sessionActivityEntries(
    sessions: any[],
    entityType: string,
    entityId: string,
  ): any[] {
    const entries: any[] = [];
    const statusLabel = (status: string): string =>
      status === 'waiting'
        ? '排队中'
        : status === 'serving'
          ? '接待中'
          : status === 'closed'
            ? '已结束'
            : status;
    const closedByLabel = (value: string | null): string =>
      value === 'visitor' ? '访客结束' : value === 'system' ? '系统结束' : '客服结束';
    sessions.forEach((session: any) => {
      const subject = session.subject ? `（${session.subject}）` : '';
      const preview = session.lastMessagePreview
        ? ` · 最新消息：${String(session.lastMessagePreview).slice(0, 40)}`
        : '';
      entries.push({
        id: `${entityType}-chat-${session.id}`,
        entityType,
        entityId,
        type: 'create',
        description: `发起在线咨询${subject}${preview} · 当前：${statusLabel(session.status)}`,
        data: null,
        userId: null,
        user: { username: '在线咨询' },
        createdAt: session.queuedAt,
      });
      if (session.acceptedAt) {
        const agentName = session.agent
          ? [session.agent.lastName, session.agent.firstName].filter(Boolean).join('') ||
            session.agent.username
          : '';
        entries.push({
          id: `${entityType}-chat-accept-${session.id}`,
          entityType,
          entityId,
          type: 'update',
          description: `客服${agentName ? ` ${agentName} ` : ''}接入会话`,
          data: null,
          userId: null,
          user: { username: '在线咨询' },
          createdAt: session.acceptedAt,
        });
      }
      if (session.closedAt) {
        entries.push({
          id: `${entityType}-chat-close-${session.id}`,
          entityType,
          entityId,
          type: 'update',
          description: `会话结束 · ${closedByLabel(session.closedByType)}`,
          data: null,
          userId: null,
          user: { username: '在线咨询' },
          createdAt: session.closedAt,
        });
      }
      if (session.rating) {
        entries.push({
          id: `${entityType}-chat-rating-${session.id}`,
          entityType,
          entityId,
          type: 'update',
          description: `访客评价 ${session.rating} 星${
            session.ratingComment ? `：${session.ratingComment}` : ''
          }`,
          data: null,
          userId: null,
          user: { username: '在线咨询' },
          createdAt: session.closedAt ?? session.lastMessageAt,
        });
      }
    });
    return entries;
  }

  private fieldLabelOf(fields: any[], fieldName: string): string {
    return fields.find((field: any) => field.name === fieldName)?.label ?? fieldName;
  }

  private fieldValueText(fields: any[], fieldName: string, value: unknown): string {
    if (value === null || value === undefined || value === '') return '-';
    const field = fields.find((item: any) => item.name === fieldName);
    if (field?.type === 'enum' || field?.type === 'multiEnum') {
      const options = fromJsonString<{
        enumOptions?: Array<{ value: string; label: string }>;
      }>(field.options ?? null, {});
      const list = Array.isArray(value) ? value : [value];
      return list
        .map((item) => options.enumOptions?.find((o) => o.value === String(item))?.label ?? String(item))
        .join(', ');
    }
    return String(value);
  }

  async getSyncedRecords(
    entityName: string,
    recordId: string,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);
    await this.getRecordForUser(entityDef, recordId, user, 'read');
    const record = await this.prisma.record.findUnique({
      where: { id: recordId },
    });
    if (!record || record.entityId !== entityDef.id) {
      throw new NotFoundException('记录不存在');
    }
    // SQLite 下 data 为 String 类型，使用 contains 匹配 sourceEntity 和 sourceRecordId
    const sourceEntityPattern = `"sourceEntity":"${entityName}"`;
    const sourceRecordIdPattern = `"sourceRecordId":"${recordId}"`;
    const activities = await this.prisma.activity.findMany({
      where: {
        type: 'create',
        AND: [
          { data: { contains: sourceEntityPattern } },
          { data: { contains: sourceRecordIdPattern } },
        ],
      },
    });
    // 按实体分组
    const entityMap = new Map<
      string,
      { entityName: string; entityLabel: string; count: number }
    >();
    for (const act of activities) {
      const key = act.entityType;
      if (!entityMap.has(key)) {
        let entityLabel = key;
        try {
          const targetEntity = await this.prisma.entityDef.findFirst({
            where: { name: key },
            select: { labelSingular: true, label: true },
          });
          entityLabel =
            targetEntity?.labelSingular ||
            targetEntity?.label ||
            key;
        } catch {
          // 实体可能已删除，使用 entityType 作为 label
        }
        entityMap.set(key, {
          entityName: key,
          entityLabel,
          count: 0,
        });
      }
      entityMap.get(key)!.count++;
    }
    return Array.from(entityMap.values());
  }
async duplicateRecord(entityName: string, id: string, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    const original = await this.getRecordForUser(entityDef, id, user, 'read');

    const originalData = fromJsonString<Record<string, unknown>>(original.data as string, {});
    const data: Record<string, unknown> = { ...originalData };

    // 移除自动编号字段 (复制时重新生成)
    for (const field of entityDef.fields) {
      if (field.type === 'autoNumber') {
        delete data[field.name];
      }
    }

    return this.createRecordInternal(
      entityDef,
      {
        name: `${original.name} (副本)`,
        data,
        assignedTeamId: original.assignedTeamId ?? undefined,
        assignedToId: original.assignedToId ?? undefined,
      },
      user,
    );
  }

  async batchUpdateRecords(
    entityName: string,
    ids: string[],
    fieldUpdates: Record<string, unknown>,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);
    if (!ids || ids.length === 0) {
      throw new BadRequestException('请选择要更新的记录');
    }
    if (!fieldUpdates || Object.keys(fieldUpdates).length === 0) {
      throw new BadRequestException('请指定要更新的字段和值');
    }
    const fieldMap = this.buildFieldMap(entityDef);
    const cleanUpdates: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fieldUpdates)) {
      const field = fieldMap.get(key);
      if (!field) continue;
      if (field.type === 'autoNumber') continue;
      cleanUpdates[key] = value;
    }
    if (Object.keys(cleanUpdates).length === 0) {
      throw new BadRequestException('没有合法的字段可更新');
    }
    const results: { id: string; success: boolean; error?: string }[] = [];
    for (const id of ids) {
      try {
        const record = await this.getRecordForUser(entityDef, id, user, 'update');
        const existingData = fromJsonString<Record<string, unknown>>(record.data as string, {});
        const mergedData = { ...existingData, ...cleanUpdates };
        const errors = this.validateDataFields(entityDef, mergedData, false);
        if (errors.length > 0) {
          results.push({ id, success: false, error: errors.map((e) => e.message).join(', ') });
          continue;
        }
        const uniqueErrors = await this.validateUniqueFields(entityDef, mergedData, id);
        if (uniqueErrors.length > 0) {
          results.push({ id, success: false, error: uniqueErrors.map((e) => e.message).join('; ') });
          continue;
        }
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        for (const key of Object.keys(cleanUpdates)) {
          changes[key] = { from: existingData[key], to: cleanUpdates[key] };
        }
        await this.prisma.$transaction(async (tx: any) => {
          await tx.record.update({
            where: { id },
            data: {
              data: toJsonString(mergedData),
              updatedById: this.getActorUserId(user),
            },
          });
          await tx.activity.create({
            data: {
              entityType: entityName,
              entityId: id,
              type: 'update',
              description: `批量更新${entityDef.labelSingular}字段`,
              data: toJsonString({ changes, batch: true }),
              userId: this.getActorUserId(user),
            },
          });
        });
        results.push({ id, success: true });
      } catch (e: any) {
        results.push({ id, success: false, error: e?.message ?? '更新失败' });
      }
    }
    const successCount = results.filter((r) => r.success).length;
    const failCount = results.length - successCount;
    return {
      total: ids.length,
      success: successCount,
      fail: failCount,
      details: failCount > 0 ? results : undefined,
    };
  }

  async remindRecord(entityName: string, id: string, reason: string | undefined, user: AuthenticatedUser) {
    const entityDef = await this.getEntityDef(entityName);
    await this.getRecordForUser(entityDef, id, user, 'read');
    const record = await this.prisma.record.findUnique({
      where: { id },
      include: {
        assignedTo: {
          select: { id: true, username: true, firstName: true, lastName: true },
        },
        assignedTeam: {
          select: {
            id: true,
            name: true,
            description: true,
            members: {
              include: {
                user: {
                  select: { id: true, username: true, firstName: true, lastName: true },
                },
              },
            },
          },
        },
      },
    });
    if (!record || record.entityId !== entityDef.id) {
      throw new NotFoundException('记录不存在');
    }
    if (!record.assignedToId && !record.assignedTeamId) {
      throw new BadRequestException('该工单尚未分配，无法催办');
    }
    const receiverIds = new Set<string>();
    if (record.assignedToId) receiverIds.add(record.assignedToId);
    if (record.assignedTeam?.members) {
      for (const m of record.assignedTeam.members) {
        receiverIds.add(m.userId);
      }
    }
    receiverIds.delete(user.id);
    const recordName = record.name || id;
    const userName = user.firstName && user.lastName
      ? `${user.lastName}${user.firstName}`
      : user.username;
    const message = reason
      ? `${userName}催办「${recordName}」：${reason}`
      : `${userName}催办「${recordName}」，请及时处理`;
    await this.prisma.$transaction(async (tx: any) => {
      await tx.activity.create({
        data: {
          entityType: entityName,
          entityId: id,
          type: 'workflow',
          description: `发起催办${reason ? '：' + reason : ''}`,
          data: toJsonString({
            notifiedUsers: Array.from(receiverIds),
            reason,
          }),
          userId: this.getActorUserId(user),
        },
      });
    });
    await this.notificationsService.notifyRecordReminder({
      userIds: Array.from(receiverIds),
      entityName,
      recordId: id,
      recordName,
      byUserId: user.id,
      message,
      reason,
    });
    return {
      notified: Array.from(receiverIds).length,
      receivers: Array.from(receiverIds),
    };
  }

  async exportRecords(
    entityName: string,
    query: QueryRecordsDto,
    user: AuthenticatedUser,
    fieldList?: string[],
    ids?: string[],
  ): Promise<{ filename: string; content: Buffer; mimeType: string }> {
    const entityDef = await this.getEntityDef(entityName);
    const conditions: RecordWhereInput[] = [];
    await this.applyDataScope(conditions, user, entityName, 'read', query.scope);

    if (query.search) {
      conditions.push({
        OR: [{ name: { contains: query.search } }, { data: { contains: query.search } }],
      });
    }
    const dataFilters = (query.filters ?? []).filter((filter) => !SYSTEM_FIELDS.has(filter.field));
    for (const filter of query.filters ?? []) {
      if (SYSTEM_FIELDS.has(filter.field)) {
        conditions.push(buildWhereClause([filter]) as RecordWhereInput);
      }
    }
    if (ids && ids.length > 0) {
      conditions.push({ id: { in: ids } });
    }

    let records = await this.prisma.record.findMany({
      where: {
        entityId: entityDef.id,
        deletedAt: null,
        ...(conditions.length > 0 ? { AND: conditions } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (dataFilters.length > 0) {
      records = records.filter((record: { data: unknown }) =>
        dataFilters.every((filter) => this.matchesDataFilter(record.data, filter, entityDef.fields)),
      );
    }

    const workbook = new Workbook();
    const sheet = workbook.addWorksheet(entityDef.labelPlural || entityDef.label);

    // 根据 fieldList 决定导出的字段；未提供则导出全部
    const exportFields = fieldList && fieldList.length > 0
      ? entityDef.fields.filter((f) => fieldList.includes(f.name))
      : entityDef.fields;
    const includeSystem = !fieldList || fieldList.length === 0 || fieldList.includes('name');
    const includeCreatedAt = !fieldList || fieldList.length === 0 || fieldList.includes('createdAt');
    const includeUpdatedAt = !fieldList || fieldList.length === 0 || fieldList.includes('updatedAt');

    const columns: Array<{ key: string; header: string }> = [];
    if (includeSystem) columns.push({ key: 'name', header: '名称' });
    columns.push(...exportFields.map((field) => ({ key: field.name, header: field.label || field.name })));
    if (includeCreatedAt) columns.push({ key: 'createdAt', header: '创建时间' });
    if (includeUpdatedAt) columns.push({ key: 'updatedAt', header: '更新时间' });

    sheet.columns = columns.map((column) => ({
      ...column,
      width: Math.max(14, Math.min(32, column.header.length * 2 + 8)),
    }));
    for (const record of records) {
      const data = fromJsonString<Record<string, unknown>>(record.data as string, {});
      const row: Record<string, unknown> = {};
      if (includeSystem) row.name = record.name;
      for (const field of exportFields) row[field.name] = this.excelValue(data[field.name], field);
      if (includeCreatedAt) row.createdAt = record.createdAt;
      if (includeUpdatedAt) row.updatedAt = record.updatedAt;
      sheet.addRow(row);
    }
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    const safeName = (entityDef.labelPlural || entityDef.name).replace(/[\\/:*?"<>|]/g, '_');
    return {
      filename: `${safeName}_导出_${new Date().toISOString().slice(0, 10)}.xlsx`,
      content,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  async previewImport(
    entityName: string,
    file: Express.Multer.File,
    user: AuthenticatedUser,
  ) {
    const parsed = await this.parseImportFile(entityName, file);
    const entityDef = await this.getEntityDef(entityName);
    const errors: Array<{ row: number; field?: string; message: string }> = [];
    const previewRows: Array<Record<string, unknown>> = [];
    for (let index = 0; index < parsed.rows.length; index += 1) {
      const row = parsed.rows[index];
      try {
        const prepared = await this.prepareCreateData(entityDef, { name: row.name as string | undefined, data: row.data }, user);
        if (previewRows.length < 20) previewRows.push({ name: prepared.name, ...prepared.data });
      } catch (error) {
        const payload = error as { response?: { errors?: Array<{ field?: string; message: string }> }; message?: string };
        const rowErrors = payload.response?.errors;
        if (rowErrors?.length) {
          rowErrors.forEach((item) => errors.push({ row: index + 2, ...item }));
        } else {
          errors.push({ row: index + 2, message: payload.message ?? '字段校验失败' });
        }
      }
    }
    return {
      headers: parsed.headers,
      totalRows: parsed.rows.length,
      previewRows,
      errors,
      canImport: parsed.rows.length > 0 && errors.length === 0,
    };
  }

  async importRecords(
    entityName: string,
    file: Express.Multer.File,
    user: AuthenticatedUser,
  ) {
    const entityDef = await this.getEntityDef(entityName);
    const parsed = await this.parseImportFile(entityName, file);
    if (parsed.rows.length === 0) throw new BadRequestException('Excel 中没有可导入的数据行');
    if (parsed.rows.length > 10000) throw new BadRequestException('单次最多导入 10000 条记录');

    const preparedRows: Array<{ name: string; data: Record<string, unknown>; namePending: boolean }> = [];
    const errors: Array<{ row: number; field?: string; message: string }> = [];
    const autoNumberFields = entityDef.fields.filter((field) => field.type === 'autoNumber');
    const existingRecordCount = autoNumberFields.length
      ? await this.prisma.record.count({ where: { entityId: entityDef.id, deletedAt: null } })
      : 0;
    for (let index = 0; index < parsed.rows.length; index += 1) {
      try {
        const row = {
          name: parsed.rows[index].name,
          data: { ...parsed.rows[index].data },
        };
        autoNumberFields.forEach((field) => {
          if (row.data[field.name] != null && row.data[field.name] !== '') return;
          const options = fromJsonString<FieldOptions>(field.options as string | null, {});
          const prefix = options.autoNumberPrefix ?? field.name.toUpperCase().slice(0, 3);
          const padding = options.autoNumberPadding ?? 6;
          row.data[field.name] = `${prefix}-${String(existingRecordCount + index + 1).padStart(padding, '0')}`;
        });
        preparedRows.push(await this.prepareCreateData(entityDef, row, user));
      } catch (error) {
        const payload = error as { response?: { errors?: Array<{ field?: string; message: string }> }; message?: string };
        const rowErrors = payload.response?.errors;
        if (rowErrors?.length) {
          rowErrors.forEach((item) => errors.push({ row: index + 2, ...item }));
        } else {
          errors.push({ row: index + 2, message: payload.message ?? '字段校验失败' });
        }
      }
    }
    if (errors.length > 0) {
      throw new BadRequestException({
        message: `导入校验失败，共 ${errors.length} 个错误`,
        errors: errors.slice(0, 100),
      });
    }

    const created = await this.prisma.$transaction(async (tx: any) => {
      const results: any[] = [];
      for (const prepared of preparedRows) {
        const record = await tx.record.create({
          data: {
            entityId: entityDef.id,
            name: prepared.name,
            data: toJsonString(prepared.data),
            createdById: this.getActorUserId(user),
            updatedById: this.getActorUserId(user),
          },
        });
        if (prepared.namePending) {
          await tx.record.update({ where: { id: record.id }, data: { name: record.id } });
          record.name = record.id;
        }
        await tx.activity.create({
          data: {
            entityType: entityName,
            entityId: record.id,
            type: 'create',
            description: `导入${entityDef.labelSingular}`,
            userId: this.getActorUserId(user),
          },
        });
        results.push(record);
      }
      return results;
    });
    return { success: true, count: created.length, message: `成功导入 ${created.length} 条记录` };
  }

  private async parseImportFile(
    entityName: string,
    file: Express.Multer.File,
  ): Promise<{
    headers: string[];
    rows: Array<{ name?: string; data: Record<string, unknown> }>;
  }> {
    const entityDef = await this.getEntityDef(entityName);
    const workbook = await loadExcelWorkbook(file);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('Excel 中没有工作表');
    const headerValues = (sheet.getRow(1).values as unknown[]).slice(1);
    const headers = headerValues.map((value) => String(value ?? '').trim());
    if (headers.length === 0 || headers.every((header) => !header)) {
      throw new BadRequestException('Excel 第一行必须是字段名称');
    }
    const fieldByHeader = new Map<string, string>();
    fieldByHeader.set('名称', 'name');
    fieldByHeader.set('name', 'name');
    for (const field of entityDef.fields) {
      fieldByHeader.set(field.name, field.name);
      fieldByHeader.set(field.label, field.name);
    }
    const mapped = headers.map((header) => fieldByHeader.get(header));
    if (!mapped.some(Boolean)) {
      throw new BadRequestException('未找到可匹配的实体字段，请使用字段名或字段标签作为表头');
    }
    const fieldsByName = new Map(entityDef.fields.map((field) => [field.name, field]));
    const rows: Array<{ name?: string; data: Record<string, unknown> }> = [];
    for (let rowIndex = 2; rowIndex <= sheet.rowCount; rowIndex += 1) {
      const values = (sheet.getRow(rowIndex).values as unknown[]).slice(1);
      if (values.every((value) => value == null || String(value).trim() === '')) continue;
      const data: Record<string, unknown> = {};
      let name: string | undefined;
      mapped.forEach((fieldName, columnIndex) => {
        if (!fieldName) return;
        const value = this.normalizeImportValue(values[columnIndex], fieldsByName.get(fieldName));
        if (fieldName === 'name') name = value == null ? undefined : String(value);
        else data[fieldName] = value;
      });
      rows.push({ name, data });
    }
    return { headers, rows };
  }

  private normalizeImportValue(value: unknown, field?: FieldDef): unknown {
    if (value == null || value === '') return value;
    if (!field) return value;
    if (['int', 'float', 'currency'].includes(field.type)) {
      const numberValue = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
      return Number.isFinite(numberValue) ? numberValue : value;
    }
    if (field.type === 'bool') {
      if (typeof value === 'boolean') return value;
      return ['true', '1', '是', '是的', 'yes', 'y'].includes(String(value).toLowerCase());
    }
    return value instanceof Date ? value.toISOString() : value;
  }

  private excelValue(value: unknown, field?: FieldDef): unknown {
    if (value == null || value === '') return '';
    if (!field) {
      if (Array.isArray(value) || typeof value === 'object') return JSON.stringify(value);
      return value;
    }
    const parsedOptions = fromJsonString<FieldOptions>(field.options as string | null, {});
    const opts = parsedOptions.enumOptions ?? [];
    switch (field.type) {
      case 'enum': {
        const opt = opts.find((o) => o.value === String(value));
        return opt ? opt.label : String(value);
      }
      case 'multiEnum': {
        const arr = Array.isArray(value) ? value : [value];
        return arr.map((v) => {
          const opt = opts.find((o) => o.value === String(v));
          return opt ? opt.label : String(v);
        }).join(', ');
      }
      case 'bool':
        return value ? '是' : '否';
      case 'currency': {
        const num = Number(value);
        return isNaN(num) ? '' : `¥${num.toFixed(2)}`;
      }
      case 'json':
        return typeof value === 'string' ? value : JSON.stringify(value);
      default:
        if (Array.isArray(value) || typeof value === 'object') return JSON.stringify(value);
        return value;
    }
  }
private async getEntityDef(entityName: string) {
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: entityName },
      include: { fields: { orderBy: { order: 'asc' } } },
    });
    if (!entity) {
      throw new NotFoundException(`实体 '${entityName}' 不存在`);
    }
    if (!entity.isActive) {
      throw new BadRequestException(`实体 '${entityName}' 已停用`);
    }
    return entity;
  }
private async prepareCreateData(
    entityDef: { id: string; labelSingular: string; fields: FieldDef[] },
    dto: {
      name?: string;
      data: Record<string, unknown>;
      assignedTeamId?: string;
      assignedToId?: string;
    },
    user: AuthenticatedUser,
    opts?: { excludeRecordId?: string },
  ): Promise<{ name: string; namePending: boolean; data: Record<string, unknown> }> {
    const fieldMap = this.buildFieldMap(entityDef);
    const data: Record<string, unknown> = {};

    // 仅保留已定义字段
    for (const field of entityDef.fields) {
      if (field.name in dto.data) {
        data[field.name] = dto.data[field.name];
      }
    }

    // 应用默认值
    this.applyDefaultValues(entityDef.fields, data);
    for (const field of entityDef.fields) {
      if (field.type === 'autoNumber' && (data[field.name] == null || data[field.name] === '')) {
        data[field.name] = await this.generateAutoNumber(entityDef.id, field);
      }
    }

    // 字段基础校验
    const errors = this.validateDataFields(entityDef, data, false);
    if (errors.length > 0) {
      throw new BadRequestException({ message: '字段校验失败', errors });
    }

    // 唯一性校验 (isUnique=true 的字段，先可见性过滤，再查库比较)
    const uniqueErrors = await this.validateUniqueFields(
      entityDef,
      data,
      opts?.excludeRecordId ?? null,
    );
    if (uniqueErrors.length > 0) {
      throw new BadRequestException({ message: '字段校验失败', errors: uniqueErrors });
    }

    // 推导 name
    let name = dto.name ?? '';
    let namePending = false;
    if (!name) {
      if ('name' in data && typeof data.name === 'string' && data.name) {
        name = data.name;
      } else {
        const varcharField = entityDef.fields.find((f) => f.type === 'varchar');
        if (varcharField && data[varcharField.name] != null && String(data[varcharField.name]) !== '') {
          name = String(data[varcharField.name]);
        } else {
          // 使用记录 ID (创建后回填)
          namePending = true;
          name = '';
        }
      }
    }

    return { name, namePending, data };
  }

  /**
   * 对所有 isUnique=true 且当前可见的字段执行唯一性查库校验。
   * 自定义字段值统一存在 Record.data JSON 中，SQLite/PostgreSQL 都用 contains + 应用层
   * 二次校验保证不被 JSON 序列化顺序/空格差异绕过。
   */
  private async validateUniqueFields(
    entityDef: { id: string; fields: FieldDef[] },
    data: Record<string, unknown>,
    excludeRecordId: string | null,
  ): Promise<Array<{ field: string; message: string }>> {
    const errors: Array<{ field: string; message: string }> = [];

    const uniqueFields = entityDef.fields.filter((f) => f.isUnique);
    if (uniqueFields.length === 0) return errors;

    for (const field of uniqueFields) {
      const options = fromJsonString<FieldOptions | null>(field.options as string | null, null);
      // 字段不可见时跳过唯一性约束 (与 validateDataFields 保持一致)
      if (!this.isFieldVisible(options?.visibilityRule, data)) continue;

      const value = data[field.name];
      // 空值不做唯一性校验 (多数业务场景允许空值重复)
      if (
        value === undefined ||
        value === null ||
        value === '' ||
        (Array.isArray(value) && value.length === 0)
      ) {
        continue;
      }

      // 作为 JSON 字符串的键值片段进行子串预过滤，再在应用层做精确值比较
      const valueFragment =
        JSON.stringify({ [field.name]: value }).slice(1, -1); // 去掉首尾 {}
      const baseWhere: any = {
        entityId: entityDef.id,
        deletedAt: null,
        data: { contains: valueFragment },
      };
      if (excludeRecordId) baseWhere.id = { not: excludeRecordId };

      const candidates = await this.prisma.record.findMany({
        where: baseWhere,
        select: { id: true, data: true },
      });

      for (const candidate of candidates) {
        const existingData = fromJsonString<Record<string, unknown>>(
          candidate.data as string,
          {},
        );
        if (this.valuesEqualForUnique(value, existingData[field.name])) {
          errors.push({
            field: field.name,
            message: `「${field.label}」已被使用，不能重复`,
          });
          break;
        }
      }
    }

    return errors;
  }

  private valuesEqualForUnique(left: unknown, right: unknown): boolean {
    if (left === right) return true;
    if (left == null || right == null) return false;
    // 字符串忽略前后空白
    if (typeof left === 'string' && typeof right === 'string') {
      return left.trim() === right.trim();
    }
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch {
      return String(left) === String(right);
    }
  }

  private async createRecordInternal(
    entityDef: {
      id: string;
      name: string;
      labelSingular: string;
      fields: FieldDef[];
    },
    dto: {
      name?: string;
      data: Record<string, unknown>;
      assignedTeamId?: string;
      assignedToId?: string;
      syncTargets?: SyncRecordTargetDto[];
    },
    user: AuthenticatedUser,
  ) {
    if (dto.assignedTeamId !== undefined || dto.assignedToId !== undefined) {
      this.assertEntityActionPermission(user, entityDef.name, 'assign');
      await this.validateAssignmentForUser(
        entityDef.name,
        dto.assignedTeamId,
        dto.assignedToId,
        user,
      );
    }
    const prepared = await this.prepareCreateData(entityDef, dto, user);
    const preparedSyncTargets = await this.prepareSyncTargets(
      entityDef.name,
      dto.syncTargets,
      user,
    );

    const { record, syncedRecords } = await this.prisma.$transaction(
      async (tx: any) => {
        const created = await tx.record.create({
          data: {
            entityId: entityDef.id,
            name: prepared.name || '__PENDING__',
            data: toJsonString(prepared.data),
            createdById: this.getActorUserId(user),
            updatedById: this.getActorUserId(user),
            assignedTeamId: dto.assignedTeamId ?? null,
            assignedToId: dto.assignedToId ?? null,
          },
          include: {
            assignedTeam: {
              select: { id: true, name: true, description: true },
            },
            assignedTo: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
            createdBy: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
            updatedBy: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
          },
        });

        // 若 name 待定, 使用记录 ID 回填
        if (prepared.namePending) {
          await tx.record.update({
            where: { id: created.id },
            data: { name: created.id },
          });
          created.name = created.id;
        }

        await tx.activity.create({
          data: {
            entityType: entityDef.name,
            entityId: created.id,
            type: 'create',
            description: `创建${entityDef.labelSingular}`,
            userId: this.getActorUserId(user),
          },
        });

        const createdSyncRecords = await this.createSynchronizedRecords(
          tx,
          preparedSyncTargets,
          user,
          {
            entityName: entityDef.name,
            entityLabel: entityDef.labelSingular,
            recordId: created.id,
          },
        );

        return { record: created, syncedRecords: createdSyncRecords };
      },
    );

    if (entityDef.name === 'Ticket') {
      let finalRecord: typeof record = record;
      try {
        const routing = await this.ticketRoutingService.routeTicket({
          ticketId: record.id,
          triggerType: 'create',
          skipIfAssigned: true,
          operator: {
            id: this.getActorUserId(user),
            name: displayUser(user) || user.username || null,
          },
        });
        if (routing.matched) {
          const refreshed = await this.prisma.record.findUnique({
            where: { id: record.id },
            include: {
              assignedTeam: { select: { id: true, name: true, description: true } },
              assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
              createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
              updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
            },
          });
          if (refreshed) finalRecord = refreshed;
        }
      } catch (error) {
        // 路由失败不能影响工单创建与后续通知
        this.logger.warn(
          `工单 ${record.id} 自动路由失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await this.notificationsService.notifyTicketCreated({
        id: finalRecord.id,
        name: finalRecord.name,
        data: prepared.data,
        assignedTeamId: finalRecord.assignedTeamId ?? null,
        assignedToId: finalRecord.assignedToId ?? null,
      });
      return {
        ...this.transformRecord(finalRecord),
        syncedRecords,
      };
    }

    return {
      ...this.transformRecord(record),
      syncedRecords,
    };
  }

  private async prepareSyncTargets(
    sourceEntityName: string,
    targets: SyncRecordTargetDto[] | undefined,
    user: AuthenticatedUser,
  ): Promise<PreparedSyncTarget[]> {
    if (!targets || targets.length === 0) return [];

    const seen = new Set<string>();
    const preparedTargets: PreparedSyncTarget[] = [];
    for (const target of targets) {
      const entityName = target.entityName.trim();
      if (!entityName) {
        throw new BadRequestException('同步目标实体不能为空');
      }
      if (entityName === sourceEntityName) {
        throw new BadRequestException('不能将记录同步到当前实体');
      }
      if (seen.has(entityName)) {
        throw new BadRequestException(`同步目标实体 '${entityName}' 重复`);
      }
      seen.add(entityName);
      this.assertCanCreateEntity(user, entityName);

      const entityDef = await this.getEntityDef(entityName);
      const prepared = await this.prepareCreateData(
        entityDef,
        { data: target.data ?? {} },
        user,
      );
      preparedTargets.push({ entityDef, prepared });
    }
    return preparedTargets;
  }

  private assertCanCreateEntity(
    user: AuthenticatedUser,
    entityName: string,
  ): void {
    if (user.roles.includes('admin')) {
      return;
    }
    const allowed = user.permissions.some(
      (permission) =>
        (permission.entity === entityName || permission.entity === '*') &&
        (permission.action === 'create' || permission.action === '*'),
    );
    if (!allowed) {
      throw new ForbiddenException(
        `权限不足，无法向实体 '${entityName}' 同步创建记录`,
      );
    }
  }

  private async createSynchronizedRecords(
    tx: any,
    targets: PreparedSyncTarget[],
    user: AuthenticatedUser,
    source: {
      entityName: string;
      entityLabel: string;
      recordId: string;
    },
  ): Promise<
    Array<{
      entityName: string;
      entityLabel: string;
      id: string;
      name: string;
    }>
  > {
    const results: Array<{
      entityName: string;
      entityLabel: string;
      id: string;
      name: string;
    }> = [];

    for (const target of targets) {
      const created = await tx.record.create({
        data: {
          entityId: target.entityDef.id,
          name: target.prepared.name || '__PENDING__',
          data: toJsonString(target.prepared.data),
          createdById: this.getActorUserId(user),
          updatedById: this.getActorUserId(user),
        },
      });
      if (target.prepared.namePending) {
        await tx.record.update({
          where: { id: created.id },
          data: { name: created.id },
        });
        created.name = created.id;
      }
      await tx.activity.create({
        data: {
          entityType: target.entityDef.name,
          entityId: created.id,
          type: 'create',
          description: `从${source.entityLabel}同步创建${target.entityDef.labelSingular}`,
          data: toJsonString({
            sourceEntity: source.entityName,
            sourceRecordId: source.recordId,
          }),
          userId: this.getActorUserId(user),
        },
      });
      results.push({
        entityName: target.entityDef.name,
        entityLabel: target.entityDef.labelSingular,
        id: created.id,
        name: created.name,
      });
    }

    return results;
  }
private validateDataFields(
    entityDef: { fields: FieldDef[] },
    data: Record<string, unknown>,
    isUpdate: boolean,
  ): Array<{ field: string; message: string }> {
    const errors: Array<{ field: string; message: string }> = [];

    for (const field of entityDef.fields) {
      if (isUpdate && !(field.name in data)) continue;

      const value = data[field.name];
      const options = fromJsonString<FieldOptions | null>(field.options as string | null, null);

      if (!this.isFieldVisible(options?.visibilityRule, data)) {
        continue;
      }

      // 对 enum/multiEnum 字段，如果配置了 optionFilterRule，需检查值是否在允许范围内
      if (
        (field.type === 'enum' || field.type === 'multiEnum') &&
        options?.optionFilterRule &&
        options?.enumOptions
      ) {
        const allowedValues = this.getFilteredEnumValues(
          options.optionFilterRule,
          data,
          options.enumOptions,
        );
        const error = validateFieldValue(field.type, value, {
          isRequired: field.isRequired,
          enumOptions: allowedValues.map((v) => ({ value: v, label: v })),
        });
        if (error) {
          errors.push({ field: field.name, message: error });
        }
        continue;
      }

      const error = validateFieldValue(field.type, value, {
        isRequired: field.isRequired,
        maxLength: field.maxLength,
        minLength: field.minLength,
        validationPattern: field.validationPattern,
        enumOptions: options?.enumOptions,
      });

      if (error) {
        errors.push({ field: field.name, message: error });
      }
    }

    return errors;
  }

  private isFieldVisible(
    rule: FieldOptions['visibilityRule'],
    data: Record<string, unknown>,
  ): boolean {
    if (!rule || rule.conditions.length === 0) return true;

    const isEmpty = (value: unknown) =>
      value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0);
    const valuesEqual = (left: unknown, right: unknown) => {
      if (Array.isArray(left) || Array.isArray(right)) {
        return JSON.stringify(left) === JSON.stringify(right);
      }
      if (left === right) return true;
      if (left == null || right == null) return false;
      return String(left) === String(right);
    };

    const matches = rule.conditions.map((condition) => {
      const currentValue = data[condition.field];
      switch (condition.operator) {
        case 'equals':
          return valuesEqual(currentValue, condition.value);
        case 'notEquals':
          return !valuesEqual(currentValue, condition.value);
        case 'includes':
          return Array.isArray(currentValue)
            ? currentValue.some((item) =>
                valuesEqual(item, condition.value),
              )
            : String(currentValue ?? '').includes(
                String(condition.value ?? ''),
              );
        case 'notIncludes':
          return Array.isArray(currentValue)
            ? !currentValue.some((item) =>
                valuesEqual(item, condition.value),
              )
            : !String(currentValue ?? '').includes(
                String(condition.value ?? ''),
              );
        case 'isEmpty':
          return isEmpty(currentValue);
        case 'isNotEmpty':
          return !isEmpty(currentValue);
        default:
          return true;
      }
    });

    return rule.mode === 'any'
      ? matches.some(Boolean)
      : matches.every(Boolean);
  }

  private getFilteredEnumValues(
    rule: NonNullable<FieldOptions['optionFilterRule']>,
    data: Record<string, unknown>,
    allOptions: Array<{ value: string; label: string; color?: string }>,
  ): string[] {
    if (!rule.field || !rule.mappings || rule.mappings.length === 0) {
      return allOptions.map((o) => o.value);
    }

    const controlValue = data[rule.field];
    const controlStr = controlValue == null ? '' : String(controlValue);

    const matched = rule.mappings.filter(
      (m) => m.whenValue === controlStr,
    );

    if (matched.length === 0) {
      return rule.fallback === 'showNone'
        ? []
        : allOptions.map((o) => o.value);
    }

    const allowed = new Set<string>();
    for (const m of matched) {
      for (const v of m.showOptions) {
        allowed.add(v);
      }
    }

    return allOptions
      .filter((o) => allowed.has(o.value))
      .map((o) => o.value);
  }
private applyDefaultValues(
    fields: FieldDef[],
    data: Record<string, unknown>,
  ): void {
    for (const field of fields) {
      // 已存在则跳过 (保留用户传入值, 即使为 null)
      if (field.name in data) continue;

      // 显式 defaultValue 优先 (从 JSON 字符串解析)
      const defaultVal = fromJsonString<unknown>(field.defaultValue as string | null, null);
      if (defaultVal != null) {
        data[field.name] = defaultVal;
        continue;
      }

      // 按类型推导默认值
      const options = fromJsonString<FieldOptions | null>(field.options as string | null, null);
      data[field.name] = this.getDefaultForType(field.type, options);
    }
  }

  private getDefaultForType(type: string, options: FieldOptions | null): unknown {
    switch (type) {
      case 'varchar':
      case 'text':
        return '';
      case 'int':
      case 'float':
      case 'currency':
        return 0;
      case 'bool':
        return false;
      case 'date':
      case 'datetime':
      case 'link':
        return null;
      case 'enum':
        return options?.enumOptions && options.enumOptions.length > 0
          ? options.enumOptions[0].value
          : null;
      case 'multiEnum':
        return [];
      case 'json':
        return null;
      case 'autoNumber':
      case 'formula':
        return null; // 由生成器或公式引擎填充
      default:
        return null;
    }
  }
private async generateAutoNumber(
    entityId: string,
    field: FieldDef,
  ): Promise<string> {
    const options = fromJsonString<FieldOptions>(field.options as string | null, {} as FieldOptions);
    const prefix = options.autoNumberPrefix ?? field.name.toUpperCase().slice(0, 3);
    const padding = options.autoNumberPadding ?? 6;
    const count = await this.prisma.record.count({
      where: { entityId, deletedAt: null },
    });
    const seq = (count + 1).toString().padStart(padding, '0');
    return `${prefix}-${seq}`;
  }

  private async validateAssignment(
    assignedTeamId?: string | null,
    assignedToId?: string | null,
  ): Promise<void> {
    if (assignedTeamId) {
      const team = await this.prisma.team.findUnique({
        where: { id: assignedTeamId },
        select: { id: true },
      });
      if (!team) {
        throw new BadRequestException('负责团队不存在');
      }
    }

    if (assignedToId) {
      const targetUser = await this.prisma.user.findUnique({
        where: { id: assignedToId },
        select: { id: true, status: true, deletedAt: true },
      });
      if (!targetUser || targetUser.deletedAt || targetUser.status !== 'active') {
        throw new BadRequestException('指派人员不存在或已停用');
      }
    }

    if (assignedTeamId && assignedToId) {
      const membership = await this.prisma.teamMember.findUnique({
        where: {
          userId_teamId: {
            userId: assignedToId,
            teamId: assignedTeamId,
          },
        },
        select: { userId: true },
      });
      if (!membership) {
        throw new BadRequestException('指派人员必须属于负责团队');
      }
    }
  }

  private async validateAssignmentForUser(
    entityName: string,
    assignedTeamId: string | null | undefined,
    assignedToId: string | null | undefined,
    user: AuthenticatedUser,
  ): Promise<void> {
    this.assertEntityActionPermission(user, entityName, 'assign');
    await this.validateAssignment(assignedTeamId, assignedToId);

    const scope = this.getPermissionScope(user, entityName, 'assign');
    if (scope === 'all') return;
    if (user.type !== 'user') {
      throw new ForbiddenException('当前 API 用户的数据范围不能执行人员分配');
    }

    const ownTeamIds = await this.getUserTeamIds(user.id);
    if (assignedTeamId && !ownTeamIds.includes(assignedTeamId)) {
      throw new ForbiddenException('只能分配到当前用户所属团队');
    }

    if (assignedToId) {
      if (scope === 'self' && assignedToId !== user.id) {
        throw new ForbiddenException('仅本人范围只能分配给自己');
      }
      if (scope === 'team') {
        const membership = await this.prisma.teamMember.findFirst({
          where: {
            userId: assignedToId,
            teamId: { in: ownTeamIds },
          },
          select: { userId: true },
        });
        if (!membership) {
          throw new ForbiddenException('只能分配给当前用户所属团队的成员');
        }
      }
    }
  }

  private assertEntityActionPermission(
    user: AuthenticatedUser,
    entityName: string,
    action: string,
  ): void {
    if (user.roles.includes('admin')) return;
    const allowed = user.permissions.some(
      (permission) =>
        (permission.entity === entityName || permission.entity === '*')
        && (permission.action === action || permission.action === '*'),
    );
    if (!allowed) {
      throw new ForbiddenException(`权限不足，缺少 ${entityName}:${action} 权限`);
    }
  }

  private getPermissionScope(
    user: AuthenticatedUser,
    entityName: string,
    action: string,
  ): 'self' | 'team' | 'all' {
    if (user.roles.includes('admin')) return 'all';
    const scopeRank = (scope: string | null | undefined): number =>
      scope === 'all' ? 2 : scope === 'team' ? 1 : 0;
    const matchingPermissions = user.permissions.filter(
      (permission) =>
        (permission.entity === entityName || permission.entity === '*')
        && (permission.action === action || permission.action === '*'),
    );
    return matchingPermissions.reduce<'self' | 'team' | 'all'>(
      (widest, permission) => {
        const candidate = permission.scope === 'all'
          ? 'all'
          : permission.scope === 'team'
            ? 'team'
            : 'self';
        return scopeRank(candidate) > scopeRank(widest) ? candidate : widest;
      },
      'self',
    );
  }
  private async applyDataScope(
    conditions: RecordWhereInput[],
    user: AuthenticatedUser,
    entityName: string,
    action: string,
    requestedScope?: 'self' | 'team' | 'all',
  ): Promise<void> {
    if (user.roles.includes('admin')) {
      return;
    }

    const permScope = this.getPermissionScope(user, entityName, action);

    // 请求的范围不能超过权限范围
    const scope = this.resolveScope(permScope, requestedScope);

    if (scope === 'all') return;

    if (scope === 'self') {
      // 「仅本人」范围：只能看指派给自己 / 自己创建的记录
      // 注意：团队归属的数据属于 team 范围，这里不包含，与 team 范围明确区分
      conditions.push({
        OR: [
          { assignedToId: user.id },
          { createdById: user.id },
        ],
      });
      return;
    }
    if (scope === 'team') {
      const teamIds = await this.getUserTeamIds(user.id);
      const userIds = await this.getTeamMemberUserIds(user.id);
      conditions.push({
        OR: [
          ...(teamIds.length > 0
            ? [{ assignedTeamId: { in: teamIds } }]
            : []),
          { assignedToId: { in: userIds } },
          { createdById: { in: userIds } },
        ],
      });
    }
  }

  private resolveScope(
    permScope: string,
    requestedScope?: string,
  ): 'self' | 'team' | 'all' {
    const rank = (s: string): number => (s === 'all' ? 2 : s === 'team' ? 1 : 0);
    if (requestedScope && rank(requestedScope) < rank(permScope)) {
      return requestedScope as 'self' | 'team' | 'all';
    }
    return permScope as 'self' | 'team' | 'all';
  }

  private getActorUserId(user: AuthenticatedUser): string | null {
    return user.type === 'user' ? user.id : null;
  }

  private async getTeamMemberUserIds(userId: string): Promise<string[]> {
    const teamIds = await this.getUserTeamIds(userId);
    if (teamIds.length === 0) return [userId];

    const members = await this.prisma.teamMember.findMany({
      where: { teamId: { in: teamIds } },
      select: { userId: true },
    });

    const userIds = new Set<string>([userId]);
    for (const m of members) userIds.add(m.userId);
    return [...userIds];
  }

  private async getUserTeamIds(userId: string): Promise<string[]> {
    const myTeams = await this.prisma.teamMember.findMany({
      where: { userId },
      select: { teamId: true },
    });
    return myTeams.map((team: { teamId: string }) => team.teamId);
  }
private async getRecordForUser(
    entityDef: { id: string; name: string; labelSingular: string },
    id: string,
    user: AuthenticatedUser,
    action: string,
  ) {
    const conditions: RecordWhereInput[] = [];
    await this.applyDataScope(conditions, user, entityDef.name, action);

    const where: RecordWhereInput = {
      id,
      entityId: entityDef.id,
      deletedAt: null,
      ...(conditions.length > 0 ? { AND: conditions } : {}),
    };

    const record = await this.prisma.record.findFirst({
      where,
      include: {
        assignedTeam: { select: { id: true, name: true, description: true } },
        assignedTo: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        createdBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
        updatedBy: { select: { id: true, username: true, firstName: true, lastName: true, avatar: true } },
      },
    });

    if (!record) {
      throw new NotFoundException(`${entityDef.labelSingular}不存在或无权访问`);
    }
    return record;
  }

  private matchesDataFilter(
    rawData: unknown,
    filter: FilterRuleDto,
    fields: FieldDef[],
  ): boolean {
    const data = typeof rawData === 'string'
      ? fromJsonString<Record<string, unknown>>(rawData, {})
      : (rawData && typeof rawData === 'object' ? rawData as Record<string, unknown> : {});
    const field = fields.find((candidate) => candidate.name === filter.field);
    const operator = normalizeFilterOperator(filter.operator);
    let fieldValue = data[filter.field];
    let value = this.coerceDataFilterValue(field, operator, filter.value);
    if (field && (field.type === 'enum' || field.type === 'multiEnum')) {
      // 兼容历史记录保存中文标签、当前记录保存枚举值的混合数据。
      // 筛选条件无论提交 label 还是 value，都统一映射为枚举 value 后比较。
      fieldValue = this.normalizeEnumFilterValue(field, fieldValue);
      value = this.normalizeEnumFilterValue(field, value);
    }
    return evaluateCondition(fieldValue, operator, value);
  }

  private normalizeEnumFilterValue(field: FieldDef, value: unknown): unknown {
    const options = fromJsonString<FieldOptions>(field.options as string | null, {});
    const enumOptions = options.enumOptions ?? [];
    const normalize = (item: unknown): unknown => {
      if (item === null || item === undefined) return item;
      const text = String(item).trim();
      const lower = text.toLocaleLowerCase();
      const matched = enumOptions.find((option) =>
        option.value === text
        || option.label === text
        || option.value.toLocaleLowerCase() === lower
        || option.label.toLocaleLowerCase() === lower,
      );
      return matched?.value ?? item;
    };
    return Array.isArray(value) ? value.map(normalize) : normalize(value);
  }

  private coerceDataFilterValue(
    field: FieldDef | undefined,
    operator: string,
    value: unknown,
  ): unknown {
    if (!field) return value;

    const convert = (item: unknown): unknown => {
      if (item === null || item === undefined || item === '') return item;
      if (['int', 'integer', 'number', 'float', 'currency'].includes(field.type)) {
        const number = Number(item);
        return Number.isNaN(number) ? item : number;
      }
      if (['bool', 'boolean'].includes(field.type)) {
        if (typeof item === 'boolean') return item;
        return ['true', '1', 'yes', '是'].includes(String(item).toLowerCase());
      }
      return item;
    };

    if (operator === 'between' || operator === 'in' || operator === 'notIn') {
      if (!Array.isArray(value)) return value;
      const converted = value.map(convert);
      if (operator === 'between' && ['date', 'datetime'].includes(field.type)) {
        const end = converted[1];
        if (typeof end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(end)) {
          const endOfDay = new Date(`${end}T23:59:59.999`);
          if (!Number.isNaN(endOfDay.getTime())) converted[1] = endOfDay;
        }
      }
      return converted;
    }
    return convert(value);
  }

// SQLite 下 data 为 String 类型 (JSON 字符串), 使用 contains 进行模式匹配
  // PostgreSQL 下可使用 path + string_contains 等 JSON 路径查询

  private buildDataJsonFilter(
    field: string,
    operator: string,
    value: unknown,
  ): RecordWhereInput | null {
    // 构造 JSON 字符串模式: "field":"value"
    const jsonPattern = (v: unknown) =>
      `"${field}":${JSON.stringify(v)}`;

    switch (operator) {
      case 'equals':
        return { data: { contains: jsonPattern(value) } } as unknown as RecordWhereInput;
      case 'notEqual':
        return { NOT: { data: { contains: jsonPattern(value) } } } as unknown as RecordWhereInput;
      case 'contains':
        return { data: { contains: String(value) } } as unknown as RecordWhereInput;
      case 'notContains':
        return { NOT: { data: { contains: String(value) } } } as unknown as RecordWhereInput;
      case 'startsWith':
        return { data: { contains: jsonPattern(String(value)) } } as unknown as RecordWhereInput;
      case 'endsWith':
        return { data: { contains: String(value) } } as unknown as RecordWhereInput;
      case 'isEmpty':
        return {
          OR: [
            { data: { contains: `"${field}":null` } },
            { data: { contains: `"${field}":""` } },
          ],
        } as unknown as RecordWhereInput;
      case 'isNotEmpty':
        return {
          NOT: {
            OR: [
              { data: { contains: `"${field}":null` } },
              { data: { contains: `"${field}":""` } },
            ],
          },
        } as unknown as RecordWhereInput;
      case 'in': {
        const arr = value as unknown[];
        if (!Array.isArray(arr)) return null;
        return {
          OR: arr.map((v) => ({ data: { contains: jsonPattern(v) } })),
        } as unknown as RecordWhereInput;
      }
      case 'notIn': {
        const arr = value as unknown[];
        if (!Array.isArray(arr)) return null;
        return {
          NOT: { OR: arr.map((v) => ({ data: { contains: jsonPattern(v) } })) },
        } as unknown as RecordWhereInput;
      }
      // 数值比较在 SQLite String 模式下无法精确实现, 返回 null (前端可自行过滤)
      case 'greaterThan':
      case 'lessThan':
      case 'greaterThanOrEqual':
      case 'lessThanOrEqual':
      case 'between':
        return null;
      default:
        return null;
    }
  }
private buildOrderBy(
    orderBy?: string,
    orderDir: 'asc' | 'desc' = 'desc',
  ): RecordOrderByWithRelationInput {
    if (orderBy && SYSTEM_FIELDS.has(orderBy)) {
      return { [orderBy]: orderDir } as RecordOrderByWithRelationInput;
    }
    return { createdAt: 'desc' };
  }
private buildFieldMap(
    entityDef: { fields: FieldDef[] },
  ): Map<string, FieldDef> {
    const map = new Map<string, FieldDef>();
    for (const field of entityDef.fields) {
      map.set(field.name, field);
    }
    return map;
  }

  private transformRecord(record: {
    id: string;
    name: string;
    data: unknown;
    assignedTeamId: string | null;
    assignedToId: string | null;
    createdById: string | null;
    updatedById: string | null;
    createdAt: Date;
    updatedAt: Date;
    assignedTeam?: unknown;
    assignedTo?: unknown;
    createdBy?: unknown;
    updatedBy?: unknown;
  }) {
    const data = fromJsonString<Record<string, unknown>>(record.data as string | null, {});
    return {
      id: record.id,
      name: record.name,
      data,
      assignedTeamId: record.assignedTeamId,
      assignedTeam: record.assignedTeam ?? null,
      assignedToId: record.assignedToId,
      assignedTo: record.assignedTo ?? null,
      createdById: record.createdById,
      createdBy: record.createdBy ?? null,
      updatedById: record.updatedById,
      updatedBy: record.updatedBy ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}
