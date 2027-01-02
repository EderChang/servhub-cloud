import type {
  NavigationItemSetting,
  NavigationSettings,
} from '../api';

export interface BuiltInNavigationItem {
  key: string;
  label: string;
  location: string;
  sortOrder: number;
}

export const BUILT_IN_NAVIGATION_ITEMS: BuiltInNavigationItem[] = [
  { key: '/guide', label: '流程中心', location: '工作协作', sortOrder: 0 },
  { key: 'group-operations', label: '运营管理', location: '一级导航', sortOrder: 10 },
  { key: '/operations/workspace', label: '项目工作台', location: '运营管理', sortOrder: 0 },
  { key: '/operations/projects', label: '项目与合同', location: '运营管理', sortOrder: 10 },
  { key: '/tickets/console', label: '工单处理台', location: '运营管理', sortOrder: 15 },
  { key: '/livechat-reports', label: '在线客服看板', location: '运营管理', sortOrder: 18 },
  { key: '/operations/quality', label: '项目质检考核', location: '运营管理', sortOrder: 20 },
  { key: '/operations/performance', label: '绩效与结算', location: '运营管理', sortOrder: 30 },
  { key: '/operations/risk', label: '数据风控', location: '运营管理', sortOrder: 40 },
  { key: 'group-entities', label: '实体', location: '一级导航', sortOrder: 100 },
  { key: '/entities', label: '实体管理', location: '实体', sortOrder: 0 },
  { key: 'group-collab', label: '工作协作', location: '一级导航', sortOrder: 150 },
  { key: '/todos', label: '待办任务', location: '工作协作', sortOrder: 5 },
  { key: '/livechat', label: '在线接待', location: '工作协作', sortOrder: 15 },
  { key: 'group-training', label: '培训学院', location: '一级导航', sortOrder: 180 },
  { key: '/training', label: '学院首页', location: '培训学院', sortOrder: 0 },
  { key: '/training/courses', label: '课程学习', location: '培训学院', sortOrder: 10 },
  { key: '/training/practice', label: '刷题练习', location: '培训学院', sortOrder: 20 },
  { key: '/training/exams', label: '认证考试', location: '培训学院', sortOrder: 30 },
  { key: '/training/scenarios', label: '实战演练', location: '培训学院', sortOrder: 40 },
  { key: '/training/progress', label: '我的成长', location: '培训学院', sortOrder: 50 },
  { key: '/training/achievements', label: '成就徽章', location: '培训学院', sortOrder: 60 },
  { key: '/training/community', label: '学习社区', location: '培训学院', sortOrder: 70 },
  { key: '/training/leaderboard', label: '排行榜', location: '培训学院', sortOrder: 80 },
  { key: '/training/admin', label: '培训管理', location: '培训学院', sortOrder: 900 },
  { key: 'group-bi', label: '数据看板', location: '一级导航', sortOrder: 200 },
  { key: '/bi-center', label: 'BI 工作台', location: '数据看板', sortOrder: 10 },
  { key: '/bi-center/connectors', label: '数据源', location: '数据看板', sortOrder: 20 },
  { key: '/bi-center/tables', label: '数据集', location: '数据看板', sortOrder: 30 },
  { key: '/bi-center/charts', label: '图表', location: '数据看板', sortOrder: 40 },
  { key: '/bi-center/boards', label: '仪表板', location: '数据看板', sortOrder: 50 },
  { key: '/bi-center/insight', label: '数据洞察', location: '数据看板', sortOrder: 55 },
  { key: '/bi-center/shares', label: '分享管理', location: '数据看板', sortOrder: 60 },
  { key: 'group-analysis', label: '效能分析', location: '一级导航', sortOrder: 220 },
  { key: '/analysis', label: '项目效能看板', location: '效能分析', sortOrder: 0 },
  { key: 'group-hrms', label: 'HRMS', location: '一级导航', sortOrder: 250 },
  { key: '/hrms/manage/projects', label: '人事管理', location: 'HRMS', sortOrder: 0 },
  { key: '/hrms/self', label: '员工自助', location: 'HRMS', sortOrder: 5 },
  { key: '/hrms/prediction', label: '人力测算', location: 'HRMS', sortOrder: 10 },
  { key: '/hrms/audits', label: '员工操作日志', location: 'HRMS', sortOrder: 30 },
  { key: '/hrms/data-sources', label: '数据接入', location: 'HRMS', sortOrder: 40 },
  { key: '/cost-comparison', label: '成本测算中心', location: 'HRMS', sortOrder: 50 },
  { key: '/cost-comparison/trend', label: '月份成本对比', location: 'HRMS', sortOrder: 60 },
  { key: 'group-admin', label: '管理', location: '一级导航', sortOrder: 300 },
  { key: '/workflows', label: '工作流', location: '管理', sortOrder: 0 },
  { key: '/users', label: '用户管理', location: '管理', sortOrder: 10 },
  { key: '/roles', label: '角色权限', location: '管理', sortOrder: 20 },
  { key: '/teams', label: '团队', location: '管理', sortOrder: 30 },
  { key: '/api-users', label: 'API 用户', location: '管理', sortOrder: 40 },
  { key: '/settings', label: '系统设置', location: '管理', sortOrder: 900 },
];

export const DEFAULT_NAVIGATION_SETTINGS: NavigationSettings = {
  brandTitle: '客策 ServHub 项目管理平台',
  collapsedTitle: '客策 ServHub',
  logoUrl: '/brand/logo.png',
  logoDarkUrl: '',
  loginLogoUrl: '',
  logoSize: 38,
  browserTitle: '客策 ServHub 项目管理平台',
  faviconUrl: '/favicon.ico',
  announcements: [],
  sidebarWidth: 220,
  collapsedWidth: 80,
  defaultCollapsed: false,
  items: BUILT_IN_NAVIGATION_ITEMS.map(({ key, label, sortOrder }) => ({
    key,
    label,
    visible: true,
    sortOrder,
  })),
  iframePages: [],
  loginSubtitle: '一站式项目管理与团队协作平台',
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
  copyright: `© ${new Date().getFullYear()} 客策 ServHub. 保留所有权利。`,
};

const REMOVED_NAVIGATION_KEYS = new Set([
  '/dashboard',
  '/dashboards',
  // 「运营总览」已下线（首页改为个人工作台）；旧单页入口 /operations/manage 由左侧二级菜单取代
  '/operations',
  '/operations/overview',
  '/operations/manage',
  // 旧版 BI 中心已下线（含内置看板、自助分析、数据配置与自定义看板入口）
  '/bi/commerce',
  '/bi/analysis',
  '/bi/config',
  '/bi/ad',
  '/bi/operation',
  '/bi/service',
]);

export function normalizeNavigationSettings(
  value?: Partial<NavigationSettings> | null,
): NavigationSettings {
  const savedItems = new Map(
    (Array.isArray(value?.items) ? value.items : []).map((item) => [item.key, item]),
  );
  const items: NavigationItemSetting[] = BUILT_IN_NAVIGATION_ITEMS.map((item) => {
    const saved = savedItems.get(item.key);
    const savedLabel = savedItems.get(item.key)?.label;
    const isLegacyCostComparisonLabel = item.key === '/cost-comparison'
      && (!savedLabel || savedLabel === '成本对比' || savedLabel === '月份成本对比');
    return {
      key: item.key,
      label: isLegacyCostComparisonLabel ? item.label : savedLabel || item.label,
      visible: saved?.visible ?? true,
      sortOrder: saved?.sortOrder ?? item.sortOrder,
    };
  });

  for (const item of savedItems.values()) {
    // 旧 BI 相关自定义键（/bi/commerce、/bi/custom/* 等）不再保留；/bi-center* 不受影响
    if (item.key.startsWith('/bi/')) continue;
    if (REMOVED_NAVIGATION_KEYS.has(item.key)) continue;
    if (!items.some((known) => known.key === item.key)) items.push(item);
  }

  return {
    brandTitle: value?.brandTitle || DEFAULT_NAVIGATION_SETTINGS.brandTitle,
    collapsedTitle:
      value?.collapsedTitle || DEFAULT_NAVIGATION_SETTINGS.collapsedTitle,
    logoUrl: typeof value?.logoUrl === 'string' && value.logoUrl.trim()
      ? value.logoUrl
      : DEFAULT_NAVIGATION_SETTINGS.logoUrl,
    logoDarkUrl: typeof value?.logoDarkUrl === 'string' ? value.logoDarkUrl : '',
    loginLogoUrl: typeof value?.loginLogoUrl === 'string' ? value.loginLogoUrl : '',
    logoSize:
      Number.isFinite(Number(value?.logoSize))
        ? Math.min(80, Math.max(20, Number(value?.logoSize)))
        : DEFAULT_NAVIGATION_SETTINGS.logoSize,
    browserTitle:
      typeof value?.browserTitle === 'string' && value.browserTitle.trim()
        ? value.browserTitle.trim()
        : DEFAULT_NAVIGATION_SETTINGS.browserTitle,
    faviconUrl: typeof value?.faviconUrl === 'string' && value.faviconUrl.trim()
      ? value.faviconUrl
      : DEFAULT_NAVIGATION_SETTINGS.faviconUrl,
    announcements: Array.isArray(value?.announcements)
      ? value.announcements
          .filter((item) => item && typeof item.text === 'string')
          .map((item) => ({
            id: item.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            text: item.text.trim(),
            enabled: item.enabled !== false,
            createdAt: item.createdAt || new Date().toISOString(),
          }))
          .filter((item) => item.text.length > 0)
      : [],
    sidebarWidth:
      Number(value?.sidebarWidth) || DEFAULT_NAVIGATION_SETTINGS.sidebarWidth,
    collapsedWidth:
      Number(value?.collapsedWidth) || DEFAULT_NAVIGATION_SETTINGS.collapsedWidth,
    defaultCollapsed:
      value?.defaultCollapsed ?? DEFAULT_NAVIGATION_SETTINGS.defaultCollapsed,
    items,
    iframePages: Array.isArray(value?.iframePages)
      ? value.iframePages.map((item) => ({
          ...item,
          accessMode: item.accessMode ?? (item.adminOnly ? 'admin' : 'all'),
          allowedRoles: Array.isArray(item.allowedRoles) ? item.allowedRoles : [],
          compatibilityMode: item.compatibilityMode ?? false,
        }))
      : [],
    loginSubtitle: typeof value?.loginSubtitle === 'string'
      ? value.loginSubtitle
      : DEFAULT_NAVIGATION_SETTINGS.loginSubtitle,
    loginBackgroundUrl: typeof value?.loginBackgroundUrl === 'string'
      ? value.loginBackgroundUrl
      : '',
    loginShowDefaultHint: value?.loginShowDefaultHint ?? true,
    loginDemoHint: typeof value?.loginDemoHint === 'string' ? value.loginDemoHint : '',
    loginButtonText: typeof value?.loginButtonText === 'string'
      ? value.loginButtonText
      : DEFAULT_NAVIGATION_SETTINGS.loginButtonText,
    agreementVersion: typeof value?.agreementVersion === 'string'
      ? value.agreementVersion
      : '',
    userAgreementContent: typeof value?.userAgreementContent === 'string'
      ? value.userAgreementContent
      : '',
    privacyPolicyContent: typeof value?.privacyPolicyContent === 'string'
      ? value.privacyPolicyContent
      : '',
    copyrightStatementContent: typeof value?.copyrightStatementContent === 'string'
      ? value.copyrightStatementContent
      : '',
    helpNotificationSoundAttachmentId:
      typeof value?.helpNotificationSoundAttachmentId === 'string'
        ? value.helpNotificationSoundAttachmentId
        : '',
    announcementNotificationSoundAttachmentId:
      typeof value?.announcementNotificationSoundAttachmentId === 'string'
        ? value.announcementNotificationSoundAttachmentId
        : '',
    todoNotificationSoundAttachmentId:
      typeof value?.todoNotificationSoundAttachmentId === 'string'
        ? value.todoNotificationSoundAttachmentId
        : '',
    ticketNotificationSoundAttachmentId:
      typeof value?.ticketNotificationSoundAttachmentId === 'string'
        ? value.ticketNotificationSoundAttachmentId
        : '',
    ticketReminderSoundAttachmentId:
      typeof value?.ticketReminderSoundAttachmentId === 'string'
        ? value.ticketReminderSoundAttachmentId
        : '',
    callRingtoneSoundAttachmentId:
      typeof value?.callRingtoneSoundAttachmentId === 'string'
        ? value.callRingtoneSoundAttachmentId
        : '',
    callHoldSoundAttachmentId:
      typeof value?.callHoldSoundAttachmentId === 'string'
        ? value.callHoldSoundAttachmentId
        : '',
    copyright: typeof value?.copyright === 'string' && value.copyright.trim() ? value.copyright : `© ${new Date().getFullYear()} 客策 ServHub. 保留所有权利。`,
  };
}
