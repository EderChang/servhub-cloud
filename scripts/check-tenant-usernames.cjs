#!/usr/bin/env node
/**
 * 升级前置检查：检测跨租户重复用户名 / 邮箱。
 * 若存在重复，全局唯一约束将无法创建；请先按提示重命名后再执行 prisma db push。
 * 用法：在 packages/backend 目录执行 `DATABASE_URL="file:./dev.db" node ../../scripts/check-tenant-usernames.cjs`
 */
const path = require('path');
const { PrismaClient } = require(path.join(__dirname, '..', 'node_modules', '@prisma/client'));
const prisma = new PrismaClient();

(async () => {
  const users = await prisma.user.findMany({ select: { id: true, username: true, email: true, tenantId: true } });
  const group = (key) => {
    const map = new Map();
    for (const u of users) {
      const value = String(u[key] || '').toLowerCase();
      if (!map.has(value)) map.set(value, []);
      map.get(value).push(u);
    }
    return [...map.entries()].filter(([, list]) => list.length > 1);
  };
  const dupNames = group('username');
  const dupEmails = group('email');
  console.log(`共检查 ${users.length} 个账号，重复用户名 ${dupNames.length} 组，重复邮箱 ${dupEmails.length} 组`);
  for (const [name, list] of dupNames) {
    console.log(`[重复用户名] ${name}:`, list.map((u) => `${u.id}@${u.tenantId}`).join(', '));
  }
  for (const [email, list] of dupEmails) {
    console.log(`[重复邮箱] ${email}:`, list.map((u) => `${u.id}@${u.tenantId}`).join(', '));
  }
  await prisma.$disconnect();
  process.exit(dupNames.length || dupEmails.length ? 1 : 0);
})().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(2);
});
