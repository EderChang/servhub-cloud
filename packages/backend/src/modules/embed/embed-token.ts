import { createHmac, timingSafeEqual } from 'crypto';

export interface EmbedProxyTokenPayload {
  version: 1;
  nonce: string;
  baseUrl: string;
  allowedOrigin: string;
  expiresAt: number;
}

function getTokenSecret() {
  const secret = process.env.EMBED_PROXY_SECRET || process.env.JWT_ACCESS_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('EMBED_PROXY_SECRET 必须设置为至少 32 个字符的随机字符串');
  }
  return secret;
}

function sign(value: string) {
  return createHmac('sha256', getTokenSecret()).update(value).digest('base64url');
}

export function createEmbedProxyToken(payload: EmbedProxyTokenPayload) {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encodedPayload}.${sign(encodedPayload)}`;
}

export function verifyEmbedProxyToken(token: string): EmbedProxyTokenPayload {
  const [encodedPayload, signature, extra] = token.split('.');
  if (!encodedPayload || !signature || extra) throw new Error('无效的嵌入会话');
  const expected = Buffer.from(sign(encodedPayload));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    throw new Error('嵌入会话签名无效');
  }
  const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as EmbedProxyTokenPayload;
  if (
    payload.version !== 1
    || !payload.nonce
    || !payload.baseUrl
    || !payload.allowedOrigin
    || !Number.isFinite(payload.expiresAt)
    || payload.expiresAt <= Date.now()
  ) {
    throw new Error('嵌入会话已过期或格式无效');
  }
  const baseUrl = new URL(payload.baseUrl);
  if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.origin !== payload.allowedOrigin) {
    throw new Error('嵌入会话目标无效');
  }
  return payload;
}
