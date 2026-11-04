import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { runAsPlatform } from '../../common/tenant';
import {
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
  seats: { used: number; limit: number };
}

@Injectable()
export class PlatformService {
  private readonly logger = new Logger(PlatformService.name);
  private readonly startedAt = Date.now();

  constructor(private readonly prisma: PrismaService) {}

  /** 运行模式与平台资源概况。只读，两种模式下都可访问。 */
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

    const [tenantTotal, tenantActive, seatRows] = await Promise.all([
      runAsPlatform(() => this.prisma.tenant.count()),
      runAsPlatform(() => this.prisma.tenant.count({ where: { status: 'active' } })),
      runAsPlatform(() =>
        this.prisma.user.groupBy({
          by: ['tenantId'],
          where: { tenantId: { not: null }, deletedAt: null, status: 'active' },
          _count: { _all: true },
        }),
      ),
    ]);

    const subscriptionLimit = await runAsPlatform(() =>
      this.prisma.tenantSubscription.aggregate({ _sum: { seatsLimit: true } }),
    );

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
      },
    };
  }

  /**
   * 切换部署模式：只写平台配置，重启后生效。
   *
   * 不做热切换——隔离语义中途变化会让同一进程内的请求处于半隔离状态，
   * 这是数据串租户的高风险动作。界面上会明确提示「需要重启」。
   */
  async setMode(rawMode: string): Promise<RuntimeStatus> {
    const mode = normalizeDeployMode(rawMode, 'mode');
    const mode0 = getDeployMode();
    const envMode = getEnvDeployMode();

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
    const [tenants, seats, users, seatsLimitRows] = await Promise.all([
      runAsPlatform(() => this.prisma.tenant.findMany({ orderBy: { createdAt: 'desc' } })),
      runAsPlatform(() =>
        this.prisma.user.groupBy({
          by: ['tenantId'],
          where: { tenantId: { not: null }, deletedAt: null, status: 'active' },
          _count: { _all: true },
        }),
      ),
      runAsPlatform(() =>
        this.prisma.user.count({ where: { deletedAt: null } }),
      ),
      runAsPlatform(() => this.prisma.tenantSubscription.findMany()),
    ]);

    const [recordCount, ticketCount, shopCount] = await Promise.all([
      runAsPlatform(() => this.prisma.biDataRecord.count()),
      runAsPlatform(() => this.prisma.record.count({ where: { deletedAt: null } })),
      runAsPlatform(() => this.prisma.biShop.count()),
    ]);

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
        used: seats.reduce((sum, row) => sum + row._count._all, 0),
        limit: seatsLimitRows.reduce((sum, s) => sum + s.seatsLimit, 0),
        byTenant: tenants.map((t) => ({
          tenantId: t.id,
          code: t.code,
          name: t.name,
          used: seatsByTenant.get(t.id) ?? 0,
          limit: subByTenant.get(t.id)?.seatsLimit ?? 0,
          plan: subByTenant.get(t.id)?.plan ?? 'trial',
        })),
      },
      users: { total: users },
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
