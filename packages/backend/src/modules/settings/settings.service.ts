import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { LicenseService } from '../license/license.service';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId, runAsPlatform } from '../../common/tenant';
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
  PersonnelSettingsDto,
  DomainLoginSettingsDto,
  BuiltinDirectoryUserDto,
  BuiltinDirectoryPasswordDto,
  BuiltinDirectoryEnabledDto,
  BuiltinImportUsersDto,
  type ThemeScheme,
  type TwoFactorMode,
} from './dto';
import {
  DOMAIN_LOGIN_SETTING_KEY,
  deserializeDomainLoginConfig,
  isBuiltinDirConfigured,
  normalizeDomainLdapConfig,
  readDomainBuiltinConfig,
  readDomainLdapConfig,
  resolveEffectiveConfig,
  serializeDomainLoginConfig,
  type DomainLdapConfig,
  type DomainLoginConfigSource,
  type DomainLoginSettingsView,
} from '../auth/domain-login.config';
import { probeDomainLdap } from '../auth/domain-ldap.service';
import {
  buildBuiltinImportCandidates,
  createBuiltinDirectoryUser,
  deleteBuiltinDirectoryUser,
  importBuiltinDirectoryUsers,
  isValidBuiltinUid,
  listBuiltinDirectoryUsers,
  resetBuiltinDirectoryPassword,
  setBuiltinDirectoryUserEnabled,
  type BuiltinDirectoryUser,
  type BuiltinImportCandidate,
  type BuiltinImportResultItem,
} from '../auth/domain-builtin.directory';

// 公开设置 key 前缀 (无需认证即可访问)
const PUBLIC_PREFIXES = ['public.', 'site.', 'app.'];
const PROTECTED_PREFIXES = ['webPush.vapid.', 'domain.login.'];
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

// 内置分组（导航默认就有的），label 与前端分组选项保持一致
const IFRAME_BUILTIN_GROUPS: Array<{ key: string; label: string }> = [
  { key: 'root', label: '一级导航' },
  { key: 'entities', label: '实体分组' },
  { key: 'bi', label: '数据看板' },
  { key: 'analysis', label: '效能分析' },
  { key: 'hrms', label: 'HRMS' },
  { key: 'collab', label: '工作协作' },
  { key: 'admin', label: '管理' },
];

// 常见写法归一：模板说明里用过「xxx分组」，用户也可能照抄
const IFRAME_GROUP_ALIASES: Record<string, string> = {
  '一级导航': 'root',
  '根导航': 'root',
  '实体分组': 'entities',
  '数据看板分组': 'bi',
  '看板分组': 'bi',
  '效能分析分组': 'analysis',
  'HRMS 分组': 'hrms',
  'HRMS分组': 'hrms',
  '人事分组': 'hrms',
  '工作协作分组': 'collab',
  '管理分组': 'admin',
};

/**
 * 当前系统真实可用的分组：内置分组 + 导航里用户自己加的分组（group-xxx）。
 * 模板按这份清单生成，导入时也只认这些，避免页面挂到不存在或已删除的分组下。
 */
function buildIframeGroupCatalog(settings: { items?: Array<{ key: string; label?: string }> }) {
  const catalog = [...IFRAME_BUILTIN_GROUPS];
  const seen = new Set(catalog.map((group) => group.key));
  for (const item of settings.items ?? []) {
    const key = String(item.key ?? '');
    if (!key.startsWith('group-')) continue;
    const groupKey = key.slice('group-'.length);
    if (!groupKey || seen.has(groupKey)) continue;
    seen.add(groupKey);
    catalog.push({ key: groupKey, label: item.label || groupKey });
  }
  return catalog;
}

/** 归一化分组写法：去空格、转小写，便于「孚德成员登记表」与「孚德 成员登记表」都能匹配 */
function normalizeGroupToken(value: string): string {
  return String(value ?? '').replace(/\s+/g, '').toLowerCase();
}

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
const PERSONNEL_SETTING_KEY = 'hrms.nameSplit';
const PRODUCT_BRAND_TITLE = '客策 ServHub 项目管理平台';
const PRODUCT_COLLAPSED_TITLE = '客策 ServHub';
const PRODUCT_LOGIN_SUBTITLE = '一站式项目管理与团队协作平台';
const PRODUCT_COPYRIGHT = `© ${new Date().getFullYear()} 客策 ServHub. 保留所有权利。`;
/** 默认品牌 Logo / Favicon（随前端静态资源发布，子路径部署由前端 BASE_URL 统一解析） */
const DEFAULT_BRAND_LOGO_URL = '/brand/logo.png';
const DEFAULT_BRAND_FAVICON_URL = '/favicon.ico';

export const DEFAULT_SESSION_SECURITY_SETTINGS: SessionSecuritySettingsDto = {
  accessTokenMinutes: 15,
  sessionValidityDays: 7,
  autoRefreshEnabled: true,
  idleLogoutEnabled: true,
  idleTimeoutMinutes: 30,
  allowExternalPasswordLogin: false,
  maxDevicesPerUser: 0,
};

/** 开源免费版每个账号同时在线设备数固定上限（仅商业授权可修改） */
export const FREE_EDITION_MAX_DEVICES_PER_USER = 1;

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
  logoUrl: DEFAULT_BRAND_LOGO_URL,
  logoDarkUrl: '',
  loginLogoUrl: '',
  logoSize: 38,
  browserTitle: PRODUCT_BRAND_TITLE,
  faviconUrl: DEFAULT_BRAND_FAVICON_URL,
  announcements: [],
  sidebarWidth: 220,
  collapsedWidth: 80,
  defaultCollapsed: false,
  items: [],
  iframePages: [],
  loginSubtitle: PRODUCT_LOGIN_SUBTITLE,
  loginBackgroundUrl: '',
  loginShowDefaultHint: true,
  loginDemoHint: '',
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
  callRingtoneSoundAttachmentId: '',
  callHoldSoundAttachmentId: '',
  copyright: PRODUCT_COPYRIGHT,
};

/**
 * OEM 贴牌与法律文本字段：免费版固定为系统默认值，仅商业授权可自定义。
 * 包含：品牌标题/折叠标题/标签页名称/登录页主副标题与按钮/页脚版权/Logo 与背景，
 * 以及用户协议、隐私政策、版权声明（含协议版本日期）。
 */
const OEM_BRANDING_DEFAULTS = {
  brandTitle: PRODUCT_BRAND_TITLE,
  collapsedTitle: PRODUCT_COLLAPSED_TITLE,
  browserTitle: PRODUCT_BRAND_TITLE,
  loginSubtitle: PRODUCT_LOGIN_SUBTITLE,
  loginButtonText: DEFAULT_NAVIGATION_SETTINGS.loginButtonText,
  copyright: PRODUCT_COPYRIGHT,
  logoUrl: DEFAULT_BRAND_LOGO_URL,
  logoDarkUrl: '',
  loginLogoUrl: '',
  faviconUrl: DEFAULT_BRAND_FAVICON_URL,
  loginBackgroundUrl: '',
  agreementVersion: '',
  userAgreementContent: '',
  privacyPolicyContent: '',
  copyrightStatementContent: '',
} as const;
/** 免费版不允许修改的法律文本字段（用户协议、隐私政策、版权声明及版本日期） */
const LEGAL_LOCKED_KEYS = new Set<string>([
  'agreementVersion',
  'userAgreementContent',
  'privacyPolicyContent',
  'copyrightStatementContent',
]);
const OEM_BRANDING_KEYS = Object.keys(OEM_BRANDING_DEFAULTS) as Array<keyof typeof OEM_BRANDING_DEFAULTS>;

export const DEFAULT_THEME_SETTINGS: ThemeSettingsDto = {
  scheme: 'classic',
  svgIconsEnabled: true,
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
  // 多租户隔离：按租户分别缓存会话策略，避免 A 租户策略泄露/覆盖 B 租户
  private readonly sessionSecurityCache = new Map<
    string,
    { value: SessionSecuritySettingsDto; expiresAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly licenseService: LicenseService,
  ) {}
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
  // ── 页面水印（操作人姓名 + 账号，管理员可开关） ──
  private static readonly WATERMARK_SETTING_KEY = 'ui.watermark';

  async getWatermarkSettings(): Promise<{ enabled: boolean }> {
    const saved = await this.get<{ enabled?: boolean }>(
      SettingsService.WATERMARK_SETTING_KEY,
      {},
    );
    return { enabled: saved?.enabled !== false };
  }

  async updateWatermarkSettings(input: { enabled?: boolean }): Promise<{ enabled: boolean }> {
    if (typeof input?.enabled !== 'boolean') {
      throw new BadRequestException('enabled 必须为布尔值');
    }
    await this.set(SettingsService.WATERMARK_SETTING_KEY, { enabled: input.enabled }, 'json');
    return { enabled: input.enabled };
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
      loginLogoUrl: navigation.loginLogoUrl || '',
      faviconUrl: navigation.faviconUrl || navigation.logoUrl || '',
      loginSubtitle: navigation.loginSubtitle || '',
      loginBackgroundUrl: navigation.loginBackgroundUrl || '',
      loginShowDefaultHint: navigation.loginShowDefaultHint ?? true,
      loginDemoHint: navigation.loginDemoHint || '',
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
    const settings = await this.getNavigationSettings();
    const groups = buildIframeGroupCatalog(settings);
    const groupLabels = groups.map((group) => group.label).join(' / ');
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
        column.key === 'group'
          ? `可填分组名称或分组标识，留空为一级导航。当前可用：${groupLabels}（标识：${groups.map((group) => group.key).join(' / ')}）`
          : column.hint,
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

    // 第三张表：当前分组清单，直接复制到「所在分组」列即可
    const groupSheet = XLSX.utils.aoa_to_sheet([
      ['分组标识', '分组名称（可直接填这一列）'],
      ...groups.map((group) => [group.key, group.label]),
    ]);
    groupSheet['!cols'] = [{ wch: 26 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(workbook, groupSheet, '可选分组');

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

    // 分组索引：标识与名称都能匹配；历史模板里的「xxx分组」写法也兼容
    const groups = buildIframeGroupCatalog(settings);
    const groupLabels = groups.map((group) => group.label).join(' / ');
    const groupIndex = new Map<string, string>();
    for (const group of groups) {
      groupIndex.set(normalizeGroupToken(group.key), group.key);
      groupIndex.set(normalizeGroupToken(group.label), group.key);
    }
    for (const [alias, groupKey] of Object.entries(IFRAME_GROUP_ALIASES)) {
      groupIndex.set(normalizeGroupToken(alias), groupKey);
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

      const rawKey = pick('页面标识', 'key', '标识');
      const name = pick('页面名称', 'name', '名称');
      const rawUrl = pick('访问网址', 'url', '网址', '地址');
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

      if (!name) {
        fail('页面名称为必填项');
        return;
      }
      if (name.length > 50) {
        fail('页面名称不能超过 50 个字符');
        return;
      }
      if (!rawUrl) {
        fail('访问网址为必填项');
        return;
      }

      // 标识容错：大写/空格/中文符号自动规范成合法标识，而不是整行丢弃
      const notes: string[] = [];
      let key = String(rawKey ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/(^-+)|(-+$)/g, '');
      if (!key) {
        fail('页面标识为必填项：小写字母开头，可用数字、下划线、短横线，例如 ops-board');
        return;
      }
      if (!/^[a-z]/.test(key)) key = `page-${key}`;
      key = key.slice(0, 40).replace(/-+$/, '');
      if (!IFRAME_PAGE_KEY_PATTERN.test(key)) {
        fail(`页面标识「${rawKey}」规范化后仍不合法（需小写字母开头，2-40 位）`);
        return;
      }
      if (rawKey && rawKey !== key) notes.push(`标识已规范为「${key}」`);

      // 网址容错：漏写协议时自动补 https://
      let url = String(rawUrl).trim();
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && /^[\w-]+(\.[\w-]+)+/.test(url)) {
        notes.push('网址已补全为 https://');
        url = `https://${url}`;
      }
      if (!/^https?:\/\/[^\s]+$/i.test(url)) {
        fail(`访问网址「${rawUrl}」不合法，必须以 http:// 或 https:// 开头`);
        return;
      }

      // 分组：按当前系统真实分组匹配（标识或名称都认），不存在则拒绝并列出可用值
      const groupToken = normalizeGroupToken(groupRaw);
      let group = 'root';
      if (groupToken) {
        const matched = groupIndex.get(groupToken);
        if (matched) {
          group = matched;
        } else {
          fail(
            `所在分组「${groupRaw}」不存在。可用：${groupLabels}（也可填分组标识，如 ${groups[0]?.key ?? 'root'}）`,
          );
          return;
        }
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
        rows.push({ row: rowNo, key, name, action: 'updated', message: notes.join('；') || undefined });
      } else {
        pages.push(nextPage);
        created += 1;
        rows.push({ row: rowNo, key, name, action: 'created', message: notes.join('；') || undefined });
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
    const settings: NavigationSettingsDto = {
      ...DEFAULT_NAVIGATION_SETTINGS,
      ...savedObject,
      brandTitle: normalizeBrandTitle(savedObject.brandTitle, PRODUCT_BRAND_TITLE),
      collapsedTitle: normalizeBrandTitle(savedObject.collapsedTitle, PRODUCT_COLLAPSED_TITLE),
      logoUrl: typeof saved?.logoUrl === 'string' && saved.logoUrl.trim() ? saved.logoUrl : DEFAULT_BRAND_LOGO_URL,
      logoDarkUrl: typeof saved?.logoDarkUrl === 'string' ? saved.logoDarkUrl : '',
      loginLogoUrl: typeof saved?.loginLogoUrl === 'string' ? saved.loginLogoUrl : '',
      logoSize: Number.isFinite(Number(saved?.logoSize))
        ? Math.min(80, Math.max(20, Number(saved?.logoSize)))
        : DEFAULT_NAVIGATION_SETTINGS.logoSize,
      browserTitle: normalizeBrandTitle(savedObject.browserTitle, PRODUCT_BRAND_TITLE),
      faviconUrl: typeof saved?.faviconUrl === 'string' && saved.faviconUrl.trim() ? saved.faviconUrl : DEFAULT_BRAND_FAVICON_URL,
      announcements: Array.isArray(saved?.announcements) ? saved.announcements : [],
      items: Array.isArray(saved?.items) ? saved.items : [],
      iframePages: Array.isArray(saved?.iframePages) ? saved.iframePages : [],
      loginSubtitle: typeof savedObject.loginSubtitle === 'string' ? savedObject.loginSubtitle : PRODUCT_LOGIN_SUBTITLE,
      loginBackgroundUrl: typeof saved?.loginBackgroundUrl === 'string' ? saved.loginBackgroundUrl : '',
      loginShowDefaultHint: saved?.loginShowDefaultHint ?? true,
      loginDemoHint: typeof saved?.loginDemoHint === 'string' ? saved.loginDemoHint : '',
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
      callRingtoneSoundAttachmentId: typeof saved?.callRingtoneSoundAttachmentId === 'string' ? saved.callRingtoneSoundAttachmentId : '',
      callHoldSoundAttachmentId: typeof saved?.callHoldSoundAttachmentId === 'string' ? saved.callHoldSoundAttachmentId : '',
      copyright: normalizeLegacyText(savedObject.copyright, PRODUCT_COPYRIGHT),
    };
    // 免费版不支持 OEM 贴牌：对外统一展示系统默认品牌，商业授权期间保存的自定义值仍保留在库中
    if (!(await this.licenseService.isOemAllowed())) {
      return { ...settings, ...OEM_BRANDING_DEFAULTS };
    }
    return settings;
  }

  async updateNavigationSettings(
    settings: NavigationSettingsDto,
  ): Promise<NavigationSettingsDto> {
    const normalized: NavigationSettingsDto = {
      ...settings,
      brandTitle: normalizeBrandTitle(settings.brandTitle, PRODUCT_BRAND_TITLE),
      collapsedTitle: normalizeBrandTitle(settings.collapsedTitle, PRODUCT_COLLAPSED_TITLE),
      logoUrl: settings.logoUrl ?? '',
      logoDarkUrl: settings.logoDarkUrl ?? '',
      loginLogoUrl: settings.loginLogoUrl ?? '',
      logoSize: settings.logoSize ?? DEFAULT_NAVIGATION_SETTINGS.logoSize,
      browserTitle: normalizeBrandTitle(settings.browserTitle, PRODUCT_BRAND_TITLE),
      faviconUrl: settings.faviconUrl ?? '',
      announcements: settings.announcements ?? [],
      items: settings.items ?? [],
      iframePages: settings.iframePages ?? [],
      loginSubtitle: settings.loginSubtitle ?? PRODUCT_LOGIN_SUBTITLE,
      loginBackgroundUrl: settings.loginBackgroundUrl ?? '',
      loginShowDefaultHint: settings.loginShowDefaultHint ?? true,
      loginDemoHint: settings.loginDemoHint ?? '',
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
      callRingtoneSoundAttachmentId: settings.callRingtoneSoundAttachmentId ?? '',
      callHoldSoundAttachmentId: settings.callHoldSoundAttachmentId ?? '',
      copyright: normalizeLegacyText(settings.copyright, PRODUCT_COPYRIGHT),
    };
    if (!(await this.licenseService.isOemAllowed())) {
      const saved = await this.get<Partial<NavigationSettingsDto>>(NAVIGATION_SETTING_KEY, {});
      const savedObject = saved && typeof saved === 'object' ? saved : {};
      const record = normalized as unknown as Record<string, unknown>;
      for (const key of OEM_BRANDING_KEYS) {
        const incoming = String(record[key] ?? '');
        const savedValue =
          (savedObject as Record<string, unknown>)[key] === undefined
            ? OEM_BRANDING_DEFAULTS[key]
            : (savedObject as Record<string, unknown>)[key];
        const currentSaved = String(savedValue ?? '');
        if (incoming !== String(OEM_BRANDING_DEFAULTS[key]) && incoming !== currentSaved) {
          const isLegal = LEGAL_LOCKED_KEYS.has(key);
          throw new ForbiddenException({
            code: 'LICENSE_OEM_REQUIRED',
            message: isLegal
              ? '免费版不允许修改用户协议、隐私政策、版权声明及协议版本，请激活商业授权后再自定义'
              : '免费版不支持 OEM 贴牌（品牌标题、登录页主副标题、浏览器标签页名称、页脚版权、Logo 等），请激活商业授权后再自定义品牌',
          });
        }
        // 保留商业授权期间已保存的品牌/协议值：免费期不展示、不清除，重新激活后恢复
        record[key] = savedValue;
      }
    }
    await this.set(NAVIGATION_SETTING_KEY, normalized, 'json');
    return normalized;
  }

  async getSessionSecuritySettings(): Promise<SessionSecuritySettingsDto> {
    const cacheKey = currentTenantId();
    const cached = this.sessionSecurityCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    const saved = await this.get<Partial<SessionSecuritySettingsDto>>(
      SESSION_SECURITY_SETTING_KEY,
      {},
    );
    // 免费版：同一账号同时在线设备数固定为 1；商业授权激活后按管理员配置放行。
    const oemAllowed = await this.licenseService.isOemAllowed();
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
      maxDevicesPerUser: oemAllowed
        ? this.clampInteger(
            saved?.maxDevicesPerUser,
            0,
            50,
            DEFAULT_SESSION_SECURITY_SETTINGS.maxDevicesPerUser ?? 0,
          )
        : FREE_EDITION_MAX_DEVICES_PER_USER,
    };
    this.sessionSecurityCache.set(cacheKey, { value: normalized, expiresAt: Date.now() + 5_000 });
    return normalized;
  }

  async updateSessionSecuritySettings(
    settings: SessionSecuritySettingsDto,
  ): Promise<SessionSecuritySettingsDto> {
    const oemAllowed = await this.licenseService.isOemAllowed();
    const requestedMaxDevices = this.clampInteger(settings.maxDevicesPerUser, 0, 50, 0);
    if (!oemAllowed && requestedMaxDevices !== FREE_EDITION_MAX_DEVICES_PER_USER) {
      throw new ForbiddenException({
        code: 'LICENSE_DEVICE_LIMIT_LOCKED',
        message: `开源免费版每个账号同时在线设备数固定为 ${FREE_EDITION_MAX_DEVICES_PER_USER}，不支持修改；激活商业授权后可自由调整`,
      });
    }
    // 免费版保存其他会话策略时，保留商业授权期间配置的设备上限（不展示、不覆盖），重新激活后恢复
    const saved = await this.get<Partial<SessionSecuritySettingsDto>>(
      SESSION_SECURITY_SETTING_KEY,
      {},
    );
    const storedMaxDevices = this.clampInteger(saved?.maxDevicesPerUser, 0, 50, 1);
    const normalized: SessionSecuritySettingsDto = {
      accessTokenMinutes: this.clampInteger(settings.accessTokenMinutes, 5, 1440, 15),
      sessionValidityDays: this.clampInteger(settings.sessionValidityDays, 1, 30, 7),
      autoRefreshEnabled: Boolean(settings.autoRefreshEnabled),
      idleLogoutEnabled: Boolean(settings.idleLogoutEnabled),
      idleTimeoutMinutes: this.clampInteger(settings.idleTimeoutMinutes, 5, 1440, 30),
      allowExternalPasswordLogin: Boolean(settings.allowExternalPasswordLogin),
      maxDevicesPerUser: oemAllowed ? requestedMaxDevices : storedMaxDevices,
    };
    await this.set(SESSION_SECURITY_SETTING_KEY, normalized, 'json');
    this.sessionSecurityCache.set(currentTenantId(), {
      value: oemAllowed
        ? normalized
        : { ...normalized, maxDevicesPerUser: FREE_EDITION_MAX_DEVICES_PER_USER },
      expiresAt: Date.now() + 5_000,
    });
    return oemAllowed
      ? normalized
      : { ...normalized, maxDevicesPerUser: FREE_EDITION_MAX_DEVICES_PER_USER };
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
    this.sessionSecurityCache.clear();
    return normalized;
  }

  async getThemeSettings(): Promise<ThemeSettingsDto> {
    const saved = await this.get<Partial<ThemeSettingsDto>>(THEME_SETTING_KEY, {});
    const scheme = THEME_SCHEME_VALUES.includes(saved?.scheme as ThemeScheme)
      ? (saved?.scheme as ThemeScheme)
      : DEFAULT_THEME_SETTINGS.scheme;
    // 兼容旧数据：字段缺失时默认开启图标，避免历史租户升级后界面图标凭空消失
    const svgIconsEnabled =
      typeof saved?.svgIconsEnabled === 'boolean'
        ? saved.svgIconsEnabled
        : DEFAULT_THEME_SETTINGS.svgIconsEnabled;
    return { scheme, svgIconsEnabled };
  }

  async updateThemeSettings(settings: ThemeSettingsDto): Promise<ThemeSettingsDto> {
    const normalized: ThemeSettingsDto = {
      scheme: THEME_SCHEME_VALUES.includes(settings?.scheme as ThemeScheme)
        ? (settings.scheme as ThemeScheme)
        : DEFAULT_THEME_SETTINGS.scheme,
      svgIconsEnabled:
        typeof settings?.svgIconsEnabled === 'boolean'
          ? settings.svgIconsEnabled
          : true,
    };
    await this.set(THEME_SETTING_KEY, normalized, 'json');
    return normalized;
  }

  async getPersonnelSettings(): Promise<PersonnelSettingsDto> {
    const saved = await this.get<Partial<PersonnelSettingsDto>>(PERSONNEL_SETTING_KEY, {});
    return {
      nameSplitEnabled:
        typeof saved?.nameSplitEnabled === 'boolean'
          ? saved.nameSplitEnabled
          : false,
    };
  }

  async updatePersonnelSettings(settings: PersonnelSettingsDto): Promise<PersonnelSettingsDto> {
    const normalized: PersonnelSettingsDto = {
      nameSplitEnabled: typeof settings?.nameSplitEnabled === 'boolean'
        ? settings.nameSplitEnabled
        : false,
    };
    await this.set(PERSONNEL_SETTING_KEY, normalized, 'json');
    return normalized;
  }

  /* ────────────────────────── 域登录（AD / LDAP）系统设置 ────────────────────────── */

  /** 数据库里保存的原始配置（未应用内置目录覆盖；保留外部域控快照） */
  private async domainLoginStoredConfig(): Promise<{
    stored: DomainLdapConfig | null;
    source: DomainLoginConfigSource;
  }> {
    const envCfg = readDomainLdapConfig(process.env);
    const row = await this.prisma.setting.findFirst({ where: { key: DOMAIN_LOGIN_SETTING_KEY } });
    if (row?.value) {
      const stored = deserializeDomainLoginConfig(row.value, envCfg);
      if (stored) return { stored, source: 'database' };
    }
    return { stored: null, source: 'environment' };
  }

  /** 当前生效配置：数据库优先；provider=builtin 时连接信息覆盖为内置 OpenLDAP */
  private async domainLoginEffectiveConfig(): Promise<{
    cfg: DomainLdapConfig;
    source: DomainLoginConfigSource;
    external: DomainLdapConfig;
  }> {
    const envCfg = readDomainLdapConfig(process.env);
    const { stored, source } = await this.domainLoginStoredConfig();
    const base = stored ?? envCfg;
    return { cfg: resolveEffectiveConfig(base), source, external: base };
  }

  private builtinView(): DomainLoginSettingsView['builtin'] {
    const b = readDomainBuiltinConfig(process.env);
    return {
      configured: isBuiltinDirConfigured(),
      host: b.host,
      port: b.port,
      baseDn: b.baseDn,
      bindDn: b.bindDn,
      usersOu: b.usersOu,
    };
  }

  private toDomainLoginView(
    cfg: DomainLdapConfig,
    source: DomainLoginConfigSource,
    external: DomainLdapConfig,
  ): DomainLoginSettingsView {
    const { bindPassword, ...rest } = cfg;
    return {
      ...rest,
      bindPasswordConfigured: Boolean(bindPassword),
      source,
      builtin: this.builtinView(),
      external: {
        host: external.host,
        port: external.port,
        security: external.security,
        baseDn: external.baseDn,
        bindDn: external.bindDn,
        bindPasswordConfigured: Boolean(external.bindPassword),
        tlsInsecure: external.tlsInsecure,
      },
    };
  }

  /** 外部 AD/LDAP 域控制器候选配置 */
  private buildExternalCandidate(
    dto: DomainLoginSettingsDto,
    base: DomainLdapConfig,
  ): DomainLdapConfig {
    // 检索密码留空表示沿用已保存的密码（数据库或环境变量里的均可）
    const password =
      typeof dto.bindPassword === 'string' && dto.bindPassword.length > 0
        ? dto.bindPassword
        : base.bindPassword;
    return normalizeDomainLdapConfig(
      {
        provider: 'external',
        enabled: dto.enabled === true,
        host: dto.host,
        security: dto.security,
        port: dto.port,
        baseDn: dto.baseDn,
        bindDn: dto.bindDn,
        bindPassword: password,
        userFilter: dto.userFilter,
        defaultDomain: dto.domain,
        autoProvision: dto.autoProvision === true,
        allowLocal: dto.allowLocal !== false,
        tlsInsecure: dto.tlsInsecure === true,
        timeoutMs: dto.timeoutMs,
      },
      base,
    );
  }

  /** 内置 OpenLDAP 候选配置：外部域控快照保持不变，只更新目录来源与公共登录策略 */
  private buildBuiltinCandidate(
    dto: DomainLoginSettingsDto,
    base: DomainLdapConfig,
  ): DomainLdapConfig {
    return normalizeDomainLdapConfig(
      {
        provider: 'builtin',
        enabled: dto.enabled === true,
        host: base.host,
        security: base.security,
        port: base.port,
        baseDn: base.baseDn,
        bindDn: base.bindDn,
        bindPassword: base.bindPassword,
        userFilter: dto.userFilter,
        defaultDomain: dto.domain ?? base.defaultDomain,
        autoProvision: dto.autoProvision === true,
        allowLocal: dto.allowLocal !== false,
        tlsInsecure: false,
        timeoutMs: dto.timeoutMs,
      },
      base,
    );
  }

  private assertExternalDomainLoginValid(cfg: DomainLdapConfig): void {
    if (!cfg.enabled) return;
    if (!cfg.host) throw new BadRequestException('启用域登录时必须填写域控制器地址');
    if (!cfg.baseDn) {
      throw new BadRequestException('启用域登录时必须填写 Base DN（如 dc=corp,dc=example,dc=com）');
    }
    if (cfg.bindDn && !cfg.bindPassword) {
      throw new BadRequestException('填写了检索账号 DN 时必须填写检索密码；匿名检索请清空检索账号 DN');
    }
  }

  private resolveProvider(dto: DomainLoginSettingsDto, base: DomainLdapConfig): 'builtin' | 'external' {
    return dto.provider === 'builtin' || dto.provider === 'external' ? dto.provider : base.provider;
  }

  async getDomainLoginSettings(): Promise<DomainLoginSettingsView> {
    const { cfg, source, external } = await this.domainLoginEffectiveConfig();
    return this.toDomainLoginView(cfg, source, external);
  }

  async updateDomainLoginSettings(dto: DomainLoginSettingsDto): Promise<DomainLoginSettingsView> {
    const { cfg: effectiveBase, external: base } = await this.domainLoginEffectiveConfig();
    const provider = this.resolveProvider(dto, effectiveBase);
    let stored: DomainLdapConfig;
    if (provider === 'builtin') {
      stored = this.buildBuiltinCandidate(dto, base);
      if (stored.enabled && !isBuiltinDirConfigured()) {
        throw new BadRequestException(
          '当前服务器未启用内置目录服务（安装时未选择内置 OpenLDAP，或缺少 DOMAIN_BUILTIN_* 配置），请改用外部 AD/LDAP 域控制器',
        );
      }
    } else {
      stored = this.buildExternalCandidate(dto, base);
      this.assertExternalDomainLoginValid(stored);
    }
    // 检索密码经 AES-256-GCM 加密后落库，Setting 表与接口响应都不出现明文
    const serialized = JSON.stringify(serializeDomainLoginConfig(stored));
    const tenantId = currentTenantId();
    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId, key: DOMAIN_LOGIN_SETTING_KEY } },
      create: { key: DOMAIN_LOGIN_SETTING_KEY, value: serialized, type: 'json' },
      update: { value: serialized, type: 'json' },
    });
    const effective = resolveEffectiveConfig(stored);
    // 内置模式下前端仍需拿到外部域控快照，便于切回外部 AD/LDAP
    const externalSnapshot = provider === 'builtin' ? base : stored;
    return this.toDomainLoginView(effective, 'database', externalSnapshot);
  }

  /** 清除系统设置中保存的配置，恢复为环境变量（安装向导 / .env.production）中的配置 */
  async resetDomainLoginSettings(): Promise<DomainLoginSettingsView> {
    await this.prisma.setting.deleteMany({ where: { key: DOMAIN_LOGIN_SETTING_KEY } });
    return this.getDomainLoginSettings();
  }

  /** 测试连接：按当前表单内容（密码留空沿用已保存密码）连接目录服务并做基础检索 */
  async testDomainLoginSettings(
    dto: DomainLoginSettingsDto,
  ): Promise<{ ok: boolean; code?: string; message: string }> {
    const { cfg: effectiveBase, external: base } = await this.domainLoginEffectiveConfig();
    const provider = this.resolveProvider(dto, effectiveBase);
    if (provider === 'builtin') {
      if (!isBuiltinDirConfigured()) {
        throw new BadRequestException('当前服务器未启用内置目录服务（缺少 DOMAIN_BUILTIN_* 配置）');
      }
      return probeDomainLdap(resolveEffectiveConfig(this.buildBuiltinCandidate(dto, base)));
    }
    const candidate = this.buildExternalCandidate(dto, base);
    if (!candidate.host) throw new BadRequestException('请先填写域控制器地址');
    if (!candidate.baseDn) {
      throw new BadRequestException('请先填写 Base DN（如 dc=corp,dc=example,dc=com）');
    }
    return probeDomainLdap(candidate);
  }

  /* ────────────────────────── 内置 OpenLDAP 目录用户管理 ────────────────────────── */

  async listDomainBuiltinUsers(keyword?: string): Promise<BuiltinDirectoryUser[]> {
    return listBuiltinDirectoryUsers(keyword);
  }

  async createDomainBuiltinUser(dto: BuiltinDirectoryUserDto): Promise<BuiltinDirectoryUser> {
    return createBuiltinDirectoryUser({
      uid: dto.uid,
      displayName: dto.displayName,
      email: dto.email,
      mobile: dto.mobile ?? '',
      enabled: dto.enabled !== false,
      password: dto.password,
    });
  }

  async setDomainBuiltinUserEnabled(
    uid: string,
    dto: BuiltinDirectoryEnabledDto,
  ): Promise<{ success: boolean; enabled: boolean }> {
    const enabled = dto.enabled !== false;
    await setBuiltinDirectoryUserEnabled(uid, enabled);
    return { success: true, enabled };
  }

  async resetDomainBuiltinUserPassword(
    uid: string,
    dto: BuiltinDirectoryPasswordDto,
  ): Promise<{ success: boolean }> {
    await resetBuiltinDirectoryPassword(uid, dto.password);
    return { success: true };
  }

  async deleteDomainBuiltinUser(uid: string): Promise<{ success: boolean }> {
    await deleteBuiltinDirectoryUser(uid);
    return { success: true };
  }

  /**
   * 可导入内置目录的系统已有用户：返回系统账号（未删除）及导入状态。
   * 已导入（按 uid 匹配）、已停用、账号名不符合目录规则的会标注不可导入原因。
   */
  async listDomainBuiltinImportCandidates(keyword?: string): Promise<BuiltinImportCandidate[]> {
    const kw = String(keyword ?? '').trim();
    const where: Record<string, unknown> = { deletedAt: null };
    if (kw) {
      where.OR = [
        { username: { contains: kw, mode: 'insensitive' } },
        { firstName: { contains: kw, mode: 'insensitive' } },
        { lastName: { contains: kw, mode: 'insensitive' } },
        { email: { contains: kw, mode: 'insensitive' } },
      ];
    }
    const [users, directoryUsers] = await Promise.all([
      runAsPlatform(() =>
        this.prisma.user.findMany({
          where: where as never,
          select: {
            username: true,
            firstName: true,
            lastName: true,
            email: true,
            status: true,
            roles: { select: { role: { select: { name: true, label: true } } } },
          },
          orderBy: { username: 'asc' },
          take: 500,
        }),
      ),
      listBuiltinDirectoryUsers(),
    ]);
    return buildBuiltinImportCandidates(users, directoryUsers.map((item) => item.uid));
  }

  /**
   * 把系统已有用户批量导入内置目录：沿用原账号名 / 姓名 / 邮箱（登录后仍命中原 ServHub 账号与角色），
   * 统一设置初始密码。返回逐条结果与统计。
   */
  async importDomainBuiltinUsers(dto: BuiltinImportUsersDto): Promise<{
    results: BuiltinImportResultItem[];
    created: number;
    exists: number;
    failed: number;
  }> {
    const usernames = Array.from(
      new Set((Array.isArray(dto.usernames) ? dto.usernames : []).map((v) => String(v ?? '').trim()).filter(Boolean)),
    );
    if (usernames.length === 0) throw new BadRequestException('请选择要导入的系统用户');
    const password = String(dto.password ?? '');
    if (password.length < 8) throw new BadRequestException('初始密码至少 8 位');
    if (password.length > 128) throw new BadRequestException('初始密码过长');

    const users = await runAsPlatform(() =>
      this.prisma.user.findMany({
        where: { deletedAt: null, username: { in: usernames } } as never,
        select: { username: true, firstName: true, lastName: true, email: true, status: true },
        take: 500,
      }),
    );
    const userMap = new Map(users.map((user) => [user.username.toLowerCase(), user]));

    // 本地即可判定的失败项，与需要写入目录的条目分开处理
    const localFailure = new Map<string, string>();
    const pending: Array<{ uid: string; displayName: string; email: string }> = [];
    for (const username of usernames) {
      const user = userMap.get(username.toLowerCase());
      if (!user) {
        localFailure.set(username, '系统用户不存在');
      } else if (String(user.status ?? 'active') !== 'active') {
        localFailure.set(username, '账号已停用');
      } else if (!isValidBuiltinUid(username)) {
        localFailure.set(username, '账号名不符合目录账号规则（需字母开头，2-64 位字母数字 . _ -）');
      } else {
        const displayName =
          [String(user.firstName ?? '').trim(), String(user.lastName ?? '').trim()].filter(Boolean).join(' ') ||
          username;
        pending.push({ uid: username, displayName, email: String(user.email ?? '').trim() });
      }
    }

    const imported = pending.length > 0 ? await importBuiltinDirectoryUsers(pending, password) : [];
    const importedMap = new Map(imported.map((item) => [item.username.toLowerCase(), item]));
    const results: BuiltinImportResultItem[] = usernames.map((username) => {
      const failure = localFailure.get(username);
      if (failure) return { username, status: 'failed', reason: failure };
      return (
        importedMap.get(username.toLowerCase()) ?? {
          username,
          status: 'failed',
          reason: '未返回导入结果',
        }
      );
    });
    return {
      results,
      created: results.filter((item) => item.status === 'created').length,
      exists: results.filter((item) => item.status === 'exists').length,
      failed: results.filter((item) => item.status === 'failed').length,
    };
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
