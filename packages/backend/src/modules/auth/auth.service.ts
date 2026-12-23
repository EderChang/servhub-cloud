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
import { TwoFactorService, type TwoFactorMethod } from './two-factor.service';
import {
  currentTenantId,
  currentTenantStore,
  DEFAULT_TENANT_ID,
  isMultiTenant,
  isPlatformTenantRef,
  runAsPlatform,
  setCurrentTenantId,
} from '../../common/tenant';

type UserWithRoles = {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  /** 头像 data URL；登录响应需要带上，避免会话首帧显示占位图 */
  avatar?: string | null;
  /** 租户归属；single 模式为 _default，历史数据回填前可能为 null */
  tenantId?: string | null;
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

/** 登录候选账号：含密码哈希与两步验证状态（findLoginUser 的命中结果） */
type LoginCandidate = UserWithRoles & {
  passwordHash: string;
  status: string;
  twoFactorEnabled: boolean;
  twoFactorConfirmedAt: Date | null;
  twoFactorSecret: string | null;
  twoFactorMethod: string | null;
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
    private readonly twoFactor: TwoFactorService,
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

    // 登录页显式填写的租户标识优先于请求头。
    // 只靠 X-Tenant-Id 时，外层反向代理一旦丢弃自定义头，请求就会退回跨租户消歧，
    // 用户即便填了租户标识也会反复看到「该账号同时存在于多个租户」。
    const tenantRef = dto.tenantCode?.trim();
    const tenantSpecified = Boolean(tenantRef);
    if (tenantRef) {
      const tenantId = await this.resolveTenantRef(tenantRef);
      if (!tenantId) {
        throw new UnauthorizedException('租户标识无效，请核对租户短码后重试');
      }
      setCurrentTenantId(tenantId, 'header');
    }

    const resolved = await this.findLoginUser(username, dto.password, tenantSpecified);
    if (!resolved) {
      this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('用户名或密码错误');
    }
    if ('ambiguous' in resolved) {
      this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException(
        '该账号同时存在于多个租户，请在登录时填写租户标识后重试',
      );
    }
    const user = resolved;
    if (user.status !== 'active') {
      this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('账号已被禁用');
    }
    this.usernameLoginFailures.delete(this.normalizeLoginKey(username));

    // 两步验证策略命中的账号先不签发令牌，只返回一次性的验证挑战
    const requirement = await this.twoFactor.requirementFor({
      id: user.id,
      twoFactorEnabled: user.twoFactorEnabled,
      twoFactorConfirmedAt: user.twoFactorConfirmedAt,
      twoFactorSecret: user.twoFactorSecret,
      twoFactorMethod: user.twoFactorMethod,
      roles: user.roles.map((item) => item.role.name),
    });
    if (requirement) {
      const challenge = await this.twoFactor.createChallenge({
        userId: user.id,
        purpose: requirement.stage === 'bind' ? 'bind' : 'login',
        method: 'totp',
        clientIp: loginIp,
      });
      return {
        twoFactorRequired: true as const,
        stage: requirement.stage,
        challengeId: challenge.id,
        expiresAt: challenge.expiresAt.toISOString(),
        methods: requirement.methods,
        account: user.username,
        emailHint: this.maskEmail(user.email),
      };
    }

    return this.issueSession(user, dto, policy, {
      ip: loginIp,
      userAgent: this.readUserAgent(request),
    });
  }

  /** 完成第二步验证后签发正式令牌 */
  async verifyTwoFactor(
    challengeId: string,
    code: string,
    method: TwoFactorMethod | 'recovery',
    deviceId?: string,
    context?: { ip?: string; userAgent?: string },
  ) {
    const challenge = await this.twoFactor.findChallenge(challengeId);
    if (challenge.purpose === 'reset') {
      throw new BadRequestException('该验证码用于重置密码，请回到重置流程');
    }
    if (!['totp', 'email', 'recovery'].includes(method)) {
      throw new BadRequestException('不支持的验证方式');
    }
    await this.twoFactor.verifyCode({ ...challenge, method }, code);

    const user = await this.loadUserWithRoles(challenge.userId);
    if (!user || user.deletedAt) throw new UnauthorizedException('账号不存在');
    if (user.status !== 'active') throw new UnauthorizedException('账号已被禁用');

    if (challenge.purpose === 'bind') {
      // 强制策略下首次登录：这一步只是确认动态码，绑定在 bind/confirm 里完成
      return {
        twoFactorRequired: true as const,
        stage: 'bind' as const,
        challengeId: challenge.id,
        expiresAt: challenge.expiresAt.toISOString(),
        methods: ['totp' as const],
        account: user.username,
        emailHint: this.maskEmail(user.email),
      };
    }

    await this.twoFactor.touchVerified(user.id);
    await this.twoFactor.consumeChallenge(challenge.id);
    const policy = await this.settingsService.getSessionSecuritySettings();
    return this.issueSession(user, { deviceId }, policy, context);
  }

  /** 两步验证选邮箱方式：给账号邮箱发验证码，并返回独立的邮箱挑战 ID */
  async sendTwoFactorEmailCode(challengeId: string) {
    const challenge = await this.twoFactor.findChallenge(challengeId);
    if (challenge.purpose === 'reset') throw new BadRequestException('该请求用于重置密码');
    const user = await this.prisma.user.findUnique({
      where: { id: challenge.userId },
      select: { email: true, deletedAt: true, status: true },
    });
    if (!user || user.deletedAt) throw new UnauthorizedException('账号不存在');
    if (user.status !== 'active') throw new UnauthorizedException('账号已被禁用');
    if (!user.email) throw new BadRequestException('账号未绑定邮箱，请使用验证器动态码');

    const emailChallenge = await this.twoFactor.sendEmailCode({
      userId: challenge.userId,
      purpose: challenge.purpose as 'login' | 'bind',
      email: user.email,
    });
    return {
      success: true,
      challengeId: emailChallenge.challengeId,
      expiresAt: emailChallenge.expiresAt.toISOString(),
      emailHint: this.maskEmail(user.email),
    };
  }

  /** 强制绑定场景：下发 TOTP 密钥与 otpauth 链接 */
  async beginTwoFactorBind(challengeId: string) {
    const challenge = await this.twoFactor.findChallenge(challengeId);
    if (challenge.purpose !== 'bind') throw new BadRequestException('当前请求不需要绑定两步验证');
    const user = await this.prisma.user.findUnique({
      where: { id: challenge.userId },
      select: { username: true, email: true },
    });
    if (!user) throw new UnauthorizedException('账号不存在');
    const setup = await this.twoFactor.beginTotpSetup(challenge.userId, user.username || user.email);
    return { ...setup, account: user.username, issuer: process.env.TWO_FACTOR_ISSUER || 'ServHub' };
  }

  async confirmTwoFactorBind(
    challengeId: string,
    code: string,
    deviceId?: string,
    context?: { ip?: string; userAgent?: string },
  ) {
    const challenge = await this.twoFactor.findChallenge(challengeId);
    if (challenge.purpose !== 'bind') throw new BadRequestException('当前请求不需要绑定两步验证');
    const recovery = await this.twoFactor.confirmTotpSetup(challenge.userId, code);
    await this.twoFactor.consumeChallenge(challenge.id);
    const user = await this.loadUserWithRoles(challenge.userId);
    if (!user) throw new UnauthorizedException('账号不存在');
    const policy = await this.settingsService.getSessionSecuritySettings();
    const session = await this.issueSession(user, { deviceId } as LoginDto, policy, context);
    return { ...session, recoveryCodes: recovery.recoveryCodes };
  }

  /** 登录成功后签发令牌：登录与两步验证校验共用 */
  private async issueSession(
    user: UserWithRoles & { id: string },
    dto: { deviceId?: string },
    policy: Awaited<ReturnType<SettingsService['getSessionSecuritySettings']>>,
    context?: { ip?: string; userAgent?: string },
  ) {
    // 2FA 二次验证 / 强制绑定等路径走到这里时，请求上下文可能仍是解析阶段的
    // 猜测租户（_default）；会话与刷新令牌必须落在用户真实租户，这里统一校正。
    if (isMultiTenant() && user.tenantId && user.tenantId !== currentTenantId()) {
      setCurrentTenantId(user.tenantId, 'token');
    }

    const tokens = await this.generateTokens(user, {
      deviceId: dto.deviceId,
      sessionValidityDays: policy.sessionValidityDays,
      accessTokenMinutes: policy.accessTokenMinutes,
      ip: context?.ip,
      userAgent: context?.userAgent,
    });

    // 单设备登录：吊销同一 deviceId 下的旧会话以及没有 deviceId 的历史旧会话。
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

    // 同时在线设备数上限：0 表示不限制。
    // 超限时下线最早登录的会话，保证本次登录能进去（否则会出现「登录成功即被踢」）。
    const maxDevices = policy.maxDevicesPerUser ?? 0;
    if (maxDevices > 0) {
      const activeSessions = await this.prisma.refreshToken.findMany({
        where: {
          userId: user.id,
          id: { not: tokens.sessionId },
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      const overflow = activeSessions.length - (maxDevices - 1);
      if (overflow > 0) {
        await this.prisma.refreshToken.updateMany({
          where: {
            id: { in: activeSessions.slice(0, overflow).map((item) => item.id) },
            revokedAt: null,
          },
          data: { revokedAt: new Date(), revokedReason: 'device_limit_exceeded' },
        });
      }
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this.toPublicTokenResult(tokens, policy);
  }

  private maskEmail(email: string): string {
    const [name, domain] = String(email || '').split('@');
    if (!name || !domain) return '';
    const head = name.slice(0, Math.min(2, name.length));
    return `${head}${'*'.repeat(Math.max(1, name.length - head.length))}@${domain}`;
  }

  /**
   * 把登录页输入的租户标识解析成真实租户 ID。
   * 兼容短码、租户名称与 ID，并忽略大小写（前端会把输入规范化为小写）。
   * 租户数量有限，一次取回后在内存比较，避免依赖数据库的大小写不敏感查询。
   */
  private async resolveTenantRef(ref: string): Promise<string | null> {
    const value = ref.trim();
    if (!value) return null;
    // 平台主租户是内置空间、不在 Tenant 表里，先匹配保留别名。
    if (isPlatformTenantRef(value)) return DEFAULT_TENANT_ID;
    const rows = await runAsPlatform(() =>
      this.prisma.tenant.findMany({ select: { id: true, code: true, name: true } }),
    );
    const lowered = value.toLocaleLowerCase('en-US');
    const hit = rows.find(
      (item) =>
        item.id === value ||
        item.code.trim().toLocaleLowerCase('en-US') === lowered ||
        item.name.trim().toLocaleLowerCase('en-US') === lowered,
    );
    return hit?.id ?? null;
  }

  /**
   * single 模式下的账号查询范围。
   *
   * 从 multi 切回 single 后，库里可能残留其他租户的同名账号（例如每个租户各有一个
   * admin）。single 模式语义是所有数据归属内置租户 _default，因此按用户名/邮箱定位
   * 账号时必须限定 _default（兼容改造前 tenantId 为 null 的历史行），否则 findFirst
   * 可能命中其他租户的同名账号，拿错误哈希比对导致「用户名或密码错误」。
   */
  private singleTenantUserWhere(): { AND?: Array<Record<string, unknown>> } {
    if (isMultiTenant()) return {};
    return {
      AND: [{ OR: [{ tenantId: DEFAULT_TENANT_ID }, { tenantId: null }] }],
    };
  }

  /**
   * 登录用户查找：multi 模式下解析租户并用密码校验消歧。
   *
   * 请求头/子域名已给出租户时（登录页填了租户标识），只在该租户内查找；
   * 未给标识时跨租户收集同名账号，用密码校验消歧：
   *   - 恰好一个通过 → 命中，并把请求上下文切到该用户真实租户
   *     （后续 issueSession 写会话、登出踢旧会话都落在正确租户）；
   *   - 多个通过 → ambiguous，要求填写租户标识，不泄露具体有哪些租户；
   *   - 零个 → 按用户名或密码错误处理。
   *
   * single 模式维持原有行为：当前租户（恒为 _default）内查找。
   */
  private async findLoginUser(
    username: string,
    password: string,
    tenantSpecified = false,
  ): Promise<
    | { ambiguous: true }
    | LoginCandidate
    | null
  > {
    const include = {
      roles: { include: { role: { include: { permissions: true } } } },
    } as const;

    const candidates: LoginCandidate[] = [];

    const crossTenant =
      !tenantSpecified &&
      isMultiTenant() &&
      currentTenantId() === '_default' &&
      currentTenantStore().source === 'explicit';

    if (crossTenant) {
      const rows = await runAsPlatform(() =>
        this.prisma.user.findMany({ where: { username, deletedAt: null }, include }),
      );
      candidates.push(...rows);
    } else {
      const row = await this.prisma.user.findFirst({
        where: { username, deletedAt: null, ...this.singleTenantUserWhere() },
        include,
      });
      if (row) candidates.push(row);
    }

    const matches: LoginCandidate[] = [];
    for (const row of candidates) {
      try {
        if (await argon2.verify(row.passwordHash, password)) matches.push(row);
      } catch {
        // 历史异常哈希按凭据错误处理，避免登录接口 500
      }
    }

    if (matches.length === 0) return null;
    if (matches.length > 1) return { ambiguous: true };

    const user = matches[0];
    // 命中后把上下文切到该用户的真实租户，覆盖解析阶段的猜测值
    if (isMultiTenant() && user.tenantId) {
      setCurrentTenantId(user.tenantId, 'token');
    }
    return user;
  }

  private async loadUserWithRoles(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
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
      const overLimit = token.revokedReason === 'device_limit_exceeded';
      throw new UnauthorizedException({
        code: replaced || overLimit ? 'SESSION_REPLACED' : 'SESSION_REVOKED',
        message: overLimit
          ? '该账号同时在线设备数已达上限，本设备已下线'
          : replaced
            ? '该账号已在其他设备登录，当前设备已下线'
            : '登录会话已失效',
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
        id: { not: tokens.sessionId },
        OR: refreshOrWhere,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
        revokedReason: 'rotated_single_device_session',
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
        // 性别存放在员工档案（HrmsEmployee），User 表本身没有该字段；
        // 通过一对一关联读取真实录入值，未绑定档案时为空，前端按未知处理。
        hrmsEmployee: { select: { gender: true } },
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
      gender: user.hrmsEmployee?.gender ?? null,
      status: user.status,
      lastLoginAt: user.lastLoginAt,
      roles: user.roles.map((ur) => ur.role.name),
      teams: user.teams.map((tm) => ({
        id: tm.team.id,
        name: tm.team.name,
        role: tm.role,
      })),
      permissions,
      tenantId: user.tenantId ?? '_default',
    };
  }

  private async generateTokens(
    user: UserWithRoles,
    options: {
      deviceId?: string;
      sessionValidityDays?: number;
      sessionExpiresAt?: Date;
      accessTokenMinutes: number;
      ip?: string;
      userAgent?: string;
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
        ip: options.ip?.trim() || null,
        userAgent: options.userAgent?.slice(0, 500) || null,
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
        // 头像随登录/刷新响应一起下发，避免刷新首帧先渲染占位图再跳变
        avatar: user.avatar,
        roles: user.roles.map((ur) => ur.role.name),
        permissions,
        tenantId: user.tenantId ?? '_default',
      },
    };
  }

  // ─────────────── 忘记密码 ───────────────
  /**
   * 自助重置第一步：按用户名或邮箱发验证码。
   * 无论账号是否存在都返回同样的提示，避免被用来枚举账号。
   */
  async requestPasswordReset(account: string, clientIp?: string) {
    const key = String(account ?? '').trim();
    if (!key) throw new BadRequestException('请输入用户名或注册邮箱');
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ username: key }, { email: key }], deletedAt: null, ...this.singleTenantUserWhere() },
      select: { id: true, email: true, status: true },
    });
    if (user && user.email && user.status === 'active') {
      try {
        await this.twoFactor.sendEmailCode({
          userId: user.id,
          purpose: 'reset',
          email: user.email,
          clientIp,
        });
      } catch (error) {
        this.logger.warn(`重置密码验证码发送失败 userId=${user.id}: ${(error as Error).message}`);
      }
    }
    return {
      success: true,
      message: '如果该账号存在并已绑定邮箱，验证码已发送，请查收邮件',
      emailReady: await this.twoFactor.isEmailDeliveryReady(),
    };
  }

  /** 自助重置第二步：校验验证码并设置新密码 */
  async resetPassword(account: string, code: string, newPassword: string, clientIp?: string) {
    const key = String(account ?? '').trim();
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ username: key }, { email: key }], deletedAt: null, ...this.singleTenantUserWhere() },
      select: { id: true, status: true },
    });
    if (!user) throw new BadRequestException('验证码无效或已过期');
    if (user.status !== 'active') throw new ForbiddenException('账号已被禁用，请联系管理员');

    const challenge = await this.prisma.twoFactorChallenge.findFirst({
      where: { userId: user.id, purpose: 'reset', method: 'email', consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) throw new BadRequestException('验证码无效或已过期，请重新获取');
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('验证码已过期，请重新获取');
    }
    await this.twoFactor.verifyCode(challenge, code);

    const passwordHash = await argon2.hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'password_reset' },
      });
      await tx.twoFactorChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
    });
    this.logger.log(`账号 ${user.id} 通过邮箱验证码重置了密码 ip=${clientIp ?? '-'}`);
    return { success: true, message: '密码已重置，请使用新密码登录' };
  }

  /** 管理员重置：不传新密码则生成一次性临时密码，并强制该账号所有会话下线 */
  async adminResetPassword(userId: string, newPassword?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, deletedAt: true },
    });
    if (!user || user.deletedAt) throw new NotFoundException('用户不存在');
    const tempPassword = newPassword?.trim() || `Sv${randomBytes(4).toString('hex')}!`;
    if (tempPassword.length < 8) throw new BadRequestException('新密码至少 8 位');

    const passwordHash = await argon2.hash(tempPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'admin_password_reset' },
      });
    });
    return { success: true, username: user.username, temporaryPassword: tempPassword };
  }

  // ─────────────── 账号自身的两步验证设置 ───────────────
  async getTwoFactorStatus(userId: string) {
    return this.twoFactor.status(userId);
  }

  async setupTwoFactor(userId: string, method: TwoFactorMethod) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, email: true },
    });
    if (!user) throw new NotFoundException('用户不存在');
    if (method === 'email') {
      if (!user.email) throw new BadRequestException('账号未绑定邮箱，无法使用邮箱验证');
      await this.twoFactor.sendEmailCode({ userId, purpose: 'bind', email: user.email });
      return { method: 'email' as const, emailHint: this.maskEmail(user.email) };
    }
    const setup = await this.twoFactor.beginTotpSetup(userId, user.username || user.email);
    return { method: 'totp' as const, ...setup, account: user.username };
  }

  async activateTwoFactor(userId: string, method: TwoFactorMethod, code: string) {
    if (method === 'email') {
      const challenge = await this.prisma.twoFactorChallenge.findFirst({
        where: { userId, purpose: 'bind', method: 'email', consumedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (!challenge) throw new BadRequestException('请先获取邮箱验证码');
      if (challenge.expiresAt.getTime() < Date.now()) throw new BadRequestException('验证码已过期，请重新获取');
      await this.twoFactor.verifyCode(challenge, code);
      await this.twoFactor.consumeChallenge(challenge.id);
      return this.twoFactor.enableEmailMethod(userId);
    }
    return this.twoFactor.confirmTotpSetup(userId, code);
  }

  async disableTwoFactor(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, twoFactorEnabled: true },
    });
    if (!user) throw new NotFoundException('用户不存在');
    if (!user.twoFactorEnabled) return { success: true };
    let valid = false;
    try {
      valid = await argon2.verify(user.passwordHash, password ?? '');
    } catch {
      valid = false;
    }
    if (!valid) throw new BadRequestException('密码不正确，无法关闭两步验证');
    return this.twoFactor.disable(userId);
  }

  async regenerateRecoveryCodes(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!user) throw new NotFoundException('用户不存在');
    let valid = false;
    try {
      valid = await argon2.verify(user.passwordHash, password ?? '');
    } catch {
      valid = false;
    }
    if (!valid) throw new BadRequestException('密码不正确');
    return this.twoFactor.regenerateRecoveryCodes(userId);
  }

  private toPublicTokenResult<T extends { sessionId: string }>(
    tokens: T,
    sessionPolicy: Awaited<ReturnType<SettingsService['getSessionSecuritySettings']>>,
  ): Omit<T, 'sessionId'> & { sessionPolicy: typeof sessionPolicy } {
    const { sessionId: _sessionId, ...publicTokens } = tokens;
    return { ...publicTokens, sessionPolicy };
  }

  /** 我的登录设备：只返回仍有效的会话，current 标记当前设备 */
  async listSessions(user: { id: string; sessionId?: string }) {
    const sessions = await this.prisma.refreshToken.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        deviceId: true,
        ip: true,
        userAgent: true,
        createdAt: true,
        lastActivityAt: true,
        expiresAt: true,
      },
    });
    return sessions.map((item) => ({ ...item, current: item.id === user.sessionId }));
  }

  /** 下线自己的指定设备会话（不能操作他人会话） */
  async revokeSessionById(user: { id: string; sessionId?: string }, sessionId: string) {
    const target = await this.prisma.refreshToken.findFirst({
      where: { id: sessionId, userId: user.id },
      select: { id: true, revokedAt: true },
    });
    if (!target) throw new NotFoundException('登录设备不存在或已下线');
    if (!target.revokedAt) {
      await this.prisma.refreshToken.update({
        where: { id: target.id },
        data: { revokedAt: new Date(), revokedReason: 'manual_logout' },
      });
    }
    return { success: true, current: target.id === user.sessionId };
  }

  /** 下线其他所有设备，保留当前会话 */
  async revokeOtherSessions(user: { id: string; sessionId?: string }) {
    const result = await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        revokedAt: null,
        ...(user.sessionId ? { id: { not: user.sessionId } } : {}),
      },
      data: { revokedAt: new Date(), revokedReason: 'logout_other_devices' },
    });
    return { success: true, revoked: result.count };
  }

  /** 读取 UA，仅用于登录设备列表展示 */
  private readUserAgent(request?: Request): string | undefined {
    const raw = request?.headers?.['user-agent'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return value ? String(value).slice(0, 500) : undefined;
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
