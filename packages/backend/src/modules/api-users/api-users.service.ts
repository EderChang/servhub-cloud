import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateApiUserDto, UpdateApiUserDto, ApiUserScopeDto } from './dto';
import { toJsonString, fromJsonString, calculatePagination } from '../../common/utils/index';

// 包含 scopes 的 ApiUser 类型 (不含敏感字段)
type ApiUserWithScopes = Prisma.ApiUserGetPayload<{ include: { scopes: true } }>;
type SanitizedApiUser = Omit<ApiUserWithScopes, 'tokenHash'>;

@Injectable()
export class ApiUsersService {
  private readonly logger = new Logger(ApiUsersService.name);

  constructor(private readonly prisma: PrismaService) {}
// 生成 64 字符随机 token
  private generateToken(): string {
    return randomBytes(32).toString('hex');
  }

  // sha256 哈希
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  // 取前 8 位作为前缀 (便于识别)
  private getTokenPrefix(token: string): string {
    return token.substring(0, 8);
  }

  // 去除敏感字段 tokenHash, 并反序列化 scopes.actions (从 JSON 字符串解析为数组)
  private sanitize(apiUser: ApiUserWithScopes): SanitizedApiUser {
    const { tokenHash, scopes, ...rest } = apiUser;
    void tokenHash;
    return {
      ...rest,
      scopes: scopes.map((s) => ({
        ...s,
        actions: fromJsonString<string[]>(s.actions as unknown as string, []),
      })),
    } as unknown as SanitizedApiUser;
  }

  async validateToken(token: string): Promise<ApiUserWithScopes | null> {
    try {
      const tokenHash = this.hashToken(token);
      const apiUser = await this.prisma.apiUser.findUnique({
        where: { tokenHash },
        include: { scopes: true },
      });
      if (!apiUser || !apiUser.isActive) return null;
      if (apiUser.expiresAt && apiUser.expiresAt < new Date()) return null;
      await this.prisma.apiUser.update({
        where: { id: apiUser.id },
        data: { lastUsedAt: new Date() },
      });
      return apiUser;
    } catch (error) {
      this.logger.error(
        `验证 API token 失败: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
// 列表 (分页, 不返回 tokenHash)
  async findAll(page = 1, pageSize = 20) {
    const skip = (page - 1) * pageSize;
    const [items, total] = await Promise.all([
      this.prisma.apiUser.findMany({
        include: { scopes: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
      this.prisma.apiUser.count(),
    ]);
    return {
      items: items.map((u) => this.sanitize(u)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // 详情 (不返回 tokenHash)
  async findOne(id: string): Promise<SanitizedApiUser> {
    const apiUser = await this.prisma.apiUser.findUnique({
      where: { id },
      include: { scopes: true },
    });
    if (!apiUser) {
      throw new NotFoundException('API 用户不存在');
    }
    return this.sanitize(apiUser);
  }

  // 创建 (生成 token, 仅返回一次完整 token)
  async create(dto: CreateApiUserDto) {
    const token = this.generateToken();
    const tokenHash = this.hashToken(token);
    const tokenPrefix = this.getTokenPrefix(token);

    const { scopes, ...rest } = dto;

    const apiUser = await this.prisma.apiUser.create({
      data: {
        name: rest.name,
        description: rest.description,
        tokenHash,
        tokenPrefix,
        // 等保二级：API Token 默认 90 天有效期，禁止永久有效
        expiresAt: rest.expiresAt
          ? new Date(rest.expiresAt)
          : new Date(Date.now() + 90 * 86_400_000),
        scopes: scopes?.length
          ? {
              create: scopes.map((s) => ({
                entity: s.entity,
                actions: toJsonString(s.actions),
                scope: s.scope,
              })),
            }
          : undefined,
      },
      include: { scopes: true },
    });

    // 返回 sanitized 数据 + 完整 token (仅此一次)
    return {
      ...this.sanitize(apiUser),
      token,
    };
  }

  // 更新 (name / description / isActive / expiresAt)
  async update(id: string, dto: UpdateApiUserDto) {
    await this.findOne(id);
    const updated = await this.prisma.apiUser.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        isActive: dto.isActive,
        expiresAt:
          dto.expiresAt !== undefined
            ? dto.expiresAt
              ? new Date(dto.expiresAt)
              : null
            : undefined,
      },
      include: { scopes: true },
    });
    return this.sanitize(updated);
  }

  // 删除
  async remove(id: string) {
    await this.findOne(id);
    await this.prisma.apiUser.delete({ where: { id } });
    return { success: true, message: 'API 用户已删除' };
  }

  // 启用 / 禁用
  async toggle(id: string) {
    const apiUser = await this.findOne(id);
    return this.prisma.apiUser.update({
      where: { id },
      data: { isActive: !apiUser.isActive },
      select: { id: true, name: true, isActive: true },
    });
  }

  // 设置权限范围 (整体替换)
  async setScopes(id: string, scopes: ApiUserScopeDto[]) {
    await this.findOne(id);
    const updated = await this.prisma.apiUser.update({
      where: { id },
      data: {
        scopes: {
          deleteMany: {},
          create: scopes.map((s) => ({
            entity: s.entity,
            actions: toJsonString(s.actions),
            scope: s.scope,
          })),
        },
      },
      include: { scopes: true },
    });
    return this.sanitize(updated);
  }

  // 重新生成 token (返回新 token)
  async regenerate(id: string) {
    const apiUser = await this.findOne(id);
    const token = this.generateToken();
    const tokenHash = this.hashToken(token);
    const tokenPrefix = this.getTokenPrefix(token);

    await this.prisma.apiUser.update({
      where: { id },
      data: { tokenHash, tokenPrefix, lastUsedAt: null },
    });

    return { id: apiUser.id, token, tokenPrefix };
  }

  // 使用日志 (简化: 返回该 API 用户的关键信息, 含 lastUsedAt)
  async getLogs(id: string) {
    const apiUser = await this.findOne(id);

    // 知识库开放接口的调用记录（scene=open-api）。
    // 目前只有知识库把 API 用户的调用写进了埋点表，其它模块后续接同一张表即可。
    const [recent, grouped] = await Promise.all([
      this.prisma.knowledgeUsageLog.findMany({
        where: { userId: id, scene: 'open-api' },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          event: true,
          query: true,
          docId: true,
          createdAt: true,
        },
      }),
      this.prisma.knowledgeUsageLog.groupBy({
        by: ['event'],
        where: { userId: id, scene: 'open-api' },
        _count: { _all: true },
      }),
    ]);

    const stats = Object.fromEntries(
      grouped.map((item) => [item.event, item._count._all]),
    );

    return {
      id: apiUser.id,
      name: apiUser.name,
      tokenPrefix: apiUser.tokenPrefix,
      isActive: apiUser.isActive,
      expiresAt: apiUser.expiresAt,
      lastUsedAt: apiUser.lastUsedAt,
      createdAt: apiUser.createdAt,
      updatedAt: apiUser.updatedAt,
      scopes: apiUser.scopes,
      /** 知识库开放接口调用统计：expose / click / insert / search_miss */
      knowledgeCalls: stats,
      recentCalls: recent,
    };
  }
}
