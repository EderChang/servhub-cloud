import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId, DEFAULT_TENANT_ID, isMultiTenant } from '../tenant';

/**
 * 租户级订阅校验，只在 DEPLOY_MODE=multi 生效。
 *
 * 与实例级 LicenseGuard 的分工：
 *   - LicenseGuard（single + multi 都跑）：校验这套实例本身的激活码 / 心跳 / 防篡改；
 *   - TenantSubscriptionGuard（仅 multi）：校验当前这个租户的套餐、席位、到期与状态。
 *
 * single 模式直接放行，私有化客户的授权体验完全不变。
 */
@Injectable()
export class TenantSubscriptionGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(_context: ExecutionContext): Promise<boolean> {
    if (!isMultiTenant()) return true;

    const tenantId = currentTenantId();
    // _default 是平台运营租户，用于开通/管理接口，不受订阅限制。
    if (tenantId === DEFAULT_TENANT_ID) return true;

    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { tenantId },
    });

    if (!subscription) {
      throw new ForbiddenException({
        code: 'TENANT_NOT_FOUND',
        message: '租户不存在或未完成开通',
      });
    }
    if (subscription.status !== 'active') {
      throw new ForbiddenException({
        code: 'TENANT_SUSPENDED',
        message: '该租户已暂停服务，请联系平台管理员',
      });
    }
    if (subscription.expiresAt && subscription.expiresAt <= new Date()) {
      throw new ForbiddenException({
        code: 'TENANT_EXPIRED',
        message: '该租户订阅已到期，请续费后继续使用',
      });
    }
    return true;
  }
}
