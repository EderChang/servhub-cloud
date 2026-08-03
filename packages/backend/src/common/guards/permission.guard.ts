import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  DYNAMIC_ENTITY_KEY,
  PERMISSIONS_KEY,
  RequiredPermission,
} from '../decorators/permissions.decorator';
import { AuthenticatedUser } from '../decorators/current-user.decorator';
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<RequiredPermission[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
      params?: Record<string, string>;
    }>();

    const user = request.user;

    // 没有权限要求的路由直接放行
    if (!requiredPermissions || requiredPermissions.length === 0) {
      // 但如果标记了动态实体权限，仍需检查
      const dynamicEntityAction = this.reflector.getAllAndOverride<string>(
        DYNAMIC_ENTITY_KEY,
        [context.getHandler(), context.getClass()],
      );
      if (!dynamicEntityAction) return true;
      if (!user) throw new ForbiddenException('未授权访问');

      const entityName = request.params?.entityName ?? request.params?.entityType;
      if (!entityName) return true;

      // 只有超级管理员角色拥有全局绕过权限；其他角色必须显式授权。
      if (user.roles.includes('admin')) {
        return true;
      }

      const hasPerm = user.permissions.some(
        (up) =>
          (up.entity === entityName || up.entity === '*') &&
          (up.action === dynamicEntityAction || up.action === '*'),
      );
      if (!hasPerm) {
        throw new ForbiddenException('权限不足，无法执行此操作');
      }
      return true;
    }

    if (!user) {
      throw new ForbiddenException('未授权访问');
    }

    // 只有超级管理员角色拥有所有权限；避免隐藏的 data_admin 角色绕过自定义授权。
    if (user.roles.includes('admin')) {
      return true;
    }

    // 检查用户是否拥有任一所需权限
    const hasPermission = requiredPermissions.some((req) =>
      user.permissions.some(
        (up) =>
          (up.entity === req.entity || up.entity === '*') &&
          (up.action === req.action || up.action === '*'),
      ),
    );

    if (!hasPermission) {
      throw new ForbiddenException('权限不足，无法执行此操作');
    }

    return true;
  }
}
