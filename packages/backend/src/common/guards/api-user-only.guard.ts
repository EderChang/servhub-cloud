import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedUser } from '../decorators/current-user.decorator';

export const API_USER_ONLY_KEY = 'api_user_only';
export const SESSION_USER_ONLY_KEY = 'session_user_only';

/**
 * 标记「只允许 API 用户访问」的路由。
 *
 * 对外集成（机器人、CRM、外部文档站）统一走 API 用户：
 * 令牌来自「API 用户」页签，权限来自 ApiUserScope，调用可追溯。
 * 内部登录用户不能调这些接口，避免把对外开放面和后台管理面混在一起。
 */
export const ApiUserOnly = () => SetMetadata(API_USER_ONLY_KEY, true);

@Injectable()
export class ApiUserOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(API_USER_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException('未授权访问');
    }
    if (user.type !== 'api_user') {
      throw new ForbiddenException(
        '该接口仅供 API 用户调用，请在「API 用户」中创建令牌并使用 X-API-Token 访问',
      );
    }
    return true;
  }
}

/**
 * 反向隔离：内部管理接口不允许 API 用户调用。
 *
 * 两个面彻底分开——登录用户走后台接口（含写操作），API 用户只走 /open 接口。
 * 否则给了 KnowledgeBase:create 的令牌就能绕过对外开放面的只读约束。
 */
export const SessionUserOnly = () => SetMetadata(SESSION_USER_ONLY_KEY, true);

@Injectable()
export class SessionUserOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(SESSION_USER_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException('未授权访问');
    }
    if (user.type === 'api_user') {
      throw new ForbiddenException(
        '后台管理接口不对外部 API 用户开放，请改用 /api/knowledge/open/* 下的只读接口',
      );
    }
    return true;
  }
}
