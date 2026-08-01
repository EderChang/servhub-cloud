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

@Injectable()
export class LicenseGuard {
  constructor(
    private readonly reflector: Reflector,
    private readonly licenseService: LicenseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ path: string }>();
    const path = request.path || '';

    // 白名单路径直接放行
    if (LICENSE_FREE_PATHS.some((p) => path.startsWith(p))) {
      return true;
    }

    // 检查授权
    const active = await this.licenseService.isActive();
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
