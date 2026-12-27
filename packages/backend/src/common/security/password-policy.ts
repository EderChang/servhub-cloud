import * as argon2 from 'argon2';
import { randomInt } from 'crypto';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const DEFAULT_PASSWORD_EXPIRY_DAYS = 90;
export const PASSWORD_HISTORY_LIMIT = 5;

/** 生成满足复杂度要求的随机口令（系统初始化/重置用） */
export function generateCompliantPassword(length = 16): string {
  const groups = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '!@#$%^&*-_=+?',
  ];
  const all = groups.join('');
  const chars = groups.map((group) => group[randomInt(group.length)]);
  while (chars.length < Math.max(length, 12)) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const WEAK_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'admin123',
  'admin1234',
  'admin@123',
  'admin@1234',
  'admin@123456',
  'qwerty123',
  'abc12345',
  '88888888',
  '11111111',
  'a1234567',
  'p@ssw0rd',
]);

/** 口令定期更换天数（可通过 PASSWORD_EXPIRY_DAYS 调整，0 表示不启用） */
export function passwordExpiryDays(): number {
  const raw = Number(process.env.PASSWORD_EXPIRY_DAYS ?? DEFAULT_PASSWORD_EXPIRY_DAYS);
  if (!Number.isFinite(raw) || raw < 0) return DEFAULT_PASSWORD_EXPIRY_DAYS;
  return Math.floor(raw);
}

/**
 * 等保二级身份鉴别：口令复杂度校验（返回错误文案，通过返回 null）。
 * 规则：8-128 位；至少包含大写字母、小写字母、数字、特殊字符中的三类；不含空白；
 * 不得为常见弱口令，不得包含用户名或邮箱前缀（长度≥3 时）。
 */
export function validatePasswordPolicy(
  password: string,
  context?: { username?: string | null; email?: string | null },
): string | null {
  const value = String(password ?? '');
  if (value.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (value.length > PASSWORD_MAX_LENGTH) return `密码最多 ${PASSWORD_MAX_LENGTH} 位`;
  if (/\s/.test(value)) return '密码不能包含空格等空白字符';
  if (WEAK_PASSWORDS.has(value.toLowerCase())) return '密码过于简单，请更换更复杂的密码';

  const classes =
    Number(/[a-z]/.test(value)) +
    Number(/[A-Z]/.test(value)) +
    Number(/[0-9]/.test(value)) +
    Number(/[^a-zA-Z0-9]/.test(value));
  if (classes < 3) {
    return '密码需至少 8 位，且包含大写字母、小写字母、数字、特殊字符中的至少三类';
  }

  const lowered = value.toLowerCase();
  const username = String(context?.username ?? '').trim().toLowerCase();
  if (username.length >= 3 && lowered.includes(username)) {
    return '密码不能包含用户名';
  }
  const emailLocal = String(context?.email ?? '').split('@')[0]?.trim().toLowerCase() ?? '';
  if (emailLocal.length >= 3 && lowered.includes(emailLocal)) {
    return '密码不能包含邮箱账号名';
  }
  // 连续 4 位及以上相同字符（如 aaaa / 1111）
  if (/(.)\1{3,}/.test(value)) return '密码不能包含连续 4 位及以上相同字符';
  return null;
}

export function toPasswordHistory(history?: string | null): string[] {
  if (!history) return [];
  try {
    const parsed = JSON.parse(history);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string').slice(0, PASSWORD_HISTORY_LIMIT) : [];
  } catch {
    return [];
  }
}

/** 判断新口令是否与当前口令或最近历史口令重复 */
export async function isPasswordReused(
  newPassword: string,
  currentHash: string | null | undefined,
  historyJson: string | null | undefined,
): Promise<boolean> {
  const hashes = [currentHash, ...toPasswordHistory(historyJson)].filter(Boolean) as string[];
  for (const hash of hashes) {
    try {
      if (await argon2.verify(hash, newPassword)) return true;
    } catch {
      // 忽略损坏的历史哈希
    }
  }
  return false;
}

/** 生成新的历史哈希串（把旧口令哈希压入历史，最多保留 PASSWORD_HISTORY_LIMIT 条） */
export function nextPasswordHistory(
  currentHash: string | null | undefined,
  historyJson: string | null | undefined,
): string | null {
  const list = [currentHash, ...toPasswordHistory(historyJson)].filter(Boolean) as string[];
  const unique = Array.from(new Set(list)).slice(0, PASSWORD_HISTORY_LIMIT);
  return unique.length ? JSON.stringify(unique) : null;
}

/** 口令是否已超过有效期 */
export function isPasswordExpired(user: {
  passwordChangedAt?: Date | string | null;
  createdAt?: Date | string | null;
}): boolean {
  const days = passwordExpiryDays();
  if (days <= 0) return false;
  const changedAt = user.passwordChangedAt ?? user.createdAt;
  if (!changedAt) return false;
  const base = changedAt instanceof Date ? changedAt.getTime() : Date.parse(String(changedAt));
  if (!Number.isFinite(base)) return false;
  return Date.now() - base > days * 86_400_000;
}

/** 是否需要强制修改口令（首次登录/管理员重置后未改密，或口令已过期） */
export function passwordChangeRequired(user: {
  mustChangePassword?: boolean | null;
  passwordChangedAt?: Date | string | null;
  createdAt?: Date | string | null;
}): boolean {
  return Boolean(user.mustChangePassword) || isPasswordExpired(user);
}
