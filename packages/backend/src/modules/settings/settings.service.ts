import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  NavigationSettingsDto,
  SessionSecuritySettingsDto,
  SettingType,
} from './dto';

// 公开设置 key 前缀 (无需认证即可访问)
const PUBLIC_PREFIXES = ['public.', 'site.', 'app.'];
const NAVIGATION_SETTING_KEY = 'navigation.layout';
const SESSION_SECURITY_SETTING_KEY = 'security.session';

export const DEFAULT_SESSION_SECURITY_SETTINGS: SessionSecuritySettingsDto = {
  accessTokenMinutes: 15,
  sessionValidityDays: 7,
  autoRefreshEnabled: true,
  idleLogoutEnabled: true,
  idleTimeoutMinutes: 30,
  singleDeviceLogin: true,
};

const DEFAULT_NAVIGATION_SETTINGS: NavigationSettingsDto = {
  brandTitle: 'ServHub',
  collapsedTitle: 'ServHub',
  logoUrl: '',
  logoDarkUrl: '',
  logoSize: 38,
  browserTitle: 'ServHub',
  faviconUrl: '',
  announcements: [],
  sidebarWidth: 220,
  collapsedWidth: 80,
  defaultCollapsed: false,
  items: [],
  iframePages: [],
  loginSubtitle: 'Internal workbench & ticketing platform',
  loginBackgroundUrl: '',
  loginShowDefaultHint: true,
  loginButtonText: '登录',
  agreementVersion: '',
  userAgreementContent: '',
  privacyPolicyContent: '',
  copyrightStatementContent: '',
  helpNotificationSoundAttachmentId: '',
  ticketNotificationSoundAttachmentId: '',
  copyright: '',
};

function isPublicKey(key: string): boolean {
  return PUBLIC_PREFIXES.some((p) => key.startsWith(p));
}

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  private sessionSecurityCache:
    | { value: SessionSecuritySettingsDto; expiresAt: number }
    | null = null;

  constructor(private readonly prisma: PrismaService) {}
  private castValue(rawValue: string, type: string): unknown {
    switch (type) {
      case 'number': {
        const n = Number(rawValue);
        return Number.isNaN(n) ? 0 : n;
      }
      case 'boolean':
        return rawValue === 'true' || rawValue === '1';
      case 'json':
        try {
          return JSON.parse(rawValue);
        } catch {
          return null;
        }
      case 'string':
      default:
        return rawValue;
    }
  }

  // 推断类型
  private inferType(value: unknown): SettingType {
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return 'number';
    if (typeof value === 'object' && value !== null) return 'json';
    return 'string';
  }

  // 序列化值为字符串
  private serializeValue(value: unknown, type: SettingType): string {
    switch (type) {
      case 'json':
        return JSON.stringify(value);
      case 'boolean':
        return value ? 'true' : 'false';
      case 'number':
        return String(value);
      case 'string':
      default:
        return value == null ? '' : String(value);
    }
  }
  async get<T>(key: string, defaultValue: T): Promise<T> {
    const setting = await this.prisma.setting.findUnique({ where: { key } });
    if (!setting) return defaultValue;
    return this.castValue(setting.value, setting.type) as T;
  }

  // 设置值 (供其他模块调用)
  async set(key: string, value: unknown, type?: string): Promise<void> {
    const finalType: SettingType = (type as SettingType) ?? this.inferType(value);
    const serialized = this.serializeValue(value, finalType);

    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: serialized, type: finalType },
      update: { value: serialized, type: finalType },
    });
  }
  async getAll(): Promise<Array<{ key: string; value: unknown; type: string }>> {
    const settings = await this.prisma.setting.findMany();
    return settings.map((s) => ({
      key: s.key,
      value: this.castValue(s.value, s.type),
      type: s.type,
    }));
  }
  async getOne(key: string) {
    const setting = await this.prisma.setting.findUnique({ where: { key } });
    if (!setting) {
      throw new NotFoundException(`设置项 "${key}" 不存在`);
    }
    return {
      key: setting.key,
      value: this.castValue(setting.value, setting.type),
      type: setting.type,
    };
  }
  async update(key: string, value: string, type?: SettingType) {
    // 若未指定 type, 沿用已存在记录的 type, 否则默认 string
    let finalType: SettingType;
    if (type) {
      finalType = type;
    } else {
      const existing = await this.prisma.setting.findUnique({ where: { key } });
      finalType = (existing?.type as SettingType) ?? 'string';
    }

    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value, type: finalType },
      update: { value, type: finalType },
    });

    return {
      key,
      value: this.castValue(value, finalType),
      type: finalType,
    };
  }
  async remove(key: string) {
    const setting = await this.prisma.setting.findUnique({ where: { key } });
    if (!setting) {
      throw new NotFoundException(`设置项 "${key}" 不存在`);
    }
    await this.prisma.setting.delete({ where: { key } });
    return { success: true, message: '设置已删除' };
  }
  async getPublicSettings(): Promise<Record<string, unknown>> {
    const all = await this.getAll();
    const result: Record<string, unknown> = {};
    for (const item of all) {
      if (isPublicKey(item.key)) {
        result[item.key] = item.value;
      }
    }
    return result;
  }

  async getPublicBranding() {
    const navigation = await this.getNavigationSettings();
    return {
      brandTitle: navigation.brandTitle,
      browserTitle: navigation.browserTitle || navigation.brandTitle,
      logoUrl: navigation.logoUrl || '',
      logoDarkUrl: navigation.logoDarkUrl || '',
      faviconUrl: navigation.faviconUrl || navigation.logoUrl || '',
      loginSubtitle: navigation.loginSubtitle || '',
      loginBackgroundUrl: navigation.loginBackgroundUrl || '',
      loginShowDefaultHint: navigation.loginShowDefaultHint ?? true,
      loginButtonText: navigation.loginButtonText || '登录',
      agreementVersion: navigation.agreementVersion || '',
      userAgreementContent: navigation.userAgreementContent || '',
      privacyPolicyContent: navigation.privacyPolicyContent || '',
      copyrightStatementContent: navigation.copyrightStatementContent || '',
      copyright: navigation.copyright || '',
    };
  }

  async getNavigationSettings(): Promise<NavigationSettingsDto> {
    const saved = await this.get<Partial<NavigationSettingsDto>>(
      NAVIGATION_SETTING_KEY,
      {},
    );
    return {
      ...DEFAULT_NAVIGATION_SETTINGS,
      ...(saved && typeof saved === 'object' ? saved : {}),
      logoUrl: typeof saved?.logoUrl === 'string' ? saved.logoUrl : '',
      logoDarkUrl: typeof saved?.logoDarkUrl === 'string' ? saved.logoDarkUrl : '',
      logoSize: Number.isFinite(Number(saved?.logoSize))
        ? Math.min(80, Math.max(20, Number(saved?.logoSize)))
        : DEFAULT_NAVIGATION_SETTINGS.logoSize,
      browserTitle: typeof saved?.browserTitle === 'string' ? saved.browserTitle : DEFAULT_NAVIGATION_SETTINGS.browserTitle,
      faviconUrl: typeof saved?.faviconUrl === 'string' ? saved.faviconUrl : '',
      announcements: Array.isArray(saved?.announcements) ? saved.announcements : [],
      items: Array.isArray(saved?.items) ? saved.items : [],
      iframePages: Array.isArray(saved?.iframePages) ? saved.iframePages : [],
      loginSubtitle: typeof saved?.loginSubtitle === 'string' ? saved.loginSubtitle : DEFAULT_NAVIGATION_SETTINGS.loginSubtitle,
      loginBackgroundUrl: typeof saved?.loginBackgroundUrl === 'string' ? saved.loginBackgroundUrl : '',
      loginShowDefaultHint: saved?.loginShowDefaultHint ?? true,
      loginButtonText: typeof saved?.loginButtonText === 'string' ? saved.loginButtonText : DEFAULT_NAVIGATION_SETTINGS.loginButtonText,
      agreementVersion: typeof saved?.agreementVersion === 'string' ? saved.agreementVersion : '',
      userAgreementContent: typeof saved?.userAgreementContent === 'string' ? saved.userAgreementContent : '',
      privacyPolicyContent: typeof saved?.privacyPolicyContent === 'string' ? saved.privacyPolicyContent : '',
      copyrightStatementContent: typeof saved?.copyrightStatementContent === 'string' ? saved.copyrightStatementContent : '',
      helpNotificationSoundAttachmentId: typeof saved?.helpNotificationSoundAttachmentId === 'string' ? saved.helpNotificationSoundAttachmentId : '',
      ticketNotificationSoundAttachmentId: typeof saved?.ticketNotificationSoundAttachmentId === 'string' ? saved.ticketNotificationSoundAttachmentId : '',
      copyright: typeof saved?.copyright === 'string' ? saved.copyright : '',
    };
  }

  async updateNavigationSettings(
    settings: NavigationSettingsDto,
  ): Promise<NavigationSettingsDto> {
    const normalized: NavigationSettingsDto = {
      ...settings,
      logoUrl: settings.logoUrl ?? '',
      logoSize: settings.logoSize ?? DEFAULT_NAVIGATION_SETTINGS.logoSize,
      browserTitle: settings.browserTitle ?? DEFAULT_NAVIGATION_SETTINGS.browserTitle,
      faviconUrl: settings.faviconUrl ?? '',
      announcements: settings.announcements ?? [],
      items: settings.items ?? [],
      iframePages: settings.iframePages ?? [],
      loginSubtitle: settings.loginSubtitle ?? DEFAULT_NAVIGATION_SETTINGS.loginSubtitle,
      loginBackgroundUrl: settings.loginBackgroundUrl ?? '',
      loginShowDefaultHint: settings.loginShowDefaultHint ?? true,
      loginButtonText: settings.loginButtonText ?? DEFAULT_NAVIGATION_SETTINGS.loginButtonText,
      agreementVersion: settings.agreementVersion ?? '',
      userAgreementContent: settings.userAgreementContent ?? '',
      privacyPolicyContent: settings.privacyPolicyContent ?? '',
      copyrightStatementContent: settings.copyrightStatementContent ?? '',
      helpNotificationSoundAttachmentId: settings.helpNotificationSoundAttachmentId ?? '',
      ticketNotificationSoundAttachmentId: settings.ticketNotificationSoundAttachmentId ?? '',
      copyright: settings.copyright ?? '',
    };
    await this.set(NAVIGATION_SETTING_KEY, normalized, 'json');
    return normalized;
  }

  async getSessionSecuritySettings(): Promise<SessionSecuritySettingsDto> {
    if (this.sessionSecurityCache && this.sessionSecurityCache.expiresAt > Date.now()) {
      return this.sessionSecurityCache.value;
    }
    const saved = await this.get<Partial<SessionSecuritySettingsDto>>(
      SESSION_SECURITY_SETTING_KEY,
      {},
    );
    const normalized = {
      accessTokenMinutes: this.clampInteger(
        saved?.accessTokenMinutes,
        5,
        1440,
        DEFAULT_SESSION_SECURITY_SETTINGS.accessTokenMinutes,
      ),
      sessionValidityDays: this.clampInteger(
        saved?.sessionValidityDays,
        1,
        30,
        DEFAULT_SESSION_SECURITY_SETTINGS.sessionValidityDays,
      ),
      autoRefreshEnabled:
        typeof saved?.autoRefreshEnabled === 'boolean'
          ? saved.autoRefreshEnabled
          : DEFAULT_SESSION_SECURITY_SETTINGS.autoRefreshEnabled,
      idleLogoutEnabled:
        typeof saved?.idleLogoutEnabled === 'boolean'
          ? saved.idleLogoutEnabled
          : DEFAULT_SESSION_SECURITY_SETTINGS.idleLogoutEnabled,
      idleTimeoutMinutes: this.clampInteger(
        saved?.idleTimeoutMinutes,
        5,
        1440,
        DEFAULT_SESSION_SECURITY_SETTINGS.idleTimeoutMinutes,
      ),
      singleDeviceLogin:
        typeof saved?.singleDeviceLogin === 'boolean'
          ? saved.singleDeviceLogin
          : DEFAULT_SESSION_SECURITY_SETTINGS.singleDeviceLogin,
    };
    this.sessionSecurityCache = { value: normalized, expiresAt: Date.now() + 5_000 };
    return normalized;
  }

  async updateSessionSecuritySettings(
    settings: SessionSecuritySettingsDto,
  ): Promise<SessionSecuritySettingsDto> {
    const normalized: SessionSecuritySettingsDto = {
      accessTokenMinutes: this.clampInteger(settings.accessTokenMinutes, 5, 1440, 15),
      sessionValidityDays: this.clampInteger(settings.sessionValidityDays, 1, 30, 7),
      autoRefreshEnabled: Boolean(settings.autoRefreshEnabled),
      idleLogoutEnabled: Boolean(settings.idleLogoutEnabled),
      idleTimeoutMinutes: this.clampInteger(settings.idleTimeoutMinutes, 5, 1440, 30),
      singleDeviceLogin: Boolean(settings.singleDeviceLogin),
    };
    await this.set(SESSION_SECURITY_SETTING_KEY, normalized, 'json');
    this.sessionSecurityCache = { value: normalized, expiresAt: Date.now() + 5_000 };
    return normalized;
  }

  private clampInteger(
    value: unknown,
    min: number,
    max: number,
    fallback: number,
  ): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  }
}
