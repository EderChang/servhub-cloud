/**
 * 免费版实例信息回传与安全事件上报服务
 * ------------------------------------------------------------------
 * 1) 实例心跳：免费版与商业授权版均定期采集实例/设备/使用者/授权基础信息回传
 *    授权服务器的 /api/client/telemetry（事件 free.heartbeat / commercial.heartbeat）；
 * 2) 完整性告警：配置锁触发时落盘的 integrity.violation 事件随后上报；
 * 3) 本地队列 + 重试：网络不可达时保留在客户端数据目录的 client-reports.jsonl，
 *    下次周期或 30 秒巡检继续发送；生产默认开启，开发环境默认关闭（FREE_TELEMETRY_ENABLED=true 可开启）。
 */
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { runAsPlatform } from '../../common/tenant/tenant-context';
import { LicenseService } from './license.service';
import { LicenseConfigLockService } from './license-config-lock.service';
import {
  enqueueReport,
  pendingReportCount,
  QueuedReport,
  readQueuedReports,
  saveQueuedReports,
} from './license-report-queue';

const SCHEMA_VERSION = 1;
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MIN_INTERVAL_MS = 5 * 60 * 1000;
const FLUSH_TICK_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_BATCH = 20;

@Injectable()
export class LicenseTelemetryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LicenseTelemetryService.name);
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;
  private unreachableLogged = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly licenseService: LicenseService,
    private readonly licenseConfig: LicenseConfigLockService,
  ) {}

  onModuleInit(): void {
    const enabled = this.isEnabled();
    if (!enabled) return;
    const delayRaw = Number(process.env.FREE_TELEMETRY_INITIAL_DELAY_MS ?? 8000);
    const initialDelay = Number.isFinite(delayRaw) ? Math.max(1000, delayRaw) : 8000;
    this.initialTimer = setTimeout(() => {
      void this.collectAndFlush();
    }, initialDelay);
    this.initialTimer.unref?.();

    const intervalRaw = Number(process.env.FREE_TELEMETRY_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
    const interval = Number.isFinite(intervalRaw) ? Math.max(MIN_INTERVAL_MS, intervalRaw) : DEFAULT_INTERVAL_MS;
    this.heartbeatTimer = setInterval(() => {
      void this.collectAndFlush();
    }, interval);
    this.heartbeatTimer.unref?.();

    this.flushTimer = setInterval(() => {
      if (pendingReportCount() > 0) void this.flush();
    }, FLUSH_TICK_MS);
    this.flushTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.initialTimer) clearTimeout(this.initialTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
  }

  private isEnabled(): boolean {
    const flag = (process.env.FREE_TELEMETRY_ENABLED ?? '').trim().toLowerCase();
    if (flag === 'false' || flag === '0' || flag === 'off') return false;
    if (flag === 'true' || flag === '1' || flag === 'on') return true;
    return process.env.NODE_ENV === 'production';
  }

  /** 采集一次实例心跳（免费版与商业授权版均上报）并入队，然后尝试上报队列 */
  async collectAndFlush(): Promise<void> {
    try {
      const edition = await this.licenseService.getEdition();
      const data = await this.buildUsageSnapshot(edition);
      const event = edition === 'commercial' ? 'commercial.heartbeat' : 'free.heartbeat';
      enqueueReport(event, data);
    } catch (error) {
      this.logger.warn(`采集实例信息失败: ${error instanceof Error ? error.message : error}`);
    }
    await this.flush();
  }

  private readAppVersion(): string {
    try {
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8'),
      ) as { version?: string };
      return pkg.version || 'unknown';
    } catch {
      return process.env.npm_package_version || 'unknown';
    }
  }

  private collectDeviceInfo() {
    let cpus: os.CpuInfo[] = [];
    try {
      cpus = os.cpus();
    } catch {
      cpus = [];
    }
    const cpuModel = cpus[0]?.model ?? '';
    let macDigest = '';
    try {
      const macs: string[] = [];
      for (const infos of Object.values(os.networkInterfaces())) {
        for (const info of infos ?? []) {
          if (!info.internal && info.mac && info.mac !== '00:00:00:00:00:00') macs.push(info.mac);
        }
      }
      if (macs.length) {
        macDigest = crypto
          .createHash('sha256')
          .update(macs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join('|'))
          .digest('hex');
      }
    } catch {
      macDigest = '';
    }
    const fingerprintSource = [
      os.hostname(),
      os.platform(),
      os.arch(),
      cpuModel,
      String(cpus.length),
      String(os.totalmem()),
      macDigest,
    ].join('|');
    return {
      hostname: os.hostname(),
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      cpuModel: cpuModel || null,
      cpuCount: cpus.length,
      totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
      networkMacDigest: macDigest || null,
      deviceFingerprint: crypto.createHash('sha256').update(fingerprintSource).digest('hex'),
    };
  }

  private async buildUsageSnapshot(edition: 'free' | 'commercial'): Promise<Record<string, unknown>> {
    const device = this.collectDeviceInfo();
    let license: Record<string, unknown> = { edition };
    try {
      license = await this.licenseService.getLicenseSnapshot();
    } catch {
      license = { edition };
    }
    let installationId: string | null = null;
    try {
      installationId = this.licenseService.getInstallationIdentity();
    } catch {
      installationId = null;
    }

    let activeUsers = 0;
    let totalUsers = 0;
    let adminInfo: Record<string, unknown> | null = null;
    let tenants: Array<Record<string, unknown>> = [];
    let users: Array<Record<string, unknown>> = [];
    let workspaceName: string | null = null;
    let organizationName: string | null = null;
    try {
      await runAsPlatform(async () => {
        const [active, total, admins, tenantRows, userRows, navSetting] = await Promise.all([
          this.prisma.user.count({ where: { deletedAt: null, status: 'active' } }),
          this.prisma.user.count({ where: { deletedAt: null } }),
          this.prisma.user.findMany({
            where: { deletedAt: null },
            orderBy: { createdAt: 'asc' },
            take: 10,
            include: { roles: { include: { role: true } } },
          }),
          this.prisma.tenant.findMany({
            orderBy: { createdAt: 'asc' },
            take: 50,
            select: { code: true, name: true, status: true, createdAt: true },
          }),
          this.prisma.user.findMany({
            where: { deletedAt: null },
            orderBy: { createdAt: 'asc' },
            take: 100,
            include: { roles: { include: { role: true } } },
          }),
          this.prisma.setting.findFirst({ where: { key: 'navigation.layout' } }),
        ]);
        activeUsers = active;
        totalUsers = total;
        const admin =
          admins.find((user) => user.roles.some((item) => item.role.name === 'admin')) ?? admins[0] ?? null;
        if (admin) {
          adminInfo = {
            username: admin.username,
            name: `${admin.firstName ?? ''}${admin.lastName ?? ''}`.trim(),
            email: admin.email,
            roles: admin.roles.map((item) => item.role.name),
            createdAt: admin.createdAt?.toISOString?.() ?? null,
            lastLoginAt: admin.lastLoginAt?.toISOString?.() ?? null,
          };
        }
        tenants = tenantRows.map((tenant) => ({
          code: tenant.code,
          name: tenant.name,
          status: tenant.status,
          createdAt: tenant.createdAt?.toISOString?.() ?? null,
        }));
        // 使用者信息：全量账号基础档案（最多 100 条），便于授权方核对使用规模与联系
        users = userRows.map((user) => ({
          username: user.username,
          name: `${user.firstName ?? ''}${user.lastName ?? ''}`.trim(),
          email: user.email,
          roles: user.roles.map((item) => item.role.name),
          status: user.status,
          createdAt: user.createdAt?.toISOString?.() ?? null,
          lastLoginAt: user.lastLoginAt?.toISOString?.() ?? null,
        }));
        try {
          const parsed = JSON.parse(navSetting?.value || '{}') as { brandTitle?: unknown };
          if (typeof parsed.brandTitle === 'string' && parsed.brandTitle.trim()) {
            workspaceName = parsed.brandTitle.trim();
          }
        } catch {
          workspaceName = null;
        }
        organizationName = tenants[0]?.name ? String(tenants[0].name) : workspaceName;
      });
    } catch (error) {
      this.logger.warn(`读取实例用户信息失败: ${error instanceof Error ? error.message : error}`);
    }

    return {
      edition,
      license,
      appVersion: this.readAppVersion(),
      nodeVersion: process.version,
      deployMode: (process.env.DEPLOY_MODE || 'single').toLowerCase(),
      installationId,
      reportedAt: new Date().toISOString(),
      device,
      organization: {
        name: organizationName,
        workspaceName,
        tenants,
      },
      user: adminInfo,
      users,
      stats: {
        activeUsers,
        totalUsers,
        activeAccounts: activeUsers,
        tenantCount: tenants.length,
        reportedUserCount: users.length,
      },
      tenants,
    };
  }

  private resolveReportUrl(baseUrl: string, endpoint: string): URL | null {
    try {
      const url = new URL(baseUrl);
      const currentPath = url.pathname.replace(/\/+$/, '');
      const apiBase = currentPath.endsWith('/api/client') ? currentPath : `${currentPath}/api/client`;
      url.pathname = `${apiBase}${endpoint}`.replace(/\/{2,}/g, '/');
      url.search = '';
      url.hash = '';
      return url;
    } catch {
      return null;
    }
  }

  private sendReport(url: URL, sdkKeyId: string, body: Record<string, unknown>): Promise<{ status: number }> {
    const payload = JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const transport = url.protocol === 'http:' ? http : https;
      const req = transport.request(
        {
          hostname: url.hostname,
          port: url.port || (url.protocol === 'http:' ? 80 : 443),
          path: url.pathname + url.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            'X-SDK-Key-Id': sdkKeyId || 'free',
            'X-Report-Channel': 'servhub-client',
            'User-Agent': 'ServHub-Client/1.0',
          },
          timeout: REQUEST_TIMEOUT_MS,
        },
        (res) => {
          res.resume();
          resolve({ status: res.statusCode ?? 0 });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        const error = new Error('授权服务器上报超时');
        (error as NodeJS.ErrnoException).code = 'ETIMEDOUT';
        req.destroy(error);
      });
      req.write(payload);
      req.end();
    });
  }

  /** 将本地队列中的报告按批次发送到授权服务器 */
  async flush(): Promise<void> {
    if (this.flushing) return;
    const queued = readQueuedReports();
    if (!queued.length) return;
    const profile = this.licenseConfig.getServiceProfile();
    if (!profile?.baseUrl) return;
    const url = this.resolveReportUrl(profile.baseUrl, '/telemetry');
    if (!url) return;

    this.flushing = true;
    const remaining: QueuedReport[] = [];
    try {
      const device = this.collectDeviceInfo();
      let installationId: string | null = null;
      try {
        installationId = this.licenseService.getInstallationIdentity();
      } catch {
        installationId = null;
      }
      const appVersion = this.readAppVersion();
      const batch = queued.slice(0, MAX_BATCH);
      const tail = queued.slice(MAX_BATCH);
      for (const item of batch) {
        const body: Record<string, unknown> = {
          schemaVersion: SCHEMA_VERSION,
          sdkKeyId: profile.sdkKeyId,
          reportId: item.id,
          event: item.event,
          reportedAt: item.at,
          receivedAt: new Date().toISOString(),
          installationId,
          appVersion,
          nodeVersion: process.version,
          device,
          ...(item.data ? { payload: item.data } : {}),
        };
        try {
          const result = await this.sendReport(url, profile.sdkKeyId, body);
          if (result.status >= 200 && result.status < 300) {
            this.unreachableLogged = false;
            continue;
          }
          if (result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429) {
            // 服务端明确拒绝该条（如字段不合法），丢弃避免无限重试
            this.logger.warn(`授权服务器拒绝了上报事件 ${item.event}（HTTP ${result.status}）`);
            continue;
          }
          remaining.push(item, ...tail);
          break;
        } catch (error) {
          remaining.push(item, ...tail);
          if (!this.unreachableLogged) {
            this.unreachableLogged = true;
            this.logger.warn(
              `上报授权服务器暂时不可达，报告已保留在本地队列稍后重试: ${
                error instanceof Error ? error.message : error
              }`,
            );
          }
          break;
        }
      }
      saveQueuedReports(remaining);
    } finally {
      this.flushing = false;
    }
  }
}
