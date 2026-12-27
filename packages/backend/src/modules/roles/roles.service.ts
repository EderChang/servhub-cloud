import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';

import { PERMISSIONS_KEY, type RequiredPermission } from '../../common/decorators/permissions.decorator';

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
const SUPER_ADMIN_ROLE_NAME = 'admin';

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly discovery: DiscoveryService,
    private readonly metadataScanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  /**
   * 自动扫描全部控制器上的 @RequirePermissions 元数据，生成权限目录。
   *
   * 这是权限清单「自动收录新功能」的唯一机制：任何新模块只要在路由上挂了
   * @RequirePermissions({ entity: 'Xxx', action: 'yyy' })，无需改前端代码，
   * 下一次打开角色编辑页就会出现在权限矩阵里。
   */
  buildPermissionCatalog(): Array<{ entity: string; actions: string[] }> {
    const map = new Map<string, Set<string>>();
    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance as Record<string, unknown> | null;
      const metatype = wrapper.metatype;
      if (!instance || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;
      for (const methodName of this.metadataScanner.getAllMethodNames(prototype)) {
        const callback = prototype[methodName] as Function;
        const perms = this.reflector.getAllAndOverride<RequiredPermission[]>(
          PERMISSIONS_KEY,
          [callback, metatype as Function],
        );
        if (!perms?.length) continue;
        for (const perm of perms) {
          if (!perm?.entity || !perm?.action) continue;
          if (!map.has(perm.entity)) map.set(perm.entity, new Set());
          map.get(perm.entity)!.add(perm.action);
        }
      }
    }
    return Array.from(map.entries())
      .map(([entity, actions]) => ({ entity, actions: Array.from(actions).sort((a, b) => a.localeCompare(b)) }))
      .sort((a, b) => a.entity.localeCompare(b.entity));
  }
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
        isProtected: r.name === SUPER_ADMIN_ROLE_NAME,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        userCount: r._count.users,
        permissionCount: r._count.permissions,
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }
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
      isProtected: role.name === SUPER_ADMIN_ROLE_NAME,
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
async create(dto: CreateRoleDto) {
    const exists = await this.prisma.role.findFirst({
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
        dataScope: dto.dataScope ?? null,
        // 创建时不允许伪造系统角色，强制为 false
        isSystem: false,
      },
      include: { permissions: true },
    });

    return this.transformRole(role);
  }
async update(id: string, dto: UpdateRoleDto) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, name: true, isSystem: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    // 系统预置角色不可修改 name；超级管理员标识始终受保护
    if (
      (role.isSystem || role.name === SUPER_ADMIN_ROLE_NAME) &&
      dto.name !== undefined &&
      dto.name !== role.name
    ) {
      throw new BadRequestException('系统预置角色不可修改标识名称');
    }

    // name 唯一性校验
    if (dto.name !== undefined && dto.name !== role.name) {
      const existsName = await this.prisma.role.findFirst({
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
async setPermissions(id: string, dto: SetPermissionsDto) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    // 同一实体 + 操作只保留一条，避免重复提交触发唯一约束并确保整体替换幂等。
    const uniquePermissions = new Map<
      string,
      { entity: string; action: string; scope: string | null }
    >();
    for (const permission of dto.permissions) {
      const entity = permission.entity.trim();
      if (!entity) {
        throw new BadRequestException('权限实体不能为空');
      }
      uniquePermissions.set(`${entity}\u0000${permission.action}`, {
        entity,
        action: permission.action,
        // null 表示运行时继承角色默认范围；保留 null 才能让后续默认范围变更自动生效。
        scope: permission.scope ?? null,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      const permissions = Array.from(uniquePermissions.values());
      if (permissions.length > 0) {
        await tx.rolePermission.createMany({
          data: permissions.map((permission) => ({
            roleId: id,
            entity: permission.entity,
            action: permission.action,
            scope: permission.scope,
          })),
        });
      }
    });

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
async remove(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, isSystem: true, name: true },
    });

    if (!role) {
      throw new NotFoundException('角色不存在');
    }

    if (role.name === SUPER_ADMIN_ROLE_NAME) {
      throw new BadRequestException('超级管理员角色不可删除');
    }

    const userCount = await this.prisma.userRole.count({
      where: { roleId: id },
    });

    // UserRole 使用 onDelete: Cascade；删除角色时同步解除用户关联。
    await this.prisma.role.delete({ where: { id } });

    return { id, deleted: true, detachedUserCount: userCount };
  }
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
      isProtected: role.name === SUPER_ADMIN_ROLE_NAME,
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
