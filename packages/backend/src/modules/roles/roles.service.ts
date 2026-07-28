import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { buildWhereClause, calculatePagination } from '../../common/utils';
import { PaginationDto } from '../../common/dto/pagination.dto';
import {
  CreateRoleDto,
  SetPermissionsDto,
  UpdateRoleDto,
} from './dto';

// 允许排序的字段白名单
const ALLOWED_ORDER_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'name',
  'label',
  'dataScope',
]);

// 列表搜索字段
const SEARCH_FIELDS = ['name', 'label', 'description'];

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  // ============ 列表 ============
  async findAll(query: PaginationDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderByField = query.orderBy && ALLOWED_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'createdAt';
    const orderDir = query.orderDir ?? 'desc';

    const where = {
      ...(buildWhereClause(query.filters, SEARCH_FIELDS, query.search) as Record<
        string,
        unknown
      >),
    } as Prisma.RoleWhereInput;

    const [total, items] = await Promise.all([
      this.prisma.role.count({ where }),
      this.prisma.role.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
        include: {
          _count: { select: { users: true, permissions: true } },
        },
      }),
    ]);

    return {
      items: items.map((r) => ({
        id: r.id,
        name: r.name,
        label: r.label,
        description: r.description,
        dataScope: r.dataScope,
        isSystem: r.isSystem,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        userCount: r._count.users,
        permissionCount: r._count.permissions,
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // ============ 详情 (包含 permissions) ============
  async findOne(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: {
        permissions: true,
        _count: { select: { users: true } },
      },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    return {
      id: role.id,
      name: role.name,
      label: role.label,
      description: role.description,
      dataScope: role.dataScope,
      isSystem: role.isSystem,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
      userCount: role._count.users,
      permissions: role.permissions.map((p) => ({
        id: p.id,
        entity: p.entity,
        action: p.action,
        scope: p.scope,
      })),
    };
  }

  // ============ 创建 ============
  async create(dto: CreateRoleDto) {
    const exists = await this.prisma.role.findUnique({
      where: { name: dto.name },
      select: { id: true },
    });

    if (exists) {
      throw new ConflictException('角色标识已存在');
    }

    const role = await this.prisma.role.create({
      data: {
        name: dto.name,
        label: dto.label,
        description: dto.description ?? null,
        dataScope: dto.dataScope ?? 'self',
        // 创建时通常不允许直接设置 isSystem, 强制为 false
        isSystem: false,
      },
      include: { permissions: true },
    });

    return this.transformRole(role);
  }

  // ============ 更新 (系统预置角色 isSystem=true 不可修改 name) ============
  async update(id: string, dto: UpdateRoleDto) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, name: true, isSystem: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    // 系统预置角色不可修改 name
    if (role.isSystem && dto.name !== undefined && dto.name !== role.name) {
      throw new BadRequestException('系统预置角色不可修改标识名称');
    }

    // name 唯一性校验
    if (dto.name !== undefined && dto.name !== role.name) {
      const existsName = await this.prisma.role.findUnique({
        where: { name: dto.name },
        select: { id: true },
      });
      if (existsName) {
        throw new ConflictException('角色标识已存在');
      }
    }

    const updated = await this.prisma.role.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.label !== undefined && { label: dto.label }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.dataScope !== undefined && { dataScope: dto.dataScope }),
      },
      include: { permissions: true },
    });

    return this.transformRole(updated);
  }

  // ============ 设置权限 (整体替换) ============
  async setPermissions(id: string, dto: SetPermissionsDto) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, isSystem: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    const perms = dto.permissions;

    // 事务: 删除旧权限, 创建新权限
    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      ...(perms.length > 0
        ? [
            this.prisma.rolePermission.createMany({
              data: perms.map((p) => ({
                roleId: id,
                entity: p.entity,
                action: p.action,
                scope: p.scope ?? 'self',
              })),
            }),
          ]
        : []),
    ]);

    const roleWithPerms = await this.prisma.role.findUnique({
      where: { id },
      include: { permissions: true },
    });

    return {
      roleId: id,
      permissions: (roleWithPerms?.permissions ?? []).map((p) => ({
        id: p.id,
        entity: p.entity,
        action: p.action,
        scope: p.scope,
      })),
    };
  }

  // ============ 拥有此角色的用户列表 ============
  async findUsersByRole(id: string, query: PaginationDto) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, name: true, label: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    // 用户搜索字段
    const userSearchFields = ['username', 'email', 'firstName', 'lastName'];
    const where = {
      deletedAt: null,
      roles: { some: { roleId: id } },
      ...(buildWhereClause(query.filters, userSearchFields, query.search) as Record<
        string,
        unknown
      >),
    } as Prisma.UserWhereInput;

    const [total, items] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          username: true,
          email: true,
          firstName: true,
          lastName: true,
          avatar: true,
          status: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      role: { id: role.id, name: role.name, label: role.label },
      items,
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // ============ 删除 (isSystem=true 不可删除) ============
  async remove(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, isSystem: true, name: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    if (role.isSystem) {
      throw new BadRequestException('系统预置角色不可删除');
    }

    // 检查是否仍有用户关联
    const userCount = await this.prisma.userRole.count({
      where: { roleId: id },
    });
    if (userCount > 0) {
      throw new BadRequestException(`该角色仍关联 ${userCount} 个用户, 无法删除`);
    }

    await this.prisma.role.delete({ where: { id } });

    return { id, deleted: true };
  }

  // ============ 私有: 转换角色 ============
  private transformRole(role: Prisma.RoleGetPayload<{
    include: { permissions: true };
  }>) {
    return {
      id: role.id,
      name: role.name,
      label: role.label,
      description: role.description,
      dataScope: role.dataScope,
      isSystem: role.isSystem,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
      permissions: role.permissions.map((p) => ({
        id: p.id,
        entity: p.entity,
        action: p.action,
        scope: p.scope,
      })),
    };
  }
}
