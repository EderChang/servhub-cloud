/**
 * 头像解析工具。
 *
 * 优先级：用户已上传的自定义头像 > 按性别的内置默认头像 > null（中性人形占位）。
 * 性别只取服务端下发的明确值（'male' / 'female'），不从姓名推断；
 * 未知或缺失时返回 null，由调用方显示中性人形占位。
 *
 * 默认图位于 public/avatars/，用 import.meta.env.BASE_URL 拼接，
 * 保证部署到子路径（如 /servhub/）时仍能加载。
 */
export interface AvatarUser {
  avatar?: string | null;
  /** /auth/me 下发的性别：'male' | 'female' | 'unknown'；其余值一律按未知处理 */
  gender?: string | null;
}

const BASE_URL = import.meta.env.BASE_URL || '/';

const MALE_AVATAR = `${BASE_URL}avatars/male.webp`;
const FEMALE_AVATAR = `${BASE_URL}avatars/female.webp`;

/** 返回最终应显示的头像 URL；无自定义头像且性别未知时返回 null。 */
export function resolveAvatar(user: AvatarUser | null | undefined): string | null {
  if (user?.avatar) return user.avatar;
  if (user?.gender === 'male') return MALE_AVATAR;
  if (user?.gender === 'female') return FEMALE_AVATAR;
  return null;
}
