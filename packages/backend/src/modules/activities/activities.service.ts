import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { toJsonString, fromJsonString, calculatePagination } from '../../common/utils/index';

// 记录活动的参数
export interface LogActivityParams {
  entityType: string;
  entityId: string;
  // 活动类型: create | update | delete | comment | assign | workflow 等
  type: string;
  description: string;
  data?: Record<string, unknown>;
  userId?: string;
}

@Injectable()
export class ActivitiesService {
  private readonly logger = new Logger(ActivitiesService.name);

  constructor(private readonly prisma: PrismaService) {}

  // 记录活动 (供其他模块调用: records / auth / workflows 等)
  async log(params: LogActivityParams): Promise<void> {
    try {
      await this.prisma.activity.create({
        data: {
          entityType: params.entityType,
          entityId: params.entityId,
          type: params.type,
          description: params.description,
          data:
            params.data !== undefined ? toJsonString(params.data) : undefined,
          userId: params.userId ?? null,
        },
      });
    } catch (error) {
      // 记录活动失败不应中断主流程, 仅记录日志
      this.logger.error(
        `记录活动失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // 全局活动列表 (分页, 支持按 type 过滤)
  async findAll(page = 1, pageSize = 20, type?: string) {
    const skip = (page - 1) * pageSize;
    const where: Prisma.ActivityWhereInput = {};
    if (type) where.type = type;

    const [items, total] = await Promise.all([
      this.prisma.activity.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              firstName: true,
              lastName: true,
              avatar: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
      this.prisma.activity.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        data: fromJsonString<unknown>(item.data as string | null, null),
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // 某实体的活动历史
  async findByEntity(
    entityType: string,
    entityId: string,
    page = 1,
    pageSize = 20,
  ) {
    const skip = (page - 1) * pageSize;
    const where: Prisma.ActivityWhereInput = { entityType, entityId };

    const [items, total] = await Promise.all([
      this.prisma.activity.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              firstName: true,
              lastName: true,
              avatar: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
      this.prisma.activity.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        data: fromJsonString<unknown>(item.data as string | null, null),
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }
}
