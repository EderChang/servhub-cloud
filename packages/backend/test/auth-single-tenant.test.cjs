const test = require('node:test');
const assert = require('node:assert/strict');
const argon2 = require('argon2');
const { AuthService } = require('../dist/modules/auth/auth.service');
const { resetDeployModeCache } = require('../dist/common/tenant/tenant.types');

/** 极简 where 匹配器：覆盖本用例用到的等值 / null / AND / OR / not 条件 */
function matchWhere(row, where) {
  if (!where) return true;
  for (const [key, cond] of Object.entries(where)) {
    if (key === 'AND') {
      if (!cond.every((sub) => matchWhere(row, sub))) return false;
      continue;
    }
    if (key === 'OR') {
      if (!cond.some((sub) => matchWhere(row, sub))) return false;
      continue;
    }
    if (cond === null) {
      if (row[key] !== null && row[key] !== undefined) return false;
      continue;
    }
    if (typeof cond === 'object') {
      if ('not' in cond) {
        if (cond.not === null) {
          if (row[key] === null || row[key] === undefined) return false;
          continue;
        }
        if (row[key] === cond.not) return false;
        continue;
      }
      throw new Error('测试匹配器不支持的条件: ' + JSON.stringify(cond));
    }
    if (row[key] !== cond) return false;
  }
  return true;
}

function makeService(rows) {
  const prisma = {
    user: {
      findFirst: async ({ where }) => rows.find((row) => matchWhere(row, where)) ?? null,
      findMany: async ({ where }) => rows.filter((row) => matchWhere(row, where)),
    },
  };
  return new AuthService(prisma, null, null, null);
}

test('single 模式：残留其他租户同名 admin 时，登录只命中 _default 账号', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const rows = [
    // 故意把其他租户的同名账号排在前面，模拟 findFirst 先命中残留账号的场景
    { id: 'trae-admin', username: 'admin', tenantId: 'trae-tenant', deletedAt: null, passwordHash: await argon2.hash('trae-pass'), roles: [] },
    { id: 'default-admin', username: 'admin', tenantId: '_default', deletedAt: null, passwordHash: await argon2.hash('default-pass'), roles: [] },
  ];
  const service = makeService(rows);

  const hit = await service.findLoginUser('admin', 'default-pass', false);
  assert.equal(hit?.id, 'default-admin');

  // 其他租户账号的密码在 single 模式下不应能登录
  const miss = await service.findLoginUser('admin', 'trae-pass', false);
  assert.equal(miss, null);
});

test('single 模式：tenantId 为 null 的历史账号仍可登录', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const rows = [
    { id: 'trae-admin', username: 'admin', tenantId: 'trae-tenant', deletedAt: null, passwordHash: await argon2.hash('trae-pass'), roles: [] },
    { id: 'legacy-admin', username: 'admin', tenantId: null, deletedAt: null, passwordHash: await argon2.hash('legacy-pass'), roles: [] },
  ];
  const service = makeService(rows);
  const hit = await service.findLoginUser('admin', 'legacy-pass', false);
  assert.equal(hit?.id, 'legacy-admin');
});

test('single 模式：忘记密码按账号查用户时同样限定 _default', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const seen = [];
  const prisma = {
    user: {
      findFirst: async ({ where }) => {
        seen.push(where);
        return null;
      },
    },
  };
  const twoFactor = { isEmailDeliveryReady: async () => false, sendEmailCode: async () => {} };
  const service = new AuthService(prisma, null, null, twoFactor);
  await service.requestPasswordReset('admin');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].AND, [{ OR: [{ tenantId: '_default' }, { tenantId: null }] }]);
});
