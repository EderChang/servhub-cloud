import { ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { LicenseService } from './license.service';

// 不需要授权即可访问的路径前缀
const LICENSE_FREE_PATHS = [
  '/api/license',
  '/api/health',
  '/api/settings/public-branding',
  '/api/settings/branding',
  '/api/settings/public',
  '/api/docs',
  '/api/docs-json',
  '/api/auth/login',
];

const LOCK_RECOVERY_PATHS = [
  '/api/license',
  '/api/health',
  '/api/settings/public-branding',
  '/api/settings/branding',
  '/api/settings/public',
];

@Injectable()
export class LicenseGuard {
  constructor(
    private readonly reflector: Reflector,
    private readonly licenseService: LicenseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ path: string }>();
    const path = request.path || '';

    // 本地开发便利：显式设置 LICENSE_BYPASS=true 时跳过授权校验（仅非生产环境生效）
    if (process.env.NODE_ENV !== 'production' && process.env.LICENSE_BYPASS === 'true') {
      return true;
    }

    // 篡改锁优先级最高：仅保留激活/解锁、健康检查和激活页品牌资源。
    // 即使登录接口原本属于授权白名单，锁定期间也不允许登录系统。
    if (
      this.licenseService.getConfigSecurityStatus().locked &&
      !LOCK_RECOVERY_PATHS.some((prefix) => path.startsWith(prefix))
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        message: '授权配置已锁定，请由厂商维护人员解锁',
        code: 'LICENSE_CONFIG_LOCKED',
      });
    }

    // 白名单路径直接放行
    if (LICENSE_FREE_PATHS.some((p) => path.startsWith(p))) {
      return true;
    }

    // 检查授权
    let active = false;
    try {
      active = await this.licenseService.isActive();
    } catch {
      if (this.licenseService.getConfigSecurityStatus().locked) {
        throw new ForbiddenException({
          statusCode: 403,
          message: '授权配置已锁定，请由厂商维护人员解锁',
          code: 'LICENSE_CONFIG_LOCKED',
        });
      }
      throw new ForbiddenException({
        statusCode: 403,
        message: '授权配置校验失败，请联系系统维护人员',
        code: 'LICENSE_CONFIG_INVALID',
      });
    }
    if (!active) {
      throw new ForbiddenException({
        statusCode: 403,
        message: '系统未激活或授权已过期，请联系管理员',
        code: 'LICENSE_REQUIRED',
      });
    }

    return true;
  }
}
