import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

/** 数据源密钥加密（AES-256-GCM），避免连接密码明文落库 */
const SECRET_KEY = scryptSync(
  process.env.BI_CENTER_SECRET || process.env.JWT_SECRET || 'servhub-bi-center-secret',
  'servhub-bi-salt',
  32,
);

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', SECRET_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(value?: string | null): string {
  if (!value) return '';
  if (!value.startsWith('enc:v1:')) return value;
  try {
    const parts = value.split(':');
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const data = Buffer.from(parts[4], 'base64');
    const decipher = createDecipheriv('aes-256-gcm', SECRET_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function hashSharePassword(password: string): string {
  const salt = randomBytes(8).toString('hex');
  const hash = createHash('sha256').update(`${salt}:${password}`).digest('hex');
  return `${salt}:${hash}`;
}

export function verifySharePassword(password: string | undefined, stored?: string | null): boolean {
  if (!stored) return true;
  if (!password) return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const attempt = createHash('sha256').update(`${salt}:${password}`).digest('hex');
  const a = Buffer.from(attempt);
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/** 唯一名称：已存在时追加 (2)、(3)… */
export function uniqueName(base: string, existing: string[]): string {
  const name = (base || '未命名').trim() || '未命名';
  if (!existing.includes(name)) return name;
  let index = 2;
  while (existing.includes(`${name} (${index})`)) index += 1;
  return `${name} (${index})`;
}

export function assertName(value: unknown, label = '名称'): string {
  const name = String(value ?? '').trim();
  if (!name) throw new BadRequestException(`请填写${label}`);
  if (name.length > 80) throw new BadRequestException(`${label}不能超过 80 个字符`);
  return name;
}

/** 去除敏感字段后的数据源配置（用于接口返回） */
export function sanitizeConnectorConfig(type: string, config: Record<string, any> | null | undefined) {
  const source = config && typeof config === 'object' ? config : {};
  if (type === 'http_api') {
    const headers = source.headers && typeof source.headers === 'object' ? source.headers : {};
    return {
      url: source.url ?? '',
      method: source.method ?? 'GET',
      headers,
      body: source.body ?? '',
      dataPath: source.dataPath ?? '',
    };
  }
  return {
    host: source.host ?? '',
    port: source.port ?? (type === 'postgresql' ? 5432 : 3306),
    database: source.database ?? '',
    username: source.username ?? '',
    hasPassword: Boolean(source.password),
  };
}
