import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId } from '../../common/tenant';
import * as XLSX from 'xlsx';
import {
  NavigationSettingsDto,
  SessionSecuritySettingsDto,
  SettingType,
  ThemeSettingsDto,
  THEME_SCHEME_VALUES,
  TwoFactorPolicyDto,
  TWO_FACTOR_MODES,
  IFRAME_PAGE_KEY_PATTERN,
  IFRAME_PAGE_GROUP_PATTERN,
  type ThemeScheme,
  type TwoFactorMode,
} from './dto';

// 公开设置 key 前缀 (无需认证即可访问)
const PUBLIC_PREFIXES = ['public.', 'site.', 'app.'];
const PROTECTED_PREFIXES = ['webPush.vapid.'];
const NAVIGATION_SETTING_KEY = 'navigation.layout';

// ── iframe 页面 Excel 批量导入 ──
// 表头同时接受中文与英文字段名，便于运维直接改模板
const IFRAME_IMPORT_COLUMNS = [
  { key: 'key', label: '页面标识', required: true, hint: '小写字母开头，2-40 位，可含数字、下划线、短横线，例如 ops-board' },
  { key: 'name', label: '页面名称', required: true, hint: '显示在侧边栏的名称，例如 运营看板' },
  { key: 'url', label: '访问网址', required: true, hint: '必须以 http:// 或 https:// 开头' },
  { key: 'group', label: '所在分组', required: false, hint: '一级导航 / 实体分组 / 数据看板分组 / 效能分析分组 / HRMS 分组 / 工作协作分组 / 管理分组，留空为一级导航' },
  { key: 'sortOrder', label: '排序', required: false, hint: '数字，越小越靠前；留空自动排到分组末尾' },
  { key: 'icon', label: '图标', required: false, hint: '链接 / 地球 / 文件 / 应用 / 看板，留空为地球' },
  { key: 'enabled', label: '是否启用', required: false, hint: '是 / 否，留空为是' },
  { key: 'accessMode', label: '访问范围', required: false, hint: '全部 / 管理员 / 指定角色，留空为全部' },
  { key: 'allowedRoles', label: '允许角色', required: false, hint: '访问范围为「指定角色」时填写，多个用逗号分隔，可填角色名称或标识' },
  { key: 'allowFullscreen', label: '允许全屏', required: false, hint: '是 / 否，留空为是' },
  { key: 'sandbox', label: '沙箱模式', required: false, hint: '是 / 否，留空为否' },
  { key: 'compatibilityMode', label: '兼容模式', required: false, hint: '是 / 否，留空为否；目标站点拒绝 iframe 时开启' },
] as const;

const IFRAME_GROUP_ALIASES: Record<string, string> = {
  '一级导航': 'root',
  '根导航': 'root',
  '实体分组': 'entities',
  '实体': 'entities',
  '数据看板分组': 'bi',
  '数据看板': 'bi',
  '看板分组': 'bi',
  '效能分析分组': 'analysis',
  '效能分析': 'analysis',
  'HRMS 分组': 'hrms',
  'HRMS分组': 'hrms',
  '人事分组': 'hrms',
  '工作协作分组': 'collab',
  '工作协作': 'collab',
  '管理分组': 'admin',
  '管理': 'admin',
};

const IFRAME_ICON_ALIASES: Record<string, string> = {
  '链接': 'link',
  'link': 'link',
  '地球': 'global',
  '全球': 'global',
  'global': 'global',
  '文件': 'file',
  'file': 'file',
  '应用': 'app',
  'app': 'app',
  '看板': 'dashboard',
  'dashboard': 'dashboard',
};

const IFRAME_ACCESS_ALIASES: Record<string, string> = {
  '全部': 'all',
  '所有人': 'all',
  'all': 'all',
  '管理员': 'admin',
  'admin': 'admin',
  '指定角色': 'roles',
  '按角色': 'roles',
  'roles': 'roles',
};

/** 是/否 解析：留空走默认值，无法识别时报错由调用方处理 */
function parseChineseBoolean(value: unknown, fallback: boolean): boolean | null {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return fallback;
  if (['是', 'y', 'yes', 'true', '1', '启用', '开启', '开'].includes(text)) return true;
  if (['否', 'n', 'no', 'false', '0', '停用', '关闭', '关'].includes(text)) return false;
  return null;
}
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

  /** iframe 页面导入模板：表头 + 填写说明两个工作表 */
  async getIframeImportTemplate(): Promise<{
    filename: string;
    content: Buffer;
    mimeType: string;
  }> {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      IFRAME_IMPORT_COLUMNS.map((column) => column.label),
    ]);
    sheet['!cols'] = IFRAME_IMPORT_COLUMNS.map((column) => ({
      wch: Math.max(14, column.label.length * 2 + 6),
    }));
    // 冻结首行，方便逐行填写
    sheet['!freeze'] = { xSplit: '0', ySplit: '1' };
    XLSX.utils.book_append_sheet(workbook, sheet, 'iframe页面');

    const guideRows = [
      ['字段', '是否必填', '填写说明'],
      ...IFRAME_IMPORT_COLUMNS.map((column) => [
        column.label,
        column.required ? '必填' : '选填',
        column.hint,
      ]),
      [],
      ['导入规则', '', '按「页面标识」匹配：已存在则更新该项配置，不存在则新增'],
      ['导入规则', '', '同一文件内页面标识重复时，后面的行会覆盖前面的行'],
      ['导入规则', '', '校验不通过的行会被跳过，导入结果里会列出原因'],
      ['示例', '', 'ops-board | 运营看板 | https://bi.example.com/dashboard | 数据看板分组 | 10 | 看板 | 是 | 全部 | | 是 | 否 | 否'],
    ];
    const guide = XLSX.utils.aoa_to_sheet(guideRows);
    guide['!cols'] = [{ wch: 14 }, { wch: 10 }, { wch: 90 }];
    XLSX.utils.book_append_sheet(workbook, guide, '填写说明');

    const content = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return {
      filename: 'iframe页面_导入模板.xlsx',
      content,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  /**
   * 批量导入 iframe 页面配置。
   * 以「页面标识」为唯一键：存在则更新，不存在则新增，校验失败逐行跳过并给出原因。
   */
  async importIframePages(buffer: Buffer): Promise<{
    total: number;
    created: number;
    updated: number;
    skipped: number;
    rows: Array<{
      row: number;
      key: string;
      name: string;
      action: 'created' | 'updated' | 'skipped';
      message?: string;
    }>;
  }> {
    let workbook: ReturnType<typeof XLSX.read>;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer' });
    } catch {
      throw new BadRequestException('无法解析该文件，请使用 .xlsx 或 .xls 格式');
    }
    const sheetName = workbook.SheetNames[0];
    const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
    if (!sheet) throw new BadRequestException('Excel 中没有可读取的工作表');

    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
      raw: false,
    });
    if (!rawRows.length) throw new BadRequestException('Excel 中没有数据行');

    const settings = await this.getNavigationSettings();
    const pages = [...(settings.iframePages ?? [])];

    // 角色名称 / 标识 → 角色标识（iframe 配置里存的是 role.name）
    const roles = await this.prisma.role.findMany({ select: { name: true, label: true } });
    const roleAlias = new Map<string, string>();
    for (const role of roles) {
      roleAlias.set(role.name.toLowerCase(), role.name);
      if (role.label) roleAlias.set(role.label.toLowerCase(), role.name);
    }

    const maxSortByGroup = new Map<string, number>();
    for (const page of pages) {
      maxSortByGroup.set(
        page.group,
        Math.max(maxSortByGroup.get(page.group) ?? -10, Number(page.sortOrder) || 0),
      );
    }

    const rows: Array<{
      row: number;
      key: string;
      name: string;
      action: 'created' | 'updated' | 'skipped';
      message?: string;
    }> = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;

    rawRows.forEach((raw, index) => {
      const rowNo = index + 2;
      // 表头兼容中英文
      const pick = (...names: string[]): string => {
        for (const name of names) {
          const value = raw[name];
          if (value !== undefined && value !== null && String(value).trim() !== '') {
            return String(value).trim();
          }
        }
        return '';
      };

      const key = pick('页面标识', 'key', '标识');
      const name = pick('页面名称', 'name', '名称');
      const url = pick('访问网址', 'url', '网址', '地址');
      const groupRaw = pick('所在分组', 'group', '分组');
      const sortRaw = pick('排序', 'sortOrder');
      const iconRaw = pick('图标', 'icon');
      const enabledRaw = pick('是否启用', 'enabled', '启用');
      const accessRaw = pick('访问范围', 'accessMode');
      const rolesRaw = pick('允许角色', 'allowedRoles');
      const fullscreenRaw = pick('允许全屏', 'allowFullscreen');
      const sandboxRaw = pick('沙箱模式', 'sandbox');
      const compatRaw = pick('兼容模式', 'compatibilityMode');

      const fail = (message: string) => {
        skipped += 1;
        rows.push({ row: rowNo, key, name, action: 'skipped', message });
      };

      if (!key || !name || !url) {
        fail('页面标识、页面名称、访问网址为必填项');
        return;
      }
      if (!IFRAME_PAGE_KEY_PATTERN.test(key)) {
        fail('页面标识格式不正确：需小写字母开头，2-40 位，仅含小写字母、数字、下划线或短横线');
        return;
      }
      if (!/^https?:\/\/[^\s]+$/i.test(url)) {
        fail('访问网址必须以 http:// 或 https:// 开头');
        return;
      }
      if (name.length > 50) {
        fail('页面名称不能超过 50 个字符');
        return;
      }

      let group = groupRaw ? (IFRAME_GROUP_ALIASES[groupRaw] ?? groupRaw.toLowerCase()) : 'root';
      if (!IFRAME_PAGE_GROUP_PATTERN.test(group)) {
        fail(`所在分组「${groupRaw}」无法识别，请填写一级导航 / 实体分组 / 数据看板分组 / 效能分析分组 / HRMS 分组 / 工作协作分组 / 管理分组`);
        return;
      }

      const icon = iconRaw ? IFRAME_ICON_ALIASES[iconRaw] ?? iconRaw.toLowerCase() : 'global';
      if (!['link', 'global', 'file', 'app', 'dashboard'].includes(icon)) {
        fail(`图标「${iconRaw}」无法识别，可用：链接 / 地球 / 文件 / 应用 / 看板`);
        return;
      }

      const enabled = parseChineseBoolean(enabledRaw, true);
      const allowFullscreen = parseChineseBoolean(fullscreenRaw, true);
      const sandbox = parseChineseBoolean(sandboxRaw, false);
      const compatibilityMode = parseChineseBoolean(compatRaw, false);
      if (enabled === null || allowFullscreen === null || sandbox === null || compatibilityMode === null) {
        fail('是否启用 / 允许全屏 / 沙箱模式 / 兼容模式 只能填「是」或「否」');
        return;
      }

      const accessMode = accessRaw ? IFRAME_ACCESS_ALIASES[accessRaw] ?? accessRaw.toLowerCase() : 'all';
      if (!['all', 'admin', 'roles'].includes(accessMode)) {
        fail(`访问范围「${accessRaw}」无法识别，可用：全部 / 管理员 / 指定角色`);
        return;
      }
      let allowedRoles: string[] = [];
      if (accessMode === 'roles') {
        const parts = rolesRaw.split(/[,，;；\s]+/).map((item) => item.trim()).filter(Boolean);
        const unknown: string[] = [];
        allowedRoles = parts.map((part) => {
          const resolved = roleAlias.get(part.toLowerCase());
          if (!resolved) unknown.push(part);
          return resolved ?? '';
        }).filter(Boolean);
        if (unknown.length) {
          fail(`允许角色中这些角色不存在：${unknown.join('、')}`);
          return;
        }
        if (!allowedRoles.length) {
          fail('访问范围为「指定角色」时必须填写允许角色');
          return;
        }
      }

      let sortOrder: number;
      if (sortRaw) {
        const parsed = Number(sortRaw);
        if (!Number.isFinite(parsed)) {
          fail('排序必须是数字');
          return;
        }
        sortOrder = Math.max(-1000, Math.min(1000, Math.round(parsed)));
      } else {
        sortOrder = (maxSortByGroup.get(group) ?? -10) + 10;
      }
      maxSortByGroup.set(group, Math.max(maxSortByGroup.get(group) ?? -10, sortOrder));

      const nextPage = {
        key,
        name,
        url,
        icon: icon as 'link' | 'global' | 'file' | 'app' | 'dashboard',
        group,
        sortOrder,
        enabled,
        adminOnly: accessMode === 'admin',
        accessMode: accessMode as 'all' | 'admin' | 'roles',
        allowedRoles,
        sandbox,
        allowFullscreen,
        compatibilityMode,
      };

      const existingIndex = pages.findIndex((page) => page.key === key);
      if (existingIndex >= 0) {
        pages[existingIndex] = { ...pages[existingIndex], ...nextPage };
        updated += 1;
        rows.push({ row: rowNo, key, name, action: 'updated' });
      } else {
        pages.push(nextPage);
        created += 1;
        rows.push({ row: rowNo, key, name, action: 'created' });
      }
    });

    if (created || updated) {
      await this.updateNavigationSettings({ ...settings, iframePages: pages });
    }

    return { total: rawRows.length, created, updated, skipped, rows };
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
