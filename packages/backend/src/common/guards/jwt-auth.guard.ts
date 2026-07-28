import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedUser } from '../decorators/current-user.decorator';
import { fromJsonString } from '../utils';

// 全局 JWT 认证守卫
// 同时支持 JWT (Authorization: Bearer xxx) 和 API Token (X-API-Token: xxx)
@Injectable()
export class JwtAuthGuard {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      headers: { authorization?: string; 'x-api-token'?: string };
      user?: AuthenticatedUser;
    }>();

    const apiToken = request.headers['x-api-token'];
    const authHeader = request.headers.authorization;

    let user: AuthenticatedUser | null = null;

    if (apiToken) {
      user = await this.authenticateApiToken(apiToken);
    } else if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      user = await this.authenticateJwt(token);
    }

    if (!user) {
      throw new UnauthorizedException('未授权访问，请先登录');
    }

    request.user = user;
    return true;
  }

  private async authenticateJwt(token: string): Promise<AuthenticatedUser | null> {
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        username: string;
        email: string;
        firstName: string;
        lastName: string;
        type?: string;
      }>(token);

      if (payload.type && payload.type !== 'user') {
        return null;
      }

      // 从数据库加载用户角色和权限
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        include: {
          roles: {
            include: {
              role: {
                include: {
                  permissions: true,
                },
              },
            },
          },
        },
      });

      if (!user || user.status !== 'active') {
        return null;
      }

      const permissions = user.roles.flatMap((ur) =>
        ur.role.permissions.map((p) => ({
          entity: p.entity,
          action: p.action,
          scope: p.scope,
        })),
      );

      return {
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        roles: user.roles.map((ur) => ur.role.name),
        permissions,
        type: 'user',
      };
    } catch {
      return null;
    }
  }

  private async authenticateApiToken(token: string): Promise<AuthenticatedUser | null> {
    // 简单的 token hash 比较
    const crypto = await import('crypto');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const apiUser = await this.prisma.apiUser.findUnique({
      where: { tokenHash },
      include: { scopes: true },
    });

    if (!apiUser || !apiUser.isActive) {
      return null;
    }

    if (apiUser.expiresAt && apiUser.expiresAt < new Date()) {
      return null;
    }

    // 更新最后使用时间
    await this.prisma.apiUser.update({
      where: { id: apiUser.id },
      data: { lastUsedAt: new Date() },
    });

    const permissions = apiUser.scopes.flatMap((scope) =>
      fromJsonString<string[]>(scope.actions, []).map((action) => ({
        entity: scope.entity,
        action,
        scope: scope.scope,
      })),
    );

    return {
      id: apiUser.id,
      username: apiUser.name,
      email: '',
      firstName: apiUser.name,
      lastName: '',
      roles: ['api_user'],
      permissions,
      type: 'api_user',
      apiUserId: apiUser.id,
    };
  }
}
