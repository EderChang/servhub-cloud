import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { runWithTenant } from './tenant-context';
import {
  DEFAULT_TENANT_ID,
  getDeployMode,
  TENANT_HEADER,
} from './tenant.types';

const RESERVED_SUBDOMAINS = new Set(['www', 'app', 'api', 'admin', 'static', 'cdn']);

/**
 * 从子域名解析租户短码。仅当配置了 TENANT_ROOT_DOMAIN 时生效，
 * 例如 cdkf.work 下 acme.cdkf.work → acme。
 */
function tenantFromHost(host?: string): string | null {
  if (!host) return null;
  const root = (process.env.TENANT_ROOT_DOMAIN ?? '').trim().toLowerCase().replace(/^\./, '');
  if (!root) return null;
  const hostname = host.split(':')[0].toLowerCase();
  if (!hostname.endsWith(`.${root}`)) return null;
  const sub = hostname.slice(0, -(root.length + 1)).split('.')[0];
  if (!sub || RESERVED_SUBDOMAINS.has(sub)) return null;
  return sub;
}

@Injectable()
export class TenantMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    // single 模式：忽略一切客户端输入，固定内置租户。
    // 不注入查询过滤，保证现有私有化实例零回归。
    if (getDeployMode() === 'single') {
      runWithTenant(DEFAULT_TENANT_ID, () => next(), { source: 'single' });
      return;
    }

    const rawHeader = req.headers[TENANT_HEADER];
    const headerValue = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) ?? '';
    const fromSubdomain = tenantFromHost(req.headers.host);
    const tenantId = (headerValue.trim() || fromSubdomain || DEFAULT_TENANT_ID).trim();

    runWithTenant(tenantId, () => next(), {
      source: headerValue.trim() ? 'header' : fromSubdomain ? 'subdomain' : 'explicit',
    });
  }
}
