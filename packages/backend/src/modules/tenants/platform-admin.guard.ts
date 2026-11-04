import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { DEFAULT_TENANT_ID, isMultiTenant } from '../../common/tenant';

/**
 * 平台管理员守卫：仅 DEPLOY_MODE=multi 时存在「租户管理」这回事。
 *
 * 平台运营账号 = 归属 _default 租户且拥有 admin 角色的账号。
 * 业务租户自己的 admin（tenantId ≠ _default）不是平台管理员，
 * 访问 /tenants/* 会得到 403，无法窥探或操作其他租户。
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!isMultiTenant()) {
      // single 模式（私有化）没有租户管理功能，按路由不存在处理
      throw new ForbiddenException('当前部署为单租户模式，无租户管理功能');
    }

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) throw new ForbiddenException('未授权访问');

    if (user.tenantId !== DEFAULT_TENANT_ID || !user.roles?.includes('admin')) {
      throw new ForbiddenException('仅平台管理员可执行租户管理操作');
    }
    return true;
  }
}
