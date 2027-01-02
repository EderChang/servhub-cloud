import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChatAlertWatcher from '../pages/livechat/ChatAlertWatcher';
import WatermarkOverlay from '../components/WatermarkOverlay';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Avatar,
  Button,
  Drawer,
  Dropdown,
  Layout,
  Menu,
  Tooltip,
  theme,
  type MenuProps,
} from 'antd';
import {
  ApartmentOutlined,
  AppstoreOutlined,
  BellOutlined,
  DashboardOutlined,
  HomeOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SettingOutlined,
  TeamOutlined,
  ToolOutlined,
  UserOutlined,
  ApiOutlined,
  PartitionOutlined,
  UnorderedListOutlined,
  BarChartOutlined,
  CloudUploadOutlined,
  FundOutlined,
  BulbOutlined,
  CustomerServiceOutlined,
  FileTextOutlined,
  GlobalOutlined,
  LinkOutlined,
  MoonOutlined,
  SunOutlined,
  AuditOutlined,
  BookOutlined,
  LineChartOutlined,
  ReadOutlined,
  EditOutlined,
  RiseOutlined,
  TrophyOutlined,
  CompassOutlined,
  TableOutlined,
  ShareAltOutlined,
  FileProtectOutlined,
  SafetyCertificateOutlined,
  ProjectOutlined,
  PushpinFilled,
  PushpinOutlined,
  ReloadOutlined,
  ExportOutlined,
  MinusOutlined,
  CloseOutlined,
} from '@ant-design/icons';
import { useAuthStore } from '../stores/auth';
import { useEntityStore } from '../stores/entity';
import { fullName, getAvatarColor } from '../utils';
import { resolveAvatar } from '../utils/defaultAvatar';
import { withBase } from '../utils/basePath';
import {
  announcementsApi,
  hrmsApi,
  settingsApi,
  type AnnouncementPendingItem,
  type IframePageSetting,
  type NavigationSettings,
} from '../api';
import {
  DEFAULT_NAVIGATION_SETTINGS,
  normalizeNavigationSettings,
} from '../navigation/config';
import NotificationCenter from '../components/NotificationCenter';
import AnnouncementGate from '../pages/workbench/AnnouncementGate';
import OnlineHelp from '../components/OnlineHelp';
import CallBar from '../components/call/CallBar';
import PageTabs, { KeepAliveContent } from '../components/PageTabs';
import { useThemeStore } from '../stores/theme';
import HeaderAttendance from '../components/HeaderAttendance';
import GlobalSearch, { flattenMenuFeatures } from '../components/GlobalSearch';
import GuideLauncher, { openGuideAssistant } from '../components/GuideLauncher';
import { livechatApi } from '../api/livechat';
import AttendanceGuard from '../components/AttendanceGuard';
import { iframePermissionKey } from '../permissions/catalog';

const { Header, Sider, Content } = Layout;

type MenuItem = Required<MenuProps>['items'][number];

/** 在线接待固定窗口的三种形态 */
type ConsoleMode = 'closed' | 'open' | 'ball';

import { tenantKey } from '../utils/tenantStorage';
import { LOCALE_OPTIONS, useI18n } from '../i18n';
import { useTableColumnResize } from '../components/useTableColumnResize';

// 导航缓存按租户隔离：不同租户的菜单/品牌不同，不能共用 localStorage 键
const navCacheKey = () => tenantKey('servhub:navigation-settings');

function readCachedNavigationSettings(): NavigationSettings {
  try {
    return normalizeNavigationSettings(JSON.parse(localStorage.getItem(navCacheKey()) || 'null'));
  } catch {
    return DEFAULT_NAVIGATION_SETTINGS;
  }
}

function getIframeIcon(icon: IframePageSetting['icon']) {
  switch (icon) {
    case 'global':
      return <GlobalOutlined />;
    case 'file':
      return <FileTextOutlined />;
    case 'app':
      return <AppstoreOutlined />;
    case 'dashboard':
      return <DashboardOutlined />;
    default:
      return <LinkOutlined />;
  }
}

function getEntityIcon(icon?: string | null, color?: string | null) {
  const style = color ? { color } : undefined;
  switch (icon) {
    case 'customer':
    case 'user':
      return <UserOutlined style={style} />;
    case 'team':
      return <TeamOutlined style={style} />;
    case 'ticket':
    case 'file':
      return <FileTextOutlined style={style} />;
    case 'dashboard':
      return <DashboardOutlined style={style} />;
    case 'settings':
      return <SettingOutlined style={style} />;
    default:
      return <UnorderedListOutlined style={style} />;
  }
}

export default function MainLayout() {
  useTableColumnResize();
  const [isNarrow, setIsNarrow] = useState(() => window.innerWidth < 768);
  const contentRef = useRef<HTMLDivElement>(null);
  const cachedNavigationSettings = useMemo(readCachedNavigationSettings, []);
  const [collapsed, setCollapsed] = useState(
    () => window.innerWidth < 768 || (cachedNavigationSettings.defaultCollapsed ?? false),
  );
  // 记录用户是否手动改过折叠状态：导航设置异步刷新时不要覆盖用户意图
  const collapsedTouched = useRef(false);
  // 默认不展开任何分组：此前写死展开「实体」，每次进入系统侧边栏都挤占一屏
  const [menuOpenKeys, setMenuOpenKeys] = useState<string[]>([]);
  const [navigationSettings, setNavigationSettings] =
    useState<NavigationSettings>(cachedNavigationSettings);
  const [menuReady, setMenuReady] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, setLocale, t } = useI18n();

  // 路由切换时滚动到顶部
  useEffect(() => {
    contentRef.current?.scrollTo(0, 0);
  }, [location.pathname]);
  const { user, isAuthenticated, hasRole, hasPermission, hasScopedPermission, logout } = useAuthStore();
  const { entities, loadEntities } = useEntityStore();
  const { mode, toggle: toggleTheme } = useThemeStore();
  const { token } = theme.useToken();
  const [helpOpen, setHelpOpen] = useState(false);
  // 在线接待不再单独开关：登录且具备接待权限就自动在线，由后端 5 分钟活跃 TTL 兜底离线
  const canServeLivechat = hasPermission('LiveChat', 'read');
  const [onDuty, setOnDuty] = useState(false);
  const consoleFrameRef = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => {
    // iframe 与主应用同源（withBase('/livechat-embed')），限定目标 origin
    consoleFrameRef.current?.contentWindow?.postMessage(
      { type: 'servhub:attendance-changed', onDuty },
      window.location.origin,
    );
  }, [onDuty]);
  useEffect(() => {
    if (!isAuthenticated || !canServeLivechat) {
      setOnDuty(false);
      return undefined;
    }
    let cancelled = false;
    const loadDuty = async () => {
      try {
        const current = await hrmsApi.getAttendanceCurrent();
        if (cancelled) return;
        setOnDuty(Boolean(current?.session) && current?.session?.status === 'online');
      } catch {
      }
    };
    void loadDuty();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadDuty();
    }, 60_000);
    const onAttendanceChanged = () => void loadDuty();
    const onVisible = () => {
      if (!document.hidden) void loadDuty();
    };
    window.addEventListener('hrms-attendance-changed', onAttendanceChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('hrms-attendance-changed', onAttendanceChanged);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthenticated, canServeLivechat]);
  useEffect(() => {
    if (!isAuthenticated || !canServeLivechat) return undefined;
    let stopped = false;
    const beat = () => {
      if (stopped || document.hidden) return;
      void livechatApi.heartbeat({ online: onDuty }).catch(() => undefined);
    };
    beat();
    const timer = window.setInterval(beat, 120_000);
    const onVisible = () => {
      if (!document.hidden) beat();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthenticated, canServeLivechat, onDuty]);
  // 在线接待固定窗口：closed = 关闭，open = 展开浮窗，ball = 最小化成悬浮球（右侧，避开右下角流程助手）
  const [consoleMode, setConsoleMode] = useState<ConsoleMode>(() => {
    try {
      const saved = window.sessionStorage.getItem('servhub:livechat-console-mode');
      return saved === 'open' || saved === 'ball' ? saved : 'closed';
    } catch {
      return 'closed';
    }
  });
  const pinnedConsole = consoleMode !== 'closed';
  const [pinnedConsoleKey, setPinnedConsoleKey] = useState(0);
  const setConsoleModePersisted = useCallback((mode: ConsoleMode) => {
    setConsoleMode(mode);
    try {
      window.sessionStorage.setItem('servhub:livechat-console-mode', mode);
    } catch {
      /* 隐私模式下写入失败不影响本次使用 */
    }
  }, []);
  const isAdmin = hasRole('admin');
  // 嵌入页（/iframe/*）使用更小的内容边距
  const isIframeRoute = location.pathname.startsWith('/iframe/');
  // 强通知闸门：只要还有未确认的通知，就在任意页面弹不可关闭的确认框
  const [pendingAnnouncements, setPendingAnnouncements] = useState<AnnouncementPendingItem[]>([]);

  const loadPendingAnnouncements = useCallback(() => {
    if (!isAuthenticated) return;
    announcementsApi
      .pending()
      .then((items) => setPendingAnnouncements(items))
      .catch(() => undefined);
  }, [isAuthenticated]);

  const ackAnnouncement = useCallback(
    async (id: string) => {
      await announcementsApi.ack(id);
      loadPendingAnnouncements();
    },
    [loadPendingAnnouncements],
  );

  useEffect(() => {
    loadPendingAnnouncements();
    const timer = window.setInterval(loadPendingAnnouncements, 60_000);
    const onFocus = () => loadPendingAnnouncements();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadPendingAnnouncements]);
  // 默认字标（仅字母部分）本身即品牌标识：页眉不再重复显示旁边的品牌标题文字；
  // 深色模式与登录页默认使用品牌包反白版（白字 + 黄色连接桥）。
  const usingDefaultLogo = (navigationSettings.logoUrl ?? '').trim() === '/brand/logo.png';
  const configuredLogoSize = Math.min(
    navigationSettings.logoSize || 38,
    isNarrow ? 30 : 80,
  );
  // 横向字标视觉面积远大于原来的方形图标，页眉内默认限制在 28px 高（窄屏 24px），自定义 Logo 仍按配置尺寸
  const logoSize = usingDefaultLogo
    ? Math.min(configuredLogoSize, isNarrow ? 24 : 28)
    : configuredLogoSize;
  const defaultDarkLogo = usingDefaultLogo ? '/brand/logo-reverse.png' : navigationSettings.logoUrl;
  // 页眉 Logo：dark 优先用深色版；未上传或加载失败时不渲染任何占位
  const brandLogoUrl = withBase(
    mode === 'dark'
      ? (navigationSettings.logoDarkUrl || defaultDarkLogo)
      : navigationSettings.logoUrl,
  );
  const [logoLoadFailed, setLogoLoadFailed] = useState(false);
  useEffect(() => { setLogoLoadFailed(false); }, [brandLogoUrl]);

  useEffect(() => {
    if (!isAuthenticated) return;

    const loadNavigationSettings = () => {
      return settingsApi
        .getNavigation()
        .then((value) => {
          const normalized = normalizeNavigationSettings(value);
          localStorage.setItem(navCacheKey(), JSON.stringify(normalized));
          setNavigationSettings(normalized);
          // 仅在用户没有手动切换过时才应用「默认收起」，避免设置刷新把手动展开状态重置
          if (!collapsedTouched.current) {
            setCollapsed(window.innerWidth < 768 || (normalized.defaultCollapsed ?? false));
          }
        })
        .catch(() => undefined);
    };

    const initialLoad = Promise.allSettled([
      loadEntities(true),
      loadNavigationSettings(),
    ]).finally(() => setMenuReady(true));
    const revealTimer = window.setTimeout(() => setMenuReady(true), 1600);
    void initialLoad;
    window.addEventListener('navigation-config-changed', loadNavigationSettings);
    // 后台轮询保持保守频率，降低数据库与网络压力；窗口重新聚焦时仍会立即刷新。
    const backgroundRefreshMs = 180_000;
    const entityInterval = setInterval(() => loadEntities(true), backgroundRefreshMs);
    // 管理员修改角色权限后最多三分钟同步，重新聚焦窗口时立即同步。
    const { refreshPermissions } = useAuthStore.getState();
    const permInterval = setInterval(() => void refreshPermissions(), backgroundRefreshMs);
    // 窗口获得焦点时刷新实体列表 + 权限
    const handleFocus = () => {
      void loadEntities(true);
      void refreshPermissions();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('navigation-config-changed', loadNavigationSettings);
      clearInterval(entityInterval);
      clearInterval(permInterval);
      window.clearTimeout(revealTimer);
      window.removeEventListener('focus', handleFocus);
    };
  }, [isAuthenticated, loadEntities]);

  // Keep browser chrome in sync with the branding configured by the administrator.
  useEffect(() => {
    const title = navigationSettings.browserTitle?.trim() || navigationSettings.brandTitle || '客策 ServHub 项目管理平台';
    document.title = title;
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const iconUrl = navigationSettings.faviconUrl
      ? withBase(navigationSettings.faviconUrl)
      : navigationSettings.logoUrl
        ? withBase(navigationSettings.logoUrl)
        : '';
    if (!iconUrl) {
      // 项目不内置默认 Logo/Favicon：管理员未上传时直接不设置图标，避免残留旧图标
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = iconUrl;
  }, [navigationSettings.browserTitle, navigationSettings.brandTitle, navigationSettings.faviconUrl, navigationSettings.logoUrl]);

  useEffect(() => {
    const handleResize = () => {
      const nextNarrow = window.innerWidth < 768;
      setIsNarrow((prev) => {
        if (prev !== nextNarrow) setCollapsed(nextNarrow);
        return nextNarrow;
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 窄屏点击菜单跳转后自动收起抽屉，避免遮罩挡住页面内容
  useEffect(() => {
    if (isNarrow) setCollapsed(true);
  }, [isNarrow, location.pathname]);

  const selectedKeys = useMemo(() => {
    const path = location.pathname;
    const search = location.search;
    const segs = path.split('/').filter(Boolean);
    if (segs.length === 0) return ['/'];
    if (segs[0] === 'record' && segs[1]) {
      return [`/record/${segs[1]}`];
    }
    // 旧版 /bi/* 已下线并重定向到新版 BI 工作台，菜单高亮落在 BI 工作台
    if (segs[0] === 'bi') {
      return ['/bi-center'];
    }
    if (segs[0] === 'bi-center') {
      if (segs[1] && ['connectors', 'tables', 'charts', 'boards', 'insight', 'shares'].includes(segs[1])) {
        return [`/bi-center/${segs[1]}`];
      }
      return ['/bi-center'];
    }
    if (segs[0] === 'hrms' && segs[1] === 'manage') {
      return ['/hrms/manage/projects'];
    }
    if (segs[0] === 'hrms' && segs[1]) {
      return [`/hrms/${segs[1]}`];
    }
    if (segs[0] === 'cost-comparison' && segs[1] === 'trend') {
      return ['/cost-comparison/trend'];
    }
    if (segs[0] === 'iframe' && segs[1]) {
      return [`/iframe/${segs[1]}`];
    }
    if (segs[0] === 'operations') {
      const subPages = ['workspace', 'projects', 'quality', 'performance', 'risk'];
      if (segs[1] && subPages.includes(segs[1])) return [`/operations/${segs[1]}`];
      return ['/operations/workspace'];
    }
    // analysis 路由：菜单 key 包含 ?tab= query，需要完整匹配
    if (segs[0] === 'analysis' && search) {
      return [`${path}${search}`];
    }
    // 培训学院：/training/courses/:id 等二级页高亮对应子菜单
    if (segs[0] === 'training' && segs[1]) {
      if (segs[1] === 'courses') return ['/training/courses'];
      if (segs[1] === 'exams') return ['/training/exams'];
      if (segs[1] === 'scenarios') return ['/training/scenarios'];
      if (segs[1] === 'admin') return ['/training/admin'];
      return [`/training/${segs[1]}`];
    }
    return [`/${segs[0]}`];
  }, [location.pathname, location.search]);

  useEffect(() => {
    const segs = location.pathname.split('/').filter(Boolean);
    const out: string[] = [];
    if (segs[0] === 'record' || segs[0] === 'tickets') {
      out.push('group-entities');
    }
    // 管理类页面展开管理分组
    const adminPages = ['workflows', 'users', 'roles', 'teams', 'api-users', 'settings'];
    if (adminPages.includes(segs[0])) {
      out.push('group-admin');
    }
    // BI 页面展开数据看板分组
    if (segs[0] === 'bi' || segs[0] === 'bi-center') {
      out.push('group-bi');
    }
    // HRMS 相关页面展开 HRMS 分组
    if (segs[0] === 'hrms' || segs[0] === 'cost-comparison') {
      out.push('group-hrms');
    }
    // 工作协作页面展开工作协作分组（流程中心、待办、审批、知识库、通知）
    if (['guide', 'todos', 'approval', 'livechat', 'knowledge', 'announcements'].includes(segs[0])) {
      out.push('group-collab');
    }
    // 效能分析页面展开效能分析分组
    if (segs[0] === 'analysis' || segs[0] === 'livechat-reports') {
      out.push('group-analysis');
    }
    // 运营管理页面展开运营管理分组（项目工作台 / 项目与合同 / 项目质检考核 / 绩效与结算 / 数据风控）
    if (segs[0] === 'operations') {
      out.push('group-operations');
    }
    // 培训学院页面展开培训分组
    if (segs[0] === 'training') {
      out.push('group-training');
    }
    if (segs[0] === 'iframe' && segs[1]) {
      const iframePage = navigationSettings.iframePages.find(
        (item) => item.key === segs[1],
      );
      if (iframePage?.group !== 'root') {
        out.push(`group-${iframePage?.group}`);
      }
    }
    if (out.length > 0) {
      setMenuOpenKeys((prev) => {
        const next = new Set(prev);
        out.forEach((k) => next.add(k));
        return Array.from(next);
      });
    }
  }, [location.pathname, navigationSettings.iframePages]);

  const menuItems: MenuItem[] = useMemo(() => {
    interface OrderedMenuItem {
      key: string;
      order: number;
      item: MenuItem;
    }

    const overrides = new Map(
      navigationSettings.items.map((item) => [item.key, item]),
    );
    const setting = (key: string, label: string, order: number) => ({
      label: t(overrides.get(key)?.label || label),
      visible: overrides.get(key)?.visible ?? true,
      order: overrides.get(key)?.sortOrder ?? order,
    });
    const sortItems = (items: OrderedMenuItem[]) =>
      items
        .sort((left, right) => left.order - right.order)
        .map((entry) => entry.item);
    const activeIframePages = navigationSettings.iframePages.filter((page) => {
      if (!page.enabled) return false;
      if (isAdmin) return true;
      if (!hasPermission(iframePermissionKey(page.key), 'read')) return false;
      if (page.accessMode === 'admin' || page.adminOnly) return false;
      if (page.accessMode === 'roles') {
        return page.allowedRoles.some((role) => user?.roles?.includes(role));
      }
      return true;
    });
    const iframeItems = (
      group: IframePageSetting['group'],
    ): OrderedMenuItem[] =>
      activeIframePages
        .filter((page) => page.group === group)
        .map((page) => ({
          key: `/iframe/${page.key}`,
          order: page.sortOrder,
          item: {
            key: `/iframe/${page.key}`,
            icon: getIframeIcon(page.icon),
            label: <Link to={`/iframe/${page.key}`}>{page.name}</Link>,
          },
        }));

    const topLevelItems: OrderedMenuItem[] = [];
    // 首页已改为个人工作台，「运营总览」下线
    const workbenchSetting = setting('/', '工作台', -10);
    if (workbenchSetting.visible) {
      topLevelItems.push({
        key: '/',
        order: workbenchSetting.order,
        item: {
          key: '/',
          icon: <HomeOutlined />,
          label: <Link to="/">{workbenchSetting.label}</Link>,
        },
      });
    }
    // 运营管理：左侧二级菜单（项目工作台 / 项目与合同 / 项目质检考核 / 绩效与结算 / 数据风控），按权限过滤子项
    const canReadOps = (entity: string) => isAdmin || hasPermission(entity, 'read');
    const operationsChildren: OrderedMenuItem[] = [];
    const addOperationItem = (
      key: string,
      defaultLabel: string,
      defaultOrder: number,
      icon: React.ReactNode,
      allowed: boolean,
    ) => {
      if (!allowed) return;
      const itemSetting = setting(key, defaultLabel, defaultOrder);
      if (!itemSetting.visible) return;
      operationsChildren.push({
        key,
        order: itemSetting.order,
        item: {
          key,
          icon,
          label: <Link to={key}>{itemSetting.label}</Link>,
        },
      });
    };
    addOperationItem(
      '/operations/workspace',
      '项目工作台',
      0,
      <DashboardOutlined />,
      ['QualityInspection', 'ProjectContract', 'PerformanceSettlement', 'RiskControl'].some((entity) => canReadOps(entity)),
    );
    addOperationItem('/operations/projects', '项目与合同', 10, <FileProtectOutlined />, canReadOps('ProjectContract'));
    addOperationItem('/operations/quality', '项目质检考核', 20, <AuditOutlined />, canReadOps('QualityInspection'));
    addOperationItem('/operations/performance', '绩效与结算', 30, <TrophyOutlined />, canReadOps('PerformanceSettlement'));
    addOperationItem('/operations/risk', '数据风控', 40, <SafetyCertificateOutlined />, canReadOps('RiskControl'));
    // 兼容旧版导航设置：曾保存的「运营管理」(/operations/manage) 标题与排序、显隐沿用为分组设置
    const operationsGroupOverride = overrides.get('group-operations');
    const legacyOperationsOverride = overrides.get('/operations/manage');
    const operationsGroupSetting = {
      label: t(operationsGroupOverride?.label || legacyOperationsOverride?.label || '运营管理'),
      visible: operationsGroupOverride?.visible ?? legacyOperationsOverride?.visible ?? true,
      order: operationsGroupOverride?.sortOrder ?? legacyOperationsOverride?.sortOrder ?? 10,
    };
    if (operationsGroupSetting.visible && operationsChildren.length > 0) {
      topLevelItems.push({
        key: 'group-operations',
        order: operationsGroupSetting.order,
        item: {
          key: 'group-operations',
          icon: <ProjectOutlined />,
          label: operationsGroupSetting.label,
          children: sortItems(operationsChildren),
        },
      });
    }
    topLevelItems.push(...iframeItems('operations'));
    topLevelItems.push(...iframeItems('root'));

    const entityChildren: OrderedMenuItem[] = [];
    const entityAdminSetting = setting('/entities', '实体管理', 0);
    if (
      entityAdminSetting.visible
      && hasPermission('Entity', 'read')
    ) {
      entityChildren.push({
        key: '/entities',
        order: entityAdminSetting.order,
        item: {
          key: '/entities',
          icon: <ToolOutlined />,
          label: <Link to="/entities">{entityAdminSetting.label}</Link>,
        },
      });
    }
    entities
      .filter((entity) => entity.isActive)
      .filter((entity) => isAdmin || hasPermission(entity.name, 'read'))
      .forEach((entity, index) => {
        const recordPath =
          entity.name === 'Ticket' ? '/tickets' : `/record/${entity.name}`;
        const entitySetting = setting(
          recordPath,
          entity.labelPlural || entity.label || entity.name,
          100 + index,
        );
        if (!entitySetting.visible) return;
        entityChildren.push({
          key: recordPath,
          order: entitySetting.order,
          item: {
            key: recordPath,
            icon: getEntityIcon(entity.icon, entity.color),
            label: <Link to={recordPath}>{entitySetting.label}</Link>,
          },
        });
      });
    entityChildren.push(...iframeItems('entities'));

    const entityGroupSetting = setting('group-entities', '实体', 100);
    if (entityGroupSetting.visible && entityChildren.length > 0) {
      topLevelItems.push({
        key: 'group-entities',
        order: entityGroupSetting.order,
        item: {
          key: 'group-entities',
          icon: <AppstoreOutlined />,
          label: entityGroupSetting.label,
          children: sortItems(entityChildren),
        },
      });
    }

    const biChildren: OrderedMenuItem[] = [];
    const addBiItem = (
      key: string,
      defaultLabel: string,
      defaultOrder: number,
      icon: React.ReactNode,
      permission = 'BiDashboard',
    ) => {
      const itemSetting = setting(key, defaultLabel, defaultOrder);
      if (!itemSetting.visible || !hasPermission(permission, 'read')) return;
      biChildren.push({
        key,
        order: itemSetting.order,
        item: {
          key,
          icon,
          label: <Link to={key}>{itemSetting.label}</Link>,
        },
      });
    };
    // BI 中心（DataEase 风格：数据源 → 数据集 → 图表 → 仪表板/大屏 → 分享）
    addBiItem('/bi-center', 'BI 工作台', 10, <DashboardOutlined />);
    addBiItem('/bi-center/connectors', '数据源', 20, <ApiOutlined />);
    addBiItem('/bi-center/tables', '数据集', 30, <TableOutlined />);
    addBiItem('/bi-center/charts', '图表', 40, <FundOutlined />);
    addBiItem('/bi-center/boards', '仪表板', 50, <AppstoreOutlined />);
    addBiItem('/bi-center/insight', '数据洞察', 55, <BulbOutlined />);
    addBiItem('/bi-center/shares', '分享管理', 60, <ShareAltOutlined />);
    biChildren.push(...iframeItems('bi'));

    const biGroupSetting = setting('group-bi', '数据看板', 200);
    if (biGroupSetting.visible && biChildren.length > 0) {
      topLevelItems.push({
        key: 'group-bi',
        order: biGroupSetting.order,
        item: {
          key: 'group-bi',
          icon: <BarChartOutlined />,
          label: biGroupSetting.label,
          children: sortItems(biChildren),
        },
      });
    }

    // HRMS 分组：保留新版「人事管理」工作台，同时恢复旧版的人力测算、考勤排班、
    // 员工操作日志、数据接入与成本测算入口，避免升级后旧功能在导航中消失。
    const hrmsGroupSetting = setting('group-hrms', 'HRMS', 250);
    const hrmsChildren: OrderedMenuItem[] = [];
    const addHrmsItem = (
      key: string,
      defaultLabel: string,
      defaultOrder: number,
      icon: React.ReactNode,
      permission?: string,
      // 管理端接口要求 团队/全部 数据范围（如人事管理后台）；
      // 范围不足时菜单也一并隐藏，避免「看得到菜单点进去全是 403」。
      minScope?: 'team' | 'all',
    ) => {
      const itemSetting = setting(key, defaultLabel, defaultOrder);
      if (!itemSetting.visible) return;
      if (permission && !isAdmin && !hasPermission(permission, 'read')) return;
      if (permission && minScope && !hasScopedPermission(permission, 'read', minScope)) return;
      hrmsChildren.push({
        key,
        order: itemSetting.order,
        item: {
          key,
          icon,
          label: <Link to={key}>{itemSetting.label}</Link>,
        },
      });
    };
    addHrmsItem('/hrms/manage/projects', '人事管理', 0, <TeamOutlined />, 'HrmsManagement', 'team');
    addHrmsItem('/hrms/self', '员工自助', 5, <UserOutlined />);
    addHrmsItem('/hrms/prediction', '人力测算', 10, <LineChartOutlined />, 'HrmsPrediction');
    addHrmsItem('/hrms/audits', '员工操作日志', 30, <AuditOutlined />, 'HrmsAudit');
    addHrmsItem('/hrms/data-sources', '数据接入', 40, <CloudUploadOutlined />, 'HrmsDataSource');
    addHrmsItem('/cost-comparison', '成本测算中心', 50, <FundOutlined />, 'CostComparison');
    addHrmsItem('/cost-comparison/trend', '月份成本对比', 60, <BarChartOutlined />, 'CostComparison');
    if (hrmsGroupSetting.visible && hrmsChildren.length > 0) {
      topLevelItems.push({
        key: 'group-hrms',
        order: hrmsGroupSetting.order,
        item: {
          key: 'group-hrms',
          icon: <TeamOutlined />,
          label: hrmsGroupSetting.label,
          children: sortItems(hrmsChildren),
        },
      });
    }

    // 工作协作分组：审批中心 + 知识库
    const collabChildren: OrderedMenuItem[] = [];
    const addCollabItem = (
      key: string,
      defaultLabel: string,
      defaultOrder: number,
      icon: React.ReactNode,
      permission: string,
    ) => {
      const itemSetting = setting(key, defaultLabel, defaultOrder);
      if (!itemSetting.visible || !hasPermission(permission, 'read')) return;
      collabChildren.push({
        key,
        order: itemSetting.order,
        item: {
          key,
          icon,
          label: <Link to={key}>{itemSetting.label}</Link>,
        },
      });
    };
    // 流程中心：与待办、审批同属工作协同，放在分组首位；流程编排仍是页内页签
    const guideSetting = setting('/guide', '流程中心', 0);
    if (guideSetting.visible && hasPermission('GuideFlow', 'read')) {
      collabChildren.push({
        key: '/guide',
        order: guideSetting.order,
        item: {
          key: '/guide',
          icon: <CompassOutlined />,
          label: <Link to="/guide">{guideSetting.label}</Link>,
        },
      });
    }
    // 待办任务：人人都要收待办，菜单不做权限过滤；
    // 「下发待办」按钮另由 Todo.create 权限控制
    const todoSetting = setting('/todos', '待办任务', 5);
    if (todoSetting.visible) {
      collabChildren.push({
        key: '/todos',
        order: todoSetting.order,
        item: {
          key: '/todos',
          icon: <UnorderedListOutlined />,
          label: <Link to="/todos">{todoSetting.label}</Link>,
        },
      });
    }
    addCollabItem('/approval', '审批中心', 0, <AuditOutlined />, 'Approval');
    // 在线接待：入口在页眉（流程助手左侧），不再占用侧边导航
    addCollabItem('/knowledge', '知识库', 10, <BookOutlined />, 'KnowledgeBase');
    addCollabItem('/announcements', '通知管理', 20, <BellOutlined />, 'Announcement');
        collabChildren.push(...iframeItems('collab'));
    const collabGroupSetting = setting('group-collab', '工作协作', 150);
    if (collabGroupSetting.visible && collabChildren.length > 0) {
      topLevelItems.push({
        key: 'group-collab',
        order: collabGroupSetting.order,
        item: {
          key: 'group-collab',
          icon: <AuditOutlined />,
          label: collabGroupSetting.label,
          children: sortItems(collabChildren),
        },
      });
    }

    // 培训学院分组：学习端全员可见，管理端入口需 Training 权限
    const trainingChildren: OrderedMenuItem[] = [];
    const addTrainingItem = (
      key: string,
      defaultLabel: string,
      defaultOrder: number,
      icon: React.ReactNode,
    ) => {
      const itemSetting = setting(key, defaultLabel, defaultOrder);
      if (!itemSetting.visible) return;
      trainingChildren.push({
        key,
        order: itemSetting.order,
        item: {
          key,
          icon,
          label: <Link to={key}>{itemSetting.label}</Link>,
        },
      });
    };
    addTrainingItem('/training', '学院首页', 0, <ReadOutlined />);
    addTrainingItem('/training/courses', '课程学习', 10, <BookOutlined />);
    addTrainingItem('/training/practice', '刷题练习', 20, <EditOutlined />);
    addTrainingItem('/training/exams', '认证考试', 30, <AuditOutlined />);
    addTrainingItem('/training/scenarios', '实战演练', 40, <CustomerServiceOutlined />);
    addTrainingItem('/training/progress', '我的成长', 50, <RiseOutlined />);
    addTrainingItem('/training/achievements', '成就徽章', 60, <TrophyOutlined />);
    addTrainingItem('/training/community', '学习社区', 70, <TeamOutlined />);
    addTrainingItem('/training/leaderboard', '排行榜', 80, <BarChartOutlined />);
    if (isAdmin || hasPermission('Training', 'update')) {
      addTrainingItem('/training/admin', '培训管理', 900, <SettingOutlined />);
    }
    const trainingGroupSetting = setting('group-training', '培训学院', 180);
    if (trainingGroupSetting.visible && trainingChildren.length > 0) {
      topLevelItems.push({
        key: 'group-training',
        order: trainingGroupSetting.order,
        item: {
          key: 'group-training',
          icon: <ReadOutlined />,
          label: trainingGroupSetting.label,
          children: sortItems(trainingChildren),
        },
      });
    }

    // 效能分析分组：仅保留「项目效能看板」，员工能效 / 工作时间 / SLA策略 均在页面内通过按钮进入
    const analysisChildren: OrderedMenuItem[] = [];
    const itemSetting = setting('/analysis', '项目效能看板', 0);
    if (itemSetting.visible && hasPermission('Analysis', 'read')) {
      analysisChildren.push({
        key: '/analysis',
        order: itemSetting.order,
        item: {
          key: '/analysis',
          icon: <LineChartOutlined />,
          label: <Link to="/analysis">{itemSetting.label}</Link>,
        },
      });
    }
    const serviceReportSetting = setting('/livechat-reports', '在线客服看板', 1);
    if (serviceReportSetting.visible && hasPermission('LiveChat', 'read')) {
      analysisChildren.push({
        key: '/livechat-reports',
        order: serviceReportSetting.order,
        item: {
          key: '/livechat-reports',
          icon: <CustomerServiceOutlined />,
          label: <Link to="/livechat-reports">{serviceReportSetting.label}</Link>,
        },
      });
    }
    analysisChildren.push(...iframeItems('analysis'));
    const analysisGroupSetting = setting('group-analysis', '效能分析', 220);
    if (analysisGroupSetting.visible && analysisChildren.length > 0) {
      topLevelItems.push({
        key: 'group-analysis',
        order: analysisGroupSetting.order,
        item: {
          key: 'group-analysis',
          icon: <LineChartOutlined />,
          label: analysisGroupSetting.label,
          children: sortItems(analysisChildren),
        },
      });
    }

    const adminItems: OrderedMenuItem[] = [];
    const addAdminItem = (
      key: string,
      defaultLabel: string,
      defaultOrder: number,
      icon: React.ReactNode,
      allowed: boolean,
    ) => {
      const itemSetting = setting(key, defaultLabel, defaultOrder);
      if (!allowed || !itemSetting.visible) return;
      adminItems.push({
        key,
        order: itemSetting.order,
        item: {
          key,
          icon,
          label: <Link to={key}>{itemSetting.label}</Link>,
        },
      });
    };
    addAdminItem(
      '/workflows',
      '工作流',
      0,
      <PartitionOutlined />,
      hasPermission('Workflow', 'read'),
    );
    addAdminItem(
      '/users',
      '用户管理',
      10,
      <UserOutlined />,
      hasPermission('User', 'read'),
    );
    addAdminItem(
      '/roles',
      '角色权限',
      20,
      <TeamOutlined />,
      hasPermission('Role', 'read'),
    );
    addAdminItem(
      '/teams',
      '团队',
      30,
      <TeamOutlined />,
      hasPermission('Team', 'read'),
    );
    addAdminItem(
      '/api-users',
      'API 用户',
      40,
      <ApiOutlined />,
      hasPermission('ApiUser', 'read'),
    );
    addAdminItem(
      '/tenants',
      '平台管理',
      50,
      <ApartmentOutlined />,
      // 平台管理员（归属默认租户）在 single 模式下也要能进入，
      // 否则界面上就没有任何入口把实例切换到多租户。
      isAdmin && user?.tenantId === '_default',
    );
    addAdminItem(
      '/settings',
      '系统设置',
      900,
      <SettingOutlined />,
      hasPermission('Setting', 'read'),
    );
    adminItems.push(...iframeItems('admin'));

    const adminGroupSetting = setting('group-admin', '管理', 300);
    if (adminGroupSetting.visible && adminItems.length > 0) {
      topLevelItems.push({
        key: 'group-admin',
        order: adminGroupSetting.order,
        item: {
          key: 'group-admin',
          icon: <SettingOutlined />,
          label: adminGroupSetting.label,
          children: sortItems(adminItems),
        },
      });
    }

    // 渲染自定义分组：只处理非内建、visible=true、且至少有一个 iframe 子页的分组。
    const systemGroups = new Set([
      'group-entities', 'group-collab', 'group-bi', 'group-analysis',
      'group-hrms', 'group-training', 'group-admin',
    ]);
    const allGroupSettings = navigationSettings.items.filter((item) => item.key.startsWith('group-'));
    allGroupSettings.forEach((groupSetting) => {
      if (systemGroups.has(groupSetting.key)) return;
      if (!groupSetting.visible) return;
      const groupIframeItems = iframeItems(groupSetting.key.replace('group-', ''));
      const children = sortItems(groupIframeItems);
      if (children.length === 0) return;
      topLevelItems.push({
        key: groupSetting.key,
        order: groupSetting.sortOrder,
        item: {
          key: groupSetting.key,
          icon: <AppstoreOutlined />,
          label: t(groupSetting.label),
          children,
        },
      });
    });

    return sortItems(topLevelItems);
  }, [
    entities,
    isAdmin,
    hasPermission,
    navigationSettings,
    user,
    locale,
    t,
  ]);

  // 全局搜索的功能清单：直接复用上面按权限/导航设置过滤后的菜单
  const searchFeatures = useMemo(
    () => flattenMenuFeatures(menuItems as unknown as unknown[]),
    [menuItems],
  );

  // 用户下拉菜单
  const handleLocaleChange = (next: string) => {
    if (next === locale) return;
    setLocale(next);
  };
  const userMenuItems: MenuProps['items'] = [
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: t('个人资料'),
      onClick: () => navigate('/profile'),
    },
    {
      key: 'language',
      icon: <GlobalOutlined />,
      label: t('切换语言'),
      children: LOCALE_OPTIONS.map((option) => ({
        key: `language:${option.value}`,
        label: option.value === 'zh-CN' ? '简体中文' : option.label,
        onClick: () => handleLocaleChange(option.value),
      })),
    },
    {
      type: 'divider',
    },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: t('退出登录'),
      onClick: () => {
        logout()
          .then(() => navigate('/login'))
          .catch(() => undefined);
      },
    },
  ];

  // 侧边栏菜单：桌面渲染在 Sider 内，窄屏渲染在遮罩抽屉内
  const menuNode = (
    <Menu
      theme={mode === 'dark' ? 'dark' : 'light'}
      mode="inline"
      selectedKeys={selectedKeys}
      openKeys={menuOpenKeys}
      onOpenChange={(keys) => setMenuOpenKeys(keys as string[])}
      items={menuItems}
      style={{ borderRight: 0, background: 'transparent' }}
    />
  );

  return (
    <Layout
      className="servhub-app-layout"
      style={{
        height: '100vh',
        minHeight: 0,
        overflow: 'hidden',
        background: token.colorBgLayout,
      }}
    >
      <ChatAlertWatcher />
      <style>{`
        .page-tab-label:hover .page-tab-refresh {
          opacity: 1 !important;
        }
        .page-tab-refresh:hover {
          color: ${token.colorPrimary} !important;
        }
      `}</style>
      <Header
        className="servhub-header"
        style={{
          height: 48,
          lineHeight: 'normal',
          padding: '0 18px',
          display: 'grid',
          gridTemplateColumns: isNarrow ? 'auto 1fr auto' : 'minmax(220px, 280px) 1fr auto',
          alignItems: 'center',
          gap: 16,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorBgContainer,
          position: 'sticky',
          top: 0,
          zIndex: 20,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <Button
            type="text"
            aria-label={collapsed ? t('展开导航菜单') : t('收起导航菜单')}
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={() => {
              collapsedTouched.current = true;
              setCollapsed((prev) => !prev);
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            {/* 仅在已上传 Logo 时渲染图片；未上传或加载失败时不占位 */}
            {brandLogoUrl && !logoLoadFailed && (
              <img
                src={brandLogoUrl}
                alt={t('系统 Logo')}
                onError={() => setLogoLoadFailed(true)}
                style={{
                  height: logoSize,
                  width: 'auto',
                  // 字标为横向比例，默认字标放宽宽度上限避免被压小；自定义 Logo 仍按 3 倍高度约束
                  maxWidth: logoSize * (usingDefaultLogo ? 4.8 : 3),
                  objectFit: 'contain',
                  flexShrink: 0,
                }}
              />
            )}
            {!isNarrow && !usingDefaultLogo && (
              <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {navigationSettings.brandTitle}
              </strong>
            )}
          </div>
        </div>
        <div
          aria-live="polite"
          style={{ minWidth: 0, overflow: 'hidden', color: token.colorTextSecondary, fontSize: 13 }}
        >
          {navigationSettings.announcements.length > 0 && (
            <div style={{ overflow: 'hidden', whiteSpace: 'nowrap' }}>
              <div className="header-announcement-track">
                {navigationSettings.announcements.filter((item) => item.enabled).map((item) => (
                  <span key={item.id} style={{ marginRight: 56 }}>{item.text}</span>
                ))}
              </div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: isNarrow ? 4 : 8 }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: 999,
                border: `1px solid ${pinnedConsole ? token.colorPrimaryBorder : token.colorBorderSecondary}`,
                background: pinnedConsole ? token.colorPrimaryBg : 'transparent',
                padding: '0 2px',
              }}
            >
              <Tooltip title={t('在线接待：客户咨询坐席工作台')}>
                <Button
                  type="text"
                  icon={<CustomerServiceOutlined />}
                  onClick={() => {
                    if (!location.pathname.startsWith('/livechat')) navigate('/livechat');
                    setConsoleModePersisted('closed');
                  }}
                  aria-label={t('在线接待')}
                  style={{ height: 30, paddingInline: isNarrow ? 6 : 10 }}
                >
                  {!isNarrow && t('在线接待')}
                </Button>
              </Tooltip>
              <Tooltip
                title={
                  pinnedConsole
                    ? t('取消固定：关闭固定在屏幕上的接待台')
                    : t('固定接待台：在其他页面也能继续接咨询')
                }
              >
                <Button
                  type="text"
                  aria-label={t('固定接待台')}
                  aria-pressed={pinnedConsole}
                  icon={pinnedConsole ? <PushpinFilled style={{ color: token.colorPrimary }} /> : <PushpinOutlined />}
                  onClick={() => setConsoleModePersisted(pinnedConsole ? 'closed' : 'open')}
                  style={{ height: 30, width: 28, minWidth: 28 }}
                />
              </Tooltip>
            </div>
            <Tooltip title={t('流程助手：卡住时看下一步该点哪儿')}>
              <Button
                type="text"
                onClick={() => openGuideAssistant()}
                aria-label={t('流程助手')}
              >
                {!isNarrow && t('流程助手')}
              </Button>
            </Tooltip>
            <GlobalSearch features={searchFeatures} compact={isNarrow} />
            <HeaderAttendance compact={isNarrow} />
            <Tooltip title={mode === 'dark' ? t('切换为亮色主题') : t('切换为暗色主题')}>
              <Button
                type="text"
                icon={mode === 'dark' ? <SunOutlined /> : <MoonOutlined />}
                aria-label={t('切换主题')}
                onClick={toggleTheme}
              />
            </Tooltip>
            <Tooltip title={t('在线求助')}>
              <Button
                type="text"
                icon={<CustomerServiceOutlined />}
                aria-label={t('在线求助')}
                onClick={() => setHelpOpen((v) => !v)}
              />
            </Tooltip>
            <NotificationCenter />
            <Dropdown menu={{ items: userMenuItems }} placement="bottomRight">
              <Button
                type="text"
                aria-label={t('用户菜单')}
                style={{ display: 'flex', alignItems: 'center', gap: 8, height: 'auto', padding: '4px 6px', maxWidth: isNarrow ? 40 : 200 }}
              >
                <Avatar
                  style={{ backgroundColor: getAvatarColor(user?.id), flexShrink: 0 }}
                  size="small"
                  src={resolveAvatar(user) ?? undefined}
                  icon={<UserOutlined />}
                />
                {!isNarrow && (
                  <span style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {fullName(user)}
                    {hasRole('admin') && (
                      <span
                        className="servhub-role-badge"
                        style={{
                          marginLeft: 6,
                          padding: '1px 6px',
                          fontSize: 11,
                          background: 'var(--servhub-primary)',
                          color: 'var(--servhub-primary-foreground)',
                          borderRadius: 4,
                        }}
                      >
                        {t('管理员')}
                      </span>
                    )}
                  </span>
                )}
              </Button>
            </Dropdown>
        </div>
      </Header>
      <Layout style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {isNarrow ? (
          /* 窄屏：导航改为遮罩抽屉，不再挤压内容区 */
          <Drawer
            placement="left"
            open={!collapsed}
            onClose={() => setCollapsed(true)}
            closable={false}
            width={Math.min(navigationSettings.sidebarWidth, window.innerWidth - 56)}
            styles={{ body: { padding: 0, background: 'var(--servhub-sidebar, #001529)' } }}
            style={{ zIndex: 30 }}
          >
            <div className="servhub-sider servhub-sider-drawer" style={{ height: '100%', overflow: 'auto' }}>
              {menuNode}
            </div>
          </Drawer>
        ) : (
          <Sider
            trigger={null}
            collapsible
            collapsed={collapsed}
            collapsedWidth={navigationSettings.collapsedWidth}
            theme={mode === 'dark' ? 'dark' : 'light'}
            width={navigationSettings.sidebarWidth}
            className="servhub-sider"
            style={{
              overflowY: 'auto',
              overflowX: 'hidden',
              scrollbarGutter: 'stable',
              height: '100%',
              position: 'relative',
              left: 0,
              opacity: menuReady ? 1 : 0,
              visibility: menuReady ? 'visible' : 'hidden',
              // 折叠/展开的宽度过渡：inline 的 opacity-only transition 会覆盖
              // AntD .ant-layout-sider 自带的 all 0.2s 过渡，导致宽度瞬跳（观感卡顿）。
              // 这里显式恢复 width / flex-basis 系列过渡；AntD Sider 折叠靠
              // inline flex: 0 0 <w>px 驱动，四个属性都要列出，缺一个就跳变。
              transition: [
                'width 180ms cubic-bezier(0.2, 0, 0, 1)',
                'flex-basis 180ms cubic-bezier(0.2, 0, 0, 1)',
                'min-width 180ms cubic-bezier(0.2, 0, 0, 1)',
                'max-width 180ms cubic-bezier(0.2, 0, 0, 1)',
                'background-color 160ms ease',
                'opacity 160ms ease',
              ].join(', '),
              contain: 'layout style paint',
            }}
          >
            {menuNode}
          </Sider>
        )}
        <Layout style={{ minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
          <PageTabs />
          <Content
            ref={contentRef}
            className={isIframeRoute ? 'servhub-content servhub-content-iframe' : 'servhub-content'}
            style={{
              flex: 1,
              minHeight: 0,
              margin: 0,
              // 嵌入页尽量铺满：只象征性留一点边距，避免 iframe 里再套一层空白
              padding: isIframeRoute
                ? (isNarrow ? '6px' : '8px')
                : (isNarrow ? '16px 10px 8px' : '20px 20px 12px'),
              overflow: 'auto',
              scrollbarGutter: 'stable',
              background: token.colorBgLayout,
              contain: 'layout style',  // 隔离布局重算，减少导航闪烁
            }}
          >
            <KeepAliveContent />
          </Content>
          <footer
            style={{
              height: 24,
              lineHeight: '20px',
              padding: '2px 12px',
              flexShrink: 0,
              overflow: 'hidden',
              textAlign: 'center',
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
              fontSize: 12,
              color: token.colorTextTertiary,
              borderTop: `1px solid ${token.colorBorderSecondary}`,
              background: token.colorBgContainer,
            }}
          >
            {navigationSettings.copyright || `© ${new Date().getFullYear()} ${navigationSettings.brandTitle || '客策 ServHub 项目管理平台'}. ${t('保留所有权利。')}`}
          </footer>
        </Layout>
      </Layout>
      {consoleMode === 'open' && (
        <div
          style={{
            position: 'fixed',
            right: isNarrow ? 8 : 16,
            bottom: isNarrow ? 8 : 16,
            width: isNarrow ? 'calc(100vw - 16px)' : 'min(980px, 90vw)',
            height: isNarrow ? 'min(72vh, 620px)' : 'min(640px, 76vh)',
            zIndex: 1200,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            borderRadius: 10,
            border: `1px solid ${token.colorBorder}`,
            background: token.colorBgContainer,
            boxShadow: '0 14px 44px rgba(15, 23, 42, 0.24)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '4px 8px 4px 12px',
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
              background: token.colorFillAlter,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <CustomerServiceOutlined style={{ color: token.colorPrimary }} />
              {t('在线接待（已固定）')}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Tooltip title={t('最小化为悬浮球')}>
                <Button
                  type="text"
                  size="small"
                  icon={<MinusOutlined />}
                  aria-label={t('最小化接待台')}
                  onClick={() => setConsoleModePersisted('ball')}
                />
              </Tooltip>
              <Tooltip title={t('刷新接待台')}>
                <Button
                  type="text"
                  size="small"
                  icon={<ReloadOutlined />}
                  aria-label={t('刷新接待台')}
                  onClick={() => setPinnedConsoleKey((prev) => prev + 1)}
                />
              </Tooltip>
              <Tooltip title={t('在新标签页打开完整接待台')}>
                <Button
                  type="text"
                  size="small"
                  icon={<ExportOutlined />}
                  aria-label={t('打开完整接待台')}
                  onClick={() => {
                    window.open(withBase('/livechat'), '_blank', 'noopener');
                  }}
                />
              </Tooltip>
              <Tooltip title={t('收起')}>
                <Button
                  type="text"
                  size="small"
                  icon={<CloseOutlined />}
                  aria-label={t('收起接待台')}
                  onClick={() => setConsoleModePersisted('closed')}
                />
              </Tooltip>
            </span>
          </div>
          <iframe
            key={pinnedConsoleKey}
            ref={consoleFrameRef}
            src={withBase('/livechat-embed')}
            title={t('在线接待')}
            style={{ flex: 1, width: '100%', border: 0, minHeight: 0 }}
          />
        </div>
      )}
      {consoleMode === 'ball' && (
        <Tooltip title={t('展开在线接待（已最小化）')} placement="left">
          <button
            type="button"
            aria-label={t('展开在线接待')}
            onClick={() => setConsoleModePersisted('open')}
            style={{
              position: 'fixed',
              right: isNarrow ? 74 : 88,
              bottom: isNarrow
                ? 'calc(16px + env(safe-area-inset-bottom, 0px))'
                : 24,
              zIndex: 1200,
              width: 44,
              height: 44,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '50%',
              border: `1px solid ${token.colorPrimaryBorder}`,
              background: token.colorBgContainer,
              color: token.colorPrimary,
              boxShadow: '0 6px 18px rgba(15, 23, 42, 0.18)',
              cursor: 'pointer',
            }}
          >
            <CustomerServiceOutlined style={{ fontSize: 18 }} />
            <span
              style={{
                position: 'absolute',
                right: 6,
                top: 6,
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: token.colorSuccess,
              }}
            />
          </button>
        </Tooltip>
      )}
      <OnlineHelp open={helpOpen} onToggle={() => setHelpOpen((v) => !v)} />
      <CallBar />
      <AttendanceGuard />
      <GuideLauncher />
      <WatermarkOverlay />
      <AnnouncementGate items={pendingAnnouncements} onAck={ackAnnouncement} onRefresh={loadPendingAnnouncements} />
    </Layout>
  );
}
