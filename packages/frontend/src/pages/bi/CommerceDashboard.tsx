import { Segmented } from 'antd';
import {
  CustomerServiceOutlined,
  FundOutlined,
} from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import DashboardView from './components/DashboardView';
import type { DashboardType } from './components/DashboardHeader';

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
  const requestedView = searchParams.get('view');
  const dashboardType: CommerceDashboardType = isCommerceDashboardType(requestedView)
    ? requestedView
    : 'operation';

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
            options={[...DASHBOARD_OPTIONS]}
            value={dashboardType}
            onChange={handleDashboardChange}
          />
        </div>
      )}
    />
  );
}
