import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { Button, Divider, Tabs, theme, Tooltip } from 'antd';
import { CloseCircleOutlined, CloseOutlined, ReloadOutlined } from '@ant-design/icons';
import { useEntityStore } from '../stores/entity';

export interface TabItem {
  key: string;
  label: string;
  path: string;
  closable: boolean;
}

const HOME_PATH = '/';
import { tenantKey } from '../utils/tenantStorage';
import { useI18n } from '../i18n';

// 页签缓存按租户隔离
const storageKey = () => tenantKey('servhub:page-tabs');
const MAX_TABS = 20;

const PATH_LABELS: Record<string, string> = {
  operations: '运营管理',
  tickets: '工单',
  entities: '实体管理',
  workflows: '工作流',
  users: '用户管理',
  roles: '角色权限',
  teams: '团队',
  'api-users': 'API 用户',
  settings: '系统设置',
  profile: '个人资料',
  record: '记录',
  bi: '数据看板',
  hrms: 'HRMS',
  iframe: '嵌入页',
  approval: '审批中心',
  knowledge: '知识库',
  announcements: '通知管理',
  notifications: '消息通知',
  todos: '待办任务',
  'cost-comparison': '成本测算中心',
  analysis: '项目效能看板',
};

const HRMS_LABELS: Record<string, string> = {
  prediction: '人力测算',
  attendance: '考勤排班',
  audits: '员工操作日志',
  'data-sources': '数据接入',
};

// 运营管理（项目管理）二级菜单各页面标签
const OPERATIONS_LABELS: Record<string, string> = {
  workspace: '项目工作台',
  projects: '项目与合同',
  quality: '项目质检考核',
  performance: '绩效与结算',
  risk: '数据风控',
};

// 培训学院各分区标签
const TRAINING_LABELS: Record<string, string> = {
  courses: '课程中心',
  practice: '刷题练习',
  exams: '认证考试',
  scenarios: '情景训练',
  progress: '我的进度',
  achievements: '成就徽章',
  leaderboard: '排行榜',
  community: '学习社区',
  admin: '培训管理',
};

// 人事管理工作台每个分区都是独立路由，标签要显示到具体分区，
// 否则「项目管理 / 排班管理」会挤成一堆同名标签。
const HRMS_SECTION_LABELS: Record<string, string> = {
  overview: '人事总览',
  projects: '项目管理',
  employees: '员工管理',
  departments: '部门管理',
  positions: '岗位管理',
  schedules: '排班管理',
  attendance: '考勤管理',
  leaves: '请假管理',
  payrolls: '工资管理',
  performance: '绩效管理',
  reports: '报表中心',
  settings: '人事设置',
};

export function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return HOME_PATH;
  return pathname;
}

export function pathToLabel(pathname: string): string {
  const segs = pathname.split('/').filter(Boolean);
  if (segs.length === 0) return '工作台';
  if (segs[0] === 'livechat') return '在线接待';
  if (segs[0] === 'livechat-reports') return '在线客服看板';
  if (segs[0] === 'operations') {
    return OPERATIONS_LABELS[segs[1]] || '项目工作台';
  }
  if (segs[0] === 'tickets') {
    if (segs[1] === 'routing') return '工单路由';
    if (segs[1] === 'new') return '新建工单';
    if (segs[2] === 'edit') return '编辑工单';
    if (segs[1]) return '工单详情';
    return '工单';
  }
  if (segs[0] === 'entities') {
    if (segs[1] === 'new') return '新建实体';
    if (segs[2] === 'fields' || segs[1]) return '实体设计';
    return '实体管理';
  }
  if (segs[0] === 'workflows') {
    if (segs[1] === 'new') return '新建工作流';
    if (segs[1]) return '编辑工作流';
    return '工作流';
  }
  if (segs[0] === 'users') {
    if (segs[1] === 'new') return '新建用户';
    if (segs[2] === 'edit') return '编辑用户';
    if (segs[1]) return '用户详情';
    return '用户管理';
  }
  if (segs[0] === 'roles') {
    if (segs[1] === 'new') return '新建角色';
    if (segs[2] === 'edit') return '编辑角色';
    if (segs[1]) return '角色详情';
    return '角色权限';
  }
  if (segs[0] === 'api-users') {
    if (segs[1] === 'new') return '新建 API 用户';
    if (segs[1]) return 'API 用户详情';
    return 'API 用户';
  }
  if (segs[0] === 'record' && segs[1]) {
    // 尝试从实体 store 中查找中文标签（延迟读取避免循环依赖）
    try {
      const entityStore = (window as any).__entityStore__?.getState?.();
      const entities = entityStore?.entities ?? [];
      const entity = entities.find((e: any) => e.name === segs[1]);
      if (entity) return entity.labelPlural || entity.label || segs[1];
    } catch {}
    return segs[1] === 'Ticket' ? '工单' : PATH_LABELS[segs[1]] || segs[1];
  }
  // 旧版 /bi/* 已下线，统一落到新版 BI 工作台
  if (segs[0] === 'bi') {
    return 'BI 工作台';
  }
  if (segs[0] === 'bi-center') {
    if (!segs[1]) return 'BI 工作台';
    if (segs[1] === 'connectors') return '数据源';
    if (segs[1] === 'tables') return segs[2] ? '数据集设计器' : '数据集';
    if (segs[1] === 'charts') return segs[2] ? '图表设计器' : '图表';
    if (segs[1] === 'boards') return segs[2] ? '看板设计器' : '仪表板';
    if (segs[1] === 'insight') return '数据洞察';
    if (segs[1] === 'shares') return '分享管理';
    return 'BI 工作台';
  }
  if (segs[0] === 'hrms' && segs[1] === 'manage') {
    return HRMS_SECTION_LABELS[segs[2]] || '人事总览';
  }
  if (segs[0] === 'hrms') {
    return HRMS_LABELS[segs[1]] || 'HRMS';
  }
  if (segs[0] === 'cost-comparison') {
    return segs[1] === 'trend' ? '月份成本对比' : '成本测算中心';
  }
  if (segs[0] === 'training') {
    if (!segs[1]) return '培训学院';
    if (segs[1] === 'courses' && segs[2]) return '课程详情';
    if (segs[1] === 'exams' && segs[2]) return '参加考试';
    if (segs[1] === 'scenarios' && segs[2]) return '情景演练';
    if (segs[1] === 'tasks') return '我的任务';
    if (segs[1] === 'certificates') return '我的证书';
    if (segs[1] === 'surveys') return '培训问卷';
    return TRAINING_LABELS[segs[1]] || '培训学院';
  }
  if (segs[0] === 'iframe') return '嵌入页';
  if (segs[0] === 'guide') {
    if (segs[1] === 'admin') return '流程编排';
    if (segs[1] === 'flow') return '流程链路';
    if (segs[1] === 'design') return segs[2] === 'new' ? '新建流程' : '画布编排';
    return '流程中心';
  }
  return PATH_LABELS[segs[0]] || segs[0];
}

interface TabState {
  tabs: TabItem[];
  refreshKeys: Record<string, number>;
}

function createHomeTab(): TabItem {
  return { key: HOME_PATH, label: '工作台', path: HOME_PATH, closable: false };
}

function loadPersistedTabs(): TabItem[] | null {
  try {
    const raw = sessionStorage.getItem(storageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const tabs: TabItem[] = parsed
      .filter((item: any) => item && typeof item.key === 'string' && typeof item.path === 'string')
      // 「运营总览」已下线，丢弃旧会话残留的该标签
      .filter((item: any) => item.key !== '/operations' && item.path !== '/operations')
      .slice(0, MAX_TABS)
      .map((item: any) => ({
        key: item.key,
        label: typeof item.label === 'string' && item.label ? item.label : pathToLabel(item.key),
        path: item.path,
        closable: item.key !== HOME_PATH,
      }));
    if (tabs.length === 0) return null;
    if (!tabs.some((tab) => tab.key === HOME_PATH)) tabs.unshift(createHomeTab());
    return tabs;
  } catch {
    return null;
  }
}

class TabStore {
  private state: TabState = { tabs: loadPersistedTabs() ?? [createHomeTab()], refreshKeys: {} };
  private listeners = new Set<() => void>();
  private customLabels: Record<string, string> = {};
  /**
   * 刚被关闭、但路由还在跳转中的标签 key。
   * App 开启了 react-router 的 v7_startTransition，close() 之后调用的 navigate 是
   * transition（低优先级），而标签状态是 useSyncExternalStore 的同步更新；同步更新先落地，
   * 这一帧 PageTabs 仍带着旧 location 渲染，渲染期的 ensure() 会把刚关掉的标签重新补回来，
   * 于是出现「跳到别的页面了，但标签没关掉」。跳转完成前用这个 key 屏蔽 ensure。
   */
  private closingKey: string | null = null;
  activeKey: string = HOME_PATH;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private emit() {
    this.listeners.forEach((listener) => listener());
  }

  private persist() {
    try {
      sessionStorage.setItem(storageKey(), JSON.stringify(this.state.tabs));
    } catch {}
  }

  private commit(patch: Partial<TabState>, notify = true) {
    this.state = { ...this.state, ...patch };
    this.persist();
    if (notify) this.emit();
  }

  /**
   * 保证当前路由一定有对应标签。渲染阶段调用时不发通知（notify=false），
   * 避免在 render 中触发订阅者 setState；副作用阶段再用 syncRoute 补通知。
   */
  ensure(pathname: string, notify = false): boolean {
    const path = normalizePath(pathname);
    if (this.closingKey) {
      // 关闭当前页后、路由跳转完成前的这一帧：不要再把该标签补回来
      if (this.closingKey === path) return false;
      // 路由已经到别的页面，解除屏蔽
      this.closingKey = null;
    }
    this.activeKey = path;
    const label = this.customLabels[path] || pathToLabel(path);
    const current = this.state.tabs;
    const index = current.findIndex((tab) => tab.key === path);
    if (index >= 0) {
      if (current[index].label === label) return false;
      this.commit({ tabs: current.map((tab, i) => (i === index ? { ...tab, label } : tab)) }, notify);
      return true;
    }
    let tabs = [...current, { key: path, label, path, closable: path !== HOME_PATH }];
    if (tabs.length > MAX_TABS) {
      const removable = tabs.findIndex((tab) => tab.closable && tab.key !== path);
      if (removable >= 0) tabs = tabs.filter((_, i) => i !== removable);
    }
    this.commit({ tabs }, notify);
    return true;
  }

  /** 路由变化后调用：补齐标签并通知所有订阅者（含 KeepAlive 缓存） */
  syncRoute(pathname: string) {
    this.ensure(pathname, true);
  }

  /** 页面自行上报更准确的标题（嵌入页、效能看板等异步场景） */
  setPathLabel(path: string, label: string) {
    const normalizedPath = normalizePath(path);
    const normalizedLabel = label.trim();
    if (!normalizedLabel || this.customLabels[normalizedPath] === normalizedLabel) return;
    this.customLabels = { ...this.customLabels, [normalizedPath]: normalizedLabel };
    const index = this.state.tabs.findIndex((tab) => tab.key === normalizedPath);
    if (index < 0) {
      // 只给「当前路由」补标签：页面在 KeepAlive 缓存里时仍可能上报标题，
      // 已关闭的标签不能因此被重新加回来。
      if (this.activeKey === normalizedPath) this.ensure(normalizedPath, true);
      return;
    }
    if (this.state.tabs[index].label === normalizedLabel) return;
    this.commit({
      tabs: this.state.tabs.map((tab, i) => (i === index ? { ...tab, label: normalizedLabel } : tab)),
    });
  }

  triggerRefresh(key: string) {
    this.commit({ refreshKeys: { ...this.state.refreshKeys, [key]: (this.state.refreshKeys[key] ?? 0) + 1 } });
  }

  /** 关闭标签；若关闭的是当前页，返回应跳转的邻页 */
  close(key: string): TabItem | null {
    const tabs = this.state.tabs;
    const index = tabs.findIndex((tab) => tab.key === key);
    if (index < 0) return null;
    const target = tabs[index];
    if (!target.closable) return null;
    const next = tabs.filter((tab) => tab.key !== key);
    const isActive = key === this.activeKey;
    // 关闭当前页时优先跳到右侧邻居，没有则跳到左侧（首页标签始终存在）
    const fallback = isActive ? next[Math.min(index, next.length - 1)] ?? next[0] ?? null : null;
    if (isActive && fallback) {
      // 跳转是 transition，落地前不允许 ensure 把该标签补回来
      this.closingKey = key;
      this.activeKey = fallback.key;
    }
    this.commit({ tabs: next });
    return fallback;
  }

  /** 关闭所有可关闭的标签，只保留首页标签 */
  closeAll(): TabItem {
    const home = this.state.tabs.find((tab) => !tab.closable) ?? createHomeTab();
    // 当前页即将被移除，阻止 ensure 在过渡期间把它补回来
    this.closingKey = this.activeKey;
    this.activeKey = home.key;
    this.commit({ tabs: [home] });
    return home;
  }

  /** 实体列表、看板定义异步加载完成后重算已有标签名称 */
  refreshLabels() {
    const tabs = this.state.tabs.map((tab) => {
      if (this.customLabels[tab.key]) return tab;
      const label = pathToLabel(tab.key);
      return tab.label === label ? tab : { ...tab, label };
    });
    if (tabs.some((tab, index) => tab !== this.state.tabs[index])) this.commit({ tabs });
  }
}

export const tabStore = new TabStore();

function useTabState() {
  return useSyncExternalStore(tabStore.subscribe, tabStore.getSnapshot, tabStore.getSnapshot);
}

export function KeepAliveContent() {
  const outlet = useOutlet();
  const location = useLocation();
  // 内容缓存必须使用真实路由。若把根路由 `/` 提前归一化为首页路由，
  // 首次登录时会把仅负责跳转的 <Navigate> 缓存到首页 key 下；跳转完成后
  // 因 key 没有变化，真实页面 outlet 永远不会写入，表现为只有导航、内容空白。
  const activeKey = location.pathname;
  const { tabs, refreshKeys } = useTabState();

  const tabKeys = useMemo(() => {
    const keys = new Set(tabs.map((tab) => tab.key));
    // 路由刚切换时标签可能还没同步过来，当前页必须先保留。
    keys.add(activeKey);
    keys.add(normalizePath(activeKey));
    return keys;
  }, [activeKey, tabs]);

  const cacheRef = useMemo(() => ({ current: {} as Record<string, React.ReactNode> }), []);
  if (outlet) {
    cacheRef.current[activeKey] = cacheRef.current[activeKey] ?? outlet;
  }
  // 清理已关闭标签的缓存
  for (const key of Object.keys(cacheRef.current)) {
    if (!tabKeys.has(key)) delete cacheRef.current[key];
  }
  const cache = cacheRef.current;

  return (
    <>
      {Object.entries(cache).map(([key, element]) => {
        // 仅点击标签上的刷新按钮时改变 wrapper key，强制重新挂载页面。
        const rKey = `${key}__${refreshKeys[key] ?? 0}`;
        return (
          <div
            key={rKey}
            className={`servhub-page-stage${key === activeKey ? ' is-active' : ''}`}
            aria-hidden={key !== activeKey}
            style={{
              display: key === activeKey ? 'block' : 'none',
              width: '100%',
              height: '100%',
            }}
          >
            {element}
          </div>
        );
      })}
    </>
  );
}

export default function PageTabs() {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = theme.useToken();
  const entities = useEntityStore((state) => state.entities);
  const currentPath = normalizePath(location.pathname);

  // 渲染前先补齐当前路由的标签，避免标签比路由晚一帧出现、高亮错位。
  tabStore.ensure(currentPath);
  const { tabs, refreshKeys } = useTabState();

  useEffect(() => {
    tabStore.syncRoute(location.pathname);
  }, [location.pathname]);

  // 实体 / 看板等异步名称加载完成后，回填已有标签的中文名。
  useEffect(() => {
    tabStore.refreshLabels();
  }, [entities, currentPath]);

  const handleChange = useCallback(
    (key: string) => {
      const tab = tabs.find((item) => item.key === key);
      if (tab) navigate(tab.path);
    },
    [tabs, navigate],
  );

  const handleEdit = useCallback(
    (targetKey: string | React.MouseEvent | React.KeyboardEvent, action: 'add' | 'remove') => {
      if (action !== 'remove') return;
      const fallback = tabStore.close(String(targetKey));
      if (fallback) navigate(fallback.path);
    },
    [navigate],
  );

  const handleRefresh = useCallback((key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    tabStore.triggerRefresh(key);
  }, []);

  // 双击标签关闭（不可关闭的标签如首页除外）
  const handleDoubleClick = useCallback(
    (key: string, closable: boolean) => {
      if (!closable) return;
      const fallback = tabStore.close(key);
      if (fallback) navigate(fallback.path);
    },
    [navigate],
  );

  const closeAllTabs = useCallback(() => {
    const home = tabStore.closeAll();
    navigate(home.path);
  }, [navigate]);

  // 标签溢出后的「更多」下拉：保留隐藏标签列表，末尾追加一键关闭。
  // rc-dropdown 4.x 运行时支持 dropdownRender，但 antd 的 MoreProps 未声明该字段。
  const moreMenuProps = {
    trigger: ['click'],
    dropdownRender: (origin: React.ReactNode) => (
      <>
        {origin}
        <Divider style={{ margin: '4px 0' }} />
        <Button
          type="text"
          block
          size="small"
          icon={<CloseCircleOutlined />}
          onClick={closeAllTabs}
        >
          {t('关闭所有标签页')}
        </Button>
      </>
    ),
  } as unknown as NonNullable<React.ComponentProps<typeof Tabs>['more']>;

  // 渲染标签 label（含 hover 刷新按钮）
  const renderLabel = useCallback(
    (tab: TabItem) => (
      <div
        className="page-tab-label"
        title={tab.closable ? t('双击关闭') : undefined}
        onDoubleClick={() => handleDoubleClick(tab.key, tab.closable)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '0 2px',
          userSelect: 'none',
        }}
      >
        <span>{t(tab.label)}</span>
        <Tooltip title={t('刷新此页')}>
          <ReloadOutlined
            className="page-tab-refresh"
            onClick={(e) => handleRefresh(tab.key, e)}
            style={{
              fontSize: 12,
              flexShrink: 0,
              color: token.colorTextTertiary,
              opacity: 0,
              transition: 'opacity 0.2s',
              cursor: 'pointer',
            }}
          />
        </Tooltip>
      </div>
    ),
    [handleRefresh, handleDoubleClick, token.colorTextTertiary, t],
  );

  return (
    <div
      style={{
        background: token.colorBgContainer,
        borderBottom: `1px solid ${token.colorBorderSecondary}`,
        padding: '0 8px',
        display: 'flex',
        alignItems: 'center',
        height: 38,
        flexShrink: 0,
        position: 'relative',
        zIndex: 10,
        minWidth: 0,
      }}
    >
      <Tabs
        className="page-tabs"
        activeKey={currentPath}
        onChange={handleChange}
        onEdit={handleEdit}
        type="editable-card"
        hideAdd
        size="small"
        tabPosition="top"
        more={moreMenuProps}
        items={tabs.map((tab) => ({
          key: tab.key,
          label: renderLabel(tab),
          closable: tab.closable,
          closeIcon: <CloseOutlined style={{ fontSize: 12 }} />,
        }))}
        style={{
          flex: 1,
          minWidth: 0,
        }}
        tabBarStyle={{
          margin: 0,
          borderBottom: 'none',
        }}
      />

      {/* 一键关闭所有标签页：常驻小按钮，比藏在「更多」下拉里好找 */}
      {tabs.some((tab) => tab.closable) && (
        <Tooltip title={t('关闭所有标签页')} placement="bottomRight">
          <Button
            type="text"
            size="small"
            aria-label={t('关闭所有标签页')}
            icon={<CloseCircleOutlined style={{ fontSize: 14 }} />}
            onClick={closeAllTabs}
            style={{
              flex: 'none',
              marginLeft: 4,
              color: token.colorTextTertiary,
            }}
          />
        </Tooltip>
      )}
    </div>
  );
}
