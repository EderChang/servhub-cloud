import { ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { SettingsService } from '../settings/settings.service';
import { createEmbedProxyToken } from './embed-token';

interface FramePolicyCacheEntry {
  proxyRequired: boolean;
  expiresAt: number;
}

@Injectable()
export class EmbedService {
  private readonly framePolicyCache = new Map<string, FramePolicyCacheEntry>();

  constructor(private readonly settingsService: SettingsService) {}

  async createSession(pageKey: string, user: AuthenticatedUser) {
    const navigation = await this.settingsService.getNavigationSettings();
    const page = navigation.iframePages?.find((item) => item.key === pageKey && item.enabled);
    if (!page) throw new NotFoundException('嵌入页面不存在或已停用');
    const isAdmin = user.roles?.includes('admin');
    const hasReadPermission = user.permissions?.some(
      (permission) =>
        (permission.entity === `Iframe:${pageKey}` || permission.entity === '*') &&
        (permission.action === 'read' || permission.action === '*'),
    );
    const allowedByMode = page.accessMode === 'admin' || page.adminOnly
      ? isAdmin
      : page.accessMode === 'roles'
        ? page.allowedRoles?.some((role) => user.roles?.includes(role))
        : true;
    if (!isAdmin && (!hasReadPermission || !allowedByMode)) {
      throw new ForbiddenException('无权访问该嵌入页面');
    }
    const target = new URL(page.url);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      throw new ForbiddenException('嵌入页面仅支持不含账号信息的 HTTP/HTTPS 地址');
    }
    // 包含 # 哈希路由（如 /#/login）的页面，客户端路由常与 iframe 直连冲突，强制走代理
    const hasHashRoute = page.url.includes('/#/');
    const proxyRequired = page.compatibilityMode || hasHashRoute || await this.requiresCompatibilityProxy(target);
    if (!proxyRequired) {
      return {
        url: target.toString(),
        proxied: false,
        reason: 'target-allows-framing',
      };
    }
    const nonce = randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + 30 * 60 * 1000;
    const token = createEmbedProxyToken({
      version: 1,
      nonce,
      baseUrl: target.toString(),
      allowedOrigin: target.origin,
      expiresAt,
    });
    const publicUrl = this.getProxyPublicUrl();
    this.cleanup();
    return {
      url: `${publicUrl}/embed/${encodeURIComponent(token)}`,
      proxied: true,
      reason: page.compatibilityMode ? 'forced' : 'frame-policy',
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  private cleanup() {
    const now = Date.now();
    for (const [url, entry] of this.framePolicyCache) {
      if (entry.expiresAt < now) this.framePolicyCache.delete(url);
    }
  }

  private getProxyPublicUrl() {
    const configured = process.env.EMBED_PROXY_PUBLIC_URL?.trim();
    // 未配置时返回空字符串，前端通过相对路径 /embed/ 访问，
    // 由 nginx 反代到 embed-proxy 容器，无需独立域名。
    if (!configured) return '';
    let url: URL;
    try {
      url = new URL(configured);
    } catch {
      throw new ServiceUnavailableException('EMBED_PROXY_PUBLIC_URL 配置无效');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new ServiceUnavailableException('EMBED_PROXY_PUBLIC_URL 必须使用 HTTP 或 HTTPS');
    }
    return url.toString().replace(/\/$/, '');
  }

  private async requiresCompatibilityProxy(target: URL): Promise<boolean> {
    const cacheKey = target.toString();
    const cached = this.framePolicyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.proxyRequired;

    let proxyRequired = true; // 无法检测时默认走代理更安全
    try {
      // 先尝试 HEAD 请求；若站点拒绝 HEAD（返回 405/403），再用 GET 检测
      let response: Response | null = null;
      try {
        response = await fetch(target, {
          method: 'HEAD',
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
          headers: { 'User-Agent': 'Mozilla/5.0 ServHub-Embed-Policy/1.0' },
        });
        if (!response.ok && response.status !== 301 && response.status !== 302) {
          response = null;
        }
      } catch {
        response = null;
      }
      if (!response) {
        response = await fetch(target, {
          method: 'GET',
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
          headers: { 'User-Agent': 'Mozilla/5.0 ServHub-Embed-Policy/1.0' },
        });
      }
      const xFrameOptions = response.headers.get('x-frame-options')?.toLowerCase() || '';
      const csp = response.headers.get('content-security-policy')?.toLowerCase() || '';
      const frameAncestors = csp
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('frame-ancestors'));
      proxyRequired = /deny|sameorigin/.test(xFrameOptions)
        || Boolean(frameAncestors && !/(^|\s)\*(\s|$)/.test(frameAncestors));
      await response.body?.cancel().catch(() => undefined);
    } catch {
      // 网络/目标站异常时默认走代理（直连一定会白屏）
      proxyRequired = true;
    }

    this.framePolicyCache.set(cacheKey, {
      proxyRequired,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return proxyRequired;
  }
}
