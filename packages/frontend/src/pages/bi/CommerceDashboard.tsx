import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Segmented, Spin, Tooltip } from 'antd';
import {
  CustomerServiceOutlined,
  FundOutlined,
  LineChartOutlined,
} from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import DashboardView from './components/DashboardView';
import type { DashboardType } from './components/DashboardHeader';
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

function isCommerceDashboardType(value: string | null): value is CommerceDashboardType {
  return value === 'operation' || value === 'service';
}

export default function CommerceDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // 停用的看板不再出现在切换器里，也不允许通过 URL 直接访问
  const [activeKeys, setActiveKeys] = useState<string[] | null>(null);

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
      headerExtra={(
        <div className="bi-dashboard-switcher" aria-label="数据看板切换">
          <Segmented
            size="small"
            options={[...options]}
            value={dashboardType}
            onChange={handleDashboardChange}
          />
          <Tooltip title="打开 BI 中心新版看板">
            <Button
              size="small"
              type="link"
              icon={<LineChartOutlined />}
              onClick={() => navigate(`/bi/center-v2?view=${dashboardType}`)}
            >
              新版看板
            </Button>
          </Tooltip>
        </div>
      )}
    />
  );
}
