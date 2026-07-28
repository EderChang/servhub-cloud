import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CreateCommentDto, UpdateCommentDto } from './dto';

@Injectable()
export class CommentsService {
  constructor(private readonly prisma: PrismaService) {}

  // 评论列表 (按时间正序, 包含 replies 与作者信息)
  async findAll(entityType: string, entityId: string) {
    // 仅返回顶级评论, replies 通过关系嵌套返回
    return this.prisma.comment.findMany({
      where: {
        entityType,
        entityId,
        parentId: null,
      },
      include: {
        createdBy: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            avatar: true,
          },
        },
        replies: {
          include: {
            createdBy: {
              select: {
                id: true,
                username: true,
                firstName: true,
                lastName: true,
                avatar: true,
              },
            },
            replies: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  // 创建评论
  async create(
    entityType: string,
    entityId: string,
    dto: CreateCommentDto,
    user: AuthenticatedUser,
  ) {
    return this.prisma.comment.create({
      data: {
        entityType,
        entityId,
        body: dto.body,
        isInternal: dto.isInternal ?? false,
        createdById: user.id,
      },
      include: {
        createdBy: {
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
  }

  // 更新评论 (仅作者或管理员)
  async update(id: string, dto: UpdateCommentDto, user: AuthenticatedUser) {
    const comment = await this.prisma.comment.findUnique({ where: { id } });
    if (!comment) {
      throw new NotFoundException('评论不存在');
    }
    this.assertCanModify(comment.createdById, user);

    return this.prisma.comment.update({
      where: { id },
      data: { body: dto.body },
      include: {
        createdBy: {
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
  }

  // 删除评论 (仅作者或管理员, 级联删除 replies 由 Prisma onDelete: Cascade 处理)
  async remove(id: string, user: AuthenticatedUser) {
    const comment = await this.prisma.comment.findUnique({ where: { id } });
    if (!comment) {
      throw new NotFoundException('评论不存在');
    }
    this.assertCanModify(comment.createdById, user);

    await this.prisma.comment.delete({ where: { id } });
    return { success: true, message: '评论已删除' };
  }

  // 回复评论
  async reply(id: string, dto: CreateCommentDto, user: AuthenticatedUser) {
    const parent = await this.prisma.comment.findUnique({ where: { id } });
    if (!parent) {
      throw new NotFoundException('父评论不存在');
    }

    return this.prisma.comment.create({
      data: {
        entityType: parent.entityType,
        entityId: parent.entityId,
        body: dto.body,
        isInternal: dto.isInternal ?? parent.isInternal,
        parentId: parent.id,
        createdById: user.id,
      },
      include: {
        createdBy: {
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
  }

  // 权限校验: 仅作者或管理员可修改/删除
  private assertCanModify(createdById: string | null, user: AuthenticatedUser) {
    const isOwner = createdById === user.id;
    const isAdmin = user.roles.includes('admin');
    if (!isOwner && !isAdmin) {
      throw new ForbiddenException('无权修改或删除此评论');
    }
  }
}
