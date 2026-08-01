import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import * as crypto from 'crypto';
import * as os from 'os';
import * as fs from 'fs';
import * as child_process from 'child_process';

interface LicenseData {
  token: string;
  publicKey?: string;
  instanceId?: string;
  expiresAt: Date;
  codeType: string;
  seatsLimit: number;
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

  // 运行时缓存：当前机器的 deviceId，用于检测数据库克隆
  private runtimeDeviceId: string | null = null;
  // 服务器最近一次返回的时间，用于检测时钟回拨
  private lastKnownServerTime: number | null = null;
  // 避免反复探测 integritySignature 列
  private integrityColumnChecked = false;
  private readonly licenseFilePath = process.env.LICENSE_FILE_PATH || '/app/data/license.json';

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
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

      // 老版本写入的 license.json 没有 integritySignature，兼容并自动补签
      if (!normalized.integritySignature) {
        this.logger.log('license.json 无完整性签名（老版本），自动迁移补签');
        normalized.integritySignature = this.computeIntegritySignature({
          token: normalized.token,
          expiresAt: normalized.expiresAt,
          codeType: normalized.codeType,
          seatsLimit: normalized.seatsLimit,
          deviceId: normalized.deviceId,
          status: normalized.status,
        });
        this.saveLicenseToFile(normalized);
        return normalized;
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
    } catch {
      this.logger.warn('⚠️  未配置 License 密钥，系统将以未激活状态运行。请参考 .env.example 配置 LICENSE_KEY_ID / LICENSE_CLIENT_KEY');
      return;
    }

    // 确保 integritySignature 列存在
    await this.ensureIntegrityColumn();

    // 优先从本地文件恢复到数据库（Docker 重建后数据库可能被吊销，但文件仍有效）
    const fileLicense = this.loadLicenseFromFile();
    if (fileLicense && fileLicense.status === 'active') {
      const dbLicense = await this.getLicenseWithSignature();
      // 数据库状态为 revoked/none 但本地文件有效 → 从文件恢复
      if (!dbLicense || dbLicense.status !== 'active') {
        this.logger.log('数据库授权状态异常，从本地 license.json 恢复');
        try {
          const runtime = this.getRuntimeDeviceId();
          await this.prisma.systemLicense.upsert({
            where: { id: 'default' },
            create: {
              id: 'default',
              token: fileLicense.token,
              instanceId: fileLicense.instanceId,
              expiresAt: fileLicense.expiresAt,
              codeType: fileLicense.codeType,
              seatsLimit: fileLicense.seatsLimit,
              deviceId: runtime,
              status: 'active',
              lastHeartbeatAt: new Date(),
            },
            update: {
              token: fileLicense.token,
              instanceId: fileLicense.instanceId,
              expiresAt: fileLicense.expiresAt,
              codeType: fileLicense.codeType,
              seatsLimit: fileLicense.seatsLimit,
              deviceId: runtime,
              status: 'active',
              lastHeartbeatAt: new Date(),
            },
          });
          const updated = await this.getLicenseWithSignature();
          if (updated) {
            await this.refreshIntegritySignature(updated);
            this.saveLicenseToFile(updated);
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
    }
  }

  private getConfig() {
    const keyId = this.config.get<string>('LICENSE_KEY_ID');
    const clientKey = this.config.get<string>('LICENSE_CLIENT_KEY');

    if (!keyId || !clientKey || keyId === 'your_key_id_here' || clientKey === 'your_client_key_here') {
      throw new Error(
        '未配置 License 密钥（LICENSE_KEY_ID / LICENSE_CLIENT_KEY），' +
        '请参考 .env.example 填写正确的授权信息。获取方式：联系 EderChang@outlook.com',
      );
    }

    return {
      baseUrl: this.config.get<string>('LICENSE_BASE_URL') || 'https://cdkf.work',
      keyId,
      clientKey,
    };
  }

  private getHmacKey(): string {
    return crypto.createHash('sha256').update(this.getConfig().clientKey).digest('hex');
  }

  /**
   * 完整性签名密钥：基于 LICENSE_CLIENT_KEY + 固定盐
   */
  private getIntegrityKey(): string {
    return `${this.getConfig().clientKey}|license-integrity-salt-v2`;
  }

  private serverPath(clientPath: string): string {
    return clientPath.replace(/^\/auth/, '');
  }

  private sign(method: string, serverPath: string, timestamp: string, nonce: string, body: string): string {
    const text = `${method}\n${serverPath}\n${timestamp}\n${nonce}\n${body}`;
    return crypto.createHmac('sha256', this.getHmacKey())
      .update(text)
      .digest('hex');
  }

  private async request<T = any>(method: string, path: string, data: Record<string, any> | null = null): Promise<T> {
    const config = this.getConfig();
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(8).toString('hex');
    const body = data ? JSON.stringify(data) : '';
    const signature = this.sign(method, this.serverPath(path), timestamp, nonce, body);

    const url = new URL(path, config.baseUrl);

    return new Promise((resolve, reject) => {
      const transport = url.protocol === 'http:' ? require('http') : require('https');
      const options = {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: url.pathname + url.search,
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-SDK-Key-Id': config.keyId,
          'X-SDK-Timestamp': timestamp,
          'X-SDK-Nonce': nonce,
          'X-SDK-Signature': signature,
          ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
        },
        timeout: 15000,
      };

      const req = transport.request(options, (res: any) => {
        // 记录服务器时间用于时钟回拨检测
        const dateHeader = res.headers && res.headers['date'];
        if (dateHeader) {
          const serverTime = new Date(dateHeader as string).getTime();
          if (!isNaN(serverTime)) {
            this.lastKnownServerTime = serverTime;
          }
        }

        let chunks = '';
        let responseTooLarge = false;
        res.on('data', (d: string | Buffer) => {
          if (responseTooLarge) return;
          chunks += d.toString();
          if (Buffer.byteLength(chunks) > 1024 * 1024) {
            responseTooLarge = true;
            req.destroy(new Error('授权服务响应异常：响应内容超过 1MB'));
          }
        });
        res.on('end', () => {
          if (responseTooLarge) return;
          try {
            const result = JSON.parse(chunks);
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(result as T);
            } else {
              const err = new Error(result.error || result.message || `请求失败 (${res.statusCode})`);
              (err as any).statusCode = res.statusCode;
              (err as any).body = result;
              reject(err);
            }
          } catch (e) {
            const err = new Error(`解析响应失败: ${chunks.slice(0, 200)}`);
            (err as any).statusCode = res.statusCode || 502;
            reject(err);
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => {
        const err = new Error('请求超时');
        (err as any).code = 'ETIMEDOUT';
        req.destroy(err);
      });
      if (body) req.write(body);
      req.end();
    });
  }

  /**
   * 检测是否运行在 Docker / 容器环境中
   * 容器内 MAC 地址和磁盘序列号在重启后会变化，不能用于设备指纹
   */
  private isRunningInContainer(): boolean {
    try {
      const fs = require('fs');
      if (fs.existsSync('/.dockerenv')) return true;
    } catch {
      // 忽略
    }
    try {
      const fs = require('fs');
      const cgroup = fs.readFileSync('/proc/1/cgroup', 'utf8');
      if (/docker|containerd|kubepods|lxc/.test(cgroup)) return true;
    } catch {
      // 忽略
    }
    return false;
  }

  /**
   * 生成 deviceId：在物理机上加入 MAC 地址和磁盘序列号增强安全性；
   * 在容器环境中仅使用稳定组件（hostname/cpu/mem/platform/arch），
   * 因为容器重启后 MAC 地址和磁盘标识会变化，会导致误判。
   */
  private generateDeviceId(): string {
    const components: string[] = [
      os.hostname(),
      os.cpus()[0]?.model || 'unknown',
      os.totalmem().toString(),
      os.platform(),
      os.arch(),
    ];

    // 仅在物理机（非容器）环境下加入 MAC 地址和磁盘序列号
    if (!this.isRunningInContainer()) {
      // MAC 地址
      try {
        const interfaces = os.networkInterfaces();
        const macs: string[] = [];
        for (const name of Object.keys(interfaces)) {
          const ifaces = interfaces[name];
          if (!ifaces) continue;
          for (const iface of ifaces) {
            if (iface.mac && iface.mac !== '00:00:00:00:00:00') {
              macs.push(`${name}:${iface.mac}`);
            }
          }
        }
        if (macs.length > 0) {
          components.push(macs.sort().join(','));
        }
      } catch {
        // 忽略
      }

      // 磁盘序列号
      try {
        const diskSerial = this.readDiskSerial();
        if (diskSerial) {
          components.push(`disk:${diskSerial}`);
        }
      } catch {
        // 忽略
      }
    }

    return crypto.createHash('sha256')
      .update(components.join('|'))
      .digest('hex');
  }

  /**
   * 跨平台读取磁盘序列号（尽力而为，失败返回 null）
   */
  private readDiskSerial(): string | null {
    try {
      const platform = os.platform();
      if (platform === 'darwin') {
        const out = child_process.execSync('diskutil info /dev/disk0 2>/dev/null', {
          encoding: 'utf8',
          timeout: 2000,
        });
        const m =
          out.match(/Volume UUID:\s+([A-Fa-f0-9-]+)/i) ||
          out.match(/Disk \/ Partition UUID:\s+([A-Fa-f0-9-]+)/i) ||
          out.match(/Serial Number:\s+(\S+)/i);
        return m ? m[1] : null;
      } else if (platform === 'linux') {
        const out = child_process.execSync('lsblk -dno SERIAL 2>/dev/null | head -n1', {
          encoding: 'utf8',
          timeout: 2000,
        });
        const s = out.trim();
        return s || null;
      } else if (platform === 'win32') {
        const out = child_process.execSync('vol C:', { encoding: 'utf8', timeout: 2000 });
        const m = out.match(/Volume Serial Number is ([A-Fa-f0-9-]+)/i);
        return m ? m[1] : null;
      }
    } catch {
      // 忽略
    }
    return null;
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

  /**
   * 确保 SystemLicense 表存在 integritySignature 列
   */
  private async ensureIntegrityColumn(): Promise<void> {
    if (this.integrityColumnChecked) return;
    try {
      const databaseUrl = this.config.get<string>('DATABASE_URL', '');
      let columnExists = false;

      if (databaseUrl.startsWith('file:')) {
        const rows = await this.prisma.$queryRawUnsafe<Array<{ name: string }>>(
          'PRAGMA table_info("SystemLicense")',
        );
        columnExists = rows.some((row) => row.name === 'integritySignature');
      } else {
        const rows = await this.prisma.$queryRaw<{ column_name: string }[]>`
          SELECT column_name FROM information_schema.columns
          WHERE table_name = 'SystemLicense' AND column_name = 'integritySignature'
        `;
        columnExists = rows.length > 0;
      }

      if (!columnExists) {
        await this.prisma.$executeRawUnsafe(
          'ALTER TABLE "SystemLicense" ADD COLUMN "integritySignature" TEXT',
        );
        this.logger.log('已为 SystemLicense 添加 integritySignature 列');
      }
    } catch (err) {
      this.logger.warn(`检查/添加 integritySignature 列失败: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.integrityColumnChecked = true;
    }
  }

  /**
   * 使用原始 SQL 更新 integritySignature 列；列不存在时自动添加
   */
  private async updateIntegritySignature(signature: string): Promise<void> {
    try {
      await this.prisma.$executeRaw`UPDATE "SystemLicense" SET "integritySignature" = ${signature} WHERE id = 'default'`;
    } catch (err) {
      // 列可能尚未存在，尝试添加后重试
      try {
        await this.prisma.$executeRawUnsafe(
          'ALTER TABLE "SystemLicense" ADD COLUMN "integritySignature" TEXT',
        );
        this.integrityColumnChecked = true;
        await this.prisma.$executeRaw`UPDATE "SystemLicense" SET "integritySignature" = ${signature} WHERE id = 'default'`;
      } catch (err2) {
        this.logger.warn(
          `更新 integritySignature 失败: ${err2 instanceof Error ? err2.message : err2}`,
        );
      }
    }
  }

  /**
   * 读取 license 数据，并通过原始 SQL 合并 integritySignature 字段
   */
  private async getLicenseWithSignature(): Promise<LicenseWithSignature | null> {
    const license = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
    if (!license) return null;

    let integritySignature: string | null = null;
    try {
      const rows = await this.prisma.$queryRaw<{ integritySignature: string | null }[]>`
        SELECT "integritySignature" FROM "SystemLicense" WHERE id = 'default'
      `;
      if (rows && rows.length > 0) {
        integritySignature = rows[0].integritySignature;
      }
    } catch {
      // 列可能不存在
    }

    return { ...license, integritySignature };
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
   * 完整性签名为空，说明这是老版本激活后遗留的数据（升级前没有 integritySignature 机制），
   * 需要执行一次性迁移而不是当成篡改。
   */
  private integrityNeedsMigration(license: { integritySignature?: string | null }): boolean {
    return !license.integritySignature;
  }

  /**
   * 验证完整性签名是否匹配；若尚未迁移（null），同步写入签名并返回 true
   */
  private async verifyOrMigrateIntegrity(license: LicenseWithSignature): Promise<boolean> {
    if (this.integrityNeedsMigration(license)) {
      this.logger.log('数据库 license 无完整性签名（老版本），执行迁移补签');
      try {
        await this.refreshIntegritySignature(license);
        // 刷新到文件
        const after = await this.getLicenseWithSignature();
        if (after && after.status === 'active') this.saveLicenseToFile(after);
        return true;
      } catch (err) {
        this.logger.warn('完整性签名迁移失败: ' + (err instanceof Error ? err.message : String(err)));
        return false;
      }
    }
    const expected = this.computeIntegritySignature({
      token: license.token,
      expiresAt: license.expiresAt,
      codeType: license.codeType,
      seatsLimit: license.seatsLimit,
      deviceId: license.deviceId,
      status: license.status,
    });
    if (this.safeEqual(expected, license.integritySignature!)) return true;

    // 签名确实不匹配 → 疑似篡改，记录日志并吊销
    this.logger.error('完整性签名校验失败（疑似篡改 license 数据），立即吊销');
    await this.revokeLicense();
    return false;
  }

  /**
   * 验证完整性签名是否匹配
   * @deprecated 请使用 verifyOrMigrateIntegrity 以避免把老数据误判为篡改
   */
  private verifyIntegritySignature(license: LicenseWithSignature): boolean {
    if (!license.integritySignature) {
      // 老版本未迁移：不要直接判为失败，调用方应改走 verifyOrMigrateIntegrity
      this.logger.warn('调用 verifyIntegritySignature 但签名为 null；返回 true 等待迁移路径处理');
      return true;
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
  // 运行时 deviceId 校验（防止数据库克隆到另一台机器）
  // ---------------------------------------------------------------------------

  /**
   * 返回当前机器的 deviceId（带缓存）
   */
  private getRuntimeDeviceId(): string {
    if (!this.runtimeDeviceId) {
      this.runtimeDeviceId = this.generateDeviceId();
    }
    return this.runtimeDeviceId;
  }

  /**
   * 用旧算法（不含 MAC 和磁盘序列号）生成 deviceId，用于兼容升级前激活的授权
   */
  private generateLegacyDeviceId(): string {
    const components = [
      os.hostname(),
      os.cpus()[0]?.model || 'unknown',
      os.totalmem().toString(),
      os.platform(),
      os.arch(),
    ];
    return crypto.createHash('sha256')
      .update(components.join('|'))
      .digest('hex');
  }

  /**
   * 比对运行时 deviceId 与数据库存储的 deviceId
   * 不一致时先尝试旧算法兼容（升级迁移），仍不一致才吊销
   */

  private async verifyRuntimeDeviceId(license: { deviceId: string }): Promise<boolean> {
    const runtime = this.getRuntimeDeviceId();
    if (runtime === license.deviceId) {
      return true;
    }

    // 尝试用旧算法（不含 MAC/磁盘序列号）比对，兼容升级前激活的授权
    const legacyId = this.generateLegacyDeviceId();
    if (legacyId === license.deviceId) {
      // 旧算法匹配 -> 自动迁移到新 deviceId
      this.logger.log('检测到旧版 deviceId，自动迁移到增强型设备指纹');
      try {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { deviceId: runtime },
        });
        const updatedLicense = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
        if (updatedLicense) {
          const sig = this.computeIntegritySignature({
            token: updatedLicense.token,
            expiresAt: updatedLicense.expiresAt,
            codeType: updatedLicense.codeType,
            seatsLimit: updatedLicense.seatsLimit,
            deviceId: runtime,
            status: updatedLicense.status,
          });
          await this.updateIntegritySignature(sig);
        }
        return true;
      } catch (err) {
        this.logger.error('deviceId 迁移失败: ' + (err instanceof Error ? err.message : String(err)));
        return true;
      }
    }

    this.logger.warn('运行时 deviceId 与数据库不一致，可能是容器重启导致设备指纹变化，需要重新激活');
    return false;
  }

  // ---------------------------------------------------------------------------
  // 时钟回拨检测
  // ---------------------------------------------------------------------------

  /**
   * 如果本地时间落后于最近一次服务器时间超过 1 小时，返回 true
   */
  private detectClockRollback(): boolean {
    if (this.lastKnownServerTime === null) return false;
    const now = Date.now();
    if (now < this.lastKnownServerTime - CLOCK_ROLLBACK_MS) {
      this.logger.error(
        `检测到时钟回拨：本地时间 ${new Date(now).toISOString()} 落后于服务器时间 ` +
          `${new Date(this.lastKnownServerTime).toISOString()} 超过 1 小时，立即吊销授权`,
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
    const deviceId = this.generateDeviceId();
    const result = await this.request<{
      success: boolean;
      instanceId: number;
      token: string;
      type: string;
      maxSeats: number;
      expireAt: string;
    }>('POST', '/auth/api/client/activate', {
      code: code.trim().toUpperCase(),
      deviceId,
      deviceInfo: deviceInfo || `${os.hostname()} / ${os.platform()} ${os.release()}`,
    });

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
      seatsLimit: Number(result.maxSeats) || 0,
    };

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

    // 缓存运行时 deviceId
    this.runtimeDeviceId = deviceId;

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
    return licenseData;
  }

  async verify(): Promise<{ valid: boolean; remainingSeconds: number; needReactivate: boolean }> {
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
      if (now - lastHb < OFFLINE_GRACE_MS) {
        return {
          valid: true,
          remainingSeconds: Math.floor((expiry - now) / 1000),
          needReactivate: false,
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
    if (!(await this.verifyOrMigrateIntegrity(license))) {
      return { valid: false, remainingSeconds: 0, needReactivate: true };
    }

    // 时钟回拨检测
    if (this.detectClockRollback()) {
      await this.revokeLicense();
      return { valid: false, remainingSeconds: 0, needReactivate: true };
    }

    try {
      const result = await this.request<{
        valid: boolean;
        error?: string;
        expireAt?: string;
        status?: string;
      }>('POST', '/auth/api/client/verify', {
        token: license.token,
        deviceId: license.deviceId,
      });

      // 更新最后验证时间
      await this.prisma.systemLicense.update({
        where: { id: 'default' },
        data: { lastHeartbeatAt: new Date() },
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

      const remainingSeconds = result.expireAt
        ? Math.max(0, Math.floor((new Date(result.expireAt).getTime() - Date.now()) / 1000))
        : 0;

      return {
        valid: true,
        remainingSeconds,
        needReactivate: false,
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
        if (!graceLicense || !(await this.verifyOrMigrateIntegrity(graceLicense))) {
          // verifyOrMigrateIntegrity 内部已处理吊销日志；仅需要返回 needReactivate
          return { valid: false, remainingSeconds: 0, needReactivate: true };
        }
        return {
          valid: true,
          remainingSeconds: Math.floor((expiry - now) / 1000),
          needReactivate: false,
        };
      }
      // 超离线宽限期：提示需要重新激活（否则 activated=false 但不跳激活页，系统进入死锁）
        return { valid: false, remainingSeconds: 0, needReactivate: true };
    }
  }

  async heartbeat(): Promise<{ success: boolean; token: string; expireAt: string } | null> {
    const license = await this.getLicenseWithSignature();
    if (!license || license.status !== 'active') return null;

    // 运行时 deviceId 校验
    if (!(await this.verifyRuntimeDeviceId(license))) {
      return null;
    }

    // 完整性签名校验（支持老数据自动补签迁移）
    if (!(await this.verifyOrMigrateIntegrity(license))) {
      return null;
    }

    // 时钟回拨检测
    if (this.detectClockRollback()) {
      await this.revokeLicense();
      return null;
    }

    try {
      const result = await this.request<{
        success: boolean;
        token: string;
        expireAt: string;
        error?: string;
      }>('POST', '/auth/api/client/heartbeat', {
        token: license.token,
        deviceId: license.deviceId,
      });

      if (result.success) {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: {
            token: result.token,
            expiresAt: new Date(result.expireAt),
            lastHeartbeatAt: new Date(),
          },
        });
        // 刷新完整性签名（关键字段 token / expiresAt 已变更）
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          this.saveLicenseToFile(updated);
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

      this.logger.warn(`心跳失败 (${this.consecutiveFailures + 1}/3): ${error instanceof Error ? error.message : error}`);
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= 3) {
        this.logger.error('连续3次心跳失败，锁定系统');
        await this.revokeLicense();
      }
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
    // 优先尝试从本地文件读取 License（Docker 重启后保持激活）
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
      const runtime = this.getRuntimeDeviceId();
      if (runtime === fileLicense.deviceId) {
        return true;
      }
      // deviceId 不匹配时，尝试旧算法兼容
      const legacyId = this.generateLegacyDeviceId();
      if (legacyId === fileLicense.deviceId) {
        await this.migrateDeviceId(runtime);
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          this.saveLicenseToFile(updated);
        }
        return true;
      }
      // 容器环境下，文件完整性验证通过即可自动迁移 deviceId
      if (this.isRunningInContainer()) {
        this.logger.log('容器环境检测到 deviceId 变化，文件完整性验证通过，自动迁移授权');
        await this.migrateDeviceId(runtime);
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          this.saveLicenseToFile(updated);
        }
        return true;
      }
      return false;
    }

    // 回退到数据库验证
    const license = await this.getLicenseWithSignature();
    if (!license || license.status !== 'active') return false;

    // 运行时 deviceId 校验
    if (!(await this.verifyRuntimeDeviceId(license))) return false;

    // 完整性签名校验（支持老数据自动补签迁移）
    if (!(await this.verifyOrMigrateIntegrity(license))) {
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

  private async migrateDeviceId(newDeviceId: string): Promise<void> {
    try {
      await this.prisma.systemLicense.update({
        where: { id: 'default' },
        data: { deviceId: newDeviceId },
      });
      const updated = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
      if (updated) {
        const sig = this.computeIntegritySignature({
          token: updated.token,
          expiresAt: updated.expiresAt,
          codeType: updated.codeType,
          seatsLimit: updated.seatsLimit,
          deviceId: newDeviceId,
          status: updated.status,
        });
        await this.updateIntegritySignature(sig);
      }
      this.logger.log('deviceId 已自动迁移到当前设备');
    } catch (err) {
      this.logger.error('deviceId 迁移失败: ' + (err instanceof Error ? err.message : String(err)));
    }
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
      const runtime = this.getRuntimeDeviceId();
      if (runtime === fileLicense.deviceId) {
        const isActive = expiry > now;
        return {
          activated: true,
          status: isActive ? ('active' as const) : (fileLicense.status as string),
          codeType: fileLicense.codeType,
          seatsLimit: fileLicense.seatsLimit,
          expiresAt: fileLicense.expiresAt.toISOString(),
          expiresInDays: isActive
            ? Math.max(0, Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)))
            : 0,
        };
      }
      const legacyId = this.generateLegacyDeviceId();
      if (legacyId === fileLicense.deviceId) {
        await this.migrateDeviceId(runtime);
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          this.saveLicenseToFile(updated);
        }
        const isActive = expiry > now;
        return {
          activated: true,
          status: isActive ? ('active' as const) : (fileLicense.status as string),
          codeType: fileLicense.codeType,
          seatsLimit: fileLicense.seatsLimit,
          expiresAt: fileLicense.expiresAt.toISOString(),
          expiresInDays: isActive
            ? Math.max(0, Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)))
            : 0,
        };
      }
      if (this.isRunningInContainer()) {
        this.logger.log('容器环境检测到 deviceId 变化，文件完整性验证通过，自动迁移授权');
        await this.migrateDeviceId(runtime);
        const updated = await this.getLicenseWithSignature();
        if (updated) {
          await this.refreshIntegritySignature(updated);
          this.saveLicenseToFile(updated);
        }
        const isActive = expiry > now;
        return {
          activated: true,
          status: isActive ? ('active' as const) : (fileLicense.status as string),
          codeType: fileLicense.codeType,
          seatsLimit: fileLicense.seatsLimit,
          expiresAt: fileLicense.expiresAt.toISOString(),
          expiresInDays: isActive
            ? Math.max(0, Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)))
            : 0,
        };
      }
      return { activated: false, status: 'revoked' as const };
    }

    // 本地文件不存在或无效，回退到数据库验证
    const license = await this.getLicenseWithSignature();
    if (!license) {
      return { activated: false, status: 'none' as const };
    }

    // 运行时 deviceId 校验
    if (!(await this.verifyRuntimeDeviceId(license))) {
      return { activated: false, status: 'revoked' as const };
    }

    // 完整性签名校验（支持老数据自动补签迁移）
    if (!(await this.verifyOrMigrateIntegrity(license))) {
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
      const result = await this.verify();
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
      seatsLimit: license.seatsLimit,
      expiresAt: license.expiresAt.toISOString(),
      expiresInDays: isActive
        ? Math.max(0, Math.ceil((license.expiresAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
        : 0,
    };
  }
}
