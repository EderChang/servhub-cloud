import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, ChangePasswordDto } from './dto';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { SettingsService } from '../settings/settings.service';

type UserWithRoles = {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: Array<{
    role: {
      name: string;
      dataScope: string | null;
      permissions: Array<{ entity: string; action: string; scope: string | null }>;
    };
  }>;
};

type LoginFailureState = {
  failures: number;
  resetAt: number;
};

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private readonly loginFailureWindowMs = 15 * 60_000;
  private readonly usernameLoginFailureLimit = 10;
  private readonly ipLoginFailureLimit = 100;
  private readonly usernameLoginFailures = new Map<string, LoginFailureState>();
  private readonly ipLoginFailures = new Map<string, LoginFailureState>();
  private loginAttemptChecks = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly settingsService: SettingsService,
  ) {}

  async onModuleInit(): Promise<void> {
    const legacyTokens = await this.prisma.refreshToken.findMany({
      where: { token: { not: '' } },
      select: { id: true, token: true },
    });
    let migrated = 0;
    for (const item of legacyTokens) {
      if (!/^[a-f0-9]{80}$/i.test(item.token)) continue;
      await this.prisma.refreshToken.update({
        where: { id: item.id },
        data: { token: this.hashRefreshToken(item.token) },
      });
      migrated += 1;
    }
    if (migrated > 0) {
      this.logger.log(`已将 ${migrated} 个旧版 Refresh Token 迁移为不可逆摘要`);
    }
  }

  async login(dto: LoginDto, request?: Request) {
    const policy = await this.settingsService.getSessionSecuritySettings();
    this.assertPasswordLoginRequest(request, policy.allowExternalPasswordLogin === true);

    const username = dto.username.trim();
    const loginIp = this.getLoginClientIp(request);
    this.assertLoginRateLimit(username, loginIp);
    const user = await this.prisma.user.findUnique({
      where: { username },
      include: {
        roles: {
          include: {
            role: {
              include: { permissions: true },
            },
          },
        },
      },
    });

    if (!user || user.deletedAt) {
      this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('用户名或密码错误');
    }
    if (user.status !== 'active') {
      this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('账号已被禁用');
    }

    let passwordValid = false;
    try {
      passwordValid = await argon2.verify(user.passwordHash, dto.password);
    } catch {
      // 避免历史异常哈希导致登录接口 500；统一按凭据错误处理。
      passwordValid = false;
    }
    if (!passwordValid) {
      this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('用户名或密码错误');
    }
    this.usernameLoginFailures.delete(this.normalizeLoginKey(username));

    const tokens = await this.generateTokens(user, {
      deviceId: dto.deviceId,
      sessionValidityDays: policy.sessionValidityDays,
      accessTokenMinutes: policy.accessTokenMinutes,
    });

    if (policy.singleDeviceLogin) {
      // 仅吊销「同一 deviceId 下的旧会话」以及「没有 deviceId 的历史旧会话」。
      // 不再清空其他 deviceId 的会话，避免：
      //   用户在同一浏览器不同 tab 登录第三方嵌入页 -> 共享 localStorage deviceId ->
      //   重新登录 ServHub -> 把主站 deviceId 的会话全部踢掉线。
      const currentDeviceId = dto.deviceId?.trim() || null;
      const orWhere: Array<Record<string, unknown>> = [];
      if (currentDeviceId) {
        orWhere.push({ deviceId: currentDeviceId });
      }
      orWhere.push({ deviceId: null });
      await this.prisma.refreshToken.updateMany({
        where: {
          userId: user.id,
          id: { not: tokens.sessionId },
          revokedAt: null,
          OR: orWhere,
        },
        data: {
          revokedAt: new Date(),
          revokedReason: 'replaced_by_new_login',
        },
      });
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this.toPublicTokenResult(tokens, policy);
  }

  private assertPasswordLoginRequest(
    request: Request | undefined,
    allowExternalPasswordLogin: boolean,
  ): void {
    // 保留内部服务调用能力；HTTP 登录请求仍会经过来源校验。
    if (!request || allowExternalPasswordLogin) return;

    const getHeader = (name: string): string => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] ?? '' : String(value ?? '');
    };
    const fetchSite = getHeader('sec-fetch-site').trim().toLowerCase();
    const originHeader = getHeader('origin').trim();
    const refererHeader = getHeader('referer').trim();
    const suppliedOrigin = this.extractOrigin(originHeader || refererHeader);
    const requestOrigin = this.getRequestOrigin(request);
    const trustedOrigins = this.getTrustedLoginOrigins(requestOrigin);

    if (fetchSite === 'cross-site') {
      throw new ForbiddenException(
        '已拒绝第三方账号密码登录，请从 ServHub 登录页面操作；系统集成请使用 API Token',
      );
    }

    if (suppliedOrigin && trustedOrigins.has(suppliedOrigin)) return;

    // 同源浏览器请求在部分代理环境下可能不带 Origin，但会带 Fetch Metadata。
    if (fetchSite === 'same-origin' && requestOrigin) return;

    // 本地开发时允许不同端口的前端开发服务器调用本地后端。
    if (
      process.env.NODE_ENV !== 'production' &&
      suppliedOrigin &&
      requestOrigin &&
      this.isLoopbackOrigin(suppliedOrigin) &&
      this.isLoopbackOrigin(requestOrigin)
    ) {
      return;
    }

    throw new ForbiddenException(
      '已拒绝第三方账号密码登录，请从 ServHub 登录页面操作；系统集成请使用 API Token',
    );
  }

  private extractOrigin(value: string): string | null {
    if (!value || value.toLowerCase() === 'null') return null;
    try {
      return new URL(value).origin;
    } catch {
      return null;
    }
  }

  private getRequestOrigin(request: Request): string | null {
    const forwardedProto = String(request.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim();
    const forwardedHost = String(request.headers['x-forwarded-host'] ?? '')
      .split(',')[0]
      .trim();
    const protocol = forwardedProto || request.protocol;
    const host = forwardedHost || request.get('host');
    if (!protocol || !host) return null;
    return this.extractOrigin(protocol + '://' + host);
  }

  private getTrustedLoginOrigins(requestOrigin: string | null): Set<string> {
    const values = [
      requestOrigin ?? '',
      process.env.AUTH_TRUSTED_LOGIN_ORIGINS ?? '',
      process.env.CORS_ORIGIN ?? '',
    ]
      .flatMap((value) => value.split(','))
      .map((value) => this.extractOrigin(value.trim()))
      .filter((value): value is string => Boolean(value));
    return new Set(values);
  }

  private isLoopbackOrigin(origin: string): boolean {
    try {
      const hostname = new URL(origin).hostname.toLowerCase();
      return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
    } catch {
      return false;
    }
  }

  private normalizeLoginKey(value: string): string {
    return value.trim().toLocaleLowerCase('en-US') || '<empty>';
  }

  private getLoginClientIp(request?: Request): string {
    if (!request) return '<internal>';
    const directIp = String(request.socket.remoteAddress || request.ip || '<unknown>')
      .replace(/^::ffff:/, '')
      .trim();
    const forwardedIp = String(request.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .replace(/^::ffff:/, '')
      .trim();
    return forwardedIp && this.isTrustedProxyAddress(directIp) ? forwardedIp : directIp;
  }

  private isTrustedProxyAddress(ip: string): boolean {
    if (ip === '::1' || ip === '127.0.0.1') return true;
    if (/^10\./.test(ip) || /^192\.168\./.test(ip)) return true;
    const match = ip.match(/^172\.(\d{1,3})\./);
    return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
  }

  private assertLoginRateLimit(username: string, ip: string): void {
    const now = Date.now();
    this.loginAttemptChecks += 1;
    if (this.loginAttemptChecks % 100 === 0) this.pruneLoginFailures(now);

    const usernameRetryMs = this.retryAfterMs(
      this.usernameLoginFailures,
      this.normalizeLoginKey(username),
      this.usernameLoginFailureLimit,
      now,
    );
    const ipRetryMs = this.retryAfterMs(
      this.ipLoginFailures,
      ip,
      this.ipLoginFailureLimit,
      now,
    );
    const retryMs = Math.max(usernameRetryMs, ipRetryMs);
    if (retryMs > 0) {
      const retryAfterSeconds = Math.max(1, Math.ceil(retryMs / 1000));
      throw new HttpException(
        {
          code: 'LOGIN_RATE_LIMITED',
          message: '登录失败次数过多，请稍后再试',
          details: { retryAfterSeconds },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private retryAfterMs(
    store: Map<string, LoginFailureState>,
    key: string,
    limit: number,
    now: number,
  ): number {
    const state = store.get(key);
    if (!state) return 0;
    if (state.resetAt <= now) {
      store.delete(key);
      return 0;
    }
    return state.failures >= limit ? state.resetAt - now : 0;
  }

  private recordLoginFailure(username: string, ip: string): void {
    const now = Date.now();
    this.incrementLoginFailure(this.usernameLoginFailures, this.normalizeLoginKey(username), now);
    this.incrementLoginFailure(this.ipLoginFailures, ip, now);
  }

  private incrementLoginFailure(
    store: Map<string, LoginFailureState>,
    key: string,
    now: number,
  ): void {
    const previous = store.get(key);
    if (!previous || previous.resetAt <= now) {
      store.set(key, { failures: 1, resetAt: now + this.loginFailureWindowMs });
    } else {
      previous.failures += 1;
    }
    if (store.size > 10_000) {
      this.pruneLoginFailures(now);
      if (store.size > 10_000) store.delete(store.keys().next().value as string);
    }
  }

  private pruneLoginFailures(now: number): void {
    for (const store of [this.usernameLoginFailures, this.ipLoginFailures]) {
      for (const [key, value] of store) {
        if (value.resetAt <= now) store.delete(key);
      }
    }
  }

  async refresh(refreshToken: string) {
    const tokenHash = this.hashRefreshToken(refreshToken);
    let token = await this.prisma.refreshToken.findUnique({
      where: { token: tokenHash },
      include: {
        user: {
          include: {
            roles: {
              include: {
                role: { include: { permissions: true } },
              },
            },
          },
        },
      },
    });

    // 升级期间兼容尚未完成启动迁移的旧会话；命中后立即替换为摘要。
    if (!token && /^[a-f0-9]{80}$/i.test(refreshToken)) {
      const legacyToken = await this.prisma.refreshToken.findUnique({
        where: { token: refreshToken },
        include: {
          user: {
            include: {
              roles: {
                include: {
                  role: { include: { permissions: true } },
                },
              },
            },
          },
        },
      });
      if (legacyToken) {
        await this.prisma.refreshToken.update({
          where: { id: legacyToken.id },
          data: { token: tokenHash },
        });
        token = { ...legacyToken, token: tokenHash };
      }
    }

    if (!token) {
      throw new UnauthorizedException({
        code: 'SESSION_INVALID',
        message: '登录会话不存在，请重新登录',
      });
    }
    if (token.revokedAt) {
      const replaced = token.revokedReason === 'replaced_by_new_login';
      throw new UnauthorizedException({
        code: replaced ? 'SESSION_REPLACED' : 'SESSION_REVOKED',
        message: replaced ? '该账号已在其他设备登录，当前设备已下线' : '登录会话已失效',
      });
    }
    if (token.expiresAt <= new Date()) {
      await this.revokeSession(token.id, 'session_expired');
      throw new UnauthorizedException({
        code: 'SESSION_EXPIRED',
        message: '登录会话已超过最长有效时间，请重新登录',
      });
    }
    if (token.user.status !== 'active' || token.user.deletedAt) {
      await this.revokeSession(token.id, 'user_unavailable');
      throw new UnauthorizedException('账号已被禁用或删除');
    }

    const policy = await this.settingsService.getSessionSecuritySettings();
    if (!policy.autoRefreshEnabled) {
      await this.revokeSession(token.id, 'token_refresh_disabled');
      throw new UnauthorizedException({
        code: 'TOKEN_REFRESH_DISABLED',
        message: '访问令牌已到期，请重新登录',
      });
    }
    if (
      policy.idleLogoutEnabled &&
      Date.now() - token.lastActivityAt.getTime() > policy.idleTimeoutMinutes * 60_000
    ) {
      await this.revokeSession(token.id, 'idle_timeout');
      throw new UnauthorizedException({
        code: 'SESSION_IDLE_TIMEOUT',
        message: '长时间未操作，系统已自动退出',
      });
    }

    const tokens = await this.generateTokens(token.user, {
      deviceId: token.deviceId ?? undefined,
      sessionExpiresAt: token.expiresAt,
      accessTokenMinutes: policy.accessTokenMinutes,
    });

    // refresh 时：单设备登录场景下，仅吊销「同 deviceId + 空 deviceId」的旧会话。
    // 避免用户在其他 tab/嵌入页中重新登录导致主站被踢。
    const refreshOrWhere: Array<Record<string, unknown>> = [];
    if (token.deviceId) {
      refreshOrWhere.push({ deviceId: token.deviceId });
    }
    refreshOrWhere.push({ deviceId: null });
    await this.prisma.refreshToken.updateMany({
      where: {
        userId: token.userId,
        ...(policy.singleDeviceLogin
          ? { id: { not: tokens.sessionId }, OR: refreshOrWhere }
          : { id: token.id }),
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
        revokedReason: policy.singleDeviceLogin ? 'rotated_single_device_session' : 'token_rotated',
      },
    });

    return this.toPublicTokenResult(tokens, policy);
  }

  async logout(sessionId?: string, refreshToken?: string) {
    if (sessionId) {
      await this.revokeSession(sessionId, 'manual_logout');
    } else if (refreshToken) {
      const tokenHash = this.hashRefreshToken(refreshToken);
      const session = await this.prisma.refreshToken.findFirst({
        where: {
          revokedAt: null,
          OR: [
            { token: tokenHash },
            ...(/^[a-f0-9]{80}$/i.test(refreshToken) ? [{ token: refreshToken }] : []),
          ],
        },
        select: { id: true, token: true },
      });
      if (session) {
        if (session.token !== tokenHash) {
          await this.prisma.refreshToken.update({
            where: { id: session.id },
            data: { token: tokenHash },
          });
        }
        await this.revokeSession(session.id, 'manual_logout');
      }
    }
    return { success: true, message: '已退出登录' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('用户不存在');

    let valid = false;
    try {
      valid = await argon2.verify(user.passwordHash, dto.currentPassword);
    } catch {
      valid = false;
    }
    if (!valid) throw new BadRequestException('当前密码不正确');

    const newHash = await argon2.hash(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash: newHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'password_changed' },
      });
    });

    return { success: true, message: '密码已更新，请重新登录' };
  }

  async getSessionPolicy() {
    return this.settingsService.getSessionSecuritySettings();
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: {
              include: { permissions: true },
            },
          },
        },
        teams: { include: { team: true } },
      },
    });

    if (!user) throw new NotFoundException('用户不存在');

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
      roles: user.roles.map((ur) => ur.role.name),
      teams: user.teams.map((tm) => ({
        id: tm.team.id,
        name: tm.team.name,
        role: tm.role,
      })),
      permissions,
    };
  }

  private async generateTokens(
    user: UserWithRoles,
    options: {
      deviceId?: string;
      sessionValidityDays?: number;
      sessionExpiresAt?: Date;
      accessTokenMinutes: number;
    },
  ) {
    const permissions = user.roles.flatMap((ur) =>
      ur.role.permissions.map((p) => ({
        entity: p.entity,
        action: p.action,
        scope: p.scope ?? ur.role.dataScope ?? null,
      })),
    );

    const refreshToken = randomBytes(40).toString('hex');
    const expiresAt = options.sessionExpiresAt
      ? new Date(options.sessionExpiresAt)
      : new Date(Date.now() + (options.sessionValidityDays ?? 7) * 86_400_000);
    const session = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        token: this.hashRefreshToken(refreshToken),
        expiresAt,
        lastActivityAt: new Date(),
        deviceId: options.deviceId?.trim() || null,
      },
    });

    const payload = {
      sub: user.id,
      sid: session.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      type: 'user',
    };
    const accessToken = await this.jwtService.signAsync(payload, {
      expiresIn: `${options.accessTokenMinutes}m`,
    });

    return {
      sessionId: session.id,
      accessToken,
      refreshToken,
      expiresIn: options.accessTokenMinutes * 60,
      sessionExpiresAt: expiresAt.toISOString(),
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        roles: user.roles.map((ur) => ur.role.name),
        permissions,
      },
    };
  }

  private toPublicTokenResult<T extends { sessionId: string }>(
    tokens: T,
    sessionPolicy: Awaited<ReturnType<SettingsService['getSessionSecuritySettings']>>,
  ): Omit<T, 'sessionId'> & { sessionPolicy: typeof sessionPolicy } {
    const { sessionId: _sessionId, ...publicTokens } = tokens;
    return { ...publicTokens, sessionPolicy };
  }

  private async revokeSession(sessionId: string, reason: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }
}
