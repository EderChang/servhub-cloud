import {
  ConflictException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import * as crypto from 'crypto';
import * as os from 'os';
import * as fs from 'fs';
import { LicenseConfigLockService } from './license-config-lock.service';
import {
  LicenseAccountListResult,
  LicenseAccountResult,
  LicenseSdkService,
} from './license-sdk.service';

interface LicenseData {
  token: string;
  publicKey?: string;
  instanceId?: string;
  expiresAt: Date;
  codeType: string;
  seatsLimit: number;
  usedSeats: number;
  remainingSeats: number;
}

interface LicenseWithSignature {
  token: string;
  publicKey?: string | null;
  instanceId?: string | null;
  expiresAt: Date;
  codeType: string;
  seatsLimit: number;
  deviceId: string;
  status: string;
  lastHeartbeatAt?: Date | null;
  integritySignature?: string | null;
}

const OFFLINE_GRACE_MS = 24 * 60 * 60 * 1000; // 24 小时离线宽限期
const CLOCK_ROLLBACK_MS = 60 * 60 * 1000; // 1 小时容忍范围

@Injectable()
export class LicenseService implements OnModuleInit {
  private readonly logger = new Logger(LicenseService.name);
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private consecutiveFailures = 0;

  private readonly licenseFilePath =
    process.env.LICENSE_FILE_PATH ||
    (process.env.NODE_ENV === 'production'
      ? '/app/data/license.json'
      : require('path').resolve(process.cwd(), '.local', 'license.json'));

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly licenseConfig: LicenseConfigLockService,
    private readonly licenseSdk: LicenseSdkService,
  ) {}

  private loadLicenseFromFile(): LicenseWithSignature | null {
    try {
      if (!fs.existsSync(this.licenseFilePath)) return null;
      const raw = fs.readFileSync(this.licenseFilePath, 'utf8');
      const data = JSON.parse(raw) as LicenseWithSignature;
      if (!data || !data.token) return null;
      const normalized: LicenseWithSignature = {
        ...data,
        expiresAt: data.expiresAt instanceof Date ? data.expiresAt : new Date(data.expiresAt),
        lastHeartbeatAt: data.lastHeartbeatAt
          ? (data.lastHeartbeatAt instanceof Date ? data.lastHeartbeatAt : new Date(data.lastHeartbeatAt))
          : null,
      };

      if (!normalized.integritySignature) {
        this.logger.warn('license.json 缺少完整性签名，按无效授权处理');
        return null;
      }

      const expected = this.computeIntegritySignature({
        token: normalized.token,
        expiresAt: normalized.expiresAt,
        codeType: normalized.codeType,
        seatsLimit: normalized.seatsLimit,
        deviceId: normalized.deviceId,
        status: normalized.status,
      });
      if (!this.safeEqual(expected, normalized.integritySignature)) {
        this.logger.warn('license.json 完整性签名校验失败（文件可能被篡改），忽略该文件');
        return null;
      }
      return normalized;
    } catch {
      return null;
    }
  }

  private saveLicenseToFile(license: LicenseWithSignature): void {
    try {
      const path = require('path');
      const dir = path.dirname(this.licenseFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.licenseFilePath,
        JSON.stringify(license, (_, value) => {
          if (value instanceof Date) return value.toISOString();
          return value;
        }, 2),
        { mode: 0o600 },
      );
    } catch (err) {
      this.logger.warn(`写入 license.json 失败: ${err instanceof Error ? err.message : err}`);
    }
  }

  private deleteLicenseFile(): void {
    try {
      if (fs.existsSync(this.licenseFilePath)) {
        fs.unlinkSync(this.licenseFilePath);
      }
    } catch {
      // 忽略
    }
  }

  async onModuleInit() {
    // 检查 License 配置
    try {
      this.getConfig();
      if (
        this.config.get<string>('NODE_ENV') === 'production' &&
        !this.licenseConfig.isSignedMode()
      ) {
        this.logger.warn(
          '生产环境正在使用环境变量授权配置；建议启用 LICENSE_CONFIG_LOCK_MODE=signed',
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (this.licenseConfig.isSignedMode()) {
        this.logger.error(`签名授权配置校验失败，拒绝启动: ${message}`);
        throw error;
      }
      this.logger.warn(`未配置 License 密钥，系统将以未激活状态运行: ${message}`);
      return;
    }

    // 优先从本地文件恢复到数据库（Docker 重建后数据库可能被吊销，但文件仍有效）
    const fileLicense = this.loadLicenseFromFile();
    if (fileLicense && fileLicense.status === 'active') {
      const dbLicense = await this.getLicenseWithSignature();
      // 数据库状态为 revoked/none 但本地文件有效 → 从文件恢复
      if (!dbLicense || dbLicense.status !== 'active') {
        this.logger.log('数据库授权状态异常，从本地 license.json 恢复');
        try {
          await this.prisma.systemLicense.upsert({
            where: { id: 'default' },
            create: {
              id: 'default',
              token: fileLicense.token,
              instanceId: fileLicense.instanceId,
              expiresAt: fileLicense.expiresAt,
              codeType: fileLicense.codeType,
              seatsLimit: fileLicense.seatsLimit,
              deviceId: fileLicense.deviceId,
              status: 'active',
              lastHeartbeatAt: new Date(),
            },
            update: {
              token: fileLicense.token,
              instanceId: fileLicense.instanceId,
              expiresAt: fileLicense.expiresAt,
              codeType: fileLicense.codeType,
              seatsLimit: fileLicense.seatsLimit,
              deviceId: fileLicense.deviceId,
              status: 'active',
              lastHeartbeatAt: new Date(),
            },
          });
          const updated = await this.getLicenseWithSignature();
          if (updated) {
            await this.refreshIntegritySignature(updated);
            const signed = await this.getLicenseWithSignature();
            if (signed) this.saveLicenseToFile(signed);
          }
          this.logger.log('已从本地 license.json 恢复授权到数据库');
        } catch (err) {
          this.logger.error('从本地文件恢复授权失败: ' + (err instanceof Error ? err.message : String(err)));
        }
      } else if (dbLicense.status === 'active' && this.verifyIntegritySignature(dbLicense)) {
        // 数据库也正常，同步最新数据到文件
        this.saveLicenseToFile(dbLicense);
        this.logger.log('已将数据库授权同步到本地 license.json');
      }
    } else {
      // 本地文件无效或不存在，从数据库同步到文件
      const dbLicense = await this.getLicenseWithSignature();
      if (dbLicense && dbLicense.status === 'active' && this.verifyIntegritySignature(dbLicense)) {
        this.saveLicenseToFile(dbLicense);
        this.logger.log('已将数据库授权同步到本地 license.json');
      }
    }

    // 启动定时心跳（每5分钟）
    const hasLicense = await this.isActive();
    if (hasLicense) {
      this.startHeartbeat();
      void this.reconcileAccounts().catch((error) => {
        this.logger.warn(
          `启动时同步授权账号失败，将在后续账号操作时继续校验: ${
            error instanceof Error ? error.message : error
          }`,
        );
      });
    }
  }

  private getConfig() {
    return this.licenseConfig.resolve();
  }

  /**
   * 完整性签名密钥：基于 LICENSE_CLIENT_KEY + 固定盐
   */
  private getIntegrityKey(): string {
    return `${this.getConfig().clientKey}|license-integrity-salt-v2`;
  }

  // ---------------------------------------------------------------------------
  // 完整性签名（HMAC-SHA256）
  // ---------------------------------------------------------------------------

  /**
   * 计算关键字段的完整性签名
   * 字段顺序固定：{ token, expiresAt, codeType, seatsLimit, deviceId, status }
   */
  private computeIntegritySignature(fields: {
    token: string;
    expiresAt: Date;
    codeType: string;
    seatsLimit: number;
    deviceId: string;
    status: string;
  }): string {
    const payload = JSON.stringify({
      token: fields.token,
      expiresAt:
        fields.expiresAt instanceof Date ? fields.expiresAt.toISOString() : fields.expiresAt,
      codeType: fields.codeType,
      seatsLimit: fields.seatsLimit,
      deviceId: fields.deviceId,
      status: fields.status,
    });
    return crypto
      .createHmac('sha256', this.getIntegrityKey())
      .update(payload)
      .digest('hex');
  }

  /**
   * 常量时间字符串比较，避免时序攻击
   */
  private safeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
    } catch {
      return false;
    }
  }

  private async updateIntegritySignature(signature: string): Promise<void> {
    await this.prisma.systemLicense.update({
      where: { id: 'default' },
      data: { integritySignature: signature },
    });
  }

  private async getLicenseWithSignature(): Promise<LicenseWithSignature | null> {
    return this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
  }

  /**
   * 重新计算并写入完整性签名
   */
  private async refreshIntegritySignature(license: LicenseWithSignature): Promise<void> {
    const sig = this.computeIntegritySignature({
      token: license.token,
      expiresAt: license.expiresAt,
      codeType: license.codeType,
      seatsLimit: license.seatsLimit,
      deviceId: license.deviceId,
      status: license.status,
    });
    await this.updateIntegritySignature(sig);
  }

  /**
   * 严格验证本地授权完整性；新授权策略不再为旧数据自动补签。
   */
  private async verifyStoredIntegrity(license: LicenseWithSignature): Promise<boolean> {
    if (!license.integritySignature) return false;
    const expected = this.computeIntegritySignature({
      token: license.token,
      expiresAt: license.expiresAt,
      codeType: license.codeType,
      seatsLimit: license.seatsLimit,
      deviceId: license.deviceId,
      status: license.status,
    });
    if (this.safeEqual(expected, license.integritySignature)) return true;

    // 签名确实不匹配 → 疑似篡改，记录日志并吊销
    this.logger.error('完整性签名校验失败（疑似篡改 license 数据），立即吊销');
    await this.revokeLicense();
    return false;
  }

  /**
   * 验证完整性签名是否匹配
   * 同步校验本地授权完整性。
   */
  private verifyIntegritySignature(license: LicenseWithSignature): boolean {
    if (!license.integritySignature) {
      return false;
    }
    const expected = this.computeIntegritySignature({
      token: license.token,
      expiresAt: license.expiresAt,
      codeType: license.codeType,
      seatsLimit: license.seatsLimit,
      deviceId: license.deviceId,
      status: license.status,
    });
    return this.safeEqual(expected, license.integritySignature);
  }

  // ---------------------------------------------------------------------------
  // 时钟回拨检测
  // ---------------------------------------------------------------------------

  /**
   * 如果本地时间落后于最近一次服务器时间超过 1 小时，返回 true
   */
  private detectClockRollback(): boolean {
    const lastKnownServerTime = this.licenseSdk.getLastKnownServerTime();
    if (lastKnownServerTime === null) return false;
    const now = Date.now();
    if (now < lastKnownServerTime - CLOCK_ROLLBACK_MS) {
      this.logger.error(
        `检测到时钟回拨：本地时间 ${new Date(now).toISOString()} 落后于服务器时间 ` +
          `${new Date(lastKnownServerTime).toISOString()} 超过 1 小时，立即吊销授权`,
      );
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 通用吊销
  // ---------------------------------------------------------------------------

  private async revokeLicense(): Promise<void> {
    this.deleteLicenseFile();
    try {
      await this.prisma.systemLicense.update({
        where: { id: 'default' },
        data: { status: 'revoked' },
      });
      // 重新计算被吊销状态下的签名，避免后续误报
      const updated = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
      if (updated) {
        await this.refreshIntegritySignature({
          ...updated,
          integritySignature: null,
        });
      }
    } catch (err) {
      this.logger.warn(`吊销授权失败: ${err instanceof Error ? err.message : err}`);
    }
    this.stopHeartbeat();
  }

  // ---------------------------------------------------------------------------
  // 核心方法
  // ---------------------------------------------------------------------------

  async activate(code: string, deviceInfo?: string): Promise<LicenseData> {
    const result = await this.licenseSdk.activate(
      code.trim().toUpperCase(),
      deviceInfo || `${os.hostname()} / ${os.platform()} ${os.release()}`,
    );

    if (!result.success) {
      throw new Error('激活失败：授权服务器拒绝');
    }

    const expiresAt = new Date(result.expireAt);
    if (
      !result.token ||
      !result.instanceId ||
      !result.expireAt ||
      Number.isNaN(expiresAt.getTime())
    ) {
      const err = new Error('授权服务响应异常：缺少有效的令牌、实例编号或到期时间');
      (err as any).statusCode = 502;
      throw err;
    }

    const licenseData: LicenseData = {
      token: result.token,
      instanceId: String(result.instanceId),
      expiresAt,
      codeType: result.type || 'trial',
      seatsLimit: Number(result.seatLimit) || 0,
      usedSeats: Number(result.usedSeats) || 0,
      remainingSeats: Number(result.remainingSeats) || 0,
    };
    const deviceId = `license-server-v3:${licenseData.instanceId}`;

    // 保存到数据库
    await this.prisma.systemLicense.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        token: licenseData.token,
        publicKey: licenseData.publicKey,
        instanceId: licenseData.instanceId,
        expiresAt: licenseData.expiresAt,
        codeType: licenseData.codeType,
        seatsLimit: licenseData.seatsLimit,
        deviceId,
        status: 'active',
      },
      update: {
        token: licenseData.token,
        publicKey: licenseData.publicKey,
        instanceId: licenseData.instanceId,
        expiresAt: licenseData.expiresAt,
        codeType: licenseData.codeType,
        seatsLimit: licenseData.seatsLimit,
        deviceId,
        status: 'active',
        lastHeartbeatAt: new Date(),
      },
    });

    // 计算并写入完整性签名
    await this.updateIntegritySignature(
      this.computeIntegritySignature({
        token: licenseData.token,
        expiresAt: licenseData.expiresAt,
        codeType: licenseData.codeType,
        seatsLimit: licenseData.seatsLimit,
        deviceId,
        status: 'active',
      }),
    );

    // 同步到本地文件
    const finalLicense = await this.getLicenseWithSignature();
    if (finalLicense) {
      this.saveLicenseToFile(finalLicense);
    }

    // 启动心跳
    this.startHeartbeat();

    this.logger.log(`系统已激活: ${licenseData.codeType}, 到期: ${licenseData.expiresAt.toISOString()}`);
    void this.reconcileAccounts().catch((error) => {
      this.logger.warn(
        `激活成功，但同步已有账号到授权服务器失败: ${
          error instanceof Error ? error.message : error
        }`,
      );
    });
    return licenseData;
  }

  private async getActiveLicenseForAccountOperation(): Promise<LicenseWithSignature> {
    const license = await this.getLicenseWithSignature();
    if (!license || license.status !== 'active' || license.expiresAt <= new Date()) {
      throw new ConflictException({
        code: 'LICENSE_REQUIRED',
        message: '系统授权无效，无法变更用户账号',
      });
    }
    if (!(await this.verifyStoredIntegrity(license))) {
      throw new ConflictException({
        code: 'LICENSE_REQUIRED',
        message: '授权完整性校验失败，无法变更用户账号',
      });
    }
    return license;
  }

  async assertAccountCapacity(): Promise<void> {
    const license = await this.getActiveLicenseForAccountOperation();
    const usedSeats = await this.prisma.user.count({ where: { deletedAt: null } });
    if (license.seatsLimit <= 0 || usedSeats >= license.seatsLimit) {
      throw new ConflictException({
        code: 'LICENSE_SEAT_LIMIT_REACHED',
        message: `授权账号数已达上限（${usedSeats}/${license.seatsLimit}），无法创建更多账号`,
      });
    }
  }

  async registerAccount(accountId: string, accountInfo?: string): Promise<LicenseAccountResult> {
    const license = await this.getActiveLicenseForAccountOperation();
    try {
      const result = await this.licenseSdk.registerAccount(license.token, accountId, accountInfo);
      if (!result.success) {
        throw new ConflictException({
          code: 'LICENSE_SEAT_LIMIT_REACHED',
          message: result.error || '授权账号数已达上限',
        });
      }
      if (result.seatLimit != null && Number(result.seatLimit) !== license.seatsLimit) {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { seatsLimit: Number(result.seatLimit) },
        });
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          const signed = await this.getLicenseWithSignature();
          if (signed) this.saveLicenseToFile(signed);
        }
      }
      return result;
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      const statusCode = Number((error as any)?.statusCode);
      const message = error instanceof Error ? error.message : '授权账号注册失败';
      if (statusCode >= 400 && statusCode < 500) {
        throw new ConflictException({ code: 'LICENSE_ACCOUNT_REJECTED', message });
      }
      throw new ServiceUnavailableException({
        code: 'LICENSE_SERVICE_UNAVAILABLE',
        message: `授权服务器暂时不可用，用户未创建：${message}`,
      });
    }
  }

  async unregisterAccount(accountId: string): Promise<LicenseAccountResult | null> {
    const license = await this.getActiveLicenseForAccountOperation();
    try {
      const result = await this.licenseSdk.unregisterAccount(license.token, accountId);
      if (!result.success) {
        throw new ConflictException({
          code: 'LICENSE_ACCOUNT_RELEASE_FAILED',
          message: result.error || '授权账号注销失败',
        });
      }
      return result;
    } catch (error) {
      const statusCode = Number((error as any)?.statusCode);
      const message = error instanceof Error ? error.message : '授权账号注销失败';
      // 升级前创建的本地账号可能尚未登记到授权服务器，删除时可直接视为已释放。
      if (statusCode === 404 || /不存在|未注册|not found/i.test(message)) {
        this.logger.warn(`授权服务器中不存在账号 ${accountId}，按已释放处理`);
        return null;
      }
      if (error instanceof ConflictException) throw error;
      throw new ServiceUnavailableException({
        code: 'LICENSE_SERVICE_UNAVAILABLE',
        message: `授权服务器暂时不可用，用户未删除：${message}`,
      });
    }
  }

  async listAccounts(): Promise<LicenseAccountListResult> {
    const license = await this.getActiveLicenseForAccountOperation();
    return this.licenseSdk.listAccounts(license.token);
  }

  async reconcileAccounts(): Promise<LicenseAccountListResult> {
    const license = await this.getActiveLicenseForAccountOperation();
    const [remote, localUsers] = await Promise.all([
      this.licenseSdk.listAccounts(license.token),
      this.prisma.user.findMany({
        where: { deletedAt: null },
        select: { id: true, username: true, email: true, firstName: true, lastName: true },
      }),
    ]);
    if (!remote.success) {
      throw new ServiceUnavailableException({
        code: 'LICENSE_ACCOUNT_LIST_FAILED',
        message: remote.error || '授权服务器未返回账号清单',
      });
    }
    const localIds = new Set(localUsers.map((user) => user.id));
    const remoteIds = new Set((remote.accounts ?? []).map((account) => account.account_id));

    for (const account of remote.accounts ?? []) {
      if (!localIds.has(account.account_id)) {
        const released = await this.licenseSdk.unregisterAccount(license.token, account.account_id);
        if (!released.success) {
          throw new ServiceUnavailableException({
            code: 'LICENSE_ACCOUNT_RECONCILE_FAILED',
            message: released.error || `无法释放已删除账号 ${account.account_id} 的席位`,
          });
        }
      }
    }
    for (const user of localUsers) {
      if (!remoteIds.has(user.id)) {
        const displayName = `${user.firstName ?? ''}${user.lastName ?? ''}`.trim();
        const accountInfo = [user.username, displayName, user.email].filter(Boolean).join(' / ');
        const registered = await this.licenseSdk.registerAccount(license.token, user.id, accountInfo);
        if (!registered.success) {
          throw new ConflictException({
            code: 'LICENSE_ACCOUNT_RECONCILE_FAILED',
            message: registered.error || '本地账号数量超过授权配额',
          });
        }
      }
    }
    const synchronized = await this.licenseSdk.listAccounts(license.token);
    if (!synchronized.success) {
      throw new ServiceUnavailableException({
        code: 'LICENSE_ACCOUNT_LIST_FAILED',
        message: synchronized.error || '授权账号同步后复核失败',
      });
    }
    return synchronized;
  }

  private async getLocalQuota(seatLimit: number): Promise<{
    seatLimit: number;
    usedSeats: number;
    remainingSeats: number;
  }> {
    const usedSeats = await this.prisma.user.count({ where: { deletedAt: null } });
    return {
      seatLimit,
      usedSeats,
      remainingSeats: Math.max(0, seatLimit - usedSeats),
    };
  }

  async verify(forceOnline = false): Promise<{
    valid: boolean;
    remainingSeconds: number;
    needReactivate: boolean;
    seatLimit?: number;
    usedSeats?: number;
    remainingSeats?: number;
  }> {
    // 优先尝试从本地文件读取 License（Docker 重启后保持激活）
    const fileLicense = this.loadLicenseFromFile();
    if (fileLicense && fileLicense.status === 'active') {
      if (this.detectClockRollback()) {
        await this.revokeLicense();
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }
      const now = Date.now();
      const expiry = fileLicense.expiresAt.getTime();
      if (now > expiry) {
        await this.revokeLicense();
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }
      const lastHb = fileLicense.lastHeartbeatAt ? fileLicense.lastHeartbeatAt.getTime() : 0;
      if (!forceOnline && now - lastHb < OFFLINE_GRACE_MS) {
        const quota = await this.getLocalQuota(fileLicense.seatsLimit);
        return {
          valid: true,
          remainingSeconds: Math.floor((expiry - now) / 1000),
          needReactivate: false,
          ...quota,
        };
      }
      // 超过离线宽限期，回退到在线验证
    }

    // 回退到数据库读取
    const license = await this.getLicenseWithSignature();
    if (!license || license.status !== 'active') {
      return { valid: false, remainingSeconds: 0, needReactivate: true };
    }

    // 完整性签名校验（支持老数据自动补签迁移）
    if (!(await this.verifyStoredIntegrity(license))) {
      return { valid: false, remainingSeconds: 0, needReactivate: true };
    }

    // 时钟回拨检测
    if (this.detectClockRollback()) {
      await this.revokeLicense();
      return { valid: false, remainingSeconds: 0, needReactivate: true };
    }

    try {
      const result = await this.licenseSdk.verify(license.token);
      const verifiedExpiry = result.expireAt ? new Date(result.expireAt) : license.expiresAt;
      if (Number.isNaN(verifiedExpiry.getTime())) {
        throw new Error('授权服务响应异常：到期时间格式无效');
      }

      // 更新最后验证时间
      await this.prisma.systemLicense.update({
        where: { id: 'default' },
        data: {
          lastHeartbeatAt: new Date(),
          token: result.token || license.token,
          expiresAt: verifiedExpiry,
          ...(result.seatLimit != null ? { seatsLimit: Number(result.seatLimit) } : {}),
        },
      });

      if (!result.valid) {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { status: 'expired' },
        });
        // 重新计算签名
        const after = await this.getLicenseWithSignature();
        if (after) {
          await this.refreshIntegritySignature(after);
        }
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }

      const refreshed = await this.getLicenseWithSignature();
      if (refreshed) {
        await this.refreshIntegritySignature(refreshed);
        const signed = await this.getLicenseWithSignature();
        if (signed) this.saveLicenseToFile(signed);
      }

      const remainingSeconds = Math.max(
        0,
        Math.floor((verifiedExpiry.getTime() - Date.now()) / 1000),
      );

      return {
        valid: true,
        remainingSeconds,
        needReactivate: false,
        seatLimit: Number(result.seatLimit ?? license.seatsLimit),
        usedSeats: Number(result.usedSeats ?? 0),
        remainingSeats: Number(
          result.remainingSeats ??
            Math.max(0, Number(result.seatLimit ?? license.seatsLimit) - Number(result.usedSeats ?? 0)),
        ),
      };
    } catch (error) {
      const statusCode = (error as any).statusCode;
      if (statusCode === 403 || statusCode === 401) {
        const reason = (error as any).body?.error || (error instanceof Error ? error.message : '');
        this.logger.warn(`授权被服务器明确拒绝 (${statusCode}): ${reason}`);
        await this.revokeLicense();
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }

      this.logger.warn(`在线验证失败（网络错误）: ${error instanceof Error ? error.message : error}`);
      const now = Date.now();
      const expiry = license.expiresAt.getTime();
      if (now > expiry) {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { status: 'expired' },
        });
        const after = await this.getLicenseWithSignature();
        if (after) {
          await this.refreshIntegritySignature(after);
        }
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }

      // 离线宽限期缩短至 24 小时，并且强制要求完整性签名校验通过
      const lastHb = license.lastHeartbeatAt ? license.lastHeartbeatAt.getTime() : 0;
      if (now - lastHb < OFFLINE_GRACE_MS) {
        // 离线宽限期内仍需验证完整性签名（支持老数据自动补签迁移）
        const graceLicense = await this.getLicenseWithSignature();
        if (!graceLicense || !(await this.verifyStoredIntegrity(graceLicense))) {
          return { valid: false, remainingSeconds: 0, needReactivate: true };
        }
        const quota = await this.getLocalQuota(license.seatsLimit);
        return {
          valid: true,
          remainingSeconds: Math.floor((expiry - now) / 1000),
          needReactivate: false,
          ...quota,
        };
      }
      // 超离线宽限期：提示需要重新激活（否则 activated=false 但不跳激活页，系统进入死锁）
        return { valid: false, remainingSeconds: 0, needReactivate: true };
    }
  }

  async heartbeat(): Promise<{
    success: boolean;
    token: string;
    expireAt: string;
    seatLimit: number;
    usedSeats: number;
    remainingSeats: number;
  } | null> {
    const license = await this.getLicenseWithSignature();
    if (!license || license.status !== 'active') return null;

    // 完整性签名校验
    if (!(await this.verifyStoredIntegrity(license))) {
      return null;
    }

    // 时钟回拨检测
    if (this.detectClockRollback()) {
      await this.revokeLicense();
      return null;
    }

    try {
      const result = await this.licenseSdk.heartbeat(license.token);

      if (result.success) {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: {
            token: result.token,
            expiresAt: new Date(result.expireAt),
            seatsLimit: Number(result.seatLimit ?? license.seatsLimit),
            lastHeartbeatAt: new Date(),
          },
        });
        // 刷新完整性签名（关键字段 token / expiresAt 已变更）
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          const signed = await this.getLicenseWithSignature();
          if (signed) this.saveLicenseToFile(signed);
        }
        this.consecutiveFailures = 0;
      } else {
        this.consecutiveFailures++;
        this.logger.warn(`心跳被服务器拒绝 (${this.consecutiveFailures}/3): ${result.error || '未知原因'}`);
        if (this.consecutiveFailures >= 3) {
          this.logger.error('心跳连续3次被拒绝，标记为 revoked');
          await this.revokeLicense();
        }
      }

      return result;
    } catch (error) {
      const statusCode = (error as any).statusCode;
      if (statusCode === 403 || statusCode === 401) {
        const reason = (error as any).body?.error || (error instanceof Error ? error.message : '');
        this.logger.error(`心跳被服务器明确拒绝 (${statusCode}): ${reason}`);
        await this.revokeLicense();
        return null;
      }

      this.logger.warn(`心跳网络失败 (${this.consecutiveFailures + 1} 次): ${error instanceof Error ? error.message : error}`);
      this.consecutiveFailures++;
      // 网络中断不能直接吊销授权；verify/isActive 仍会执行到期时间和离线宽限校验。
      return null;
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(async () => {
      await this.heartbeat();
    }, 5 * 60 * 1000); // 每5分钟
    this.logger.log('心跳定时任务已启动');
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  async isActive(): Promise<boolean> {
    // 新策略仅验证授权令牌、完整性、状态和到期时间，不再绑定设备指纹。
    const fileLicense = this.loadLicenseFromFile();
    if (fileLicense && fileLicense.status === 'active') {
      if (this.detectClockRollback()) {
        await this.revokeLicense();
        return false;
      }
      const now = Date.now();
      const expiry = fileLicense.expiresAt.getTime();
      if (now > expiry) {
        await this.revokeLicense();
        return false;
      }
      return true;
    }

    // 回退到数据库验证
    const license = await this.getLicenseWithSignature();
    if (!license || license.status !== 'active') return false;

    // 完整性签名校验
    if (!(await this.verifyStoredIntegrity(license))) {
      return false;
    }

    // 时钟回拨检测
    if (this.detectClockRollback()) {
      await this.revokeLicense();
      return false;
    }

    if (license.expiresAt < new Date()) {
      await this.prisma.systemLicense.update({
        where: { id: 'default' },
        data: { status: 'expired' },
      });
      const after = await this.getLicenseWithSignature();
      if (after) {
        await this.refreshIntegritySignature(after);
      }
      return false;
    }
    return true;
  }

  async getStatus() {
    // 优先尝试从本地文件读取 License（Docker 重启后保持激活）
    const fileLicense = this.loadLicenseFromFile();
    if (fileLicense && fileLicense.status === 'active') {
      if (this.detectClockRollback()) {
        await this.revokeLicense();
        return { activated: false, status: 'revoked' as const };
      }
      const now = Date.now();
      const expiry = fileLicense.expiresAt.getTime();
      if (now > expiry) {
        await this.revokeLicense();
        return { activated: false, status: 'expired' as const };
      }
      return {
        activated: true,
        status: 'active' as const,
        codeType: fileLicense.codeType,
        ...(await this.getLocalQuota(fileLicense.seatsLimit)),
        expiresAt: fileLicense.expiresAt.toISOString(),
        expiresInDays: Math.max(
          0,
          Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)),
        ),
      };
    }

    // 本地文件不存在或无效，回退到数据库验证
    const license = await this.getLicenseWithSignature();
    if (!license) {
      return { activated: false, status: 'none' as const };
    }

    // 完整性签名校验
    if (!(await this.verifyStoredIntegrity(license))) {
      return { activated: false, status: 'revoked' as const };
    }

    // 时钟回拨检测
    if (this.detectClockRollback()) {
      await this.revokeLicense();
      return { activated: false, status: 'revoked' as const };
    }

    const twoMinutesAgo = Date.now() - 2 * 60 * 1000;
    const lastCheck = license.lastHeartbeatAt ? license.lastHeartbeatAt.getTime() : 0;
    if (lastCheck < twoMinutesAgo) {
      const result = await this.verify(true);
      if (!result.valid) {
        const afterVerify = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
        const s = afterVerify?.status || 'revoked';
        return { activated: false, status: s as string };
      }
      const updated = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
      if (!updated || updated.status !== 'active') {
        const s = updated?.status || 'revoked';
        return { activated: false, status: s as string };
      }
    }

    const isActive = license.status === 'active' && license.expiresAt > new Date();
    return {
      activated: true,
      status: isActive ? ('active' as const) : (license.status as string),
      codeType: license.codeType,
      ...(await this.getLocalQuota(license.seatsLimit)),
      expiresAt: license.expiresAt.toISOString(),
      expiresInDays: isActive
        ? Math.max(0, Math.ceil((license.expiresAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
        : 0,
    };
  }
}
