const test = require('node:test');
const assert = require('node:assert/strict');
const { HttpException } = require('@nestjs/common');
const { AuthService } = require('../dist/modules/auth/auth.service');
const {
  readDomainLdapConfig,
  normalizeDomainLogin,
  escapeLdapFilterValue,
  buildLdapUserFilter,
  classifyLdapError,
} = require('../dist/modules/auth/domain-login.config');
const { resetDeployModeCache } = require('../dist/common/tenant/tenant.types');

function enabledCfg(overrides = {}) {
  return {
    enabled: true,
    host: 'ldap.test',
    port: 389,
    security: 'none',
    baseDn: 'dc=corp,dc=example,dc=com',
    bindDn: 'cn=svc,dc=corp,dc=example,dc=com',
    bindPassword: 'x',
    userFilter: '(sAMAccountName={{username}})',
    attrUsername: 'sAMAccountName',
    attrDisplayName: 'displayName',
    attrEmail: 'mail',
    defaultDomain: 'CORP',
    autoProvision: false,
    allowLocal: true,
    tlsInsecure: false,
    timeoutMs: 3000,
    ...overrides,
  };
}

const activeUser = {
  id: 'u-1',
  username: 'zhangsan',
  email: 'zhangsan@corp.example.com',
  status: 'active',
  tenantId: null,
  twoFactorEnabled: false,
  twoFactorConfirmedAt: null,
  twoFactorSecret: null,
  twoFactorMethod: null,
  roles: [{ role: { name: 'agent', permissions: [] } }],
};

function makeService({ cfg, verify, prismaUser, twoFactorReq = { stage: 'login', methods: ['totp'] } }) {
  const calls = { upsert: 0, update: 0, deleteMany: 0, findMany: 0, challenge: null, create: null, userRole: null };
  const prisma = {
    loginThrottle: {
      findMany: async () => { calls.findMany++; return []; },
      findUnique: async () => null,
      upsert: async () => { calls.upsert++; },
      update: async () => { calls.update++; },
      deleteMany: async () => { calls.deleteMany++; },
    },
    user: {
      findFirst: async (args) => (typeof prismaUser === 'function' ? prismaUser(args) : (prismaUser ?? null)),
      create: async (args) => { calls.create = args; return { id: 'u-new' }; },
    },
    role: { findFirst: async () => ({ id: 'role-agent' }) },
    userRole: { create: async (args) => { calls.userRole = args; } },
  };
  const settings = {
    getSessionSecuritySettings: async () => ({ accessTokenMinutes: 15, sessionValidityDays: 7, maxDevicesPerUser: 0 }),
  };
  const twoFactor = {
    requirementFor: async () => twoFactorReq,
    createChallenge: async (arg) => {
      calls.challenge = arg;
      return { id: 'ch-1', expiresAt: new Date('2027-01-01T00:00:00Z') };
    },
  };
  const domainLdap = cfg ? { getConfig: () => cfg, verify } : undefined;
  return { service: new AuthService(prisma, null, settings, twoFactor, domainLdap), calls };
}

test('域登录配置：默认值与显式配置', () => {
  const empty = readDomainLdapConfig({});
  assert.equal(empty.enabled, false);
  assert.equal(empty.port, 389);
  assert.equal(empty.security, 'none');
  assert.equal(empty.userFilter, '(sAMAccountName={{username}})');
  assert.equal(empty.allowLocal, true);
  assert.equal(empty.timeoutMs, 8000);

  const full = readDomainLdapConfig({
    DOMAIN_LOGIN_ENABLED: 'true',
    DOMAIN_LDAP_HOST: 'dc01.corp',
    DOMAIN_LDAP_SECURITY: 'ldaps',
    DOMAIN_LDAP_BASE_DN: 'dc=corp',
    DOMAIN_LDAP_USER_FILTER: '(&(objectClass=user)(userPrincipalName={{username}}@{{domain}}))',
    DOMAIN_LOGIN_AUTO_PROVISION: 'true',
    DOMAIN_LOGIN_ALLOW_LOCAL: 'false',
    DOMAIN_LDAP_TLS_INSECURE: 'true',
    DOMAIN_LDAP_TIMEOUT_MS: '5000',
  });
  assert.equal(full.enabled, true);
  assert.equal(full.port, 636);
  assert.equal(full.allowLocal, false);
  assert.equal(full.autoProvision, true);
  assert.equal(full.tlsInsecure, true);
  assert.equal(full.timeoutMs, 5000);
});

test('域账号归一化：CORP\\\\user、user@domain、显式域名', () => {
  assert.deepEqual(normalizeDomainLogin('CORP\\zhangsan', undefined, 'DEF'), { username: 'zhangsan', domain: 'CORP' });
  assert.deepEqual(normalizeDomainLogin('zhangsan@corp.com', '', 'CORP'), { username: 'zhangsan', domain: 'CORP' });
  assert.deepEqual(normalizeDomainLogin('  zhangsan ', 'ACME', 'CORP'), { username: 'zhangsan', domain: 'ACME' });
});

test('LDAP 过滤器转义（RFC 4515）与模板渲染', () => {
  assert.equal(escapeLdapFilterValue('a*(b)\\'), 'a\\2a\\28b\\29\\5c');
  assert.equal(
    buildLdapUserFilter('(&(objectClass=user)(userPrincipalName={{username}}@{{domain}}))', 'zhang*', 'CORP'),
    '(&(objectClass=user)(userPrincipalName=zhang\\2a@CORP))',
  );
});

test('LDAP 错误码映射', () => {
  const err = (code, name = 'ResultCodeError') => Object.assign(new Error('x'), { code, name });
  assert.equal(classifyLdapError(err(49, 'InvalidCredentialsError')).code, 'INVALID_CREDENTIALS');
  assert.equal(classifyLdapError(err(49)).status, 401);
  assert.equal(classifyLdapError(err(32)).code, 'LDAP_BASE_NOT_FOUND');
  assert.equal(classifyLdapError(err(4, 'SizeLimitExceededError')).code, 'ACCOUNT_AMBIGUOUS');
  assert.equal(classifyLdapError(err('ECONNREFUSED', 'Error')).code, 'LDAP_UNAVAILABLE');
  assert.equal(classifyLdapError(err('CERT_HAS_EXPIRED', 'Error')).code, 'LDAP_TLS_ERROR');
  assert.equal(classifyLdapError(err('ETIMEDOUT', 'Error')).code, 'LDAP_TIMEOUT');
  assert.equal(classifyLdapError(err('UNKNOWN')), null);
});

test('未启用域登录返回 DOMAIN_LOGIN_DISABLED', async () => {
  const { service } = makeService({
    cfg: enabledCfg({ enabled: false }),
    verify: async () => { throw new Error('不应调用域控'); },
  });
  await assert.rejects(
    () => service.domainLogin({ username: 'zhangsan', password: 'x' }),
    (e) => e instanceof HttpException && e.getStatus() === 403 && e.getResponse().code === 'DOMAIN_LOGIN_DISABLED',
  );
});

test('域登录成功：复用两步验证策略并返回挑战', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const { service, calls } = makeService({
    cfg: enabledCfg(),
    verify: async () => ({ username: 'zhangsan', domain: 'CORP', displayName: '张三', email: 'zhangsan@corp.example.com' }),
    prismaUser: () => activeUser,
  });
  const res = await service.domainLogin({ username: 'zhangsan', password: 'Zhang@12345', deviceId: 'd1' });
  assert.equal(res.twoFactorRequired, true);
  assert.equal(res.challengeId, 'ch-1');
  assert.equal(res.account, 'zhangsan');
  assert.equal(calls.challenge.purpose, 'login');
  assert.equal(calls.challenge.userId, 'u-1');
});

test('域账号未开通且未开启自动建号返回 ACCOUNT_NOT_PROVISIONED', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const { service } = makeService({
    cfg: enabledCfg(),
    verify: async () => ({ username: 'newbie', domain: 'CORP', displayName: '新同事', email: '' }),
    prismaUser: () => null,
  });
  await assert.rejects(
    () => service.domainLogin({ username: 'newbie', password: 'x' }),
    (e) => e.getStatus() === 403 && e.getResponse().code === 'ACCOUNT_NOT_PROVISIONED',
  );
});

test('开启自动建号：创建域账号并赋予成员角色', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  let lookup = 0;
  const { service, calls } = makeService({
    cfg: enabledCfg({ autoProvision: true }),
    verify: async () => ({ username: 'newbie', domain: 'CORP', displayName: '新同事', email: 'newbie@corp.example.com' }),
    prismaUser: (args) => {
      if (args && args.where && args.where.OR) {
        lookup += 1;
        return lookup === 1 ? null : { ...activeUser, id: 'u-new', username: 'newbie' };
      }
      return null; // 邮箱占用检查未命中
    },
  });
  const res = await service.domainLogin({ username: 'newbie', password: 'x' });
  assert.equal(res.twoFactorRequired, true);
  assert.ok(calls.create);
  assert.equal(calls.create.data.username, 'newbie');
  assert.equal(calls.create.data.email, 'newbie@corp.example.com');
  assert.equal(calls.create.data.firstName, '新同事');
  assert.equal(calls.create.data.mustChangePassword, false);
  assert.ok(calls.create.data.passwordHash && calls.create.data.passwordHash !== 'x');
  assert.deepEqual(calls.userRole.data, { userId: 'u-new', roleId: 'role-agent' });
});

test('域密码错误：返回 INVALID_CREDENTIALS 并计入登录失败限速', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const { service, calls } = makeService({
    cfg: enabledCfg(),
    verify: async () => { throw new HttpException({ code: 'INVALID_CREDENTIALS', message: '域账号或密码错误' }, 401); },
    prismaUser: () => activeUser,
  });
  await assert.rejects(
    () => service.domainLogin({ username: 'zhangsan', password: 'wrong' }),
    (e) => e.getStatus() === 401 && e.getResponse().code === 'INVALID_CREDENTIALS',
  );
  assert.ok(calls.upsert + calls.update > 0);
});

test('域控不可用：转发 503 且不计入密码失败限速', async () => {
  process.env.DEPLOY_MODE = 'single';
  resetDeployModeCache();
  const { service, calls } = makeService({
    cfg: enabledCfg(),
    verify: async () => { throw new HttpException({ code: 'LDAP_UNAVAILABLE', message: '无法连接域控制器' }, 503); },
    prismaUser: () => activeUser,
  });
  await assert.rejects(
    () => service.domainLogin({ username: 'zhangsan', password: 'x' }),
    (e) => e.getStatus() === 503,
  );
  assert.equal(calls.upsert, 0);
  assert.equal(calls.update, 0);
});

test('DOMAIN_LOGIN_ALLOW_LOCAL=false 时本地账号登录被拒绝', async () => {
  const { service } = makeService({
    cfg: enabledCfg({ allowLocal: false }),
    verify: async () => { throw new Error('不应调用域控'); },
  });
  await assert.rejects(
    () => service.login({ username: 'admin', password: 'x' }),
    (e) => e.getStatus() === 403 && e.getResponse().code === 'LOCAL_LOGIN_DISABLED',
  );
});

/* ─────────────── 系统设置中的域登录配置（安装后可视化设置） ─────────────── */

const {
  DOMAIN_LOGIN_SETTING_KEY,
  normalizeDomainLdapConfig,
  serializeDomainLoginConfig,
  deserializeDomainLoginConfig,
} = require('../dist/modules/auth/domain-login.config');
const { DomainLdapService, probeDomainLdap } = require('../dist/modules/auth/domain-ldap.service');
const { SettingsService } = require('../dist/modules/settings/settings.service');

function makeSettingPrisma(initialRows = []) {
  let rows = initialRows.slice();
  return {
    setting: {
      findFirst: async ({ where }) => rows.find((r) => r.key === where.key) ?? null,
      upsert: async ({ where, create, update }) => {
        const { key, tenantId } = where.tenantId_key;
        const idx = rows.findIndex((r) => r.key === key && r.tenantId === tenantId);
        if (idx >= 0) rows[idx] = { ...rows[idx], ...update };
        else rows.push({ tenantId, ...create });
        return idx >= 0 ? rows[idx] : rows[rows.length - 1];
      },
      deleteMany: async ({ where }) => {
        const before = rows.length;
        rows = rows.filter((r) => r.key !== where.key);
        return { count: before - rows.length };
      },
    },
    rows: () => rows,
  };
}

test('域登录配置归一化：默认端口、过滤器与布尔项', () => {
  const base = enabledCfg();
  const ldaps = normalizeDomainLdapConfig({ enabled: true, host: ' dc01 ', security: 'ldaps', baseDn: ' dc=corp ' }, base);
  assert.equal(ldaps.host, 'dc01');
  assert.equal(ldaps.baseDn, 'dc=corp');
  assert.equal(ldaps.port, 636);
  assert.equal(ldaps.userFilter, '(sAMAccountName={{username}})');
  assert.equal(ldaps.allowLocal, true);
  assert.equal(ldaps.autoProvision, false);
  const starttls = normalizeDomainLdapConfig({ enabled: false, security: 'starttls', port: 0 }, base);
  assert.equal(starttls.port, 389);
  assert.equal(starttls.enabled, false);
});

test('检索密码落库前加密，读取时解密', () => {
  process.env.CONFIG_ENCRYPTION_SECRET = 'test-secret-for-domain-login-0123456789';
  const cfg = enabledCfg({ bindPassword: 'Svc#Pass$1' });
  const stored = serializeDomainLoginConfig(cfg);
  assert.ok(String(stored.bindPassword).startsWith('enc:v2:'));
  assert.ok(!String(stored.bindPassword).includes('Svc#Pass$1'));
  const restored = deserializeDomainLoginConfig(JSON.stringify(stored), enabledCfg());
  assert.equal(restored.bindPassword, 'Svc#Pass$1');
  assert.equal(restored.host, 'ldap.test');
  assert.equal(deserializeDomainLoginConfig('not-json', enabledCfg()), null);
});

test('后台设置接口：默认回显环境变量配置且不回显密码', async () => {
  process.env.CONFIG_ENCRYPTION_SECRET = 'test-secret-for-domain-login-0123456789';
  process.env.DOMAIN_LOGIN_ENABLED = 'true';
  process.env.DOMAIN_LDAP_HOST = 'env-dc.corp';
  process.env.DOMAIN_LDAP_BASE_DN = 'dc=corp';
  process.env.DOMAIN_LDAP_BIND_DN = 'cn=svc,dc=corp';
  process.env.DOMAIN_LDAP_BIND_PASSWORD = 'EnvPass#1';
  try {
    const svc = new SettingsService(makeSettingPrisma(), {});
    const view = await svc.getDomainLoginSettings();
    assert.equal(view.source, 'environment');
    assert.equal(view.enabled, true);
    assert.equal(view.host, 'env-dc.corp');
    assert.equal(view.bindPasswordConfigured, true);
    assert.equal('bindPassword' in view, false);
  } finally {
    delete process.env.DOMAIN_LOGIN_ENABLED;
    delete process.env.DOMAIN_LDAP_HOST;
    delete process.env.DOMAIN_LDAP_BASE_DN;
    delete process.env.DOMAIN_LDAP_BIND_DN;
    delete process.env.DOMAIN_LDAP_BIND_PASSWORD;
  }
});

test('后台设置接口：保存后立即生效、密码加密落库、留空沿用旧密码', async () => {
  process.env.CONFIG_ENCRYPTION_SECRET = 'test-secret-for-domain-login-0123456789';
  const prisma = makeSettingPrisma();
  const svc = new SettingsService(prisma, {});
  const saved = await svc.updateDomainLoginSettings({
    enabled: true,
    host: 'dc02.corp.example.com',
    security: 'ldaps',
    port: 636,
    baseDn: 'dc=corp,dc=example,dc=com',
    bindDn: 'cn=svc,dc=corp,dc=example,dc=com',
    bindPassword: 'NewPass#1',
    userFilter: '',
    domain: 'CORP',
    autoProvision: true,
    allowLocal: false,
    tlsInsecure: true,
    timeoutMs: 5000,
  });
  assert.equal(saved.source, 'database');
  assert.equal(saved.enabled, true);
  assert.equal(saved.host, 'dc02.corp.example.com');
  assert.equal(saved.bindPasswordConfigured, true);
  assert.equal('bindPassword' in saved, false);

  // 落库内容：密码为密文，不出现明文
  const row = prisma.rows().find((r) => r.key === DOMAIN_LOGIN_SETTING_KEY);
  assert.ok(row && row.value.includes('enc:v2:'));
  assert.ok(!row.value.includes('NewPass#1'));

  // 生效配置由域控服务解析：优先数据库配置
  const ldap = new DomainLdapService(prisma);
  const effective = await ldap.resolveConfig();
  assert.equal(effective.enabled, true);
  assert.equal(effective.host, 'dc02.corp.example.com');
  assert.equal(effective.bindPassword, 'NewPass#1');
  assert.equal(effective.port, 636);
  assert.equal(effective.security, 'ldaps');
  assert.equal(effective.autoProvision, true);
  assert.equal(effective.allowLocal, false);
  assert.equal(effective.userFilter, '(sAMAccountName={{username}})');

  // 再次保存：密码留空 → 沿用已保存密码，host 更新
  const updated = await svc.updateDomainLoginSettings({
    enabled: true,
    host: 'dc03.corp.example.com',
    security: 'ldaps',
    baseDn: 'dc=corp,dc=example,dc=com',
    bindDn: 'cn=svc,dc=corp,dc=example,dc=com',
    bindPassword: '',
    autoProvision: true,
    allowLocal: false,
    tlsInsecure: true,
    timeoutMs: 5000,
  });
  assert.equal(updated.host, 'dc03.corp.example.com');
  const effective2 = await ldap.resolveConfig();
  assert.equal(effective2.host, 'dc03.corp.example.com');
  assert.equal(effective2.bindPassword, 'NewPass#1');
});

test('后台设置接口：启用时校验必填项', async () => {
  const svc = new SettingsService(makeSettingPrisma(), {});
  await assert.rejects(
    () => svc.updateDomainLoginSettings({ enabled: true, host: '', baseDn: 'dc=corp' }),
    (e) => e.getStatus() === 400 && /域控制器地址/.test(e.message),
  );
  await assert.rejects(
    () => svc.updateDomainLoginSettings({ enabled: true, host: 'dc01.corp', baseDn: '' }),
    (e) => e.getStatus() === 400 && /Base DN/.test(e.message),
  );
  await assert.rejects(
    () => svc.updateDomainLoginSettings({ enabled: true, host: 'dc01.corp', baseDn: 'dc=corp', bindDn: 'cn=svc' }),
    (e) => e.getStatus() === 400 && /检索密码/.test(e.message),
  );
  // 未启用时允许只保存草稿字段（不校验 host）
  const draft = await svc.updateDomainLoginSettings({ enabled: false, host: '', baseDn: '' });
  assert.equal(draft.enabled, false);
  assert.equal(draft.source, 'database');
});

test('后台设置接口：恢复为环境变量配置 + 损坏数据回退', async () => {
  process.env.CONFIG_ENCRYPTION_SECRET = 'test-secret-for-domain-login-0123456789';
  const prisma = makeSettingPrisma([{ tenantId: 't', key: DOMAIN_LOGIN_SETTING_KEY, value: '{"enabled":true,"host":"db-dc.corp","baseDn":"dc=corp","security":"none"}', type: 'json' }]);
  const ldap = new DomainLdapService(prisma);
  assert.equal((await ldap.resolveConfig()).host, 'db-dc.corp');

  // 损坏的 JSON → 回退环境变量，不抛异常
  const broken = makeSettingPrisma([{ tenantId: 't', key: DOMAIN_LOGIN_SETTING_KEY, value: '{bad', type: 'json' }]);
  const env = process.env.DOMAIN_LDAP_HOST;
  process.env.DOMAIN_LDAP_HOST = 'fallback-env.corp';
  try {
    assert.equal((await new DomainLdapService(broken).resolveConfig()).host, 'fallback-env.corp');
  } finally {
    if (env === undefined) delete process.env.DOMAIN_LDAP_HOST; else process.env.DOMAIN_LDAP_HOST = env;
  }
  // 无 prisma 实例（旧调用方式）→ 仅环境变量（测试进程未设置 DOMAIN_LDAP_HOST，故为空）
  assert.equal((await new DomainLdapService().resolveConfig()).host, '');

  // 重置：删除数据库配置后回退环境变量
  const svc = new SettingsService(prisma, {});
  const reset = await svc.resetDomainLoginSettings();
  assert.equal(reset.source, 'environment');
  assert.equal(prisma.rows().filter((r) => r.key === DOMAIN_LOGIN_SETTING_KEY).length, 0);
});

test('域控制器连接探测：未配置时给出明确提示', async () => {
  const res = await probeDomainLdap(enabledCfg({ host: '' }));
  assert.equal(res.ok, false);
  assert.equal(res.code, 'LDAP_NOT_CONFIGURED');
});

/* ─────────────── 内置 OpenLDAP 目录服务（provider=builtin） ─────────────── */

const { resolveEffectiveConfig, isBuiltinDirConfigured, readDomainBuiltinConfig } = require('../dist/modules/auth/domain-login.config');
const { sshaHash, escapeDnValue } = require('../dist/modules/auth/domain-builtin.directory');

test('内置目录环境配置：读取 DOMAIN_BUILTIN_* 与默认值', () => {
  assert.equal(isBuiltinDirConfigured({}), false);
  assert.deepEqual(
    { host: readDomainBuiltinConfig({}).host, port: readDomainBuiltinConfig({}).port, baseDn: readDomainBuiltinConfig({}).baseDn, bindDn: readDomainBuiltinConfig({}).bindDn, usersOu: readDomainBuiltinConfig({}).usersOu },
    { host: 'ldap', port: 389, baseDn: 'dc=servhub,dc=local', bindDn: 'cn=servhub,dc=servhub,dc=local', usersOu: 'ou=users' },
  );
  const env = {
    DOMAIN_BUILTIN_HOST: 'ldap',
    DOMAIN_BUILTIN_PORT: '1389',
    DOMAIN_BUILTIN_BASE_DN: 'dc=acme,dc=local',
    DOMAIN_BUILTIN_BIND_DN: 'cn=svc,dc=acme,dc=local',
    DOMAIN_BUILTIN_BIND_PASSWORD: 'secret',
    DOMAIN_BUILTIN_USERS_OU: 'ou=people',
  };
  assert.equal(isBuiltinDirConfigured(env), true);
  const c = readDomainBuiltinConfig(env);
  assert.equal(c.port, 1389);
  assert.equal(c.baseDn, 'dc=acme,dc=local');
  assert.equal(c.usersOu, 'ou=people');
});

test('内置目录生效配置：覆盖连接信息，保留登录策略', () => {
  process.env.DOMAIN_BUILTIN_BASE_DN = 'dc=servhub,dc=local';
  process.env.DOMAIN_BUILTIN_BIND_DN = 'cn=servhub,dc=servhub,dc=local';
  process.env.DOMAIN_BUILTIN_BIND_PASSWORD = 'BuiltinPass#1';
  process.env.DOMAIN_BUILTIN_HOST = 'ldap';
  process.env.DOMAIN_BUILTIN_PORT = '389';
  try {
    const stored = normalizeDomainLdapConfig(
      {
        provider: 'builtin',
        enabled: true,
        host: 'dc01.corp.example.com',
        port: 636,
        security: 'ldaps',
        baseDn: 'dc=corp,dc=example,dc=com',
        bindDn: 'cn=svc,dc=corp,dc=example,dc=com',
        bindPassword: 'ExternalPass#1',
        defaultDomain: 'CORP',
        autoProvision: true,
        allowLocal: false,
        timeoutMs: 5000,
      },
      enabledCfg(),
    );
    assert.equal(stored.provider, 'builtin');
    assert.equal(stored.userFilter, '(uid={{username}})');
    assert.equal(stored.attrUsername, 'uid');
    const effective = resolveEffectiveConfig(stored);
    assert.equal(effective.enabled, true);
    assert.equal(effective.host, 'ldap');
    assert.equal(effective.port, 389);
    assert.equal(effective.security, 'none');
    assert.equal(effective.baseDn, 'dc=servhub,dc=local');
    assert.equal(effective.bindDn, 'cn=servhub,dc=servhub,dc=local');
    assert.equal(effective.bindPassword, 'BuiltinPass#1');
    assert.equal(effective.defaultDomain, 'CORP');
    assert.equal(effective.allowLocal, false);
    assert.equal(effective.autoProvision, true);
    assert.equal(effective.timeoutMs, 5000);
    // 外部快照字段仍保留在存储配置里，切回外部 AD/LDAP 可恢复
    assert.equal(stored.host, 'dc01.corp.example.com');
    assert.equal(stored.bindPassword, 'ExternalPass#1');

    // 外部配置不受内置 overlay 影响
    const ext = { ...normalizeDomainLdapConfig({ provider: 'external', enabled: true, host: 'dc01.corp', baseDn: 'dc=corp', bindDn: 'cn=svc,dc=corp', bindPassword: 'x' }, enabledCfg()) };
    assert.equal(resolveEffectiveConfig(ext).host, 'dc01.corp');
  } finally {
    delete process.env.DOMAIN_BUILTIN_BASE_DN;
    delete process.env.DOMAIN_BUILTIN_BIND_DN;
    delete process.env.DOMAIN_BUILTIN_BIND_PASSWORD;
    delete process.env.DOMAIN_BUILTIN_HOST;
    delete process.env.DOMAIN_BUILTIN_PORT;
  }
});

test('内置目录后台设置：列出 / 保存 / 切回外部保留快照 / 未安装时拒绝', async () => {
  process.env.CONFIG_ENCRYPTION_SECRET = 'test-secret-for-domain-login-0123456789';
  const prisma = makeSettingPrisma();
  const svc = new SettingsService(prisma, {});

  // 未配置内置目录时：视图 builtin.configured=false；启用并选择 builtin 被拒绝
  const view0 = await svc.getDomainLoginSettings();
  assert.equal(view0.builtin.configured, false);
  await assert.rejects(
    () => svc.updateDomainLoginSettings({ provider: 'builtin', enabled: true }),
    (e) => e.getStatus() === 400 && /内置目录服务/.test(e.message),
  );

  // 配置内置目录环境后：保存外部域控 → 再切到内置 → 外部快照仍保留
  process.env.DOMAIN_BUILTIN_BIND_PASSWORD = 'BuiltinPass#1';
  process.env.DOMAIN_BUILTIN_BASE_DN = 'dc=servhub,dc=local';
  process.env.DOMAIN_BUILTIN_BIND_DN = 'cn=servhub,dc=servhub,dc=local';
  try {
    const ext = await svc.updateDomainLoginSettings({
      provider: 'external',
      enabled: false,
      host: 'dc01.corp.example.com',
      security: 'ldaps',
      port: 636,
      baseDn: 'dc=corp,dc=example,dc=com',
      bindDn: 'cn=svc,dc=corp,dc=example,dc=com',
      bindPassword: 'ExtPass#1',
      domain: 'CORP',
      allowLocal: true,
    });
    assert.equal(ext.provider, 'external');

    const builtin = await svc.updateDomainLoginSettings({
      provider: 'builtin',
      enabled: true,
      domain: 'CORP',
      autoProvision: true,
      allowLocal: false,
    });
    assert.equal(builtin.provider, 'builtin');
    assert.equal(builtin.enabled, true);
    assert.equal(builtin.host, 'ldap');
    assert.equal(builtin.baseDn, 'dc=servhub,dc=local');
    assert.equal(builtin.bindPasswordConfigured, true);
    assert.equal(builtin.builtin.configured, true);
    // 外部快照保留
    assert.equal(builtin.external.host, 'dc01.corp.example.com');
    assert.equal(builtin.external.baseDn, 'dc=corp,dc=example,dc=com');
    assert.equal(builtin.external.bindPasswordConfigured, true);
    // 生效配置由域控服务解析为内置目录
    const ldap = new DomainLdapService(prisma);
    const effective = await ldap.resolveConfig();
    assert.equal(effective.provider, 'builtin');
    assert.equal(effective.host, 'ldap');
    assert.equal(effective.bindPassword, 'BuiltinPass#1');
    assert.equal(effective.allowLocal, false);
    assert.equal(effective.autoProvision, true);
    assert.equal(effective.userFilter, '(uid={{username}})');

    // 切回外部：字段与已存密码恢复
    const back = await svc.updateDomainLoginSettings({
      provider: 'external',
      enabled: true,
      host: 'dc01.corp.example.com',
      security: 'ldaps',
      port: 636,
      baseDn: 'dc=corp,dc=example,dc=com',
      bindDn: 'cn=svc,dc=corp,dc=example,dc=com',
      bindPassword: '',
      domain: 'CORP',
      allowLocal: true,
    });
    assert.equal(back.provider, 'external');
    assert.equal(back.host, 'dc01.corp.example.com');
    assert.equal(back.bindPasswordConfigured, true);
    const effBack = await ldap.resolveConfig();
    assert.equal(effBack.provider, 'external');
    assert.equal(effBack.bindPassword, 'ExtPass#1');
  } finally {
    delete process.env.DOMAIN_BUILTIN_BIND_PASSWORD;
    delete process.env.DOMAIN_BUILTIN_BASE_DN;
    delete process.env.DOMAIN_BUILTIN_BIND_DN;
  }
});

test('内置目录工具：SSHA 口令哈希与 DN 转义', () => {
  process.env.CONFIG_ENCRYPTION_SECRET = 'test-secret-for-domain-login-0123456789';
  const hash = sshaHash('Test@12345');
  assert.ok(hash.startsWith('{SSHA}'));
  const raw = Buffer.from(hash.slice(6), 'base64');
  const digest = raw.subarray(0, 20);
  const salt = raw.subarray(20);
  const expect = require('crypto').createHash('sha1').update('Test@12345').update(salt).digest();
  assert.ok(digest.equals(expect));
  assert.equal(escapeDnValue('a,b+c=d'), 'a\\,b\\+c\\=d');
  assert.equal(escapeDnValue(' zhangsan '), '\\ zhangsan\\ ');
});

test('已有用户导入内置目录：候选标注（已导入 / 已停用 / 账号名规则）', () => {
  const { buildBuiltinImportCandidates, isValidBuiltinUid } = require('../dist/modules/auth/domain-builtin.directory');
  assert.equal(isValidBuiltinUid('zhangsan'), true);
  assert.equal(isValidBuiltinUid('li.si-01'), true);
  assert.equal(isValidBuiltinUid('1abc'), false);
  assert.equal(isValidBuiltinUid('张三'), false);
  assert.equal(isValidBuiltinUid('a'), false);

  const list = buildBuiltinImportCandidates(
    [
      { username: 'zhangsan', firstName: '三', lastName: '张', email: 'zs@corp.com', status: 'active', roles: [{ role: { name: 'agent', label: '坐席' } }] },
      { username: 'lisi', firstName: '四', lastName: '李', email: 'ls@corp.com', status: 'active', roles: [] },
      { username: 'wangwu', firstName: '五', lastName: '王', email: 'ww@corp.com', status: 'inactive', roles: [] },
      { username: '张三', firstName: '', lastName: '', email: 'zhang@corp.com', status: 'active', roles: [] },
    ],
    ['LiSi'],
  );
  const byName = Object.fromEntries(list.map((item) => [item.username, item]));
  assert.equal(byName.zhangsan.importable, true);
  assert.equal(byName.zhangsan.displayName, '三 张');
  assert.deepEqual(byName.zhangsan.roles, ['坐席']);
  assert.equal(byName.zhangsan.inDirectory, false);
  assert.equal(byName.lisi.importable, false);
  assert.equal(byName.lisi.inDirectory, true);
  assert.equal(byName.lisi.reason, '已在目录中');
  assert.equal(byName.wangwu.importable, false);
  assert.equal(byName.wangwu.reason, '账号已停用');
  assert.equal(byName['张三'].importable, false);
  assert.match(byName['张三'].reason, /账号名/);
});

test('内置目录：手机号必填校验与开启状态读取', () => {
  const { isValidMobile } = require('../dist/modules/auth/domain-builtin.directory');
  assert.equal(isValidMobile('13800138000'), true);
  assert.equal(isValidMobile('19912345678'), true);
  assert.equal(isValidMobile(' 13800138000 '), true);
  assert.equal(isValidMobile(''), false);
  assert.equal(isValidMobile('12800138000'), false);
  assert.equal(isValidMobile('1380013800'), false);
  assert.equal(isValidMobile('138001380000'), false);
  assert.equal(isValidMobile('abc'), false);
});
