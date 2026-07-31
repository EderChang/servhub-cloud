import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  dashboard: '仪表盘',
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
};

const BI_LABELS: Record<string, string> = {
  overview: '数据纵览',
  operation: '运营看板',
  service: '客服看板',
  ad: '投放看板',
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
  if (segs.length === 0) return '仪表盘';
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
  if (segs[0] === 'tickets' && segs[1] === 'public-pool') {
    return '公共任务池';
  }
  if (segs[0] === 'bi' && segs[1] === 'custom' && segs[2]) {
    return '自定义看板';
  }
  if (segs[0] === 'bi' && segs[1]) {
    return BI_LABELS[segs[1]] || '数据看板';
  }
  if (segs[0] === 'hrms' && segs[1]) {
    return HRMS_LABELS[segs[1]] || 'HRMS';
  }
  if (segs[0] === 'iframe' && segs[1]) {
    return '嵌入页';
  }
  return PATH_LABELS[segs[0]] || segs[0];
}

const HOME_PATH = '/dashboard';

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
      setCache((prev) => {
        if (prev[activeKey] === outlet) return prev;
        return { ...prev, [activeKey]: outlet };
      });
    }
  }, [activeKey, outlet]);

  // 清理已关闭标签的缓存
  useEffect(() => {
    setCache((prev) => {
      const next: Record<string, React.ReactNode> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (tabKeys.has(k)) next[k] = v;
      }
      return next;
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
  tabs: TabItem[] = [{ key: HOME_PATH, label: '仪表盘', path: HOME_PATH, closable: false }];
  refreshKeys: Record<string, number> = {};
  activeKey: string = HOME_PATH;
  refreshTick: number = 0;
  refreshTargetKey: string | null = null;
  listeners: Set<() => void> = new Set();

  setTabs(tabs: TabItem[]) {
    this.tabs = tabs;
    this.listeners.forEach((l) => l());
  }
  setRefreshKeys(keys: Record<string, number>) {
    this.refreshKeys = keys;
    this.listeners.forEach((l) => l());
  }
  setActiveKey(key: string) {
    this.activeKey = key;
    this.listeners.forEach((l) => l());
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
  const [, forceUpdate] = useState(0);
  const { tabs, refreshKeys, activeKey, refreshTargetKey, refreshTick } = tabStore;

  useEffect(() => {
    const listener = () => forceUpdate((v) => v + 1);
    tabStore.listeners.add(listener);
    return () => { tabStore.listeners.delete(listener); };
  }, []);

  const tabKeys = useMemo(() => new Set(tabs.map((t) => t.key)), [tabs]);
  const [cache, setCache] = useState<Record<string, React.ReactNode>>({});
  const lastTickRef = useRef(0);

  // 刷新时清除目标 key 的缓存，使下次渲染重新捕获 outlet
  useEffect(() => {
    if (refreshTick !== lastTickRef.current && refreshTargetKey) {
      lastTickRef.current = refreshTick;
      setCache((prev) => {
        if (!(refreshTargetKey in prev)) return prev;
        const next = { ...prev };
        delete next[refreshTargetKey];
        return next;
      });
    }
  }, [refreshTick, refreshTargetKey]);

  useEffect(() => {
    if (outlet) {
      setCache((prev) => {
        if (prev[activeKey] === outlet) return prev;
        return { ...prev, [activeKey]: outlet };
      });
    }
  }, [activeKey, outlet]);

  useEffect(() => {
    setCache((prev) => {
      const next: Record<string, React.ReactNode> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (tabKeys.has(k)) next[k] = v;
      }
      return next;
    });
  }, [tabKeys]);

  return (
    <>
      {Object.entries(cache).map(([key, element]) => {
        const rKey = `${key}__${refreshKeys[key] ?? 0}`;
        return (
          <div
            key={rKey}
            style={{ display: key === activeKey ? 'block' : 'none' }}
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
  const currentPath = location.pathname;

  const [tabs, setTabsState] = useState<TabItem[]>(tabStore.tabs);
  const [refreshKeys, setRefreshKeysState] = useState<Record<string, number>>(tabStore.refreshKeys);

  const setTabs = useCallback((updater: (prev: TabItem[]) => TabItem[]) => {
    setTabsState((prev) => {
      const next = updater(prev);
      tabStore.setTabs(next);
      return next;
    });
  }, []);

  const setRefreshKeys = useCallback((updater: (prev: Record<string, number>) => Record<string, number>) => {
    setRefreshKeysState((prev) => {
      const next = updater(prev);
      tabStore.setRefreshKeys(next);
      return next;
    });
  }, []);

  // 当路由变化时，自动添加标签
  useEffect(() => {
    const label = pathToLabel(currentPath);
    setTabs((prev) => {
      const existing = prev.find((t) => t.key === currentPath);
      if (existing) {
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
        padding: '0 16px',
        display: 'flex',
        alignItems: 'center',
        height: 38,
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
