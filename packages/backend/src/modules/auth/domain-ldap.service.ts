import { HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { Client } from 'ldapts';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DOMAIN_LOGIN_SETTING_KEY,
  buildLdapUserFilter,
  classifyLdapError,
  deserializeDomainLoginConfig,
  normalizeDomainLogin,
  readDomainLdapConfig,
  resolveEffectiveConfig,
  type DomainIdentity,
  type DomainLdapConfig,
} from './domain-login.config';

/**
 * 域控制器（Active Directory / LDAP）校验服务。
 * 仅负责「按 DOMAIN_* 配置连接域控并校验账号密码」，不签发会话、不落库密码、不打印密码日志。
 */
@Injectable()
export class DomainLdapService {
  private readonly logger = new Logger(DomainLdapService.name);

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  /** 环境变量（安装向导 / .env.production）中的域登录配置 */
  getConfig(): DomainLdapConfig {
    return readDomainLdapConfig(process.env);
  }

  /**
   * 生效的域登录配置：系统设置（Setting 表 domain.login.config）优先，未保存过则回退到环境变量。
   * 这样安装时未开启域登录的实例，后续可在「系统设置 → 域登录」里直接配置并立即生效。
   */
  async resolveConfig(): Promise<DomainLdapConfig> {
    const envCfg = this.getConfig();
    if (!this.prisma) return resolveEffectiveConfig(envCfg);
    try {
      const row = await this.prisma.setting.findFirst({
        where: { key: DOMAIN_LOGIN_SETTING_KEY },
        select: { value: true },
      });
      if (!row?.value) return resolveEffectiveConfig(envCfg);
      const stored = deserializeDomainLoginConfig(row.value, envCfg) ?? envCfg;
      return resolveEffectiveConfig(stored);
    } catch (err) {
      this.logger.warn(
        `读取系统设置中的域登录配置失败，回退到环境变量配置：${err instanceof Error ? err.message : String(err)}`,
      );
      return resolveEffectiveConfig(envCfg);
    }
  }

  async domainConfig(): Promise<{ enabled: boolean; loginDomain: string }> {
    const cfg = await this.resolveConfig();
    return { enabled: cfg.enabled, loginDomain: cfg.defaultDomain };
  }

  async verify(
    rawUsername: string,
    password: string,
    rawDomain?: string | null,
    cfgOverride?: DomainLdapConfig,
  ): Promise<DomainIdentity> {
    const cfg = cfgOverride ?? (await this.resolveConfig());
    const normalized = normalizeDomainLogin(rawUsername, rawDomain, cfg.defaultDomain);
    if (!cfg.host || !cfg.baseDn) {
      throw new HttpException(
        { code: 'LDAP_UNAVAILABLE', message: '域控制器未配置，请联系管理员检查域配置' },
        503,
      );
    }
    const url = `${cfg.security === 'ldaps' ? 'ldaps' : 'ldap'}://${cfg.host}:${cfg.port}`;
    const tlsOptions = { rejectUnauthorized: !cfg.tlsInsecure };
    // 注意：ldapts 中只要构造参数里带 tlsOptions 就会强制走 TLS（即使 URL 是 ldap://），
    // 因此仅 ldaps 时传入；starttls 由 startTLS() 显式升级。
    const clientOptions =
      cfg.security === 'ldaps'
        ? { url, timeout: cfg.timeoutMs, connectTimeout: cfg.timeoutMs, tlsOptions }
        : { url, timeout: cfg.timeoutMs, connectTimeout: cfg.timeoutMs };
    const filter = buildLdapUserFilter(cfg.userFilter, normalized.username, normalized.domain);

    let entryDn = '';
    let entry: Record<string, unknown> | undefined;

    // 1) 服务账号 Bind → 按过滤器在 Base DN 下检索用户 DN
    const serviceClient = new Client(clientOptions);
    try {
      if (cfg.security === 'starttls') await serviceClient.startTLS(tlsOptions);
      if (cfg.bindDn) await serviceClient.bind(cfg.bindDn, cfg.bindPassword);
      else await serviceClient.bind('', '');
      const result = await serviceClient.search(cfg.baseDn, {
        scope: 'sub',
        filter,
        attributes: Array.from(
          new Set(
            [cfg.attrUsername, cfg.attrDisplayName, cfg.attrEmail, 'servhubEnabled'].filter(Boolean),
          ),
        ),
        sizeLimit: 3,
      });
      const entries = result.searchEntries ?? [];
      if (entries.length === 0) {
        throw new HttpException(
          { code: 'USER_NOT_FOUND', message: '域目录中未找到该账号，请确认账号是否正确' },
          401,
        );
      }
      if (entries.length > 1) {
        throw new HttpException(
          { code: 'ACCOUNT_AMBIGUOUS', message: '域目录中存在多个匹配账号，请联系管理员' },
          409,
        );
      }
      entryDn = String(entries[0].dn ?? '').trim();
      entry = entries[0] as unknown as Record<string, unknown>;
      if (!entryDn) {
        throw new HttpException(
          { code: 'USER_NOT_FOUND', message: '域目录中未找到该账号，请确认账号是否正确' },
          401,
        );
      }
    } catch (err) {
      throw this.toHttpException(err);
    } finally {
      await serviceClient.unbind().catch(() => undefined);
    }

    // 2) 用检索到的用户 DN + 用户提交的密码做二次 Bind：成功即密码正确
    const userClient = new Client(clientOptions);
    try {
      if (cfg.security === 'starttls') await userClient.startTLS(tlsOptions);
      await userClient.bind(entryDn, password);
    } catch (err) {
      throw this.toHttpException(err);
    } finally {
      await userClient.unbind().catch(() => undefined);
    }

    // 内置目录账号可在后台「停用」（servhubEnabled=FALSE）；外部 AD 无此属性，视为开启
    if (this.readAttr(entry, 'servhubEnabled').toUpperCase() === 'FALSE') {
      throw new HttpException(
        { code: 'ACCOUNT_DISABLED', message: '账号已停用，请联系管理员开启后再登录' },
        403,
      );
    }

    const username = this.readAttr(entry, cfg.attrUsername) || normalized.username;
    return {
      username,
      domain: normalized.domain,
      displayName: this.readAttr(entry, cfg.attrDisplayName) || this.readAttr(entry, 'cn') || username,
      email: this.readAttr(entry, cfg.attrEmail),
    };
  }

  private readAttr(entry: Record<string, unknown> | undefined, name: string): string {
    if (!entry) return '';
    const target = name.toLowerCase();
    for (const key of Object.keys(entry)) {
      if (key.toLowerCase() !== target) continue;
      const value = entry[key];
      const text = Array.isArray(value) ? String(value[0] ?? '').trim() : value === undefined || value === null ? '' : String(value).trim();
      if (text) return text;
    }
    return '';
  }

  private toHttpException(err: unknown): HttpException {
    if (err instanceof HttpException) return err;
    const mapped = classifyLdapError(err);
    if (mapped) {
      return new HttpException({ code: mapped.code, message: mapped.message }, mapped.status);
    }
    // 详情仅留在服务端日志，不回传给客户端
    this.logger.warn(
      `域控制器校验失败：${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`,
    );
    return new HttpException(
      { code: 'LDAP_UNAVAILABLE', message: '无法连接域控制器，请联系管理员检查域配置与网络' },
      503,
    );
  }
}

/**
 * 后台「测试连接」：按给定配置连接域控制器，执行服务账号 Bind（或匿名 Bind）+ Base DN 基础检索。
 * 不校验用户密码、不签发会话；失败返回归类后的错误码与提示。
 */
export async function probeDomainLdap(
  cfg: DomainLdapConfig,
): Promise<{ ok: boolean; code?: string; message: string }> {
  if (!cfg.host || !cfg.baseDn) {
    return { ok: false, code: 'LDAP_NOT_CONFIGURED', message: '请先填写域控制器地址与 Base DN' };
  }
  const url = `${cfg.security === 'ldaps' ? 'ldaps' : 'ldap'}://${cfg.host}:${cfg.port}`;
  const tlsOptions = { rejectUnauthorized: !cfg.tlsInsecure };
  const clientOptions =
    cfg.security === 'ldaps'
      ? { url, timeout: cfg.timeoutMs, connectTimeout: cfg.timeoutMs, tlsOptions }
      : { url, timeout: cfg.timeoutMs, connectTimeout: cfg.timeoutMs };
  const client = new Client(clientOptions);
  try {
    if (cfg.security === 'starttls') await client.startTLS(tlsOptions);
    if (cfg.bindDn) await client.bind(cfg.bindDn, cfg.bindPassword || '');
    else await client.bind('', '');
    await client.search(cfg.baseDn, {
      scope: 'base',
      filter: '(objectClass=*)',
      attributes: ['dn'],
      sizeLimit: 1,
    });
    return { ok: true, message: '连接成功：域控制器与检索账号均可用' };
  } catch (err) {
    const mapped = classifyLdapError(err);
    if (mapped) return { ok: false, code: mapped.code, message: mapped.message };
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ok: false, code: 'LDAP_UNAVAILABLE', message: `无法连接域控制器（${detail}）` };
  } finally {
    await client.unbind().catch(() => undefined);
  }
}
