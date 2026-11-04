import { useEffect, useMemo, useState } from 'react';
import { Alert, Segmented, Spin } from 'antd';
import {
  AppstoreOutlined,
  CustomerServiceOutlined,
  FundOutlined,
  LineChartOutlined,
} from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import DashboardView from './components/DashboardView';
import type { DashboardType } from './components/DashboardHeader';
import type { BiViewMode } from './components/DashboardView';
import { biApi } from '../../api';

type CommerceDashboardType = 'operation' | 'service';

const DASHBOARD_OPTIONS = [
  {
    label: (
      <span className="bi-dashboard-switcher-label">
        <FundOutlined />
        运营面板
      </span>
    ),
    value: 'operation',
  },
  {
    label: (
      <span className="bi-dashboard-switcher-label">
        <CustomerServiceOutlined />
        客服面板
      </span>
    ),
    value: 'service',
  },
] as const;

const VIEW_MODE_OPTIONS: Array<{
  label: JSX.Element;
  value: BiViewMode;
}> = [
  {
    label: (
      <span className="bi-dashboard-switcher-label">
        <AppstoreOutlined />
        画布视图
      </span>
    ),
    value: 'canvas',
  },
  {
    label: (
      <span className="bi-dashboard-switcher-label">
        <LineChartOutlined />
        分析视图
      </span>
    ),
    value: 'analysis',
  },
];

function isCommerceDashboardType(value: string | null): value is CommerceDashboardType {
  return value === 'operation' || value === 'service';
}

import { tenantKey } from '../../utils/tenantStorage';

const viewModeKey = () => tenantKey('bi:view-mode');

function readViewMode(): BiViewMode {
  const saved = window.localStorage.getItem(viewModeKey());
  return saved === 'analysis' ? 'analysis' : 'canvas';
}

export default function CommerceDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeKeys, setActiveKeys] = useState<string[] | null>(null);
  const [viewMode, setViewMode] = useState<BiViewMode>(readViewMode);

  useEffect(() => {
    void biApi
      .getDashboardDefinitions()
      .then((items) => {
        const keys = items
          .filter((item) => item.isActive)
          .map((item) => item.key)
          .filter((key) => key === 'operation' || key === 'service');
        setActiveKeys(keys);
      })
      .catch(() => setActiveKeys(['operation', 'service']));
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(viewModeKey(), viewMode);
    } catch {
      /* 本地存储不可用时静默跳过 */
    }
  }, [viewMode]);

  const options = useMemo(
    () => DASHBOARD_OPTIONS.filter((option) => !activeKeys || activeKeys.includes(option.value)),
    [activeKeys],
  );

  const requestedView = searchParams.get('view');
  const dashboardType: CommerceDashboardType = (
    isCommerceDashboardType(requestedView) && (!activeKeys || activeKeys.includes(requestedView))
      ? requestedView
      : options[0]?.value ?? 'operation'
  );

  useEffect(() => {
    if (!activeKeys || !isCommerceDashboardType(requestedView)) return;
    if (activeKeys.includes(requestedView)) return;
    const nextParams = new URLSearchParams(searchParams);
    if (options[0]) nextParams.set('view', options[0].value);
    else nextParams.delete('view');
    setSearchParams(nextParams, { replace: true });
  }, [activeKeys, options, requestedView, searchParams, setSearchParams]);

  if (!activeKeys) {
    return <Spin style={{ display: 'block', margin: '120px auto' }} />;
  }

  if (options.length === 0) {
    return (
      <Alert
        type="warning"
        showIcon
        style={{ margin: 24 }}
        message="运营面板与客服面板均已停用"
        description="请到「数据配置 - 看板实体」中启用需要的看板后刷新页面。"
      />
    );
  }

  const handleDashboardChange = (value: string | number) => {
    const nextType = String(value) as CommerceDashboardType;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('view', nextType);
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <DashboardView
      dashboardType={dashboardType as DashboardType}
      viewMode={viewMode}
      onViewModeChange={setViewMode}
      headerExtra={(
        <div className="bi-dashboard-switcher" aria-label="看板与视图切换">
          <Segmented
            size="small"
            options={[...options]}
            value={dashboardType}
            onChange={handleDashboardChange}
          />
          <Segmented
            size="small"
            options={VIEW_MODE_OPTIONS}
            value={viewMode}
            onChange={(value) => setViewMode(String(value) as BiViewMode)}
          />
        </div>
      )}
    />
  );
}
