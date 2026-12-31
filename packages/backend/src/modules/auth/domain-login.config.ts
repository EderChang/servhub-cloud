/**
 * 域登录（AD/LDAP）配置读取与纯函数工具。
 *
 * 配置来自部署环境（安装向导写入的 .env.production / 容器环境变量），
 * 全部变量见 docs/domain-login-api.md 契约：
 *   DOMAIN_LOGIN_ENABLED / DOMAIN_LDAP_HOST / DOMAIN_LDAP_PORT / DOMAIN_LDAP_SECURITY /
 *   DOMAIN_LDAP_BASE_DN / DOMAIN_LDAP_BIND_DN / DOMAIN_LDAP_BIND_PASSWORD /
 *   DOMAIN_LDAP_USER_FILTER / DOMAIN_LDAP_ATTR_USERNAME / DOMAIN_LDAP_ATTR_DISPLAY_NAME /
 *   DOMAIN_LDAP_ATTR_EMAIL / DOMAIN_LOGIN_DOMAIN / DOMAIN_LOGIN_AUTO_PROVISION /
 *   DOMAIN_LOGIN_ALLOW_LOCAL / DOMAIN_LDAP_TLS_INSECURE / DOMAIN_LDAP_TIMEOUT_MS
 */

import { decryptSecret, encryptSecret } from '../../common/security/secret-crypto';

export type DomainLdapSecurity = 'none' | 'starttls' | 'ldaps';

export interface DomainLdapConfig {
  enabled: boolean;
  host: string;
  port: number;
  security: DomainLdapSecurity;
  baseDn: string;
  bindDn: string;
  bindPassword: string;
  userFilter: string;
  attrUsername: string;
  attrDisplayName: string;
  attrEmail: string;
  defaultDomain: string;
  autoProvision: boolean;
  allowLocal: boolean;
  tlsInsecure: boolean;
  timeoutMs: number;
}

export interface NormalizedDomainLogin {
  username: string;
  domain: string;
}

export interface DomainIdentity {
  username: string;
  domain: string;
  displayName: string;
  email: string;
}

function envBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return /^(1|true|yes|on)$/i.test(value.trim());
}

export function readDomainLdapConfig(env: NodeJS.ProcessEnv = process.env): DomainLdapConfig {
  const securityRaw = (env.DOMAIN_LDAP_SECURITY ?? '').trim().toLowerCase();
  const security: DomainLdapSecurity =
    securityRaw === 'starttls' || securityRaw === 'ldaps' ? securityRaw : 'none';
  const portRaw = Number.parseInt(env.DOMAIN_LDAP_PORT ?? '', 10);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : security === 'ldaps' ? 636 : 389;
  const timeoutRaw = Number.parseInt(env.DOMAIN_LDAP_TIMEOUT_MS ?? '', 10);
  return {
    enabled: envBool(env.DOMAIN_LOGIN_ENABLED, false),
    host: (env.DOMAIN_LDAP_HOST ?? '').trim(),
    port,
    security,
    baseDn: (env.DOMAIN_LDAP_BASE_DN ?? '').trim(),
    bindDn: (env.DOMAIN_LDAP_BIND_DN ?? '').trim(),
    bindPassword: env.DOMAIN_LDAP_BIND_PASSWORD ?? '',
    userFilter: (env.DOMAIN_LDAP_USER_FILTER ?? '').trim() || '(sAMAccountName={{username}})',
    attrUsername: (env.DOMAIN_LDAP_ATTR_USERNAME ?? '').trim() || 'sAMAccountName',
    attrDisplayName: (env.DOMAIN_LDAP_ATTR_DISPLAY_NAME ?? '').trim() || 'displayName',
    attrEmail: (env.DOMAIN_LDAP_ATTR_EMAIL ?? '').trim() || 'mail',
    defaultDomain: (env.DOMAIN_LOGIN_DOMAIN ?? '').trim(),
    autoProvision: envBool(env.DOMAIN_LOGIN_AUTO_PROVISION, false),
    // 未配置时默认保留本地账号登录，显式配置 false 才关闭
    allowLocal: envBool(env.DOMAIN_LOGIN_ALLOW_LOCAL, true),
    tlsInsecure: envBool(env.DOMAIN_LDAP_TLS_INSECURE, false),
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 8000,
  };
}

/**
 * 账号归一化：
 *  - `CORP\zhangsan` → username=zhangsan, domain=CORP
 *  - `zhangsan@corp.com` → username=zhangsan（domain 仍取请求 domain 或默认登录域）
 *  - 未指定 domain 时回退 DOMAIN_LOGIN_DOMAIN
 */
export function normalizeDomainLogin(
  rawUsername: string,
  rawDomain: string | undefined | null,
  defaultDomain: string,
): NormalizedDomainLogin {
  let username = String(rawUsername ?? '').trim();
  let domain = String(rawDomain ?? '').trim();
  const slash = username.lastIndexOf('\\');
  if (slash >= 0) {
    const inlineDomain = username.slice(0, slash).trim();
    const rest = username.slice(slash + 1).trim();
    if (inlineDomain) domain = inlineDomain;
    username = rest;
  } else {
    const at = username.indexOf('@');
    if (at > 0) username = username.slice(0, at).trim();
  }
  if (!domain) domain = String(defaultDomain ?? '').trim();
  return { username, domain };
}

/** RFC 4515 过滤器值转义，防止用户名注入 LDAP 过滤器语法 */
export function escapeLdapFilterValue(value: string): string {
  return String(value ?? '').replace(/[\\*()\u0000]/g, (ch) => {
    switch (ch) {
      case '\\':
        return '\\5c';
      case '*':
        return '\\2a';
      case '(':
        return '\\28';
      case ')':
        return '\\29';
      default:
        return '\\00';
    }
  });
}

export function buildLdapUserFilter(template: string, username: string, domain: string): string {
  return String(template ?? '')
    .replace(/\{\{\s*username\s*\}\}/gi, escapeLdapFilterValue(username))
    .replace(/\{\{\s*domain\s*\}\}/gi, escapeLdapFilterValue(domain));
}

export interface DomainLdapFailure {
  status: number;
  code: string;
  message: string;
}

/**
 * 把 LDAP 客户端 / 网络错误归类为契约里的错误码。
 * ldapjs / ldapts 的 ResultCodeError 带数字 code（如 49 凭据错误、32 Base DN 不存在），
 * 网络与 TLS 错误带字符串 code（ECONNREFUSED / CERT_HAS_EXPIRED 等）。
 */
export function classifyLdapError(err: unknown): DomainLdapFailure | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { code?: unknown; name?: unknown; message?: unknown };
  const numericCode =
    typeof e.code === 'number'
      ? e.code
      : typeof e.code === 'string' && /^\d+$/.test(e.code)
        ? Number.parseInt(e.code, 10)
        : null;
  const name = String(e.name ?? '');
  const message = String(e.message ?? '');
  const stringCode = typeof e.code === 'string' ? e.code : '';

  if (numericCode === 49) {
    return { status: 401, code: 'INVALID_CREDENTIALS', message: '域账号或密码错误' };
  }
  if (numericCode === 4) {
    return { status: 409, code: 'ACCOUNT_AMBIGUOUS', message: '域目录中存在多个匹配账号，请联系管理员' };
  }
  if (numericCode === 32) {
    return { status: 500, code: 'LDAP_BASE_NOT_FOUND', message: '域配置的 Base DN 不存在，请联系管理员' };
  }
  if (numericCode === 52 || numericCode === 53 || numericCode === 51) {
    return { status: 503, code: 'LDAP_UNAVAILABLE', message: '无法连接域控制器，请联系管理员检查域配置与网络' };
  }
  if (name === 'TimeoutError' || stringCode === 'ETIMEDOUT' || /timed?\s*out/i.test(message)) {
    return { status: 504, code: 'LDAP_TIMEOUT', message: '连接域控制器超时，请稍后重试' };
  }
  if (
    /^(CERT_|DEPTH_ZERO|SELF_SIGNED|ERR_TLS|UNABLE_TO_VERIFY|ERR_SSL)/i.test(stringCode) ||
    /certificate|self[- ]signed|starttls/i.test(message)
  ) {
    return { status: 502, code: 'LDAP_TLS_ERROR', message: '与域控制器的加密连接失败，请联系管理员检查证书或加密方式' };
  }
  if (
    ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET', 'EAI_AGAIN', 'EPIPE'].includes(stringCode)
  ) {
    return { status: 503, code: 'LDAP_UNAVAILABLE', message: '无法连接域控制器，请联系管理员检查域配置与网络' };
  }
  return null;
}

/* ────────────────────────── 系统设置里保存的域登录配置 ────────────────────────── */


/** 系统设置（Setting 表）中保存域登录配置的 key；存在时优先于环境变量 DOMAIN_* */
export const DOMAIN_LOGIN_SETTING_KEY = 'domain.login.config';

export type DomainLoginConfigSource = 'database' | 'environment';

/** 管理界面读取的视图：不返回密码明文，只告知是否已保存 */
export interface DomainLoginSettingsView extends Omit<DomainLdapConfig, 'bindPassword'> {
  bindPasswordConfigured: boolean;
  source: DomainLoginConfigSource;
}

/**
 * 归一化后台保存的域登录配置：
 * - security 只接受 none / starttls / ldaps
 * - port 缺省或非法时按 security 取 389 / 636
 * - allowLocal 缺省保留 true，其余布尔项缺省为 false
 */
export function normalizeDomainLdapConfig(
  input: Partial<DomainLdapConfig>,
  base: DomainLdapConfig,
): DomainLdapConfig {
  const security: DomainLdapSecurity =
    input.security === 'starttls' || input.security === 'ldaps' ? input.security : 'none';
  const portNum = Number(input.port);
  const port =
    Number.isFinite(portNum) && portNum >= 1 && portNum <= 65535
      ? Math.trunc(portNum)
      : security === 'ldaps'
        ? 636
        : 389;
  const timeoutNum = Number(input.timeoutMs);
  const timeoutMs =
    Number.isFinite(timeoutNum) && timeoutNum >= 1000 && timeoutNum <= 60000
      ? Math.trunc(timeoutNum)
      : base.timeoutMs > 0
        ? base.timeoutMs
        : 8000;
  return {
    enabled: input.enabled === true,
    host: String(input.host ?? '').trim(),
    port,
    security,
    baseDn: String(input.baseDn ?? '').trim(),
    bindDn: String(input.bindDn ?? '').trim(),
    bindPassword: String(input.bindPassword ?? ''),
    userFilter: String(input.userFilter ?? '').trim() || '(sAMAccountName={{username}})',
    attrUsername: String(input.attrUsername ?? '').trim() || 'sAMAccountName',
    attrDisplayName: String(input.attrDisplayName ?? '').trim() || 'displayName',
    attrEmail: String(input.attrEmail ?? '').trim() || 'mail',
    defaultDomain: String(input.defaultDomain ?? '').trim(),
    autoProvision: input.autoProvision === true,
    allowLocal: input.allowLocal !== false,
    tlsInsecure: input.tlsInsecure === true,
    timeoutMs,
  };
}

/** 落库前把检索密码用 AES-256-GCM 加密（Setting 表只保存密文） */
export function serializeDomainLoginConfig(cfg: DomainLdapConfig): Record<string, unknown> {
  const { bindPassword, ...rest } = cfg;
  return {
    ...rest,
    bindPassword: bindPassword ? encryptSecret(bindPassword) : '',
  };
}

/**
 * 读取 Setting 表中的域登录配置：
 * 解析失败 / 密码解密失败时返回 null（调用方回退到环境变量配置），不抛异常阻断登录。
 */
export function deserializeDomainLoginConfig(
  rawValue: string | null | undefined,
  base: DomainLdapConfig,
): DomainLdapConfig | null {
  if (!rawValue) return null;
  try {
    const parsed = JSON.parse(rawValue) as Partial<DomainLdapConfig> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const plainPassword =
      typeof parsed.bindPassword === 'string' && parsed.bindPassword
        ? decryptSecret(parsed.bindPassword)
        : '';
    return normalizeDomainLdapConfig({ ...parsed, bindPassword: plainPassword }, base);
  } catch {
    return null;
  }
}
