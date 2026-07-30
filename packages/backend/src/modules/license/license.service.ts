import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import * as crypto from 'crypto';
import * as os from 'os';

interface LicenseData {
  token: string;
  publicKey?: string;
  instanceId?: string;
  expiresAt: Date;
  codeType: string;
  seatsLimit: number;
}

@Injectable()
export class LicenseService implements OnModuleInit {
  private readonly logger = new Logger(LicenseService.name);
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private consecutiveFailures = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit() {
    // 检查 License 配置
    try {
      this.getConfig();
    } catch {
      this.logger.warn('⚠️  未配置 License 密钥，系统将以未激活状态运行。请参考 .env.example 配置 LICENSE_KEY_ID / LICENSE_CLIENT_KEY');
      return;
    }

    // 启动定时心跳（每5分钟）
    const hasLicense = await this.isActive();
    if (hasLicense) {
      this.startHeartbeat();
    }
  }

  // ========== 配置 ==========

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

  // ========== 签名 ==========

  /**
   * 签名密钥：服务器存储 SHA256(clientKey) 作为 key_hash，
   * 并用 key_hash 做 HMAC 密钥验证签名，
   * 所以客户端也要用 SHA256(clientKey) 做 HMAC 密钥，
   * 才能让两端签名一致。
   */
  private getHmacKey(): string {
    return crypto.createHash('sha256').update(this.getConfig().clientKey).digest('hex');
  }

  /**
   * 签名路径：nginx 把 /auth/ 前缀剥离后转发到后端，
   * 所以服务器看到的路径是 /api/client/...，
   * 签名必须覆盖服务器实际看到的路径。
   */
  private serverPath(clientPath: string): string {
    return clientPath.replace(/^\/auth/, '');
  }

  private sign(method: string, serverPath: string, timestamp: string, nonce: string, body: string): string {
    const text = `${method}\n${serverPath}\n${timestamp}\n${nonce}\n${body}`;
    return crypto.createHmac('sha256', this.getHmacKey())
      .update(text)
      .digest('hex');
  }

  // ========== HTTP 请求 ==========

  private async request<T = any>(method: string, path: string, data: Record<string, any> | null = null): Promise<T> {
    const config = this.getConfig();
    // 服务器期望秒级时间戳（5分钟误差容忍）
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(8).toString('hex');
    const body = data ? JSON.stringify(data) : '';
    const signature = this.sign(method, this.serverPath(path), timestamp, nonce, body);

    const url = new URL(path, config.baseUrl);

    return new Promise((resolve, reject) => {
      const https = require('https');
      const options = {
        hostname: url.hostname,
        port: url.port || 443,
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

      const req = https.request(options, (res: any) => {
        let chunks = '';
        res.on('data', (d: string) => chunks += d);
        res.on('end', () => {
          try {
            const result = JSON.parse(chunks);
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(result as T);
            } else {
              const err = new Error(result.error || result.message || `请求失败 (${res.statusCode})`);
              // 附带 HTTP 状态码和响应体，让调用方区分"服务器明确拒绝"和"网络错误"
              (err as any).statusCode = res.statusCode;
              (err as any).body = result;
              reject(err);
            }
          } catch (e) {
            reject(new Error(`解析响应失败: ${chunks.slice(0, 200)}`));
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('请求超时')); });
      if (body) req.write(body);
      req.end();
    });
  }

  // ========== 设备指纹 ==========

  private generateDeviceId(): string {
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

  // ========== 核心 API 调用 ==========

  /** 激活激活码 */
  async activate(code: string, deviceInfo?: string): Promise<LicenseData> {
    const deviceId = this.generateDeviceId();
    // 服务器返回字段名: expireAt(string datetime) / type / maxSeats / instanceId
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

    const licenseData: LicenseData = {
      token: result.token,
      instanceId: String(result.instanceId),
      expiresAt: new Date(result.expireAt),
      codeType: result.type || 'trial',
      seatsLimit: result.maxSeats || 0,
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

    // 启动心跳
    this.startHeartbeat();

    this.logger.log(`系统已激活: ${licenseData.codeType}, 到期: ${licenseData.expiresAt.toISOString()}`);
    return licenseData;
  }

  /** 验证授权 */
  async verify(): Promise<{ valid: boolean; remainingSeconds: number; needReactivate: boolean }> {
    const license = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
    if (!license || license.status !== 'active') {
      return { valid: false, remainingSeconds: 0, needReactivate: true };
    }

    try {
      // 服务器返回字段名: valid / expireAt(string datetime) / status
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
      // 服务器明确拒绝（403=授权无效，401=鉴权失败）→ 立即标记，不走离线宽限
      if (statusCode === 403 || statusCode === 401) {
        const reason = (error as any).body?.error || (error instanceof Error ? error.message : '');
        this.logger.warn(`授权被服务器明确拒绝 (${statusCode}): ${reason}`);
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { status: 'revoked' },
        });
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }

      this.logger.warn(`在线验证失败（网络错误）: ${error instanceof Error ? error.message : error}`);
      // 离线兜底：检查本地过期时间
      const now = Date.now();
      const expiry = license.expiresAt.getTime();
      if (now > expiry) {
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { status: 'expired' },
        });
        return { valid: false, remainingSeconds: 0, needReactivate: true };
      }
      // 基于上次成功心跳的离线宽限期：72 小时内仍信任本地状态
      const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
      const lastHb = license.lastHeartbeatAt ? license.lastHeartbeatAt.getTime() : 0;
      if (now - lastHb < threeDaysMs) {
        return {
          valid: true,
          remainingSeconds: Math.floor((expiry - now) / 1000),
          needReactivate: false,
        };
      }
      return { valid: false, remainingSeconds: 0, needReactivate: false };
    }
  }

  /** 心跳续期 */
  async heartbeat(): Promise<{ success: boolean; token: string; expireAt: string } | null> {
    const license = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
    if (!license || license.status !== 'active') return null;

    try {
      // 服务器返回字段名: success / token / expireAt(string datetime)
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
        this.consecutiveFailures = 0;
      } else {
        // 服务器明确拒绝（授权已撤销或失效）
        this.consecutiveFailures++;
        this.logger.warn(`心跳被服务器拒绝 (${this.consecutiveFailures}/3): ${result.error || '未知原因'}`);
        if (this.consecutiveFailures >= 3) {
          this.logger.error('心跳连续3次被拒绝，标记为 revoked');
          await this.prisma.systemLicense.update({
            where: { id: 'default' },
            data: { status: 'revoked' },
          });
          this.stopHeartbeat();
        }
      }

      return result;
    } catch (error) {
      const statusCode = (error as any).statusCode;
      // 服务器明确拒绝 → 立即标记 revoked，不等 3 次
      if (statusCode === 403 || statusCode === 401) {
        const reason = (error as any).body?.error || (error instanceof Error ? error.message : '');
        this.logger.error(`心跳被服务器明确拒绝 (${statusCode}): ${reason}`);
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { status: 'revoked' },
        });
        this.stopHeartbeat();
        return null;
      }

      this.logger.warn(`心跳失败 (${this.consecutiveFailures + 1}/3): ${error instanceof Error ? error.message : error}`);
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= 3) {
        this.logger.error('连续3次心跳失败，锁定系统');
        await this.prisma.systemLicense.update({
          where: { id: 'default' },
          data: { status: 'revoked' },
        });
        this.stopHeartbeat();
      }
      return null;
    }
  }

  // ========== 定时任务 ==========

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

  // ========== 状态查询 ==========

  /**
   * 检查授权是否有效（守卫每次请求都会调）
   * 仅检查本地 DB 状态，不做在线验证。
   * 在线验证由 heartbeat 定时任务和 getStatus() 负责，
   * 避免外部服务器网络波动导致所有 API 请求 403。
   */
  async isActive(): Promise<boolean> {
    const license = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
    if (!license || license.status !== 'active') return false;
    if (license.expiresAt < new Date()) {
      await this.prisma.systemLicense.update({
        where: { id: 'default' },
        data: { status: 'expired' },
      });
      return false;
    }
    return true;
  }

  /** 获取授权状态（给前端用），每 2 分钟做一次在线验证 */
  async getStatus() {
    const license = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
    if (!license) {
      return { activated: false, status: 'none' as const };
    }

    // 每 2 分钟做一次在线验证，确保服务端撤销能及时感知
    const twoMinutesAgo = Date.now() - 2 * 60 * 1000;
    const lastCheck = license.lastHeartbeatAt ? license.lastHeartbeatAt.getTime() : 0;
    if (lastCheck < twoMinutesAgo) {
      try {
        const result = await this.verify();
        if (!result.valid) {
          // 重新读取 DB：如果是 403/401 或过期，DB 状态已被 verify 更新；
          // 如果只是网络错误且宽限期失效，DB 状态仍为 active，此时信任本地状态
          const afterVerify = await this.prisma.systemLicense.findUnique({ where: { id: 'default' } });
          if (afterVerify && afterVerify.status === 'active' && afterVerify.expiresAt > new Date()) {
            // 网络波动导致的验证失败，本地状态仍有效
            this.logger.warn('在线验证失败但本地状态有效，使用离线模式继续运行');
          } else {
            const s = afterVerify?.status || 'revoked';
            return { activated: false, status: s as string };
          }
        }
      } catch {
        // verify 内部已有容错，这里忽略额外异常
      }
      // 重新读取，可能已被 verify 更新为 expired/revoked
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
