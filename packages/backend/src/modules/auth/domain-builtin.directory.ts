import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { Client } from 'ldapts';
import { createHash, randomBytes } from 'crypto';
import { Change, Attribute } from 'ldapts';
import {
  classifyLdapError,
  escapeLdapFilterValue,
  isBuiltinDirConfigured,
  readDomainBuiltinConfig,
  type DomainBuiltinConfig,
} from './domain-login.config';

/** 内置 OpenLDAP 目录中的用户（用于后台「内置目录用户」管理） */
export interface BuiltinDirectoryUser {
  uid: string;
  displayName: string;
  email: string;
  mobile: string;
  /** 是否开启（目录中 servhubEnabled=false 表示已停用，无法通过域登录） */
  enabled: boolean;
}

/** 从系统已有用户导入内置目录时的候选条目（附带是否可导入及原因） */
export interface BuiltinImportCandidate {
  username: string;
  displayName: string;
  email: string;
  status: string;
  roles: string[];
  inDirectory: boolean;
  importable: boolean;
  reason?: string;
}

/** 导入结果：created=新写入目录，exists=目录中已存在跳过，failed=未导入（附原因） */
export interface BuiltinImportResultItem {
  username: string;
  status: 'created' | 'exists' | 'failed';
  reason?: string;
}

const UID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{1,63}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** 中国大陆 11 位手机号 */
const MOBILE_PATTERN = /^1[3-9]\d{9}$/;

/** 手机号格式校验（新建目录用户的必填字段） */
export function isValidMobile(mobile: string): boolean {
  return MOBILE_PATTERN.test(String(mobile ?? '').trim());
}

function assertMobile(mobile: string): string {
  const value = String(mobile ?? '').trim();
  if (!value) throw new BadRequestException('请输入手机号码');
  if (!MOBILE_PATTERN.test(value)) throw new BadRequestException('请输入正确的 11 位手机号码');
  return value;
}

/** 读取目录条目的开启状态（缺省视为开启，兼容未写入 servhubEnabled 的历史条目） */
function readEnabled(value: unknown): boolean {
  return readText(value).toUpperCase() !== 'FALSE';
}

/** 账号名是否可作为内置目录的 uid（与新建目录用户同一规则） */
export function isValidBuiltinUid(uid: string): boolean {
  return UID_PATTERN.test(String(uid ?? '').trim());
}

export interface BuiltinImportCandidateInput {
  username: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  status?: string | null;
  roles?: Array<{ role?: { name?: string; label?: string } | null }>;
}

/**
 * 把系统已有用户映射成「导入内置目录」候选列表：
 * - 已在目录中（按 uid 匹配）→ 不可导入，原因「已在目录中」；
 * - 系统账号非 active → 不可导入，原因「账号已停用」；
 * - 账号名不符合目录 uid 规则 → 不可导入，说明规则；
 * 其余标记为可导入。
 */
export function buildBuiltinImportCandidates(
  users: BuiltinImportCandidateInput[],
  directoryUids: Iterable<string>,
): BuiltinImportCandidate[] {
  const existing = new Set(Array.from(directoryUids, (uid) => String(uid ?? '').trim().toLowerCase()));
  return users.map((user) => {
    const username = String(user.username ?? '').trim();
    const displayName =
      [String(user.firstName ?? '').trim(), String(user.lastName ?? '').trim()].filter(Boolean).join(' ') ||
      username;
    const roles = (user.roles ?? [])
      .map((item) => String(item?.role?.label || item?.role?.name || '').trim())
      .filter(Boolean);
    const inDirectory = existing.has(username.toLowerCase());
    let reason: string | undefined;
    if (inDirectory) reason = '已在目录中';
    else if (String(user.status ?? 'active') !== 'active') reason = '账号已停用';
    else if (!isValidBuiltinUid(username)) {
      reason = '账号名需为 2-64 位、字母开头，仅含字母数字 . _ -';
    }
    return {
      username,
      displayName,
      email: String(user.email ?? '').trim(),
      status: String(user.status ?? 'active'),
      roles,
      inDirectory,
      importable: !reason,
      ...(reason ? { reason } : {}),
    };
  });
}

/** RFC 4514 DN 值转义（逗号、加号、引号、反斜杠、尖括号、分号、等号等） */
export function escapeDnValue(value: string): string {
  return String(value ?? '')
    .replace(/([\\,+"<>;=])/g, '\\$1')
    .replace(/^ /, '\\ ')
    .replace(/ $/, '\\ ')
    .replace(/^#/, '\\#');
}

/** OpenLDAP 的 SSHA 口令哈希（{SSHA} + base64(sha1(password+salt)+salt)） */
export function sshaHash(password: string): string {
  const salt = randomBytes(8);
  const digest = createHash('sha1').update(password).update(salt).digest();
  return `{SSHA}${Buffer.concat([digest, salt]).toString('base64')}`;
}

function assertConfigured(): DomainBuiltinConfig {
  if (!isBuiltinDirConfigured()) {
    throw new BadRequestException(
      '当前服务器未启用内置目录服务（安装时未选择内置 OpenLDAP，或缺少 DOMAIN_BUILTIN_* 配置）',
    );
  }
  return readDomainBuiltinConfig();
}

function userDn(cfg: DomainBuiltinConfig, uid: string): string {
  return `uid=${escapeDnValue(uid)},${cfg.usersOu},${cfg.baseDn}`;
}

function mapLdapError(err: unknown): never {
  if (err instanceof HttpException) throw err;
  const numericCode =
    err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'number'
      ? ((err as { code: number }).code)
      : null;
  if (numericCode === 68) throw new ConflictException('该账号已存在');
  if (numericCode === 32) throw new NotFoundException('账号不存在');
  const mapped = classifyLdapError(err);
  if (mapped) throw new BadRequestException(`内置目录操作失败：${mapped.message}`);
  const detail = err instanceof Error ? err.message : String(err);
  throw new BadRequestException(`内置目录操作失败：${detail}`);
}

async function withAdminClient<T>(fn: (client: Client, cfg: DomainBuiltinConfig) => Promise<T>): Promise<T> {
  const cfg = assertConfigured();
  const client = new Client({
    url: `ldap://${cfg.host}:${cfg.port}`,
    timeout: 8000,
    connectTimeout: 5000,
  });
  try {
    await client.bind(cfg.bindDn, cfg.bindPassword);
    return await fn(client, cfg);
  } catch (err) {
    mapLdapError(err);
  } finally {
    await client.unbind().catch(() => undefined);
  }
}

function readText(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? '').trim();
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/** 列出内置目录中的用户（可按 uid / 姓名 / 邮箱模糊筛选） */
export async function listBuiltinDirectoryUsers(keyword?: string): Promise<BuiltinDirectoryUser[]> {
  return withAdminClient(async (client, cfg) => {
    const kw = String(keyword ?? '').trim();
    const esc = escapeLdapFilterValue(kw);
    const filter = kw
      ? `(&(objectClass=inetOrgPerson)(|(uid=*${esc}*)(cn=*${esc}*)(mail=*${esc}*)))`
      : '(objectClass=inetOrgPerson)';
    const result = await client.search(`${cfg.usersOu},${cfg.baseDn}`, {
      scope: 'sub',
      filter,
      attributes: ['uid', 'cn', 'displayName', 'mail', 'mobile', 'servhubEnabled'],
      sizeLimit: 500,
    });
    return (result.searchEntries ?? [])
      .map((entry) => {
        const uid = readText(entry.uid);
        return {
          uid,
          displayName: readText(entry.displayName) || readText(entry.cn) || uid,
          email: readText(entry.mail),
          mobile: readText(entry.mobile),
          enabled: readEnabled(entry.servhubEnabled),
        };
      })
      .filter((item) => Boolean(item.uid))
      .sort((a, b) => a.uid.localeCompare(b.uid));
  });
}

/** 在内置目录中新建用户（密码以 {SSHA} 哈希写入，不落明文） */
export async function createBuiltinDirectoryUser(input: {
  uid: string;
  displayName?: string;
  email?: string;
  mobile: string;
  enabled?: boolean;
  password: string;
}): Promise<BuiltinDirectoryUser> {
  const uid = String(input.uid ?? '').trim();
  if (!UID_PATTERN.test(uid)) {
    throw new BadRequestException('账号需为 2-64 位字母开头，可包含字母、数字、点、下划线、短横线');
  }
  const mobile = assertMobile(input.mobile ?? '');
  const password = String(input.password ?? '');
  if (password.length < 8) throw new BadRequestException('密码至少 8 位');
  if (password.length > 128) throw new BadRequestException('密码过长');
  const enabled = input.enabled !== false;
  const displayName = String(input.displayName ?? '').trim() || uid;
  const email = String(input.email ?? '').trim();
  if (email && !EMAIL_PATTERN.test(email)) {
    throw new BadRequestException('邮箱格式不正确');
  }
  return withAdminClient(async (client, cfg) => {
    const entry: Record<string, string | string[]> = {
      objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson', 'servhubAccount'],
      uid,
      cn: displayName,
      sn: displayName,
      displayName,
      mobile,
      servhubEnabled: enabled ? 'TRUE' : 'FALSE',
      userPassword: sshaHash(password),
    };
    if (email) entry.mail = email;
    await client.add(userDn(cfg, uid), entry);
    return { uid, displayName, email, mobile, enabled };
  });
}

/** 开启 / 停用内置目录用户（写入 servhubEnabled，停用后无法通过域登录） */
export async function setBuiltinDirectoryUserEnabled(uid: string, enabled: boolean): Promise<void> {
  const target = String(uid ?? '').trim();
  if (!target) throw new BadRequestException('缺少账号');
  await withAdminClient(async (client, cfg) => {
    const dn = userDn(cfg, target);
    const result = await client.search(dn, {
      scope: 'base',
      filter: '(objectClass=*)',
      attributes: ['objectClass', 'servhubEnabled'],
      sizeLimit: 1,
    });
    const entry = (result.searchEntries ?? [])[0] as unknown as Record<string, unknown> | undefined;
    if (!entry) throw new NotFoundException('账号不存在');
    const classes = (Array.isArray(entry.objectClass) ? entry.objectClass : [entry.objectClass])
      .map((item) => String(item ?? '').toLowerCase())
      .filter(Boolean);
    const hasClass = classes.includes('servhubaccount');
    const hasAttr = Object.keys(entry).some((key) => key.toLowerCase() === 'servhubenabled');
    const changes: Change[] = [];
    if (!hasClass) {
      changes.push(
        new Change({
          operation: 'add',
          modification: new Attribute({ type: 'objectClass', values: ['servhubAccount'] }),
        }),
      );
    }
    changes.push(
      new Change({
        operation: hasAttr ? 'replace' : 'add',
        modification: new Attribute({
          type: 'servhubEnabled',
          values: [enabled ? 'TRUE' : 'FALSE'],
        }),
      }),
    );
    await client.modify(dn, changes);
  });
}

/** 重置内置目录用户密码 */
export async function resetBuiltinDirectoryPassword(uid: string, password: string): Promise<void> {
  const target = String(uid ?? '').trim();
  if (!target) throw new BadRequestException('缺少账号');
  if (String(password ?? '').length < 8) throw new BadRequestException('密码至少 8 位');
  if (String(password ?? '').length > 128) throw new BadRequestException('密码过长');
  await withAdminClient(async (client, cfg) => {
    await client.modify(userDn(cfg, target), [
      new Change({
        operation: 'replace',
        modification: new Attribute({ type: 'userPassword', values: [sshaHash(password)] }),
      }),
    ]);
  });
}

/** 删除内置目录用户 */
export async function deleteBuiltinDirectoryUser(uid: string): Promise<void> {
  const target = String(uid ?? '').trim();
  if (!target) throw new BadRequestException('缺少账号');
  await withAdminClient(async (client, cfg) => {
    await client.del(userDn(cfg, target));
  });
}

/**
 * 批量把系统已有用户导入内置目录：共用一次管理员连接逐条写入，
 * 已存在的条目（LDAP 结果码 68）记为 exists 跳过，其余错误只影响该条。
 * 密码统一使用传入的初始密码（系统原密码为不可逆哈希，无法还原）。
 */
export async function importBuiltinDirectoryUsers(
  items: Array<{ uid: string; displayName?: string; email?: string }>,
  password: string,
): Promise<BuiltinImportResultItem[]> {
  const pwd = String(password ?? '');
  if (pwd.length < 8) throw new BadRequestException('初始密码至少 8 位');
  if (pwd.length > 128) throw new BadRequestException('初始密码过长');
  // 同批次 userName 去重，避免重复写入
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    const key = String(item.uid ?? '').trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (unique.length === 0) return [];
  const hashed = sshaHash(pwd);
  return withAdminClient(async (client, cfg) => {
    const results: BuiltinImportResultItem[] = [];
    for (const item of unique) {
      const uid = String(item.uid ?? '').trim();
      const username = uid;
      if (!UID_PATTERN.test(uid)) {
        results.push({ username, status: 'failed', reason: '账号名不符合目录账号规则' });
        continue;
      }
      const displayName = String(item.displayName ?? '').trim() || uid;
      const email = String(item.email ?? '').trim();
      const entry: Record<string, string | string[]> = {
        objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson', 'servhubAccount'],
        uid,
        cn: displayName,
        sn: displayName,
        displayName,
        servhubEnabled: 'TRUE',
        userPassword: hashed,
      };
      const mail = email && EMAIL_PATTERN.test(email) ? email : '';
      if (mail) entry.mail = mail;
      try {
        await client.add(userDn(cfg, uid), entry);
        results.push({ username, status: 'created' });
      } catch (err) {
        const numericCode =
          err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'number'
            ? (err as { code: number }).code
            : null;
        if (numericCode === 68) {
          results.push({ username, status: 'exists', reason: '目录中已存在' });
        } else {
          const mapped = classifyLdapError(err);
          const detail = mapped?.message || (err instanceof Error ? err.message : String(err));
          results.push({ username, status: 'failed', reason: detail });
        }
      }
    }
    return results;
  });
}
