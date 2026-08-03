import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { LicenseConfigLockService } from './license-config-lock.service';

function readUpstreamMessage(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value)) {
    const messages = value.map(readUpstreamMessage).filter(Boolean) as string[];
    return messages.length ? messages.join('; ') : undefined;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['message', 'error', 'detail', 'details']) {
      const nested = readUpstreamMessage(record[key]);
      if (nested) return nested;
    }
  }
  return undefined;
}

export interface LicenseQuotaResult {
  success: boolean;
  seatLimit: number;
  usedSeats: number;
  remainingSeats: number;
  error?: string;
}

export interface LicenseActivationResult extends LicenseQuotaResult {
  token: string;
  type: string;
  expireAt: string;
  instanceId: number;
}

export interface LicenseAccountResult extends LicenseQuotaResult {
  accountId: string;
}

export interface LicenseAccountEntry {
  account_id: string;
  account_info?: string | null;
  created_at?: string;
}

export interface LicenseAccountListResult extends LicenseQuotaResult {
  accounts: LicenseAccountEntry[];
}

export interface LicenseVerifyResult {
  valid: boolean;
  token?: string;
  type?: string;
  expireAt?: string;
  seatLimit?: number;
  usedSeats?: number;
  remainingSeats?: number;
  status?: string;
  error?: string;
}

export interface LicenseHeartbeatResult extends LicenseQuotaResult {
  token: string;
  expireAt: string;
}

@Injectable()
export class LicenseSdkService {
  private lastKnownServerTime: number | null = null;

  constructor(private readonly licenseConfig: LicenseConfigLockService) {}

  getLastKnownServerTime(): number | null {
    return this.lastKnownServerTime;
  }

  activate(code: string, clientInfo?: string): Promise<LicenseActivationResult> {
    return this.request('POST', '/activate', {
      code,
      ...(clientInfo ? { clientInfo } : {}),
    });
  }

  registerAccount(token: string, accountId: string, accountInfo?: string): Promise<LicenseAccountResult> {
    return this.request('POST', '/accounts', {
      token,
      accountId,
      ...(accountInfo ? { accountInfo } : {}),
    });
  }

  unregisterAccount(token: string, accountId: string): Promise<LicenseAccountResult> {
    return this.request('DELETE', `/accounts/${encodeURIComponent(accountId)}`, { token });
  }

  listAccounts(token: string): Promise<LicenseAccountListResult> {
    return this.request('GET', '/accounts', null, { token });
  }

  verify(token: string): Promise<LicenseVerifyResult> {
    return this.request('POST', '/verify', { token });
  }

  heartbeat(token: string): Promise<LicenseHeartbeatResult> {
    return this.request('POST', '/heartbeat', { token });
  }

  /**
   * 探测授权服务器是否真正可达。收到任何 HTTP 响应（包括 4xx/5xx）都表示可达；
   * 只有 DNS、连接、路由或超时类错误才返回 false。
   */
  async probeAvailability(): Promise<{ reachable: boolean; error?: Error }> {
    try {
      await this.request('POST', '/verify', {
        token: 'servhub-emergency-connectivity-probe',
      });
      return { reachable: true };
    } catch (error) {
      if (Number.isFinite(Number((error as any)?.statusCode))) {
        return { reachable: true };
      }
      const code = (error as NodeJS.ErrnoException)?.code ?? '';
      if (
        ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(
          code,
        )
      ) {
        return {
          reachable: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
      throw error;
    }
  }

  private getHmacKey(clientKey: string): string {
    return crypto.createHash('sha256').update(clientKey, 'utf8').digest('hex');
  }

  private sign(
    method: string,
    signedPath: string,
    timestamp: string,
    nonce: string,
    rawBody: string,
    clientKey: string,
  ): string {
    const data = `${method}\n${signedPath}\n${timestamp}\n${nonce}\n${rawBody}`;
    return crypto.createHmac('sha256', this.getHmacKey(clientKey)).update(data, 'utf8').digest('hex');
  }

  private buildUrl(endpoint: string, query?: Record<string, string>): URL {
    const config = this.licenseConfig.resolve();
    const base = new URL(config.baseUrl);
    const currentPath = base.pathname.replace(/\/+$/, '');
    const apiBasePath = currentPath.endsWith('/api/client') ? currentPath : `${currentPath}/api/client`;
    base.pathname = `${apiBasePath}${endpoint}`.replace(/\/{2,}/g, '/');
    base.search = '';
    base.hash = '';
    for (const [key, value] of Object.entries(query ?? {})) {
      base.searchParams.set(key, value);
    }
    return base;
  }

  private signedPath(url: URL): string {
    // 仅兼容 cdkf.work 历史上的 /auth 反向代理前缀。
    // 其他授权服务的自定义路径必须原样参与签名，避免通用部署验签失败。
    const isCdkfHost = url.hostname === 'cdkf.work' || url.hostname.endsWith('.cdkf.work');
    return isCdkfHost ? url.pathname.replace(/^\/auth(?=\/)/, '') : url.pathname;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    endpoint: string,
    data: Record<string, unknown> | null = null,
    query?: Record<string, string>,
  ): Promise<T> {
    const config = this.licenseConfig.resolve();
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(16).toString('hex');
    // License Server 3.0 在 GET 请求验签时会把 Express 解析出的空请求体
    // 序列化为 `{}`。网络请求仍不发送 body，但签名串必须与服务端保持一致。
    const rawBody = data ? JSON.stringify(data) : method === 'GET' ? '{}' : '';
    const url = this.buildUrl(endpoint, query);
    const signature = this.sign(method, this.signedPath(url), timestamp, nonce, rawBody, config.clientKey);

    return new Promise<T>((resolve, reject) => {
      const transport = url.protocol === 'http:' ? require('http') : require('https');
      const req = transport.request(
        {
          hostname: url.hostname,
          port: url.port || (url.protocol === 'http:' ? 80 : 443),
          path: url.pathname + url.search,
          method,
          headers: {
            'Content-Type': 'application/json',
            'X-SDK-Key-Id': config.keyId,
            'X-SDK-Timestamp': timestamp,
            'X-SDK-Nonce': nonce,
            'X-SDK-Signature': signature,
            ...(data ? { 'Content-Length': Buffer.byteLength(rawBody) } : {}),
          },
          timeout: 15000,
        },
        (res: any) => {
          const dateHeader = res.headers?.date;
          if (dateHeader) {
            const serverTime = new Date(dateHeader as string).getTime();
            if (!Number.isNaN(serverTime)) this.lastKnownServerTime = serverTime;
          }

          let chunks = '';
          let responseTooLarge = false;
          res.on('data', (chunk: string | Buffer) => {
            if (responseTooLarge) return;
            chunks += chunk.toString();
            if (Buffer.byteLength(chunks) > 1024 * 1024) {
              responseTooLarge = true;
              req.destroy(new Error('授权服务响应异常：响应内容超过 1MB'));
            }
          });
          res.on('end', () => {
            if (responseTooLarge) return;
            const statusCode = res.statusCode || 502;
            const contentType = String(res.headers?.['content-type'] ?? '');
            const trimmedBody = chunks.trim();
            let result: unknown;
            try {
              result = JSON.parse(trimmedBody || '{}');
            } catch {
              const looksLikeHtml = /text\/html/i.test(contentType) || /^<!doctype html|^<html[\s>]/i.test(trimmedBody);
              const message = statusCode === 405
                ? `授权服务接口返回 405 Method Not Allowed（${method} ${url.pathname}）。当前地址返回了网站页面，请检查 LICENSE_BASE_URL 是否指向授权服务 API，而不是前端页面入口。`
                : `授权服务返回非 JSON 响应（HTTP ${statusCode}${looksLikeHtml ? '，当前地址可能落到了前端网页或 Nginx 默认站点' : ''}）${trimmedBody ? `：${trimmedBody.slice(0, 200)}` : ''}`;
              const error = new Error(message);
              (error as any).statusCode = statusCode;
              (error as any).body = trimmedBody.slice(0, 200);
              (error as any).contentType = contentType;
              (error as any).urlPath = url.pathname;
              reject(error);
              return;
            }
            if (statusCode >= 200 && statusCode < 300) {
              resolve(result as T);
              return;
            }
            const resultRecord = result && typeof result === 'object'
              ? result as Record<string, unknown>
              : undefined;
            const error = new Error(
              readUpstreamMessage(result) || `授权服务请求失败 (${statusCode})`,
            );
            const upstreamCode = resultRecord?.code
              ?? (resultRecord?.error && typeof resultRecord.error === 'object'
                ? (resultRecord.error as Record<string, unknown>).code
                : undefined);
            if (typeof upstreamCode === 'string') (error as any).upstreamCode = upstreamCode;
            (error as any).statusCode = statusCode;
            (error as any).body = result;
            reject(error);
          });
        },
      );

      req.on('error', reject);
      req.on('timeout', () => {
        const error = new Error('授权服务请求超时');
        (error as NodeJS.ErrnoException).code = 'ETIMEDOUT';
        req.destroy(error);
      });
      if (data) req.write(rawBody);
      req.end();
    });
  }
}
