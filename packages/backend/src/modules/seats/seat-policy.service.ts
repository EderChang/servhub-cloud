import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { LicenseService } from '../license/license.service';
import { currentTenantId, DEFAULT_TENANT_ID, isMultiTenant } from '../../common/tenant';
import { runAsPlatform } from '../../common/tenant/tenant-context';

/**
 * 席位策略：账号类操作唯一的准入判断。
 *
 * 两层上限同时生效，缺一不可：
 *   1. 实例层（激活码 / LicenseService）：这套部署总共能承载多少有效坐席；
 *   2. 租户层（TenantSubscription）：每个客户买了多少坐席。
 *
 * 计数口径统一为「有效账号」= status=active 且未删除。
 * 停用即释放席位，避免出现「停用账号仍占席位、客户无法换人」的争议。
 *
 * 所有会新增有效坐席的入口都必须走这里：普通建号、HRMS 开通员工账号、
 * 停用账号恢复。否则席位上限会被绕过。
 */
@Injectable()
export class SeatPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly licenseService: LicenseService,
  ) {}

  /** 新建账号前调用（新账号默认 active 时，调用方需先确认状态） */
  /** 本地开发/测试：显式 LICENSE_BYPASS=true 且非生产环境时不做授权席位校验 */
  private licenseEnforced(): boolean {
    return !(process.env.NODE_ENV !== 'production' && process.env.LICENSE_BYPASS === 'true');
  }

  async assertCanCreateAccount(): Promise<void> {
    const tenantId = currentTenantId();
    if (isMultiTenant() && tenantId && tenantId !== DEFAULT_TENANT_ID) {
      await this.assertTenantSeats(tenantId);
    }
    if (this.licenseEnforced()) await this.licenseService.assertAccountCapacity();
  }

  /**
   * 停用账号恢复为 active 前调用。
   * 租户席位统计需排除该账号自身（当前仍是 inactive，不计入）。
   */
  async assertCanActivateAccount(tenantId: string, userId: string): Promise<void> {
    if (isMultiTenant() && tenantId !== DEFAULT_TENANT_ID) {
      await this.assertTenantSeats(tenantId, userId);
    }
    if (this.licenseEnforced()) await this.licenseService.assertAccountCapacity();
  }

  /** 租户席位用量（有效账号），供界面与校验共用同一口径 */
  async tenantSeatUsage(tenantId: string): Promise<{ used: number; limit: number }> {
    // 席位是「跨租户」视角的统计（平台侧要能算任意租户），必须绕过请求上下文的租户过滤，
    // 改为显式按 tenantId 过滤，否则在 _default 请求里会把目标租户算成 0。
    return runAsPlatform(async () => {
      const [used, subscription] = await Promise.all([
        this.prisma.user.count({
          where: { tenantId, deletedAt: null, status: 'active' },
        }),
        this.prisma.tenantSubscription.findFirst({
          where: { tenantId },
          select: { seatsLimit: true },
        }),
      ]);
      return { used, limit: subscription?.seatsLimit ?? 0 };
    });
  }

  private async assertTenantSeats(tenantId: string, excludeUserId?: string): Promise<void> {
    const usage = await runAsPlatform(async () => {
      const subscription = await this.prisma.tenantSubscription.findFirst({
        where: { tenantId },
        select: { seatsLimit: true },
      });
      const used = await this.prisma.user.count({
        where: {
          tenantId,
          deletedAt: null,
          status: 'active',
          ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
        },
      });
      return { limit: subscription?.seatsLimit ?? 0, used };
    });
    const subscription = { seatsLimit: usage.limit };
    // 0 或不配置视为不限
    if (!subscription || subscription.seatsLimit <= 0) return;
    const used = usage.used;
    if (used >= subscription.seatsLimit) {
      throw new BadRequestException(
        `本租户席位已用完（${used}/${subscription.seatsLimit}），请在「平台管理 → 租户详情」调整席位上限，或先停用不再使用的账号`,
      );
    }
  }
}
