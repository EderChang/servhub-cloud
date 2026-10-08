import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { Tabs, theme, Tooltip } from 'antd';
import { CloseOutlined, ReloadOutlined } from '@ant-design/icons';

export interface TabItem {
  key: string;
  label: string;
  path: string;
  closable: boolean;
}

const PATH_LABELS: Record<string, string> = {
  operations: '运营总览',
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
  'cost-comparison': '成本测算中心',
  analysis: '客服效能看板',
};

const BI_LABELS: Record<string, string> = {
  commerce: '电商 BI 中心',
  operation: '运营看板',
  service: '客服看板',
  analysis: 'BI 自助分析',
  config: '数据配置',
};

const HRMS_LABELS: Record<string, string> = {
  prediction: '人力测算',
  attendance: '考勤排班',
  audits: '员工操作日志',
  'data-sources': '数据接入',
};

function pathToLabel(pathname: string): string {
  const segs = pathname.split('/').filter(Boolean);
  if (segs.length === 0) return '运营总览';
  if (segs[0] === 'operations') {
    return segs[1] === 'manage' ? '运营管理' : '运营总览';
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
  if (segs[0] === 'bi' && segs[1] === 'custom' && segs[2]) {
    return '自定义看板';
  }
  if (segs[0] === 'bi' && segs[1]) {
    return BI_LABELS[segs[1]] || '数据看板';
  }
  if (segs[0] === 'hrms' && segs[1] === 'manage') {
    return '人力资源';
  }
  if (segs[0] === 'hrms' && segs[1]) {
    return HRMS_LABELS[segs[1]] || 'HRMS';
  }
  if (segs[0] === 'cost-comparison' && segs[1] === 'trend') {
    return '月份成本对比';
  }
  if (segs[0] === 'iframe' && segs[1]) {
    return '嵌入页';
  }
  return PATH_LABELS[segs[0]] || segs[0];
}

const HOME_PATH = '/operations';

export function KeepAliveOutlet({
  activeKey,
  tabKeys,
  refreshKeys,
}: {
  activeKey: string;
  tabKeys: Set<string>;
  refreshKeys: Record<string, number>;
}) {
  const outlet = useOutlet();
  const [cache, setCache] = useState<Record<string, React.ReactNode>>({});
  useEffect(() => {
    if (outlet) {
      setCache((prev) => (prev[activeKey] ? prev : { ...prev, [activeKey]: outlet }));
    }
    // outlet 在每次父组件渲染时都可能产生新引用；缓存只应在进入新路由时写入。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  // 清理已关闭标签的缓存
  useEffect(() => {
    setCache((prev) => {
      let changed = false;
      const next: Record<string, React.ReactNode> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (tabKeys.has(k)) {
          next[k] = v;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tabKeys]);

  return (
    <>
      {Object.entries(cache).map(([key, element]) => {
        // 使用 refreshKey 作为 key 的一部分，刷新时强制重新挂载
        const rKey = `${key}__${refreshKeys[key] ?? 0}`;
        return (
          <div
            key={rKey}
            className={`servhub-page-stage${key === activeKey ? ' is-active' : ''}`}
            style={{ display: key === activeKey ? 'block' : 'none' }}
          >
            {element}
          </div>
        );
      })}
    </>
  );
}

export function PageTabsContent() {
  const location = useLocation();
  const currentPath = location.pathname;

  // 读取全局的 tabs 状态（通过 localStorage 事件或 context）
  return <KeepAliveContent />;
}

class TabStore {
  tabs: TabItem[] = [{ key: HOME_PATH, label: '运营总览', path: HOME_PATH, closable: false }];
  refreshKeys: Record<string, number> = {};
  activeKey: string = HOME_PATH;
  refreshTick: number = 0;
  refreshTargetKey: string | null = null;
  listeners: Set<() => void> = new Set();
  pathLabels: Record<string, string> = {};

  setTabs(tabs: TabItem[]) {
    if (this.tabs === tabs) return;
    this.tabs = tabs;
    this.listeners.forEach((l) => l());
  }
  setRefreshKeys(keys: Record<string, number>) {
    if (this.refreshKeys === keys) return;
    this.refreshKeys = keys;
    this.listeners.forEach((l) => l());
  }
  setActiveKey(key: string) {
    this.activeKey = key;
    this.listeners.forEach((l) => l());
  }
  setPathLabel(path: string, label: string) {
    const normalizedLabel = label.trim();
    if (!normalizedLabel || this.pathLabels[path] === normalizedLabel) return;
    this.pathLabels = { ...this.pathLabels, [path]: normalizedLabel };
    this.tabs = this.tabs.map((tab) => tab.key === path ? { ...tab, label: normalizedLabel } : tab);
    this.listeners.forEach((listener) => listener());
  }
  getPathLabel(path: string) {
    return this.pathLabels[path];
  }
  triggerRefresh(key: string) {
    this.refreshKeys = { ...this.refreshKeys, [key]: (this.refreshKeys[key] ?? 0) + 1 };
    this.refreshTargetKey = key;
    this.refreshTick += 1;
    this.listeners.forEach((l) => l());
  }
}

export const tabStore = new TabStore();

export function KeepAliveContent() {
  const outlet = useOutlet();
  const location = useLocation();
  const [, forceUpdate] = useState(0);
  const { tabs, refreshKeys } = tabStore;
  // 内容缓存必须使用真实路由。若把根路由 `/` 提前归一化为首页路由，
  // 首次登录时会把仅负责跳转的 <Navigate> 缓存到首页 key 下；跳转完成后
  // 因 key 没有变化，真实页面 outlet 永远不会写入，表现为只有导航、内容空白。
  const activeKey = location.pathname;

  useEffect(() => {
    const listener = () => forceUpdate((v) => v + 1);
    tabStore.listeners.add(listener);
    return () => { tabStore.listeners.delete(listener); };
  }, []);

  const tabKeys = useMemo(() => {
    const keys = new Set(tabs.map((t) => t.key));
    // 路由刚切换时 PageTabs 的标签状态会晚一个 effect 更新，当前页必须先保留。
    keys.add(activeKey);
    return keys;
  }, [activeKey, tabs]);
  const [cache, setCache] = useState<Record<string, React.ReactNode>>({});

  useEffect(() => {
    if (outlet) {
      setCache((prev) => (prev[activeKey] ? prev : { ...prev, [activeKey]: outlet }));
    }
    // useOutlet 返回的元素引用可能随父组件渲染变化，不能作为缓存写入依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  useEffect(() => {
    setCache((prev) => {
      let changed = false;
      const next: Record<string, React.ReactNode> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (tabKeys.has(k)) {
          next[k] = v;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tabKeys]);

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
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = theme.useToken();
  const currentPath = location.pathname === '/' ? HOME_PATH : location.pathname;

  const [tabs, setTabsState] = useState<TabItem[]>(tabStore.tabs);
  const [refreshKeys, setRefreshKeysState] = useState<Record<string, number>>(tabStore.refreshKeys);

  const setTabs = useCallback((updater: (prev: TabItem[]) => TabItem[]) => {
    setTabsState(updater);
  }, []);

  const setRefreshKeys = useCallback((updater: (prev: Record<string, number>) => Record<string, number>) => {
    setRefreshKeysState(updater);
  }, []);

  useEffect(() => {
    tabStore.setTabs(tabs);
  }, [tabs]);

  useEffect(() => {
    tabStore.setRefreshKeys(refreshKeys);
  }, [refreshKeys]);

  // 嵌入页面等异步页面可以在配置加载完成后更新当前页签名称。
  useEffect(() => {
    const listener = () => {
      setTabsState(tabStore.tabs);
      setRefreshKeysState(tabStore.refreshKeys);
    };
    tabStore.listeners.add(listener);
    return () => { tabStore.listeners.delete(listener); };
  }, []);

  // 当路由变化时，自动添加标签
  useEffect(() => {
    const label = tabStore.getPathLabel(currentPath) || pathToLabel(currentPath);
    setTabs((prev) => {
      const existing = prev.find((t) => t.key === currentPath);
      if (existing) {
        if (existing.label === label) return prev;
        return prev.map((t) =>
          t.key === currentPath ? { ...t, label } : t,
        );
      }
      return [...prev, { key: currentPath, label, path: currentPath, closable: true }];
    });
  }, [currentPath]);

  const activeKey = useMemo(() => {
    const exact = tabs.find((t) => t.key === currentPath);
    if (exact) return exact.key;
    const segs = currentPath.split('/').filter(Boolean);
    if (segs.length > 1) {
      const parent = `/${segs[0]}`;
      const parentTab = tabs.find((t) => t.key === parent);
      if (parentTab) return parentTab.key;
    }
    return tabs[0]?.key;
  }, [currentPath, tabs]);

  // 将当前 activeKey 同步到 tabStore，供 KeepAliveContent 读取
  useEffect(() => {
    if (tabStore.activeKey !== activeKey) {
      tabStore.setActiveKey(activeKey);
    }
  }, [activeKey]);

  const handleChange = useCallback(
    (key: string) => {
      const tab = tabs.find((t) => t.key === key);
      if (tab) navigate(tab.path);
    },
    [tabs, navigate],
  );

  const handleEdit = useCallback(
    (targetKey: string | React.MouseEvent | React.KeyboardEvent, action: 'add' | 'remove') => {
      if (action !== 'remove') return;
      const key = String(targetKey);
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.key === key);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.key !== key);
        if (key === activeKey && next.length > 0) {
          const fallback = next[Math.min(idx, next.length - 1)];
          navigate(fallback.path);
        }
        return next;
      });
    },
    [activeKey, navigate],
  );
  const handleRefresh = useCallback((key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    tabStore.triggerRefresh(key);
    setRefreshKeysState(tabStore.refreshKeys);
  }, []);

  const tabKeys = useMemo(() => new Set(tabs.map((t) => t.key)), [tabs]);

  // 渲染标签 label（含 hover 刷新按钮）
  const renderLabel = useCallback(
    (tab: TabItem) => (
      <div
        className="page-tab-label"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '0 2px',
        }}
      >
        <span>{tab.label}</span>
        <Tooltip title="刷新此页">
          <ReloadOutlined
            className="page-tab-refresh"
            onClick={(e) => handleRefresh(tab.key, e)}
            style={{
              fontSize: 11,
              color: token.colorTextTertiary,
              opacity: 0,
              transition: 'opacity 0.2s',
              cursor: 'pointer',
            }}
          />
        </Tooltip>
      </div>
    ),
    [handleRefresh, token.colorTextTertiary],
  );

  return (
    <div
      style={{
        background: token.colorBgContainer,
        borderBottom: `1px solid ${token.colorBorderSecondary}`,
        padding: '0 8px',
        display: 'flex',
        alignItems: 'center',
        height: 34,
        flexShrink: 0,
        position: 'relative',
        zIndex: 10,
        overflow: 'hidden',
      }}
    >
      <Tabs
        activeKey={activeKey}
        onChange={handleChange}
        onEdit={handleEdit}
        type="editable-card"
        hideAdd
        size="small"
        tabPosition="top"
        items={tabs.map((t) => ({
          key: t.key,
          label: renderLabel(t),
          closable: t.closable,
          closeIcon: <CloseOutlined style={{ fontSize: 10 }} />,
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
    </div>
  );
}
