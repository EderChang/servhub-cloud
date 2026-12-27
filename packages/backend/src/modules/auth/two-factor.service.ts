import { BadRequestException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { SettingsService } from '../settings/settings.service';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_DIGITS = 6;
const TOTP_PERIOD_SECONDS = 30;
/** 登录挑战有效期：拿到挑战后必须在 5 分钟内完成第二步 */
const LOGIN_CHALLENGE_TTL_MS = 5 * 60_000;
const RECOVERY_CODE_COUNT = 8;
/** 邮箱验证码重发间隔 */
const EMAIL_RESEND_INTERVAL_MS = 60_000;

export type TwoFactorMethod = 'totp' | 'email';
export type TwoFactorPurpose = 'login' | 'reset' | 'bind';

export interface TwoFactorRequirement {
  /** verify=已绑定需要校验；bind=策略强制但尚未绑定，必须先绑定 */
  stage: 'verify' | 'bind';
  methods: TwoFactorMethod[];
}

type ChallengeRow = {
  id: string;
  userId: string;
  purpose: string;
  method: string;
  codeHash: string | null;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
};

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** RFC 6238 / RFC 4226：基于时间的一次性密码，微软 Authenticator、Google Authenticator 通用 */
function totpAt(secret: string, counter: number): string {
  const key = base32Decode(secret);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  buffer.writeUInt32BE(counter % 0x1_0000_0000, 4);
  const digest = createHmac('sha1', key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly settingsService: SettingsService,
  ) {}

  // ─────────────── 密钥加解密 ───────────────
  // TOTP 种子等价于第二因素本身，落库前用 AES-256-GCM 加密，密钥由环境变量派生。
  private encryptionKey(): Buffer {
    const secret = String(process.env.TWO_FACTOR_SECRET ?? '').trim();
    if (secret.length < 32) {
      throw new ServiceUnavailableException(
        '两步验证加密密钥未配置（TWO_FACTOR_SECRET 需不少于 32 位），请联系管理员',
      );
    }
    return createHash('sha256').update(secret).digest();
  }

  private encryptSecret(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decryptSecret(stored: string | null): string {
    if (!stored) return '';
    if (!stored.startsWith('v1:')) return stored;
    const [, ivPart, tagPart, dataPart] = stored.split(':');
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), Buffer.from(ivPart, 'base64'));
      decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      this.logger.warn('两步验证密钥解密失败，可能是 JWT_ACCESS_SECRET 变更导致');
      return '';
    }
  }

  // ─────────────── TOTP ───────────────
  createTotpSecret(): string {
    return base32Encode(randomBytes(20));
  }

  buildOtpauthUrl(account: string, secret: string): string {
    const issuer = process.env.TWO_FACTOR_ISSUER || 'ServHub';
    const label = encodeURIComponent(`${issuer}:${account}`);
    return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
  }

  verifyTotp(secret: string, code: string): boolean {
    const normalized = String(code ?? '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(normalized) || !secret) return false;
    const counter = Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS);
    // 允许前后各 1 个时间步，容忍客户端时钟偏差
    for (const offset of [0, -1, 1]) {
      const expected = totpAt(secret, counter + offset);
      if (expected.length === normalized.length
        && timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))) {
        return true;
      }
    }
    return false;
  }

  // ─────────────── 恢复码 ───────────────
  private hashRecoveryCode(code: string): string {
    return createHash('sha256').update(code.replace(/-/g, '').toLowerCase()).digest('hex');
  }

  private generateRecoveryCodes(): { plain: string[]; stored: string } {
    const plain = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
      const raw = randomBytes(5).toString('hex').toUpperCase();
      return `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    });
    return {
      plain,
      stored: JSON.stringify(plain.map((code) => ({ hash: this.hashRecoveryCode(code), usedAt: null }))),
    };
  }

  async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorRecoveryCodes: true },
    });
    if (!user?.twoFactorRecoveryCodes) return false;
    let list: Array<{ hash: string; usedAt: string | null }> = [];
    try {
      list = JSON.parse(user.twoFactorRecoveryCodes);
    } catch {
      return false;
    }
    const target = this.hashRecoveryCode(code);
    const matched = list.find((item) => item.hash === target && !item.usedAt);
    if (!matched) return false;
    matched.usedAt = new Date().toISOString();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorRecoveryCodes: JSON.stringify(list) },
    });
    return true;
  }

  // ─────────────── 策略判定 ───────────────
  /** 判断该账号登录时是否需要（以及能否）走第二步 */
  async requirementFor(user: {
    id: string;
    twoFactorEnabled: boolean;
    twoFactorConfirmedAt: Date | null;
    twoFactorSecret: string | null;
    twoFactorMethod: string | null;
    roles: string[];
  }): Promise<TwoFactorRequirement | null> {
    const policy = await this.settingsService.getTwoFactorPolicy();
    if (policy.mode === 'disabled') return null;

    const bound = Boolean(
      user.twoFactorEnabled
      && user.twoFactorConfirmedAt
      && (user.twoFactorSecret || user.twoFactorMethod === 'email'),
    );
    if (bound) {
      const methods: TwoFactorMethod[] = ['totp'];
      if (policy.emailEnabled !== false) methods.push('email');
      return { stage: 'verify', methods };
    }

    const enforced = policy.mode === 'required'
      && policy.enforcedRoles.some((role) => user.roles.includes(role));
    return enforced ? { stage: 'bind', methods: ['totp'] } : null;
  }

  // ─────────────── 挑战 ───────────────
  async createChallenge(params: {
    userId: string;
    purpose: TwoFactorPurpose;
    method: TwoFactorMethod;
    ttlMs?: number;
    clientIp?: string;
    code?: string;
  }): Promise<ChallengeRow> {
    // 同一账号、同一用途、同一方式的旧挑战直接作废，避免并行窗口；
    // 不同方式（TOTP / 邮箱）互不影响，方便用户随时切换验证方式
    await this.prisma.twoFactorChallenge.updateMany({
      where: {
        userId: params.userId,
        purpose: params.purpose,
        method: params.method,
        consumedAt: null,
      },
      data: { consumedAt: new Date() },
    });
    return this.prisma.twoFactorChallenge.create({
      data: {
        userId: params.userId,
        purpose: params.purpose,
        method: params.method,
        codeHash: params.code ? this.hashEmailCode(params.code) : null,
        expiresAt: new Date(Date.now() + (params.ttlMs ?? LOGIN_CHALLENGE_TTL_MS)),
        clientIp: params.clientIp?.slice(0, 64) ?? null,
      },
    });
  }

  private hashEmailCode(code: string): string {
    const secret = process.env.TWO_FACTOR_SECRET || process.env.JWT_ACCESS_SECRET || 'servhub-otp';
    return createHash('sha256').update(`${code.trim()}:${secret}`).digest('hex');
  }

  async findChallenge(challengeId: string): Promise<ChallengeRow> {
    const challenge = await this.prisma.twoFactorChallenge.findUnique({
      where: { id: challengeId },
    });
    if (!challenge) throw new UnauthorizedException('验证请求已失效，请重新登录');
    if (challenge.consumedAt) throw new UnauthorizedException('验证请求已失效，请重新登录');
    if (challenge.expiresAt.getTime() < Date.now()) throw new UnauthorizedException('验证已超时，请重新登录');
    return challenge;
  }

  async consumeChallenge(challengeId: string): Promise<void> {
    await this.prisma.twoFactorChallenge.update({
      where: { id: challengeId },
      data: { consumedAt: new Date() },
    });
  }

  private async registerFailure(challenge: ChallengeRow): Promise<void> {
    const policy = await this.settingsService.getTwoFactorPolicy();
    const attempts = challenge.attempts + 1;
    const blocked = attempts >= policy.maxAttempts;
    await this.prisma.twoFactorChallenge.update({
      where: { id: challenge.id },
      data: {
        attempts,
        ...(blocked ? { consumedAt: new Date() } : {}),
      },
    });
    if (blocked) {
      throw new UnauthorizedException('验证码错误次数过多，请重新登录');
    }
    throw new UnauthorizedException(`验证码不正确，还可尝试 ${policy.maxAttempts - attempts} 次`);
  }

  // ─────────────── 邮箱验证码 ───────────────
  /** 邮件通道是否就绪：未启用 SMTP 时前端要隐藏/禁用邮箱方式 */
  async isEmailDeliveryReady(): Promise<boolean> {
    try {
      const settings = await this.mailService.getPublicSettings();
      return Boolean(settings.enabled && settings.smtp?.host);
    } catch {
      return false;
    }
  }

  async sendEmailCode(params: {
    userId: string;
    purpose: TwoFactorPurpose;
    email: string;
    clientIp?: string;
    ttlMinutes?: number;
  }): Promise<{ sent: true; challengeId: string; expiresAt: Date }> {
    const policy = await this.settingsService.getTwoFactorPolicy();
    const lastChallenge = await this.prisma.twoFactorChallenge.findFirst({
      where: { userId: params.userId, purpose: params.purpose, method: 'email' },
      orderBy: { createdAt: 'desc' },
    });
    if (lastChallenge && Date.now() - lastChallenge.createdAt.getTime() < EMAIL_RESEND_INTERVAL_MS) {
      throw new BadRequestException('验证码发送过于频繁，请稍后再试');
    }

    const ttlMinutes = params.ttlMinutes ?? policy.emailCodeTtlMinutes;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = await this.createChallenge({
      userId: params.userId,
      purpose: params.purpose,
      method: 'email',
      ttlMs: ttlMinutes * 60_000,
      clientIp: params.clientIp,
      code,
    });

    const title = params.purpose === 'reset' ? '重置登录密码' : '登录验证码';
    await this.mailService.send({
      to: params.email,
      subject: `【ServHub】${title}`,
      body: [
        `您正在进行${title}操作，验证码：${code}`,
        `验证码 ${ttlMinutes} 分钟内有效，请勿转发给他人。`,
        '如非本人操作，请立即修改密码并联系管理员。',
      ].join('\n'),
    });
    return { sent: true, challengeId: challenge.id, expiresAt: challenge.expiresAt };
  }

  // ─────────────── 校验 ───────────────
  async verifyCode(challenge: ChallengeRow, code: string): Promise<void> {
    const normalized = String(code ?? '').trim();
    if (!normalized) throw new BadRequestException('请输入验证码');

    if (challenge.method === 'email') {
      const expected = challenge.codeHash;
      const actual = this.hashEmailCode(normalized);
      if (!expected || expected.length !== actual.length
        || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) {
        await this.registerFailure(challenge);
      }
      return;
    }

    if (challenge.method === 'recovery') {
      const matched = await this.consumeRecoveryCode(challenge.userId, normalized);
      if (!matched) await this.registerFailure(challenge);
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: challenge.userId },
      select: { twoFactorSecret: true },
    });
    const secret = this.decryptSecret(user?.twoFactorSecret ?? null);
    if (!secret || !this.verifyTotp(secret, normalized)) {
      await this.registerFailure(challenge);
    }
  }

  // ─────────────── 账号级绑定/解绑 ───────────────
  async status(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        twoFactorEnabled: true,
        twoFactorMethod: true,
        twoFactorConfirmedAt: true,
        twoFactorRecoveryCodes: true,
        email: true,
      },
    });
    const policy = await this.settingsService.getTwoFactorPolicy();
    let remainingRecoveryCodes = 0;
    try {
      const list = JSON.parse(user?.twoFactorRecoveryCodes || '[]') as Array<{ usedAt: string | null }>;
      remainingRecoveryCodes = list.filter((item) => !item.usedAt).length;
    } catch {
      remainingRecoveryCodes = 0;
    }
    return {
      enabled: Boolean(user?.twoFactorEnabled && user?.twoFactorConfirmedAt),
      method: (user?.twoFactorMethod as TwoFactorMethod | null) ?? null,
      confirmedAt: user?.twoFactorConfirmedAt ?? null,
      email: user?.email ?? '',
      remainingRecoveryCodes,
      policy,
      /** 当前账号是否被策略强制开启 */
      required: policy.mode === 'required',
    };
  }

  async beginTotpSetup(userId: string, account: string) {
    const secret = this.createTotpSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorPendingSecret: this.encryptSecret(secret) },
    });
    return { secret, otpauthUrl: this.buildOtpauthUrl(account, secret) };
  }

  async confirmTotpSetup(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorPendingSecret: true },
    });
    const secret = this.decryptSecret(user?.twoFactorPendingSecret ?? null);
    if (!secret) throw new BadRequestException('请先获取绑定二维码');
    if (!this.verifyTotp(secret, code)) throw new BadRequestException('动态验证码不正确，请核对手机时间是否准确');

    const recovery = this.generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: true,
        twoFactorMethod: 'totp',
        twoFactorSecret: this.encryptSecret(secret),
        twoFactorPendingSecret: null,
        twoFactorConfirmedAt: new Date(),
        twoFactorRecoveryCodes: recovery.stored,
      },
    });
    return { recoveryCodes: recovery.plain };
  }

  /** 邮箱方式：不需要密钥，确认一次邮件验证码即可视为绑定成功 */
  async enableEmailMethod(userId: string) {
    const recovery = this.generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: true,
        twoFactorMethod: 'email',
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorConfirmedAt: new Date(),
        twoFactorRecoveryCodes: recovery.stored,
      },
    });
    return { recoveryCodes: recovery.plain };
  }

  async disable(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: false,
        twoFactorMethod: null,
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorConfirmedAt: null,
        twoFactorRecoveryCodes: null,
      },
    });
    await this.prisma.twoFactorChallenge.updateMany({
      where: { userId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    return { success: true };
  }

  async regenerateRecoveryCodes(userId: string) {
    const recovery = this.generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorRecoveryCodes: recovery.stored },
    });
    return { recoveryCodes: recovery.plain };
  }

  async touchVerified(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorLastVerifiedAt: new Date() },
    });
  }
}
