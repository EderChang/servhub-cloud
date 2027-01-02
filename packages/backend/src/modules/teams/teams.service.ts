import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { buildWhereClause, calculatePagination } from '../../common/utils';
import { PaginationDto } from '../../common/dto/pagination.dto';
import {
  AddMemberDto,
  CreateTeamDto,
  UpdateMemberRoleDto,
  UpdateTeamDto,
} from './dto';

// 允许排序的字段白名单
const ALLOWED_ORDER_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'name',
]);

// 列表搜索字段
const SEARCH_FIELDS = ['name', 'description'];

@Injectable()
export class TeamsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前用户所在的团队（按 TeamMember 成员关系过滤），供工单处理台等按部门取数场景使用 */
  async findTeamsOfUser(userId: string) {
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId },
      select: {
        role: true,
        team: {
          select: {
            id: true,
            name: true,
            description: true,
          },
        },
      },
      orderBy: { team: { name: 'asc' } },
    });
    return memberships.map((membership) => ({
      ...membership.team,
      memberRole: membership.role,
    }));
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
    } as Prisma.TeamWhereInput;

    const [total, items] = await Promise.all([
      this.prisma.team.count({ where }),
      this.prisma.team.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
        include: {
          _count: { select: { members: true } },
        },
      }),
    ]);

    return {
      items: items.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        memberCount: t._count.members,
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }
async findOne(id: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                email: true,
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

    if (!team) {
      throw new NotFoundException('团队不存在');
    }

    return {
      id: team.id,
      name: team.name,
      description: team.description,
      createdAt: team.createdAt,
      updatedAt: team.updatedAt,
      members: team.members.map((m) => ({
        userId: m.userId,
        teamId: m.teamId,
        role: m.role,
        user: m.user,
      })),
    };
  }
async create(dto: CreateTeamDto) {
    const exists = await this.prisma.team.findFirst({
      where: { name: dto.name },
      select: { id: true },
    });

    if (exists) {
      throw new ConflictException('团队名称已存在');
    }

    const team = await this.prisma.team.create({
      data: {
        name: dto.name,
        description: dto.description ?? null,
      },
      include: { members: true },
    });

    return {
      id: team.id,
      name: team.name,
      description: team.description,
      createdAt: team.createdAt,
      updatedAt: team.updatedAt,
      members: [],
    };
  }
async update(id: string, dto: UpdateTeamDto) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true, name: true },
    });

    if (!team) {
      throw new NotFoundException('团队不存在');
    }

    // name 唯一性校验
    if (dto.name !== undefined && dto.name !== team.name) {
      const existsName = await this.prisma.team.findFirst({
        where: { name: dto.name },
        select: { id: true },
      });
      if (existsName) {
        throw new ConflictException('团队名称已存在');
      }
    }

    const updated = await this.prisma.team.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
      },
      include: { members: true },
    });

    return {
      id: updated.id,
      name: updated.name,
      description: updated.description,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      memberCount: updated.members.length,
    };
  }
async addMember(id: string, dto: AddMemberDto) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!team) {
      throw new NotFoundException('团队不存在');
    }

    // 校验用户存在且未软删除
    const user = await this.prisma.user.findFirst({
      where: { id: dto.userId, deletedAt: null },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    // 检查是否已成员
    const existing = await this.prisma.teamMember.findUnique({
      where: { userId_teamId: { userId: dto.userId, teamId: id } },
    });

    if (existing) {
      throw new ConflictException('该用户已是团队成员');
    }

    await this.prisma.teamMember.create({
      data: {
        userId: dto.userId,
        teamId: id,
        role: dto.role ?? 'member',
      },
    });

    const member = await this.prisma.teamMember.findUnique({
      where: { userId_teamId: { userId: dto.userId, teamId: id } },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            firstName: true,
            lastName: true,
            avatar: true,
            status: true,
          },
        },
      },
    });

    return {
      userId: member!.userId,
      teamId: member!.teamId,
      role: member!.role,
      user: member!.user,
    };
  }
async removeMember(id: string, userId: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!team) {
      throw new NotFoundException('团队不存在');
    }

    const member = await this.prisma.teamMember.findUnique({
      where: { userId_teamId: { userId, teamId: id } },
    });

    if (!member) {
      throw new NotFoundException('该用户不是团队成员');
    }

    await this.prisma.teamMember.delete({
      where: { userId_teamId: { userId, teamId: id } },
    });

    return { userId, teamId: id, removed: true };
  }
async updateMemberRole(id: string, userId: string, dto: UpdateMemberRoleDto) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!team) {
      throw new NotFoundException('团队不存在');
    }

    const member = await this.prisma.teamMember.findUnique({
      where: { userId_teamId: { userId, teamId: id } },
    });

    if (!member) {
      throw new NotFoundException('该用户不是团队成员');
    }

    const updated = await this.prisma.teamMember.update({
      where: { userId_teamId: { userId, teamId: id } },
      data: { role: dto.role },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            firstName: true,
            lastName: true,
            avatar: true,
            status: true,
          },
        },
      },
    });

    return {
      userId: updated.userId,
      teamId: updated.teamId,
      role: updated.role,
      user: updated.user,
    };
  }
async remove(id: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!team) {
      throw new NotFoundException('团队不存在');
    }

    // 删除团队 (级联删除成员关系)
    await this.prisma.team.delete({ where: { id } });

    return { id, deleted: true };
  }
}
