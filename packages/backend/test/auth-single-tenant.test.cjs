const test = require('node:test');
const assert = require('node:assert/strict');
const argon2 = require('argon2');
const { AuthService } = require('../dist/modules/auth/auth.service');
const { resetDeployModeCache } = require('../dist/common/tenant/tenant.types');

/**
 * 认证登录回归：多租户用户名全局唯一后，登录与找回密码均按用户名/邮箱全局定位，
 * 不再依赖登录页填写租户名称，也不再附加租户过滤条件。
 * （原「single 模式下同名账号只命中 _default」的旧断言随全局唯一规则下线。）
 */
function makeService(rows, seen = []) {
  const prisma = {
    user: {
      findFirst: async ({ where }) => {
        seen.push(where);
        return rows.find((row) => {
          if (where.deletedAt === null && row.deletedAt != null) return false;
          if (where.username !== undefined && row.username !== where.username) return false;
          if (where.OR && !where.OR.some((sub) => (sub.username && row.username === sub.username) || (sub.email && row.email === sub.email))) return false;
          return true;
        }) ?? null;
      },
    },
  };
  const twoFactor = { isEmailDeliveryReady: async () => false, sendEmailCode: async () => {} };
  return { service: new AuthService(prisma, null, null, twoFactor), seen };
}

test('用户名全局唯一：登录按用户名跨租户定位，不附加租户过滤', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const rows = [
    { id: 'u-tenant-a', username: 'zhangwenchao', email: 'a@test.local', tenantId: 'tenant-a', deletedAt: null, passwordHash: await argon2.hash('Pass@2026!'), roles: [] },
  ];
  const { service, seen } = makeService(rows);
  const hit = await service.findLoginUser('zhangwenchao', 'Pass@2026!');
  assert.equal(hit?.id, 'u-tenant-a');
  assert.deepEqual(seen[0], { username: 'zhangwenchao', deletedAt: null });
});

test('密码错误或已软删除账号不能登录', async () => {
  process.env.DEPLOY_MODE = 'multi';
  resetDeployModeCache();
  const rows = [
    { id: 'active', username: 'zhangwenchao', tenantId: 'tenant-a', deletedAt: null, passwordHash: await argon2.hash('Pass@2026!'), roles: [] },
    { id: 'deleted', username: 'deleted_user', tenantId: 'tenant-a', deletedAt: new Date(), passwordHash: await argon2.hash('Pass@2026!'), roles: [] },
  ];
  const { service } = makeService(rows);
  assert.equal(await service.findLoginUser('zhangwenchao', 'WrongPass!'), null);
  assert.equal(await service.findLoginUser('deleted_user', 'Pass@2026!'), null);
});

test('忘记密码按用户名/邮箱全局查找，不限定租户', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const { service, seen } = makeService([]);
  await service.requestPasswordReset('admin');
  assert.equal(seen.length, 1);
  assert.ok(Array.isArray(seen[0].OR));
  assert.equal(seen[0].deletedAt, null);
  assert.equal('tenantId' in seen[0], false);
  assert.equal('AND' in seen[0], false);
});
