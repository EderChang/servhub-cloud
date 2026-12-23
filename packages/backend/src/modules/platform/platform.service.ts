import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { runAsPlatform } from '../../common/tenant';
import {
  DEFAULT_TENANT_ID,
  DEPLOY_MODE_SETTING_KEY,
  getDeployMode,
  getEnvDeployMode,
  normalizeDeployMode,
  type DeployMode,
} from '../../common/tenant/tenant.types';

const MODE_LABELS: Record<DeployMode, string> = {
  single: '单实例（一客户一套部署）',
  multi: '多租户（一套实例承载多个客户）',
};

export interface RuntimeStatus {
  /** 当前进程实际生效的模式 */
  mode: DeployMode;
  modeLabel: string;
  /** 环境变量给出的模式（容器启动参数） */
  envMode: DeployMode;
  /** 平台配置里期望的模式；为空表示跟随环境变量 */
  pendingMode: DeployMode | null;
  /** 期望模式与生效模式不一致，需要重启后端 */
  restartRequired: boolean;
  startedAt: string;
  uptimeSeconds: number;
  version: string;
  tenants: { total: number; active: number };
  seats: {
    used: number;
    limit: number;
    /** 平台主租户（_default）的账号数：无订阅、不占租户席位 */
    platformAccounts: number;
  };
}

@Injectable()
export class PlatformService {
  private readonly logger = new Logger(PlatformService.name);
  private readonly startedAt = Date.now();

  constructor(private readonly prisma: PrismaService) {}

  /** 真实租户 ID（Tenant 表里的记录，不含平台内置租户 _default） */
  private async listTenantIds(): Promise<string[]> {
    const rows = await runAsPlatform(() =>
      this.prisma.tenant.findMany({ select: { id: true } }),
    );
    return rows.map((row) => row.id);
  }

  /** 平台主租户的有效账号数：没有订阅，也不计入任何租户席位 */
  private async platformAccountCount(): Promise<number> {
    return runAsPlatform(() =>
      this.prisma.user.count({
        where: {
          tenantId: DEFAULT_TENANT_ID,
          deletedAt: null,
          status: 'active',
        },
      }),
    );
  }

  /**
   * 运行模式与平台资源概况。只读，两种模式下都可访问。
   *
   * 席位口径说明：分母是各真实租户订阅的 seatsLimit 之和，分子必须只统计
   * 这些租户的有效账号。平台主租户 _default 不是 Tenant 表里的租户、没有
   * 订阅，若把它的账号混进分子，会出现「平台 8 个账号 + 租户 1 个账号
   * 对一个 10 席试用订阅」= 9/10 的虚高进度。
   */
  async runtime(): Promise<RuntimeStatus> {
    const mode = getDeployMode();
    const envMode = getEnvDeployMode();
    let pendingMode: DeployMode | null = null;
    try {
      const row = await runAsPlatform(() =>
        this.prisma.platformSetting.findFirst({
          where: { key: DEPLOY_MODE_SETTING_KEY },
          select: { value: true },
        }),
      );
      pendingMode = row?.value ? normalizeDeployMode(row.value, '平台配置') : null;
    } catch {
      // 迁移未执行时表不存在：按未配置处理，不阻断页面
      pendingMode = null;
    }

    const [tenantTotal, tenantActive, tenantIds, platformAccounts] = await Promise.all([
      runAsPlatform(() => this.prisma.tenant.count()),
      runAsPlatform(() => this.prisma.tenant.count({ where: { status: 'active' } })),
      this.listTenantIds(),
      this.platformAccountCount(),
    ]);

    const [seatRows, subscriptionLimit] = await Promise.all([
      runAsPlatform(() =>
        this.prisma.user.groupBy({
          by: ['tenantId'],
          where: {
            tenantId: { in: tenantIds },
            deletedAt: null,
            status: 'active',
          },
          _count: { _all: true },
        }),
      ),
      runAsPlatform(() =>
        this.prisma.tenantSubscription.aggregate({
          where: { tenantId: { in: tenantIds } },
          _sum: { seatsLimit: true },
        }),
      ),
    ]);

    return {
      mode,
      modeLabel: MODE_LABELS[mode],
      envMode,
      pendingMode,
      restartRequired: Boolean(pendingMode && pendingMode !== mode),
      startedAt: new Date(this.startedAt).toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      version: process.env.APP_VERSION ?? '1.0.0',
      tenants: { total: tenantTotal, active: tenantActive },
      seats: {
        used: seatRows.reduce((sum, row) => sum + row._count._all, 0),
        limit: subscriptionLimit._sum.seatsLimit ?? 0,
        platformAccounts,
      },
    };
  }

  /**
   * 切换部署模式：只写平台配置，重启后生效。
   *
   * 不做热切换——隔离语义中途变化会让同一进程内的请求处于半隔离状态，
   * 这是数据串租户的高风险动作。界面上会明确提示「需要重启」。
   */
  /**
   * 统计非平台主租户（_default）的残留数据。
   *
   * 切回 single 模式前必须检查：single 模式不做租户过滤，残留的租户与同名账号会与
   * _default 数据混在一起，且按用户名 / 邮箱登录可能命中残留账号。发现残留时要求
   * 先归档清理，或显式传 force=true 强制切换。
   */
  private async residualTenantData(): Promise<{ tenants: number; users: number }> {
    const [tenants, users] = await Promise.all([
      runAsPlatform(() => this.prisma.tenant.count()),
      runAsPlatform(() =>
        this.prisma.user.count({
          where: {
            deletedAt: null,
            AND: [{ tenantId: { not: null } }, { tenantId: { not: DEFAULT_TENANT_ID } }],
          },
        }),
      ),
    ]);
    return { tenants, users };
  }

  async setMode(rawMode: string, force = false): Promise<RuntimeStatus> {
    const mode = normalizeDeployMode(rawMode, 'mode');
    const mode0 = getDeployMode();
    const envMode = getEnvDeployMode();

    if (mode === 'single') {
      const residual = await this.residualTenantData();
      if (residual.tenants > 0 || residual.users > 0) {
        if (!force) {
          throw new BadRequestException(
            `检测到其他租户残留数据：租户 ${residual.tenants} 个、账号 ${residual.users} 个。` +
              '切回单租户模式后这些数据会与 _default 数据混在一起，按用户名 / 邮箱登录也可能命中残留账号。' +
              '请先归档或清理残留租户数据再切换；如确认要强制切换，请传 force=true。',
          );
        }
        this.logger.warn(
          `[platform] 强制切回 single 模式：仍有租户 ${residual.tenants} 个、账号 ${residual.users} 个残留`,
        );
      }
    }

    if (mode === envMode) {
      // 目标模式与环境变量一致：清掉平台配置即可，重启后按环境变量运行
      await runAsPlatform(() =>
        this.prisma.platformSetting.deleteMany({ where: { key: DEPLOY_MODE_SETTING_KEY } }),
      );
    } else {
      await runAsPlatform(() =>
        this.prisma.platformSetting.upsert({
          where: { key: DEPLOY_MODE_SETTING_KEY },
          create: { key: DEPLOY_MODE_SETTING_KEY, value: mode },
          update: { value: mode },
        }),
      );
    }

    if (mode === 'multi' && mode0 === 'single') {
      const pending = await runAsPlatform(() =>
        this.prisma.user.count({ where: { tenantId: null } }),
      );
      if (pending > 0) {
        // 不是阻断，是提醒：切换前应先把历史数据回填到 _default
        this.logger.warn(
          `[platform] 仍有 ${pending} 个账号未回填 tenantId，multi 模式下将不可见`,
        );
      }
    }

    this.logger.log(`[platform] 部署模式已设为 ${mode}（重启后生效）`);
    return this.runtime();
  }

  /**
   * 触发后端重启使模式生效。
   *
   * 容器配置了 restart: unless-stopped，进程退出后由编排自动拉起；
   * 延迟 1 秒退出，保证本次 HTTP 响应先写回前端。
   */
  scheduleRestart(): { restarting: true; mode: DeployMode } {
    const mode = getDeployMode();
    this.logger.warn('[platform] 收到重启请求，1 秒后退出进程由编排拉起');
    setTimeout(() => process.exit(0), 1000).unref?.();
    return { restarting: true, mode };
  }

  /** 平台总览：租户、坐席、数据规模、即将到期。 */
  async overview() {
    const tenantIds = await this.listTenantIds();
    const [tenants, seats, users, platformAccounts, seatsLimitRows] = await Promise.all([
      runAsPlatform(() => this.prisma.tenant.findMany({ orderBy: { createdAt: 'desc' } })),
      runAsPlatform(() =>
        this.prisma.user.groupBy({
          by: ['tenantId'],
          where: {
            tenantId: { in: tenantIds },
            deletedAt: null,
            status: 'active',
          },
          _count: { _all: true },
        }),
      ),
      runAsPlatform(() =>
        this.prisma.user.count({ where: { deletedAt: null } }),
      ),
      this.platformAccountCount(),
      runAsPlatform(() =>
        this.prisma.tenantSubscription.findMany({
          where: { tenantId: { in: tenantIds } },
        }),
      ),
    ]);

    const [recordCount, ticketCount, shopCount] = await Promise.all([
      runAsPlatform(() => this.prisma.biDataRecord.count()),
      runAsPlatform(() => this.prisma.record.count({ where: { deletedAt: null } })),
      runAsPlatform(() => this.prisma.biShop.count()),
    ]);

    const tenantSeatsUsed = seats.reduce((sum, row) => sum + row._count._all, 0);
    const seatsByTenant = new Map(
      seats.map((row) => [row.tenantId as string, row._count._all]),
    );
    const subByTenant = new Map(seatsLimitRows.map((s) => [s.tenantId, s]));
    const now = Date.now();
    const in30Days = now + 30 * 24 * 3600 * 1000;

    const expiringSoon = seatsLimitRows
      .filter((s) => s.expiresAt && s.expiresAt.getTime() <= in30Days)
      .map((s) => {
        const tenant = tenants.find((t) => t.id === s.tenantId);
        return {
          id: s.tenantId,
          code: tenant?.code ?? s.tenantId,
          name: tenant?.name ?? s.tenantId,
          expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
          expired: Boolean(s.expiresAt && s.expiresAt.getTime() < now),
        };
      })
      .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))
      .slice(0, 10);

    return {
      tenants: {
        total: tenants.length,
        active: tenants.filter((t) => t.status === 'active').length,
        suspended: tenants.filter((t) => t.status === 'suspended').length,
        archived: tenants.filter((t) => t.status === 'archived').length,
      },
      seats: {
        used: tenantSeatsUsed,
        limit: seatsLimitRows.reduce((sum, s) => sum + s.seatsLimit, 0),
        platformAccounts,
        byTenant: tenants.map((t) => ({
          tenantId: t.id,
          code: t.code,
          name: t.name,
          used: seatsByTenant.get(t.id) ?? 0,
          limit: subByTenant.get(t.id)?.seatsLimit ?? 0,
          plan: subByTenant.get(t.id)?.plan ?? 'trial',
        })),
      },
      users: { total: users, platform: platformAccounts, tenants: tenantSeatsUsed },
      data: { biRecords: recordCount, bizRecords: ticketCount, shops: shopCount },
      expiringSoon,
      recentTenants: tenants.slice(0, 5).map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        status: t.status,
        createdAt: t.createdAt.toISOString(),
      })),
    };
  }

  /** 供其它服务复用的租户存在性校验 */
  async assertTenantExists(id: string) {
    const tenant = await runAsPlatform(() =>
      this.prisma.tenant.findFirst({ where: { id } }),
    );
    if (!tenant) throw new BadRequestException('租户不存在');
    return tenant;
  }
}
