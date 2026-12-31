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
}

const UID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{1,63}$/;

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
      attributes: ['uid', 'cn', 'displayName', 'mail'],
      sizeLimit: 500,
    });
    return (result.searchEntries ?? [])
      .map((entry) => {
        const uid = readText(entry.uid);
        return {
          uid,
          displayName: readText(entry.displayName) || readText(entry.cn) || uid,
          email: readText(entry.mail),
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
  password: string;
}): Promise<BuiltinDirectoryUser> {
  const uid = String(input.uid ?? '').trim();
  if (!UID_PATTERN.test(uid)) {
    throw new BadRequestException('账号需为 2-64 位字母开头，可包含字母、数字、点、下划线、短横线');
  }
  const password = String(input.password ?? '');
  if (password.length < 8) throw new BadRequestException('密码至少 8 位');
  if (password.length > 128) throw new BadRequestException('密码过长');
  const displayName = String(input.displayName ?? '').trim() || uid;
  const email = String(input.email ?? '').trim();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new BadRequestException('邮箱格式不正确');
  }
  return withAdminClient(async (client, cfg) => {
    const entry: Record<string, string | string[]> = {
      objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson'],
      uid,
      cn: displayName,
      sn: displayName,
      displayName,
      userPassword: sshaHash(password),
    };
    if (email) entry.mail = email;
    await client.add(userDn(cfg, uid), entry);
    return { uid, displayName, email };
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
