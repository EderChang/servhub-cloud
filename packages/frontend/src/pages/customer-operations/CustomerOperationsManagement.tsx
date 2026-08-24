import { Result, Space, Tabs, Typography } from 'antd';
import {
  AuditOutlined,
  FileProtectOutlined,
  SafetyCertificateOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth';
import PerformancePanel from './PerformancePanel';
import ProjectsPanel from './ProjectsPanel';
import QualityPanel from './QualityPanel';
import RiskPanel from './RiskPanel';

export default function CustomerOperationsManagement() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { hasPermission, hasRole } = useAuthStore();
  const canRead = (entity: string) => hasRole('admin') || hasPermission(entity, 'read');
  const items = [
    canRead('QualityInspection') && {
      key: 'quality',
      label: <span><AuditOutlined /> 客服质检考核</span>,
      children: <QualityPanel />,
    },
    canRead('ProjectContract') && {
      key: 'projects',
      label: <span><FileProtectOutlined /> 项目与合同</span>,
      children: <ProjectsPanel />,
    },
    canRead('PerformanceSettlement') && {
      key: 'performance',
      label: <span><TrophyOutlined /> 绩效与结算</span>,
      children: <PerformancePanel />,
    },
    canRead('RiskControl') && {
      key: 'risk',
      label: <span><SafetyCertificateOutlined /> 数据风控</span>,
      children: <RiskPanel />,
    },
  ].filter(Boolean) as Array<{ key: string; label: React.ReactNode; children: React.ReactNode }>;
  const requestedPage = searchParams.get('page');
  const activePage = items.some((item) => item.key === requestedPage)
    ? requestedPage as string
    : items[0]?.key;

  useEffect(() => {
    if (!activePage || requestedPage === activePage) return;
    const next = new URLSearchParams(searchParams);
    next.set('page', activePage);
    setSearchParams(next, { replace: true });
  }, [activePage, requestedPage, searchParams, setSearchParams]);

  if (items.length === 0) {
    return (
      <Result
        status="403"
        title="无权访问"
        subTitle="当前角色未获得运营管理权限，请联系管理员授权。"
      />
    );
  }

  return (
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <div>
        <Typography.Title level={2} style={{ marginBottom: 4 }}>
          运营管理
        </Typography.Title>
        <Typography.Text type="secondary">
          在统一入口分页管理客服质检、项目合同、绩效结算和风险预警。
        </Typography.Text>
      </div>
      <Tabs
        className="customer-operations-management-tabs"
        activeKey={activePage}
        destroyInactiveTabPane
        items={items}
        onChange={(page) => {
          const next = new URLSearchParams(searchParams);
          next.set('page', page);
          setSearchParams(next, { replace: true });
        }}
      />
    </Space>
  );
}
