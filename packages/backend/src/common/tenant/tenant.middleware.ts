import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { runAsPlatform, runWithTenant } from './tenant-context';
import {
  DEFAULT_TENANT_ID,
  getDeployMode,
  isPlatformTenantRef,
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

/**
 * multi 模式租户解析中间件。
 *
 * 请求头 / 子域名给出的标识既可能是租户短码（登录页输入、子域名），
 * 也可能是租户 id（登录成功后前端保存的真实归属）。这里统一解析成 id；
 * 解析失败回落内置租户 —— 未登录访问、错误标识都不应让请求直接 500。
 *
 * 防伪造说明：这里解析出的租户只是「请求希望进入的空间」；
 * 认证通过后 JwtAuthGuard 会用数据库里的 user.tenantId 强制覆盖，
 * 客户端伪造请求头拿不到别的租户的数据。
 */
@Injectable()
export class TenantMiddleware implements NestMiddleware {
  constructor(private readonly prisma: PrismaService) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    // single 模式：忽略一切客户端输入，固定内置租户。
    // 不注入查询过滤，保证现有私有化实例零回归。
    if (getDeployMode() === 'single') {
      runWithTenant(DEFAULT_TENANT_ID, () => next(), { source: 'single' });
      return;
    }

    const rawHeader = req.headers[TENANT_HEADER];
    const headerValue = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) ?? '';
    const fromSubdomain = tenantFromHost(req.headers.host);
    // 认证链路额外在请求体里带一份租户标识：部分外层反向代理会丢弃自定义请求头，
    // 只靠 header 时会被误判为「未指定租户」，进而反复提示账号存在于多个租户。
    const body = req.body as { tenantCode?: unknown } | undefined;
    const bodyValue =
      req.originalUrl?.includes('/auth/') && typeof body?.tenantCode === 'string'
        ? body.tenantCode.trim()
        : '';
    const ref = (headerValue.trim() || fromSubdomain || bodyValue).trim();

    if (!ref) {
      runWithTenant(DEFAULT_TENANT_ID, () => next(), { source: 'explicit' });
      return;
    }

    // 有明确标识（即使解析失败）时不能标成 explicit，否则登录会被当成
    // 「未指定租户」而走跨租户消歧，用户填了标识也会一直收到同一句报错。
    const source: 'header' | 'subdomain' =
      headerValue.trim() || bodyValue ? 'header' : 'subdomain';

    // 平台主租户不在 Tenant 表里，用保留别名直接锁定，避免被当成无效短码。
    if (isPlatformTenantRef(ref)) {
      runWithTenant(DEFAULT_TENANT_ID, () => next(), { source });
      return;
    }

    // 常规路径（真实租户 ID / 精确短码）走索引查询，避免每次请求都扫全表；
    // 未命中时才放宽到忽略大小写与租户名称，兼容 PostgreSQL 与 SQLite。
    const tenant = await runAsPlatform(async () => {
      const exact = await this.prisma.tenant.findFirst({
        where: { OR: [{ id: ref }, { code: ref }] },
        select: { id: true, status: true },
      });
      if (exact) return exact;
      const rows = await this.prisma.tenant.findMany({
        select: { id: true, code: true, name: true, status: true },
      });
      const lowered = ref.toLocaleLowerCase('en-US');
      return (
        rows.find(
          (item) =>
            item.code.trim().toLocaleLowerCase('en-US') === lowered ||
            item.name.trim().toLocaleLowerCase('en-US') === lowered,
        ) ?? null
      );
    });

    if (!tenant) {
      // 标识无效：回落默认租户。租户用户会得到「用户名或密码错误」，
      // 而不是暴露「这个租户存在与否」的信息。
      runWithTenant(DEFAULT_TENANT_ID, () => next(), { source });
      return;
    }

    runWithTenant(tenant.id, () => next(), { source });
  }
}
