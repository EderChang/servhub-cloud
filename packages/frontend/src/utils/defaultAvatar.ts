/**
 * 头像解析工具。
 *
 * 优先级：用户已上传的自定义头像 > 内置默认头像（按 userId 稳定随机分配）> null（中性人形占位）。
 * 默认图不再依赖性别：对 userId 做确定性哈希后取模，同一用户每次刷新看到同一张，
 * 不同用户在两张默认图间近似均匀分布；userId 未知时返回 null，由调用方显示中性占位。
 *
 * 默认图位于 public/avatars/，用 import.meta.env.BASE_URL 拼接，
 * 保证部署到子路径（如 /servhub/）时仍能加载。
 */
export interface AvatarUser {
  avatar?: string | null;
  /** 用户 ID（与 id 等价，兼容两种字段名）；仅用于默认图的稳定随机分配 */
  userId?: string | null;
  /** 部分调用方直接传入会话用户对象，字段名为 id */
  id?: string | null;
}

const BASE_URL = import.meta.env.BASE_URL || '/';

const MALE_AVATAR = `${BASE_URL}avatars/male.webp`;
const FEMALE_AVATAR = `${BASE_URL}avatars/female.webp`;

/** 简单字符串哈希（31 进制滚动散列），同一输入恒定返回同一无符号整数。 */
function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

/** 返回最终应显示的头像 URL；无自定义头像且无法确定用户 ID 时返回 null。 */
export function resolveAvatar(user: AvatarUser | null | undefined): string | null {
  if (user?.avatar) return user.avatar;
  const seed = user?.userId ?? user?.id ?? null;
  if (!seed) return null;
  return hashString(String(seed)) % 2 === 0 ? MALE_AVATAR : FEMALE_AVATAR;
}
