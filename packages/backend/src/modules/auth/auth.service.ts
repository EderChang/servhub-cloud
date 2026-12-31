import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, ChangePasswordDto, DomainLoginDto } from './dto';
import { DomainLdapService } from './domain-ldap.service';
import {
  normalizeDomainLogin,
  readDomainLdapConfig,
  type DomainIdentity,
  type DomainLdapConfig,
} from './domain-login.config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { SettingsService } from '../settings/settings.service';
import { TwoFactorService, type TwoFactorMethod } from './two-factor.service';
import {
  isPasswordReused,
  nextPasswordHistory,
  passwordChangeRequired,
  validatePasswordPolicy,
} from '../../common/security/password-policy';
import {
  currentTenantId,
  currentTenantStore,
  DEFAULT_TENANT_ID,
  isMultiTenant,
  isPlatformTenantRef,
  runAsPlatform,
  tenantUserScope,
  setCurrentTenantId,
} from '../../common/tenant';
import { getClientIp } from '../../common/security/client-ip';

type UserWithRoles = {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  /** 头像 data URL；登录响应需要带上，避免会话首帧显示占位图 */
  avatar?: string | null;
  /** 等保二级：强制改密与口令有效期字段 */
  mustChangePassword?: boolean | null;
  passwordChangedAt?: Date | null;
  createdAt?: Date | null;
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

/** 登录候选账号：含密码哈希与两步验证状态（findLoginUser 的命中结果） */
type LoginCandidate = UserWithRoles & {
  passwordHash: string;
  passwordHistory?: string | null;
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
  private loginAttemptChecks = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly settingsService: SettingsService,
    private readonly twoFactor: TwoFactorService,
    @Optional() private readonly domainLdap?: DomainLdapService,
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
    const domainCfg = await this.resolveDomainConfig();
    if (domainCfg.enabled && !domainCfg.allowLocal) {
      throw new ForbiddenException({
        code: 'LOCAL_LOGIN_DISABLED',
        message: '当前服务器已关闭本地账号登录，请使用域账号登录',
      });
    }
    const policy = await this.settingsService.getSessionSecuritySettings();
    this.assertPasswordLoginRequest(request, policy.allowExternalPasswordLogin === true);

    const username = dto.username.trim();
    const loginIp = this.getLoginClientIp(request);
    await this.assertLoginRateLimit(username, loginIp);

    // 多租户下用户名全局唯一：按用户名全局定位账号并自动切换到所属租户，
    // 登录不再需要填写租户名称（dto.tenantCode 仅为兼容旧客户端保留，不参与鉴权）。
    const resolved = await this.findLoginUser(username, dto.password);
    if (!resolved) {
      await this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('用户名或密码错误');
    }
    const user = resolved;
    if (user.status !== 'active') {
      await this.recordLoginFailure(username, loginIp);
      throw new UnauthorizedException('账号已被禁用');
    }
    await this.clearLoginFailure(username);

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

  /**
   * 域登录（AD/LDAP）：服务端按 DOMAIN_* 配置向域控制器校验账号密码，
   * 通过后按本地账号策略（两步验证 / 会话策略）签发与本地登录一致的令牌。
   * 契约见 docs/domain-login-api.md。
   */
  async domainLogin(dto: DomainLoginDto, request?: Request) {
    const ldap = this.domainLdap;
    const cfg = await this.resolveDomainConfig();
    if (!cfg.enabled || !ldap) {
      throw new ForbiddenException({
        code: 'DOMAIN_LOGIN_DISABLED',
        message: '当前服务器未启用域登录，请联系管理员在服务端开启域认证配置',
      });
    }
    const rawUsername = String(dto.username ?? '').trim();
    const password = String(dto.password ?? '');
    if (!rawUsername || !password) {
      throw new BadRequestException({ code: 'INVALID_PARAMS', message: '请输入域账号和密码' });
    }
    const loginIp = this.getLoginClientIp(request);
    const normalized = normalizeDomainLogin(rawUsername, dto.domain, cfg.defaultDomain);
    const throttleAccount = normalized.username || rawUsername;
    await this.assertLoginRateLimit(throttleAccount, loginIp);

    let identity: DomainIdentity;
    try {
      identity = await ldap.verify(rawUsername, password, dto.domain, cfg);
    } catch (err) {
      // 凭据错误才计入失败次数，域控不可用等基础设施错误不锁定用户
      if (err instanceof HttpException && err.getStatus() === 401) {
        await this.recordLoginFailure(throttleAccount, loginIp);
      }
      throw err;
    }
    await this.clearLoginFailure(throttleAccount);

    let user = await this.findDomainUser(identity);
    if (!user) {
      if (!cfg.autoProvision) {
        throw new ForbiddenException({
          code: 'ACCOUNT_NOT_PROVISIONED',
          message: '该域账号尚未开通 ServHub 访问权限，请联系管理员',
        });
      }
      user = await this.provisionDomainUser(identity);
    }
    if (user.status !== 'active') {
      throw new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: '账号已被禁用，请联系管理员' });
    }

    // 与本地登录共用两步验证策略
    const policy = await this.settingsService.getSessionSecuritySettings();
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

  /** 域登录配置探测：只返回是否启用与默认登录域，不暴露任何敏感配置 */
  async domainConfig(): Promise<{ enabled: boolean; loginDomain: string }> {
    const cfg = await this.resolveDomainConfig();
    return { enabled: cfg.enabled, loginDomain: cfg.defaultDomain };
  }

  /**
   * 当前生效的域登录配置：优先取系统设置中保存的配置（后台可视化修改后立即生效），
   * 未保存过则使用环境变量 DOMAIN_*。兼容只提供同步 getConfig 的测试桩。
   */
  private async resolveDomainConfig(): Promise<DomainLdapConfig> {
    const ldap = this.domainLdap;
    if (!ldap) return readDomainLdapConfig(process.env);
    const resolver = (ldap as unknown as { resolveConfig?: () => Promise<DomainLdapConfig> }).resolveConfig;
    if (typeof resolver === 'function') return resolver.call(ldap);
    return ldap.getConfig();
  }

  /** 域账号对应的本地账号：按用户名（原样 / 小写）或目录邮箱定位 */
  private async findDomainUser(identity: DomainIdentity): Promise<LoginCandidate | null> {
    const include = {
      roles: { include: { role: { include: { permissions: true } } } },
    } as const;
    const usernames = Array.from(
      new Set([identity.username, identity.username.toLowerCase()].filter(Boolean)),
    );
    const orWhere: Array<Record<string, unknown>> = [{ username: { in: usernames } }];
    if (identity.email) orWhere.push({ email: identity.email });
    const user = await runAsPlatform(() =>
      this.prisma.user.findFirst({
        where: { deletedAt: null, OR: orWhere },
        include,
      }),
    );
    if (!user) return null;
    if (isMultiTenant() && user.tenantId) setCurrentTenantId(user.tenantId, 'token');
    return user;
  }

  /** 自动开通域账号的本地用户：随机不可用口令（禁止本地密码登录）、默认「成员」角色 */
  private async provisionDomainUser(identity: DomainIdentity): Promise<LoginCandidate> {
    const username = identity.username.trim();
    if (!username) {
      throw new ForbiddenException({
        code: 'ACCOUNT_NOT_PROVISIONED',
        message: '域账号无效，无法自动开通账号，请联系管理员',
      });
    }
    const fallbackDomain =
      (identity.domain || 'ldap').toLowerCase().replace(/[^a-z0-9.-]/g, '') || 'ldap';
    const fallbackLocal = username.toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'domain-user';
    const emailTaken = async (candidate: string): Promise<boolean> =>
      Boolean(
        await runAsPlatform(() =>
          this.prisma.user.findFirst({ where: { email: candidate }, select: { id: true } }),
        ),
      );
    let email = (identity.email || '').trim();
    if (!email || (await emailTaken(email))) {
      email = `${fallbackLocal}@${fallbackDomain}.local`;
      let n = 1;
      while (await emailTaken(email)) {
        email = `${fallbackLocal}${n}@${fallbackDomain}.local`;
        n += 1;
      }
    }
    const displayName = (identity.displayName || username).trim();
    // 域账号不保存用户密码：写入随机长串哈希，确保本地口令登录对该账号不可用
    const passwordHash = await argon2.hash(randomBytes(32).toString('hex'));
    let created: { id: string };
    try {
      created = await this.prisma.user.create({
        data: {
          username,
          email,
          passwordHash,
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          firstName: displayName,
          lastName: '',
          status: 'active',
        },
        select: { id: true },
      });
    } catch {
      throw new ConflictException({
        code: 'ACCOUNT_AMBIGUOUS',
        message: '域账号自动开通失败：用户名或邮箱已被占用，请联系管理员',
      });
    }
    // 系统预置的成员角色（seed 角色 name=agent，label=成员）
    try {
      const defaultRole = await this.prisma.role.findFirst({
        where: { name: 'agent' },
        select: { id: true },
      });
      if (defaultRole) {
        await this.prisma.userRole.create({
          data: { userId: created.id, roleId: defaultRole.id },
        });
      }
    } catch (err) {
      this.logger.warn(
        `域账号 ${username} 自动开通后分配默认角色失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const loaded = await this.findDomainUser(identity);
    if (!loaded) {
      throw new ForbiddenException({
        code: 'ACCOUNT_NOT_PROVISIONED',
        message: '账号开通后未能读取，请联系管理员',
      });
    }
    return loaded;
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

    return {
      ...this.toPublicTokenResult(tokens, policy),
      passwordChangeRequired: passwordChangeRequired(user),
    };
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
   * 登录用户查找：用户名在全部租户内全局唯一，
   * 直接跨租户按用户名定位并校验口令，成功后切到该用户真实租户。
   * 不再需要租户名称，也不会出现同名多租户歧义。
   */
  private async findLoginUser(
    username: string,
    password: string,
  ): Promise<LoginCandidate | null> {
    const include = {
      roles: { include: { role: { include: { permissions: true } } } },
    } as const;

    const user = await runAsPlatform(() =>
      this.prisma.user.findFirst({
        where: { username, deletedAt: null },
        include,
      }),
    );
    if (!user) return null;

    let valid = false;
    try {
      valid = await argon2.verify(user.passwordHash, password);
    } catch {
      valid = false;
    }
    if (!valid) return null;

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
    return getClientIp(request) || '<unknown>';
  }

  private loginUserThrottleKey(username: string): string {
    return `login:user:${this.normalizeLoginKey(username)}`;
  }

  private loginIpThrottleKey(ip: string): string {
    return `login:ip:${ip}`;
  }

  /**
   * 等保二级：登录失败限制落库（LoginThrottle），进程重启/多实例不丢失。
   * 用户名 15 分钟内 10 次、来源 IP 15 分钟内 100 次。
   */
  private async assertLoginRateLimit(username: string, ip: string): Promise<void> {
    const now = Date.now();
    this.loginAttemptChecks += 1;
    if (this.loginAttemptChecks % 100 === 0) {
      void this.prisma.loginThrottle
        .deleteMany({ where: { resetAt: { lt: new Date(now) } } })
        .catch(() => undefined);
    }
    const userKey = this.loginUserThrottleKey(username);
    const ipKey = this.loginIpThrottleKey(ip);
    const rows = await this.prisma.loginThrottle.findMany({
      where: { key: { in: [userKey, ipKey] } },
    });
    const retryFor = (row: (typeof rows)[number] | undefined, limit: number): number => {
      if (!row) return 0;
      const resetAt = row.resetAt.getTime();
      if (resetAt <= now) return 0;
      return row.failures >= limit ? resetAt - now : 0;
    };
    const retryMs = Math.max(
      retryFor(rows.find((row) => row.key === userKey), this.usernameLoginFailureLimit),
      retryFor(rows.find((row) => row.key === ipKey), this.ipLoginFailureLimit),
    );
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

  private async bumpThrottle(key: string): Promise<void> {
    const now = new Date();
    const resetAt = new Date(now.getTime() + this.loginFailureWindowMs);
    const existing = await this.prisma.loginThrottle.findUnique({ where: { key } });
    if (!existing || existing.resetAt.getTime() <= now.getTime()) {
      await this.prisma.loginThrottle.upsert({
        where: { key },
        create: { key, failures: 1, resetAt },
        update: { failures: 1, resetAt },
      });
      return;
    }
    await this.prisma.loginThrottle.update({
      where: { key },
      data: { failures: existing.failures + 1 },
    });
  }

  private async recordLoginFailure(username: string, ip: string): Promise<void> {
    await Promise.all([
      this.bumpThrottle(this.loginUserThrottleKey(username)),
      this.bumpThrottle(this.loginIpThrottleKey(ip)),
    ]);
  }

  private async clearLoginFailure(username: string): Promise<void> {
    await this.prisma.loginThrottle
      .deleteMany({ where: { key: this.loginUserThrottleKey(username) } })
      .catch(() => undefined);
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

    return {
      ...this.toPublicTokenResult(tokens, policy),
      passwordChangeRequired: passwordChangeRequired(token.user),
    };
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

    // 等保二级：口令复杂度 + 禁止复用最近历史口令
    const policyError = validatePasswordPolicy(dto.newPassword, {
      username: user.username,
      email: user.email,
    });
    if (policyError) throw new BadRequestException(policyError);
    if (await isPasswordReused(dto.newPassword, user.passwordHash, user.passwordHistory)) {
      throw new BadRequestException('新密码不能与当前密码或最近使用过的密码相同');
    }

    const newHash = await argon2.hash(dto.newPassword);
    const history = nextPasswordHistory(user.passwordHash, user.passwordHistory);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newHash,
          passwordHistory: history,
          passwordChangedAt: new Date(),
          mustChangePassword: false,
        },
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
    const user = await runAsPlatform(() =>
      this.prisma.user.findFirst({
        where: { OR: [{ username: key }, { email: key }], deletedAt: null },
        select: { id: true, email: true, status: true, tenantId: true },
      }),
    );
    if (user && isMultiTenant() && user.tenantId) {
      setCurrentTenantId(user.tenantId, 'token');
    }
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
    const user = await runAsPlatform(() =>
      this.prisma.user.findFirst({
        where: { OR: [{ username: key }, { email: key }], deletedAt: null },
        select: { id: true, status: true, username: true, email: true, passwordHash: true, passwordHistory: true, tenantId: true },
      }),
    );
    if (!user) throw new BadRequestException('验证码无效或已过期');
    if (isMultiTenant() && user.tenantId) {
      setCurrentTenantId(user.tenantId, 'token');
    }
    if (user.status !== 'active') throw new ForbiddenException('账号已被禁用，请联系管理员');
    const policyError = validatePasswordPolicy(newPassword, {
      username: user.username,
      email: user.email,
    });
    if (policyError) throw new BadRequestException(policyError);

    const challenge = await this.prisma.twoFactorChallenge.findFirst({
      where: { userId: user.id, purpose: 'reset', method: 'email', consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) throw new BadRequestException('验证码无效或已过期，请重新获取');
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('验证码已过期，请重新获取');
    }
    await this.twoFactor.verifyCode(challenge, code);
    if (await isPasswordReused(newPassword, user.passwordHash, user.passwordHistory)) {
      throw new BadRequestException('新密码不能与当前密码或最近使用过的密码相同');
    }

    const passwordHash = await argon2.hash(newPassword);
    const history = nextPasswordHistory(user.passwordHash, user.passwordHistory);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordHistory: history,
          passwordChangedAt: new Date(),
          mustChangePassword: false,
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'password_reset' },
      });
      await tx.twoFactorChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
    });
    await this.clearLoginFailure(user.username);
    this.logger.log(`账号 ${user.id} 通过邮箱验证码重置了密码 ip=${clientIp ?? '-'}`);
    return { success: true, message: '密码已重置，请使用新密码登录' };
  }

  /** 管理员重置：不传新密码则生成一次性临时密码，并强制该账号所有会话下线 */
  async adminResetPassword(userId: string, newPassword?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        email: true,
        deletedAt: true,
        passwordHash: true,
        passwordHistory: true,
      },
    });
    if (!user || user.deletedAt) throw new NotFoundException('用户不存在');
    const tempPassword = newPassword?.trim() || `Sv${randomBytes(6).toString('base64')}!9aA`;
    const provided = Boolean(newPassword?.trim());
    if (provided) {
      const policyError = validatePasswordPolicy(tempPassword, {
        username: user.username,
        email: user.email,
      });
      if (policyError) throw new BadRequestException(policyError);
    }
    if (await isPasswordReused(tempPassword, user.passwordHash, user.passwordHistory)) {
      throw new BadRequestException('新密码不能与当前密码或最近使用过的密码相同');
    }

    const passwordHash = await argon2.hash(tempPassword);
    const history = nextPasswordHistory(user.passwordHash, user.passwordHistory);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          passwordHistory: history,
          passwordChangedAt: new Date(),
          // 管理员重置后首次登录必须修改口令
          mustChangePassword: true,
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'admin_password_reset' },
      });
    });
    await this.clearLoginFailure(user.username);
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
