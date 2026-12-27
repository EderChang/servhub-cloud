/** 用户名全局唯一（跨租户）辅助：生成可用名称推荐，如 zhangwenchao → zhangwenchao1 */

export const USERNAME_MAX_LENGTH = 50;

export function sanitizeUsernameBase(raw: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '');
  return (cleaned || 'user').slice(0, Math.max(1, USERNAME_MAX_LENGTH - 4));
}

/**
 * 根据已有用户名集合生成推荐名：优先 base1、base2 …（最多 20 个）。
 * 当 base 以数字结尾时同样按 base1 递增，避免与现有名称冲突。
 */
export function buildUsernameSuggestions(
  rawBase: string,
  taken: Iterable<string>,
): { base: string; available: boolean; suggestion: string; suggestions: string[] } {
  const base = sanitizeUsernameBase(rawBase);
  const takenSet = new Set(Array.from(taken, (item) => String(item).toLowerCase()));
  const available = !takenSet.has(base.toLowerCase());
  const suggestions: string[] = [];
  for (let i = 1; i <= 30 && suggestions.length < 10; i += 1) {
    const candidate = `${base}${i}`.slice(0, USERNAME_MAX_LENGTH);
    if (!takenSet.has(candidate.toLowerCase())) suggestions.push(candidate);
  }
  return {
    base,
    available,
    suggestion: available ? base : suggestions[0] || `${base}${Date.now().toString(36).slice(-4)}`,
    suggestions,
  };
}

/** 与前端/后端 DTO 一致的合法用户名字符限制 */
export function isValidUsernameFormat(username: string): boolean {
  return /^[a-zA-Z0-9_.-]{2,50}$/.test(username);
}
