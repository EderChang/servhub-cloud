import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const ENCRYPTED_PREFIX = 'enc:v2:';

function resolveKey(): Buffer {
  const secret =
    process.env.CONFIG_ENCRYPTION_SECRET ||
    process.env.MAIL_CONFIG_SECRET ||
    process.env.JWT_ACCESS_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error('缺少 CONFIG_ENCRYPTION_SECRET / MAIL_CONFIG_SECRET 配置，无法加解密敏感凭据');
  }
  return createHash('sha256').update(secret).digest();
}

/** 等保二级：敏感凭据（第三方 API Key 等）落库前 AES-256-GCM 加密 */
export function encryptSecret(plain: string): string {
  if (!plain) return '';
  if (plain.startsWith(ENCRYPTED_PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', resolveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/** 解密；兼容历史明文值（无前缀原样返回） */
export function decryptSecret(value?: string | null): string {
  if (!value) return '';
  if (!value.startsWith(ENCRYPTED_PREFIX)) return value;
  try {
    const [iv, tag, encrypted] = value.slice(ENCRYPTED_PREFIX.length).split(':');
    const decipher = createDecipheriv('aes-256-gcm', resolveKey(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new Error('敏感凭据解密失败，请管理员重新保存配置');
  }
}

export function isEncryptedSecret(value?: string | null): boolean {
  return Boolean(value && value.startsWith(ENCRYPTED_PREFIX));
}
