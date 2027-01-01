import type { Request } from 'express';

const MAX_IP_LENGTH = 100;

function normalizeIp(raw: unknown): string {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  value = value.replace(/^for=/i, '').replace(/^"/, '').replace(/"$/, '').trim();
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    if (end > 0) value = value.slice(1, end);
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) {
    value = value.slice(0, value.lastIndexOf(':'));
  }
  value = value.replace(/^::ffff:/i, '');
  if (value === '::1') return '127.0.0.1';
  return value;
}

/** 仅当直接对端是回环或内网代理（Nginx / Vite / 网关）时，才采信转发头 */
export function isTrustedProxyIp(ip: string): boolean {
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const match = ip.match(/^172\.(\d{1,3})\./);
  if (match) {
    const second = Number(match[1]);
    return second >= 16 && second <= 31;
  }
  // IPv6 唯一本地地址 fc00::/7 与链路本地 fe80::/10
  return /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe[89ab][0-9a-f]:/i.test(ip);
}

function firstHeaderValue(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? '');
  return typeof value === 'string' ? value : '';
}

/**
 * 解析真实客户端 IP：
 * 1. 直接连接来自受信代理时，取 X-Forwarded-For 最右一项（由最近一层可信代理追加，避免客户端伪造左侧值）；
 * 2. X-Forwarded-For 缺失时回落到 X-Real-IP（Nginx 覆盖写入）；
 * 3. 均缺失时回落到 TCP 对端地址，并统一 IPv4 映射与回环表示。
 */
export function getClientIp(request?: Request | null): string {
  if (!request) return '';
  const headers = request.headers ?? {};
  const direct = normalizeIp(request.socket?.remoteAddress || request.ip || '');
  let resolved = direct;
  if (isTrustedProxyIp(direct)) {
    // 取最右一项：由最近一层可信代理追加，客户端无法伪造其右侧内容
    const forwarded = firstHeaderValue(headers['x-forwarded-for']);
    const chain = forwarded.split(',').map(normalizeIp).filter(Boolean);
    if (chain.length > 0) {
      resolved = chain[chain.length - 1];
    } else {
      const realIp = normalizeIp(firstHeaderValue(headers['x-real-ip']));
      if (realIp) resolved = realIp;
    }
  }
  return resolved.slice(0, MAX_IP_LENGTH);
}
