import { ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedUser } from '../decorators/current-user.decorator';
import { fromJsonString } from '../utils';
import { SettingsService } from '../../modules/settings/settings.service';
import { passwordChangeRequired } from '../security/password-policy';
import {
  currentTenantId,
  DEFAULT_TENANT_ID,
  isMultiTenant,
  setCurrentTenantId,
} from '../tenant';

// 全局 JWT 认证守卫
// 同时支持 JWT (Authorization: Bearer xxx) 和 API Token (X-API-Token: xxx)
@Injectable()
export class JwtAuthGuard {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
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
      path?: string;
      url?: string;
    }>();

    const apiToken = request.headers['x-api-token'];
    const authHeader = request.headers.authorization;

    let user: AuthenticatedUser | null = null;

    if (apiToken) {
      user = await this.authenticateApiToken(apiToken);
    } else if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      user = await this.authenticateJwt(token, request);
    }

    if (!user) {
      throw new UnauthorizedException('未授权访问，请先登录');
    }

    // 以服务端数据库里的真实归属为准，覆盖请求头声明的租户。
    // 即使客户端伪造 X-Tenant-Id，也只能拿到自己租户的数据。
    const expectedTenantId = currentTenantId();
    const actualTenantId = user.tenantId ?? DEFAULT_TENANT_ID;
    if (
      isMultiTenant() &&
      expectedTenantId !== DEFAULT_TENANT_ID &&
      expectedTenantId !== actualTenantId
    ) {
      throw new ForbiddenException({
        code: 'TENANT_MISMATCH',
        message: '登录账号与当前访问的租户不匹配',
      });
    }
    setCurrentTenantId(actualTenantId);

    request.user = user;
    return true;
  }

  private async authenticateJwt(
    token: string,
    request?: { path?: string; url?: string },
  ): Promise<AuthenticatedUser | null> {
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        username: string;
        email: string;
        firstName: string;
        lastName: string;
        type?: string;
        sid?: string;
      }>(token);

      if (payload.type && payload.type !== 'user') {
        return null;
      }
      if (!payload.sid) {
        throw new UnauthorizedException({
          code: 'SESSION_INVALID',
          message: '登录令牌不包含有效会话，请重新登录',
        });
      }

      const session = await this.prisma.refreshToken.findUnique({
        where: { id: payload.sid },
      });
      if (!session || session.userId !== payload.sub) {
        throw new UnauthorizedException({
          code: 'SESSION_INVALID',
          message: '登录会话不存在，请重新登录',
        });
      }
      if (session.revokedAt) {
        const replaced = session.revokedReason === 'replaced_by_new_login';
        const overLimit = session.revokedReason === 'device_limit_exceeded';
        throw new UnauthorizedException({
          code: replaced || overLimit ? 'SESSION_REPLACED' : 'SESSION_REVOKED',
          message: overLimit
            ? '该账号同时在线设备数已达上限，本设备已下线'
            : replaced
              ? '该账号已在其他设备登录，当前设备已下线'
              : '登录会话已失效',
        });
      }
      const now = new Date();
      if (session.expiresAt <= now) {
        await this.prisma.refreshToken.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'session_expired' },
        });
        throw new UnauthorizedException({
          code: 'SESSION_EXPIRED',
          message: '登录会话已超过最长有效时间，请重新登录',
        });
      }

      const policy = await this.settingsService.getSessionSecuritySettings();
      if (
        policy.idleLogoutEnabled &&
        now.getTime() - session.lastActivityAt.getTime() > policy.idleTimeoutMinutes * 60_000
      ) {
        await this.prisma.refreshToken.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'idle_timeout' },
        });
        throw new UnauthorizedException({
          code: 'SESSION_IDLE_TIMEOUT',
          message: '长时间未操作，系统已自动退出',
        });
      }

      if (now.getTime() - session.lastActivityAt.getTime() >= 60_000) {
        await this.prisma.refreshToken.update({
          where: { id: session.id },
          data: { lastActivityAt: now },
        });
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

      // 等保二级：首次登录 / 管理员重置后未改密，或口令已过期时，仅允许改密与退出相关接口
      const rawPath = String(request?.path || request?.url || '').split('?')[0];
      const normalizedPath = rawPath.replace(/^\/api(?=\/|$)/, '');
      const passwordChangeExempt = /^\/auth\/(change-password|logout|me|session-policy|activity|2fa\/status|sessions)(\/|$)/.test(
        normalizedPath,
      );
      if (!passwordChangeExempt && passwordChangeRequired(user)) {
        throw new ForbiddenException({
          code: 'PASSWORD_CHANGE_REQUIRED',
          message: user.mustChangePassword
            ? '首次登录或管理员重置口令后须先修改密码'
            : '口令已超过有效期，请先修改密码',
        });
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
        roles: user.roles.map((ur) => ur.role.name),
        permissions,
        type: 'user',
        tenantId: user.tenantId ?? DEFAULT_TENANT_ID,
        sessionId: session.id,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException) throw error;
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
      tenantId: apiUser.tenantId ?? DEFAULT_TENANT_ID,
      apiUserId: apiUser.id,
    };
  }
}
