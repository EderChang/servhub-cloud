import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { TRUSTED_LICENSE_CONFIG_PUBLIC_KEYS } from './trusted-license-config-keys';

const CONFIG_ISSUER = 'servhub-license-config';
const CONFIG_SCHEMA_VERSION = 1;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface RuntimeLicenseConfig {
  baseUrl: string;
  keyId: string;
  clientKey: string;
}

interface SignedLicenseConfigPayload {
  schemaVersion: number;
  issuer: string;
  configVersion: number;
  baseUrl: string;
  sdkKeyId: string;
  clientKeySha256: string;
  issuedAt: string;
}

interface SignedLicenseConfigDocument {
  signatureAlgorithm: string;
  signingKeyId: string;
  payload: SignedLicenseConfigPayload;
  signature: string;
}

interface SignedConfigCache {
  filePath: string;
  mtimeMs: number;
  size: number;
  clientKeySha256: string;
  value: RuntimeLicenseConfig;
}

export class LicenseConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LicenseConfigurationError';
  }
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function normalizeBaseUrl(value: string, requireHttps: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new LicenseConfigurationError('授权服务器地址格式无效');
  }
  if (requireHttps && parsed.protocol !== 'https:') {
    throw new LicenseConfigurationError('生产锁定模式仅允许 HTTPS 授权服务器');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new LicenseConfigurationError('授权服务器地址仅支持 HTTP/HTTPS');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new LicenseConfigurationError('授权服务器地址不能包含账号、密码、查询参数或片段');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname === '/' ? '' : pathname}`;
}

function normalizePayload(payload: SignedLicenseConfigPayload): SignedLicenseConfigPayload {
  return {
    schemaVersion: payload.schemaVersion,
    issuer: payload.issuer,
    configVersion: payload.configVersion,
    baseUrl: normalizeBaseUrl(payload.baseUrl, true),
    sdkKeyId: payload.sdkKeyId,
    clientKeySha256: payload.clientKeySha256.toLowerCase(),
    issuedAt: payload.issuedAt,
  };
}

function canonicalSignedContent(document: Omit<SignedLicenseConfigDocument, 'signature'>): string {
  const payload = normalizePayload(document.payload);
  return JSON.stringify({
    signatureAlgorithm: document.signatureAlgorithm,
    signingKeyId: document.signingKeyId,
    payload: {
      schemaVersion: payload.schemaVersion,
      issuer: payload.issuer,
      configVersion: payload.configVersion,
      baseUrl: payload.baseUrl,
      sdkKeyId: payload.sdkKeyId,
      clientKeySha256: payload.clientKeySha256,
      issuedAt: payload.issuedAt,
    },
  });
}

@Injectable()
export class LicenseConfigLockService {
  private readonly logger = new Logger(LicenseConfigLockService.name);
  private signedConfigCache: SignedConfigCache | null = null;

  constructor(private readonly config: ConfigService) {}

  getMode(): 'env' | 'signed' {
    const mode = (this.config.get<string>('LICENSE_CONFIG_LOCK_MODE') || 'env')
      .trim()
      .toLowerCase();
    if (mode !== 'env' && mode !== 'signed') {
      throw new LicenseConfigurationError(
        'LICENSE_CONFIG_LOCK_MODE 只能设置为 env 或 signed',
      );
    }
    return mode;
  }

  isSignedMode(): boolean {
    return this.getMode() === 'signed';
  }

  resolve(): RuntimeLicenseConfig {
    return this.isSignedMode() ? this.resolveSignedConfig() : this.resolveEnvironmentConfig();
  }

  private resolveEnvironmentConfig(): RuntimeLicenseConfig {
    const keyId = this.config.get<string>('LICENSE_KEY_ID')?.trim();
    const clientKey = this.config.get<string>('LICENSE_CLIENT_KEY')?.trim();
    if (
      !keyId ||
      !clientKey ||
      keyId === 'your_key_id_here' ||
      clientKey === 'your_client_key_here'
    ) {
      throw new LicenseConfigurationError(
        '未配置 License 密钥（LICENSE_KEY_ID / LICENSE_CLIENT_KEY）',
      );
    }
    const baseUrl = normalizeBaseUrl(
      this.config.get<string>('LICENSE_BASE_URL') || 'https://cdkf.work/auth',
      this.config.get<string>('NODE_ENV') === 'production',
    );
    return { baseUrl, keyId, clientKey };
  }

  private resolveSignedConfig(): RuntimeLicenseConfig {
    const filePath = this.config.get<string>('LICENSE_CONFIG_FILE') || '/app/data/license-config.json';
    const clientKey = this.config.get<string>('LICENSE_CLIENT_KEY')?.trim();
    if (!clientKey || clientKey === 'your_client_key_here') {
      throw new LicenseConfigurationError('签名锁定模式仍需通过安全环境变量提供 LICENSE_CLIENT_KEY');
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      this.appendAudit('validation_failed', { filePath, reason: 'signed_config_missing' });
      throw new LicenseConfigurationError(`找不到签名授权配置文件: ${filePath}`);
    }
    if (!stat.isFile()) {
      throw new LicenseConfigurationError('签名授权配置路径不是普通文件');
    }
    if (process.platform !== 'win32' && (stat.mode & 0o022) !== 0) {
      throw new LicenseConfigurationError('签名授权配置不能允许用户组或其他用户写入');
    }

    const clientKeySha256 = sha256(clientKey);
    if (
      this.signedConfigCache &&
      this.signedConfigCache.filePath === filePath &&
      this.signedConfigCache.mtimeMs === stat.mtimeMs &&
      this.signedConfigCache.size === stat.size &&
      this.signedConfigCache.clientKeySha256 === clientKeySha256
    ) {
      return this.signedConfigCache.value;
    }

    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const document = JSON.parse(raw) as SignedLicenseConfigDocument;
      const payload = this.validateAndVerifyDocument(document);

      if (!this.safeEqualHex(payload.clientKeySha256, clientKeySha256)) {
        throw new LicenseConfigurationError('LICENSE_CLIENT_KEY 与签名配置中的密钥指纹不一致');
      }

      const envBaseUrl = this.config.get<string>('LICENSE_BASE_URL')?.trim();
      if (envBaseUrl && normalizeBaseUrl(envBaseUrl, true) !== payload.baseUrl) {
        throw new LicenseConfigurationError('检测到 LICENSE_BASE_URL 覆盖值与签名配置不一致');
      }
      const envKeyId = this.config.get<string>('LICENSE_KEY_ID')?.trim();
      if (envKeyId && envKeyId !== payload.sdkKeyId) {
        throw new LicenseConfigurationError('检测到 LICENSE_KEY_ID 覆盖值与签名配置不一致');
      }

      const value = {
        baseUrl: payload.baseUrl,
        keyId: payload.sdkKeyId,
        clientKey,
      };
      this.signedConfigCache = {
        filePath,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        clientKeySha256,
        value,
      };
      this.appendAudit('validation_succeeded', {
        filePath,
        signingKeyId: document.signingKeyId,
        configVersion: payload.configVersion,
        baseUrl: payload.baseUrl,
        sdkKeyId: payload.sdkKeyId,
        configSha256: sha256(raw),
      });
      this.logger.log(
        `已加载签名授权配置 v${payload.configVersion}，签名公钥 ${document.signingKeyId}`,
      );
      return value;
    } catch (error) {
      this.signedConfigCache = null;
      const reason = error instanceof Error ? error.message : String(error);
      this.appendAudit('validation_failed', { filePath, reason });
      throw error instanceof LicenseConfigurationError
        ? error
        : new LicenseConfigurationError(`签名授权配置无效: ${reason}`);
    }
  }

  private validateAndVerifyDocument(
    document: SignedLicenseConfigDocument,
  ): SignedLicenseConfigPayload {
    if (!document || document.signatureAlgorithm !== 'Ed25519') {
      throw new LicenseConfigurationError('签名算法必须为 Ed25519');
    }
    if (!document.signingKeyId || !document.signature || !document.payload) {
      throw new LicenseConfigurationError('签名授权配置缺少必要字段');
    }
    const payload = normalizePayload(document.payload);
    if (payload.schemaVersion !== CONFIG_SCHEMA_VERSION || payload.issuer !== CONFIG_ISSUER) {
      throw new LicenseConfigurationError('签名授权配置的版本或发行方无效');
    }
    if (!Number.isInteger(payload.configVersion) || payload.configVersion < 1) {
      throw new LicenseConfigurationError('签名授权配置版本号无效');
    }
    if (!payload.sdkKeyId || !/^[a-fA-F0-9_-]{8,128}$/.test(payload.sdkKeyId)) {
      throw new LicenseConfigurationError('签名授权配置中的 SDK Key ID 格式无效');
    }
    if (!/^[a-f0-9]{64}$/.test(payload.clientKeySha256)) {
      throw new LicenseConfigurationError('签名授权配置中的客户端密钥指纹无效');
    }
    const issuedAt = new Date(payload.issuedAt).getTime();
    if (!Number.isFinite(issuedAt) || issuedAt > Date.now() + MAX_FUTURE_SKEW_MS) {
      throw new LicenseConfigurationError('签名授权配置签发时间无效');
    }

    const trustedKey = TRUSTED_LICENSE_CONFIG_PUBLIC_KEYS.find(
      (candidate) => candidate.id === document.signingKeyId,
    );
    if (!trustedKey) {
      throw new LicenseConfigurationError('签名授权配置使用了不受信任的公钥');
    }
    const signature = Buffer.from(document.signature, 'base64');
    if (signature.length === 0) {
      throw new LicenseConfigurationError('签名授权配置的签名编码无效');
    }
    const content = canonicalSignedContent({
      signatureAlgorithm: document.signatureAlgorithm,
      signingKeyId: document.signingKeyId,
      payload,
    });
    const verified = crypto.verify(
      null,
      Buffer.from(content, 'utf8'),
      trustedKey.publicKeyPem,
      signature,
    );
    if (!verified) {
      throw new LicenseConfigurationError('签名授权配置验签失败，配置可能被篡改');
    }
    return payload;
  }

  private safeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  }

  private appendAudit(event: string, details: Record<string, unknown>): void {
    const auditPath =
      this.config.get<string>('LICENSE_CONFIG_AUDIT_FILE') ||
      '/app/data/license-config-audit.log';
    try {
      fs.mkdirSync(path.dirname(auditPath), { recursive: true });
      fs.appendFileSync(
        auditPath,
        `${JSON.stringify({ timestamp: new Date().toISOString(), event, ...details })}\n`,
        { mode: 0o600 },
      );
      if (process.platform !== 'win32') fs.chmodSync(auditPath, 0o600);
    } catch (error) {
      this.logger.warn(
        `写入授权配置审计日志失败: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}
