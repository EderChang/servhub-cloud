import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CreateCommentDto, UpdateCommentDto } from './dto';
import { RecordsService } from '../records/records.service';

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recordsService: RecordsService,
  ) {}

  // 评论列表 (按时间正序, 包含 replies 与作者信息)
  async findAll(
    entityType: string,
    entityId: string,
    user: AuthenticatedUser,
  ) {
    await this.recordsService.assertRecordAccess(entityType, entityId, user);
    // 仅返回顶级评论, replies 通过关系嵌套返回
    const comments = await this.prisma.comment.findMany({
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

    const commentIds = comments.flatMap((comment) => [
      comment.id,
      ...comment.replies.map((reply) => reply.id),
    ]);
    const attachments = commentIds.length > 0
      ? await this.prisma.attachment.findMany({
          where: {
            relatedEntityType: 'Comment',
            relatedEntityId: { in: commentIds },
          },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const attachmentsByComment = new Map<string, typeof attachments>();
    attachments.forEach((attachment) => {
      const items = attachmentsByComment.get(attachment.relatedEntityId) ?? [];
      items.push(attachment);
      attachmentsByComment.set(attachment.relatedEntityId, items);
    });

    return comments.map((comment) => ({
      ...comment,
      attachments: attachmentsByComment.get(comment.id) ?? [],
      replies: comment.replies.map((reply) => ({
        ...reply,
        attachments: attachmentsByComment.get(reply.id) ?? [],
      })),
    }));
  }

  // 创建评论
  async create(
    entityType: string,
    entityId: string,
    dto: CreateCommentDto,
    user: AuthenticatedUser,
  ) {
    await this.recordsService.assertRecordAccess(
      entityType,
      entityId,
      user,
      'update',
    );
    return this.prisma.comment.create({
      data: {
        entityType,
        entityId,
        body: dto.body,
        isInternal: dto.isInternal ?? false,
        createdById: user.type === 'user' ? user.id : null,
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
    this.assertEntityPermission(comment.entityType, user, 'update');
    await this.recordsService.assertRecordAccess(
      comment.entityType,
      comment.entityId,
      user,
      'update',
    );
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
    this.assertEntityPermission(comment.entityType, user, 'update');
    await this.recordsService.assertRecordAccess(
      comment.entityType,
      comment.entityId,
      user,
      'update',
    );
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
    this.assertEntityPermission(parent.entityType, user, 'update');
    await this.recordsService.assertRecordAccess(
      parent.entityType,
      parent.entityId,
      user,
      'update',
    );

    return this.prisma.comment.create({
      data: {
        entityType: parent.entityType,
        entityId: parent.entityId,
        body: dto.body,
        isInternal: dto.isInternal ?? parent.isInternal,
        parentId: parent.id,
        createdById: user.type === 'user' ? user.id : null,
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
  private assertCanModify(createdById: string | null, user: AuthenticatedUser) {
    const isOwner = createdById === user.id;
    const isAdmin = user.roles.includes('admin');
    if (!isOwner && !isAdmin) {
      throw new ForbiddenException('无权修改或删除此评论');
    }
  }

  private assertEntityPermission(
    entityType: string,
    user: AuthenticatedUser,
    action: string,
  ) {
    if (user.roles.includes('admin')) {
      return;
    }
    const allowed = user.permissions.some(
      (permission) =>
        (permission.entity === entityType || permission.entity === '*') &&
        (permission.action === action || permission.action === '*'),
    );
    if (!allowed) {
      throw new ForbiddenException('权限不足，无法访问此记录的评论');
    }
  }
}
