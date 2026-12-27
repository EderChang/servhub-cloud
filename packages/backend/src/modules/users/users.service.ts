import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';

import { PrismaService } from '../../prisma/prisma.service';
import { buildWhereClause, calculatePagination } from '../../common/utils';
import {
  AssignUserRolesDto,
  AssignUserTeamsDto,
  CreateUserDto,
  UpdateUserDto,
  UpdateUserStatusDto,
} from './dto';
import type { PaginationDto } from '../../common/dto/pagination.dto';
import { ensureEmployeeProfile } from '../hrms/employee-profile';
import { runAsPlatform, tenantUserScope } from '../../common/tenant';
import { buildUsernameSuggestions } from '../../common/security/username';
import { LicenseService } from '../license/license.service';
import { SeatPolicyService } from '../seats/seat-policy.service';
import {
  isPasswordReused,
  nextPasswordHistory,
  validatePasswordPolicy,
} from '../../common/security/password-policy';

// 允许排序的字段白名单
const ALLOWED_ORDER_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'username',
  'email',
  'firstName',
  'lastName',
  'lastLoginAt',
  'status',
]);

// 列表搜索字段
const SEARCH_FIELDS = ['username', 'email', 'firstName', 'lastName'];

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  /** 账号变更后对齐人事档案：失败只记日志，不影响账号操作 */
  private async syncEmployeeProfile(user: {
    id: string;
    username?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    status?: string | null;
  }) {
    try {
      const profile = await this.prisma.user.findFirst({
        where: { id: user.id },
        select: {
          id: true,
          username: true,
          firstName: true,
          lastName: true,
          email: true,
          status: true,
        },
      });
      if (!profile) return;
      await this.prisma.$transaction((tx) => ensureEmployeeProfile(tx, profile));
    } catch (error) {
      this.logger.warn(
        `账号 ${user.username ?? user.id} 的人事档案同步失败：${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }
  private accountMutationQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly licenseService: LicenseService,
    private readonly seatPolicy: SeatPolicyService,
  ) {}

  private async withAccountMutationLock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.accountMutationQueue;
    let release!: () => void;
    this.accountMutationQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }
async findAll(query: PaginationDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderByField = query.orderBy && ALLOWED_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'createdAt';
    const orderDir = query.orderDir ?? 'desc';

    // 构造 where (软删除过滤 + 搜索 + 自定义过滤器)
    const where = {
      deletedAt: null,
      ...(buildWhereClause(
        query.filters as any,
        SEARCH_FIELDS,
        query.search,
      ) as Record<string, unknown>),
    } as Prisma.UserWhereInput;

    const [total, items] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
        include: {
          roles: { include: { role: true } },
          teams: { include: { team: true } },
        },
      }),
    ]);

    return {
      items: items.map(this.transformUser),
      pagination: calculatePagination(total, page, pageSize),
    };
  }
async findOne(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        roles: {
          include: {
            role: { include: { permissions: true } },
          },
        },
        teams: { include: { team: true } },
      },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    return this.transformUserDetail(user);
  }
async findMyProfile(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        roles: {
          include: {
            role: { include: { permissions: true } },
          },
        },
        teams: { include: { team: true } },
      },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    const permissions = user.roles.flatMap((ur) =>
      ur.role.permissions.map((p) => ({
        entity: p.entity,
        action: p.action,
        scope: p.scope ?? ur.role.dataScope ?? null,
      })),
    );

    return {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatar: user.avatar,
      status: user.status,
      lastLoginAt: user.lastLoginAt,
      roles: user.roles.map((ur) => ({
        id: ur.role.id,
        name: ur.role.name,
        label: ur.role.label,
        dataScope: ur.role.dataScope,
      })),
      teams: user.teams.map((tm) => ({
        id: tm.team.id,
        name: tm.team.name,
        role: tm.role,
      })),
      permissions,
    };
  }
  /** 用户名可用性检查 + 推荐名（跨租户全局唯一） */
  async checkUsernameAvailability(rawUsername: string, excludeUserId?: string) {
    const username = String(rawUsername ?? '').trim();
    if (!username) throw new BadRequestException('请输入用户名');
    const taken = await runAsPlatform(() =>
      this.prisma.user.findMany({
        where: { username: { startsWith: username.slice(0, 40) } },
        select: { username: true, id: true },
      }),
    );
    const takenNames = taken
      .filter((row) => !excludeUserId || row.id !== excludeUserId)
      .map((row) => row.username);
    const result = buildUsernameSuggestions(username, takenNames);
    return {
      username,
      available: result.available,
      suggestion: result.suggestion,
      suggestions: result.suggestions,
    };
  }

async create(dto: CreateUserDto) {
  return this.withAccountMutationLock(async () => {
    // 唯一性校验：多租户下用户名/邮箱均为全局唯一（跨租户检查，含已软删除占位）
    const [usernameRows, existsEmail] = await Promise.all([
      runAsPlatform(() =>
        this.prisma.user.findMany({
          where: { username: { startsWith: dto.username.slice(0, 40) } },
          select: { username: true },
        }),
      ),
      runAsPlatform(() =>
        this.prisma.user.findFirst({
          where: { email: dto.email },
          select: { id: true },
        }),
      ),
    ]);
    const usernameCheck = buildUsernameSuggestions(
      dto.username,
      usernameRows.map((row) => row.username),
    );
    if (!usernameCheck.available) {
      throw new ConflictException({
        message: `用户名「${dto.username}」已被使用，建议使用「${usernameCheck.suggestion}」`,
        code: 'USERNAME_TAKEN',
        details: {
          field: 'username',
          suggestion: usernameCheck.suggestion,
          suggestions: usernameCheck.suggestions,
        },
      });
    }
    if (existsEmail) {
      throw new ConflictException({
        message: '邮箱已被使用，请更换其他邮箱',
        code: 'EMAIL_TAKEN',
        details: { field: 'email' },
      });
    }

    const passwordPolicyError = validatePasswordPolicy(dto.password, {
      username: dto.username,
      email: dto.email,
    });
    if (passwordPolicyError) throw new BadRequestException(passwordPolicyError);
    const passwordHash = await argon2.hash(dto.password);
    const userId = randomUUID();
    // 席位准入统一入口：租户订阅席位 + 实例授权席位
    await this.seatPolicy.assertCanCreateAccount();
    await this.licenseService.registerAccount(
      userId,
      [dto.username, `${dto.firstName}${dto.lastName}`.trim(), dto.email]
        .filter(Boolean)
        .join(' / '),
    );

    let user;
    try {
      user = await this.prisma.user.create({
        data: {
          id: userId,
          username: dto.username,
          email: dto.email,
          passwordHash,
          passwordChangedAt: new Date(),
          // 管理员创建的账号使用初始口令，首次登录强制改密
          mustChangePassword: true,
          firstName: dto.firstName,
          lastName: dto.lastName,
          avatar: dto.avatar ?? null,
          status: dto.status ?? 'active',
        },
        include: {
          roles: { include: { role: true } },
          teams: { include: { team: true } },
        },
      });
    } catch (error) {
      try {
        await this.licenseService.unregisterAccount(userId);
      } catch (compensationError) {
        this.logger.error(
          `创建用户失败后释放授权席位失败 (${userId}): ${
            compensationError instanceof Error ? compensationError.message : compensationError
          }`,
        );
      }
      throw error;
    }

    // 人事档案同步：账号建好后自动补建人员档案，人事管理里立刻能选到人
    await this.syncEmployeeProfile(user);

    return this.transformUserDetail(user);
  });
  }
async update(id: string, dto: UpdateUserDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, username: true, email: true, passwordHash: true, passwordHistory: true },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    // 邮箱全局唯一校验
    if (dto.email && dto.email !== user.email) {
      const existsEmail = await runAsPlatform(() =>
        this.prisma.user.findFirst({
          where: { email: dto.email, NOT: { id } },
          select: { id: true },
        }),
      );
      if (existsEmail) {
        throw new ConflictException({
          message: '邮箱已被使用，请更换其他邮箱',
          code: 'EMAIL_TAKEN',
          details: { field: 'email' },
        });
      }
    }

    let passwordHash: string | undefined;
    let passwordHistory: string | null | undefined;
    if (dto.password !== undefined) {
      const policyError = validatePasswordPolicy(dto.password, {
        username: user.username,
        email: dto.email ?? user.email,
      });
      if (policyError) throw new BadRequestException(policyError);
      if (await isPasswordReused(dto.password, user.passwordHash, user.passwordHistory)) {
        throw new BadRequestException('新密码不能与当前密码或最近使用过的密码相同');
      }
      passwordHash = await argon2.hash(dto.password);
      passwordHistory = nextPasswordHistory(user.passwordHash, user.passwordHistory);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.update({
        where: { id },
        data: {
          ...(dto.email !== undefined && { email: dto.email }),
          ...(dto.firstName !== undefined && { firstName: dto.firstName }),
          ...(dto.lastName !== undefined && { lastName: dto.lastName }),
          ...(dto.avatar !== undefined && { avatar: dto.avatar }),
          ...(dto.status !== undefined && { status: dto.status }),
          ...(passwordHash !== undefined && {
            passwordHash,
            passwordHistory,
            passwordChangedAt: new Date(),
            // 管理员修改口令后首次登录强制改密
            mustChangePassword: true,
          }),
        },
        include: {
          roles: { include: { role: true } },
          teams: { include: { team: true } },
        },
      });

      // 密码变更后立即失效所有旧刷新会话，避免旧密码/旧会话继续使用。
      if (passwordHash !== undefined) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'password_changed' },
        });
      }

      return result;
    });

    await this.syncEmployeeProfile(updated);

    return this.transformUserDetail(updated);
  }
async updateStatus(id: string, dto: UpdateUserStatusDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: dto.status },
      select: { id: true, status: true },
    });

    await this.syncEmployeeProfile({ id: updated.id });

    return updated;
  }
async assignRoles(id: string, dto: AssignUserRolesDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    const roleIds = dto.roleIds ?? [];

    // 校验角色是否都存在
    if (roleIds.length > 0) {
      const existingCount = await this.prisma.role.count({
        where: { id: { in: roleIds } },
      });
      if (existingCount !== roleIds.length) {
        throw new NotFoundException('部分角色不存在');
      }
    }

    // 事务: 先删后建
    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({ where: { userId: id } }),
      ...(roleIds.length > 0
        ? [
            this.prisma.userRole.createMany({
              data: roleIds.map((roleId) => ({ userId: id, roleId })),
            }),
          ]
        : []),
    ]);

    const userWithRoles = await this.prisma.user.findUnique({
      where: { id },
      include: {
        roles: { include: { role: { include: { permissions: true } } } },
      },
    });

    return {
      userId: id,
      roles: (userWithRoles?.roles ?? []).map((ur) => ({
        id: ur.role.id,
        name: ur.role.name,
        label: ur.role.label,
        dataScope: ur.role.dataScope,
      })),
    };
  }
async assignTeams(id: string, dto: AssignUserTeamsDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    const teams = dto.teams ?? [];

    // 校验团队是否都存在
    if (teams.length > 0) {
      const teamIds = teams.map((t) => t.teamId);
      const existingCount = await this.prisma.team.count({
        where: { id: { in: teamIds } },
      });
      if (existingCount !== teamIds.length) {
        throw new NotFoundException('部分团队不存在');
      }
    }

    await this.prisma.$transaction([
      this.prisma.teamMember.deleteMany({ where: { userId: id } }),
      ...(teams.length > 0
        ? [
            this.prisma.teamMember.createMany({
              data: teams.map((t) => ({
                userId: id,
                teamId: t.teamId,
                role: t.role ?? 'member',
              })),
            }),
          ]
        : []),
    ]);

    const userWithTeams = await this.prisma.user.findUnique({
      where: { id },
      include: { teams: { include: { team: true } } },
    });

    return {
      userId: id,
      teams: (userWithTeams?.teams ?? []).map((tm) => ({
        id: tm.team.id,
        name: tm.team.name,
        role: tm.role,
      })),
    };
  }
async remove(id: string) {
  return this.withAccountMutationLock(async () => {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        username: true,
        email: true,
        firstName: true,
        lastName: true,
      },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    await this.licenseService.unregisterAccount(id);
    const deletedAt = new Date();
    try {
      await this.prisma.user.update({
        where: { id },
        data: { deletedAt },
      });
    } catch (error) {
      try {
        await this.licenseService.registerAccount(
          id,
          [
            user.username,
            `${user.firstName ?? ''}${user.lastName ?? ''}`.trim(),
            user.email,
          ]
            .filter(Boolean)
            .join(' / '),
        );
      } catch (compensationError) {
        this.logger.error(
          `删除用户失败后恢复授权席位失败 (${id}): ${
            compensationError instanceof Error ? compensationError.message : compensationError
          }`,
        );
      }
      throw error;
    }

    return { id, deletedAt: deletedAt.toISOString() };
  });
}
// 使用 any 入参以兼容不同的 include 组合
  private transformUser(user: any) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatar: user.avatar,
      status: user.status,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      roles: (user.roles ?? []).map((ur: any) => ({
        id: ur.role.id,
        name: ur.role.name,
        label: ur.role.label,
        dataScope: ur.role.dataScope,
      })),
      teams: (user.teams ?? []).map((tm: any) => ({
        id: tm.team.id,
        name: tm.team.name,
        role: tm.role,
      })),
    };
  }
private transformUserDetail(user: any) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatar: user.avatar,
      status: user.status,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      roles: (user.roles ?? []).map((ur: any) => ({
        id: ur.role.id,
        name: ur.role.name,
        label: ur.role.label,
        description: ur.role.description,
        dataScope: ur.role.dataScope,
        isSystem: ur.role.isSystem,
        permissions: (ur.role.permissions ?? []).map((p: any) => ({
          id: p.id,
          entity: p.entity,
          action: p.action,
          scope: p.scope,
        })),
      })),
      teams: (user.teams ?? []).map((tm: any) => ({
        id: tm.team.id,
        name: tm.team.name,
        description: tm.team.description,
        role: tm.role,
      })),
    };
  }
}
