import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId } from '../../common/tenant';
import {
  NavigationSettingsDto,
  SessionSecuritySettingsDto,
  SettingType,
  ThemeSettingsDto,
  THEME_SCHEME_VALUES,
  TwoFactorPolicyDto,
  TWO_FACTOR_MODES,
  type ThemeScheme,
  type TwoFactorMode,
} from './dto';

// 公开设置 key 前缀 (无需认证即可访问)
const PUBLIC_PREFIXES = ['public.', 'site.', 'app.'];
const PROTECTED_PREFIXES = ['webPush.vapid.'];
const NAVIGATION_SETTING_KEY = 'navigation.layout';
const SESSION_SECURITY_SETTING_KEY = 'security.session';
const TWO_FACTOR_SETTING_KEY = 'security.twoFactor';
const THEME_SETTING_KEY = 'site.theme';
const PRODUCT_BRAND_TITLE = '客策 ServHub 客服一体化平台';
const PRODUCT_COLLAPSED_TITLE = '客策 ServHub';
const PRODUCT_LOGIN_SUBTITLE = '一站式客服与工单数字化管理平台';
const PRODUCT_COPYRIGHT = `© ${new Date().getFullYear()} 客策 ServHub. 保留所有权利。`;

export const DEFAULT_SESSION_SECURITY_SETTINGS: SessionSecuritySettingsDto = {
  accessTokenMinutes: 15,
  sessionValidityDays: 7,
  autoRefreshEnabled: true,
  idleLogoutEnabled: true,
  idleTimeoutMinutes: 30,
  allowExternalPasswordLogin: false,
  maxDevicesPerUser: 0,
};

export const DEFAULT_TWO_FACTOR_POLICY: TwoFactorPolicyDto = {
  mode: 'optional',
  enforcedRoles: [],
  emailCodeTtlMinutes: 10,
  maxAttempts: 5,
  emailEnabled: true,
};

const DEFAULT_NAVIGATION_SETTINGS: NavigationSettingsDto = {
  brandTitle: PRODUCT_BRAND_TITLE,
  collapsedTitle: PRODUCT_COLLAPSED_TITLE,
  logoUrl: '',
  logoDarkUrl: '',
  logoSize: 38,
  browserTitle: PRODUCT_BRAND_TITLE,
  faviconUrl: '',
  announcements: [],
  sidebarWidth: 220,
  collapsedWidth: 80,
  defaultCollapsed: false,
  items: [],
  iframePages: [],
  loginSubtitle: PRODUCT_LOGIN_SUBTITLE,
  loginBackgroundUrl: '',
  loginShowDefaultHint: true,
  loginButtonText: '登录',
  agreementVersion: '',
  userAgreementContent: '',
  privacyPolicyContent: '',
  copyrightStatementContent: '',
  helpNotificationSoundAttachmentId: '',
  ticketNotificationSoundAttachmentId: '',
  announcementNotificationSoundAttachmentId: '',
  todoNotificationSoundAttachmentId: '',
  ticketReminderSoundAttachmentId: '',
  copyright: PRODUCT_COPYRIGHT,
};

export const DEFAULT_THEME_SETTINGS: ThemeSettingsDto = {
  scheme: 'current',
};

function isLegacyBranding(value: unknown): boolean {
  return typeof value === 'string' && /easy\s*gan\s*gan/i.test(value);
}

function normalizeBrandTitle(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.trim() || isLegacyBranding(value)) {
    return fallback;
  }
  return value.trim();
}

function normalizeLegacyText(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || isLegacyBranding(value)) return fallback;
  return value;
}

function isPublicKey(key: string): boolean {
  return PUBLIC_PREFIXES.some((p) => key.startsWith(p));
}

function isProtectedKey(key: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => key.startsWith(prefix));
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
    const setting = await this.prisma.setting.findFirst({ where: { key } });
    if (!setting) return defaultValue;
    return this.castValue(setting.value, setting.type) as T;
  }

  // 设置值 (供其他模块调用)
  async set(key: string, value: unknown, type?: string): Promise<void> {
    const finalType: SettingType = (type as SettingType) ?? this.inferType(value);
    const serialized = this.serializeValue(value, finalType);

    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key } },
      create: { key, value: serialized, type: finalType },
      update: { value: serialized, type: finalType },
    });
  }
  async getAll(): Promise<Array<{ key: string; value: unknown; type: string }>> {
    const settings = await this.prisma.setting.findMany();
    return settings.filter((setting) => !isProtectedKey(setting.key)).map((s) => ({
      key: s.key,
      value: this.castValue(s.value, s.type),
      type: s.type,
    }));
  }
  async getOne(key: string) {
    if (isProtectedKey(key)) throw new NotFoundException(`设置项 "${key}" 不存在`);
    const setting = await this.prisma.setting.findFirst({ where: { key } });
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
    if (isProtectedKey(key)) throw new BadRequestException('该系统密钥不允许手动修改');
    // 若未指定 type, 沿用已存在记录的 type, 否则默认 string
    let finalType: SettingType;
    if (type) {
      finalType = type;
    } else {
      const existing = await this.prisma.setting.findFirst({ where: { key } });
      finalType = (existing?.type as SettingType) ?? 'string';
    }

    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key } },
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
    if (isProtectedKey(key)) throw new BadRequestException('该系统密钥不允许删除');
    const setting = await this.prisma.setting.findFirst({ where: { key } });
    if (!setting) {
      throw new NotFoundException(`设置项 "${key}" 不存在`);
    }
    await this.prisma.setting.deleteMany({ where: { key } });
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
    const savedObject = saved && typeof saved === 'object' ? saved : {};
    return {
      ...DEFAULT_NAVIGATION_SETTINGS,
      ...savedObject,
      brandTitle: normalizeBrandTitle(savedObject.brandTitle, PRODUCT_BRAND_TITLE),
      collapsedTitle: normalizeBrandTitle(savedObject.collapsedTitle, PRODUCT_COLLAPSED_TITLE),
      logoUrl: typeof saved?.logoUrl === 'string' ? saved.logoUrl : '',
      logoDarkUrl: typeof saved?.logoDarkUrl === 'string' ? saved.logoDarkUrl : '',
      logoSize: Number.isFinite(Number(saved?.logoSize))
        ? Math.min(80, Math.max(20, Number(saved?.logoSize)))
        : DEFAULT_NAVIGATION_SETTINGS.logoSize,
      browserTitle: normalizeBrandTitle(savedObject.browserTitle, PRODUCT_BRAND_TITLE),
      faviconUrl: typeof saved?.faviconUrl === 'string' ? saved.faviconUrl : '',
      announcements: Array.isArray(saved?.announcements) ? saved.announcements : [],
      items: Array.isArray(saved?.items) ? saved.items : [],
      iframePages: Array.isArray(saved?.iframePages) ? saved.iframePages : [],
      loginSubtitle: typeof savedObject.loginSubtitle === 'string' ? savedObject.loginSubtitle : PRODUCT_LOGIN_SUBTITLE,
      loginBackgroundUrl: typeof saved?.loginBackgroundUrl === 'string' ? saved.loginBackgroundUrl : '',
      loginShowDefaultHint: saved?.loginShowDefaultHint ?? true,
      loginButtonText: typeof saved?.loginButtonText === 'string' ? saved.loginButtonText : DEFAULT_NAVIGATION_SETTINGS.loginButtonText,
      agreementVersion: typeof saved?.agreementVersion === 'string' ? saved.agreementVersion : '',
      userAgreementContent: typeof saved?.userAgreementContent === 'string' ? saved.userAgreementContent : '',
      privacyPolicyContent: typeof saved?.privacyPolicyContent === 'string' ? saved.privacyPolicyContent : '',
      copyrightStatementContent: typeof saved?.copyrightStatementContent === 'string' ? saved.copyrightStatementContent : '',
      helpNotificationSoundAttachmentId: typeof saved?.helpNotificationSoundAttachmentId === 'string' ? saved.helpNotificationSoundAttachmentId : '',
      ticketNotificationSoundAttachmentId: typeof saved?.ticketNotificationSoundAttachmentId === 'string' ? saved.ticketNotificationSoundAttachmentId : '',
      announcementNotificationSoundAttachmentId: typeof saved?.announcementNotificationSoundAttachmentId === 'string' ? saved.announcementNotificationSoundAttachmentId : '',
      todoNotificationSoundAttachmentId: typeof saved?.todoNotificationSoundAttachmentId === 'string' ? saved.todoNotificationSoundAttachmentId : '',
      ticketReminderSoundAttachmentId: typeof saved?.ticketReminderSoundAttachmentId === 'string' ? saved.ticketReminderSoundAttachmentId : '',
      copyright: normalizeLegacyText(savedObject.copyright, PRODUCT_COPYRIGHT),
    };
  }

  async updateNavigationSettings(
    settings: NavigationSettingsDto,
  ): Promise<NavigationSettingsDto> {
    const normalized: NavigationSettingsDto = {
      ...settings,
      brandTitle: normalizeBrandTitle(settings.brandTitle, PRODUCT_BRAND_TITLE),
      collapsedTitle: normalizeBrandTitle(settings.collapsedTitle, PRODUCT_COLLAPSED_TITLE),
      logoUrl: settings.logoUrl ?? '',
      logoSize: settings.logoSize ?? DEFAULT_NAVIGATION_SETTINGS.logoSize,
      browserTitle: normalizeBrandTitle(settings.browserTitle, PRODUCT_BRAND_TITLE),
      faviconUrl: settings.faviconUrl ?? '',
      announcements: settings.announcements ?? [],
      items: settings.items ?? [],
      iframePages: settings.iframePages ?? [],
      loginSubtitle: settings.loginSubtitle ?? PRODUCT_LOGIN_SUBTITLE,
      loginBackgroundUrl: settings.loginBackgroundUrl ?? '',
      loginShowDefaultHint: settings.loginShowDefaultHint ?? true,
      loginButtonText: settings.loginButtonText ?? DEFAULT_NAVIGATION_SETTINGS.loginButtonText,
      agreementVersion: settings.agreementVersion ?? '',
      userAgreementContent: settings.userAgreementContent ?? '',
      privacyPolicyContent: settings.privacyPolicyContent ?? '',
      copyrightStatementContent: settings.copyrightStatementContent ?? '',
      helpNotificationSoundAttachmentId: settings.helpNotificationSoundAttachmentId ?? '',
      ticketNotificationSoundAttachmentId: settings.ticketNotificationSoundAttachmentId ?? '',
      announcementNotificationSoundAttachmentId: settings.announcementNotificationSoundAttachmentId ?? '',
      todoNotificationSoundAttachmentId: settings.todoNotificationSoundAttachmentId ?? '',
      ticketReminderSoundAttachmentId: settings.ticketReminderSoundAttachmentId ?? '',
      copyright: normalizeLegacyText(settings.copyright, PRODUCT_COPYRIGHT),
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
      allowExternalPasswordLogin:
        typeof saved?.allowExternalPasswordLogin === 'boolean'
          ? saved.allowExternalPasswordLogin
          : DEFAULT_SESSION_SECURITY_SETTINGS.allowExternalPasswordLogin,
      maxDevicesPerUser: this.clampInteger(
        saved?.maxDevicesPerUser,
        0,
        50,
        DEFAULT_SESSION_SECURITY_SETTINGS.maxDevicesPerUser ?? 0,
      ),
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
      allowExternalPasswordLogin: Boolean(settings.allowExternalPasswordLogin),
      maxDevicesPerUser: this.clampInteger(settings.maxDevicesPerUser, 0, 50, 0),
    };
    await this.set(SESSION_SECURITY_SETTING_KEY, normalized, 'json');
    this.sessionSecurityCache = { value: normalized, expiresAt: Date.now() + 5_000 };
    return normalized;
  }

  /** 两步验证策略：全局开关 + 按角色强制 + 验证码有效期 */
  async getTwoFactorPolicy(): Promise<TwoFactorPolicyDto> {
    const saved = await this.get<Partial<TwoFactorPolicyDto>>(TWO_FACTOR_SETTING_KEY, {});
    const mode: TwoFactorMode = TWO_FACTOR_MODES.includes(saved?.mode as TwoFactorMode)
      ? (saved?.mode as TwoFactorMode)
      : DEFAULT_TWO_FACTOR_POLICY.mode;
    return {
      mode,
      enforcedRoles: Array.isArray(saved?.enforcedRoles)
        ? saved.enforcedRoles.map((item) => String(item)).filter(Boolean)
        : DEFAULT_TWO_FACTOR_POLICY.enforcedRoles,
      emailCodeTtlMinutes: this.clampInteger(
        saved?.emailCodeTtlMinutes,
        1,
        30,
        DEFAULT_TWO_FACTOR_POLICY.emailCodeTtlMinutes,
      ),
      maxAttempts: this.clampInteger(saved?.maxAttempts, 3, 10, DEFAULT_TWO_FACTOR_POLICY.maxAttempts),
      emailEnabled:
        typeof saved?.emailEnabled === 'boolean'
          ? saved.emailEnabled
          : DEFAULT_TWO_FACTOR_POLICY.emailEnabled,
    };
  }

  async updateTwoFactorPolicy(settings: TwoFactorPolicyDto): Promise<TwoFactorPolicyDto> {
    const normalized: TwoFactorPolicyDto = {
      mode: TWO_FACTOR_MODES.includes(settings.mode) ? settings.mode : DEFAULT_TWO_FACTOR_POLICY.mode,
      enforcedRoles: (Array.isArray(settings.enforcedRoles) ? settings.enforcedRoles : [])
        .map((item) => String(item).trim())
        .filter(Boolean)
        .slice(0, 50),
      emailCodeTtlMinutes: this.clampInteger(
        settings.emailCodeTtlMinutes,
        1,
        30,
        DEFAULT_TWO_FACTOR_POLICY.emailCodeTtlMinutes,
      ),
      maxAttempts: this.clampInteger(settings.maxAttempts, 3, 10, DEFAULT_TWO_FACTOR_POLICY.maxAttempts),
      emailEnabled: settings.emailEnabled !== false,
    };
    await this.set(TWO_FACTOR_SETTING_KEY, normalized, 'json');
    this.sessionSecurityCache = null;
    return normalized;
  }

  async getThemeSettings(): Promise<ThemeSettingsDto> {
    const saved = await this.get<Partial<ThemeSettingsDto>>(THEME_SETTING_KEY, {});
    const scheme = THEME_SCHEME_VALUES.includes(saved?.scheme as ThemeScheme)
      ? (saved?.scheme as ThemeScheme)
      : DEFAULT_THEME_SETTINGS.scheme;
    return { scheme };
  }

  async updateThemeSettings(settings: ThemeSettingsDto): Promise<ThemeSettingsDto> {
    const normalized: ThemeSettingsDto = {
      scheme: THEME_SCHEME_VALUES.includes(settings?.scheme as ThemeScheme)
        ? (settings.scheme as ThemeScheme)
        : DEFAULT_THEME_SETTINGS.scheme,
    };
    await this.set(THEME_SETTING_KEY, normalized, 'json');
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
