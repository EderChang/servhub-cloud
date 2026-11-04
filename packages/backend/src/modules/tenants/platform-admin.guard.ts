import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { DEFAULT_TENANT_ID } from '../../common/tenant';

/**
 * 平台管理员守卫：平台运营账号 = 归属 _default 租户且拥有 admin 角色的账号。
 *
 * 业务租户自己的 admin（tenantId ≠ _default）不是平台管理员，
 * 访问 /platform/*、/tenants/* 会得到 403，无法窥探或操作其他租户。
 *
 * 注意：这里不再按 single/multi 拒绝请求 —— 单租户实例同样需要
 * 「平台管理」入口来做模式切换。是否允许具体动作由各服务自行判断
 * （例如 single 模式不允许开通新租户）。
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) throw new ForbiddenException('未授权访问');

    if (user.tenantId !== DEFAULT_TENANT_ID || !user.roles?.includes('admin')) {
      throw new ForbiddenException('仅平台管理员可执行平台管理操作');
    }
    return true;
  }
}
