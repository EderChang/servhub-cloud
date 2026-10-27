import { Typography } from 'antd';
import {
  BarChartOutlined,
  CustomerServiceOutlined,
  FundOutlined,
  ShoppingCartOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';

const { Title, Paragraph } = Typography;

export type DashboardType = string;

interface DashboardHeaderProps {
  dashboardType: DashboardType;
  dashboardName?: string;
  dashboardColor?: string;
  extra?: ReactNode;
}

const TYPE_CONFIG: Record<string, { title: string; icon: React.ReactNode; color: string }> = {
  operation: { title: '运营数据看板', icon: <FundOutlined />, color: '#1677ff' },
  service: { title: '客服数据看板', icon: <CustomerServiceOutlined />, color: '#52c41a' },
};

export default function DashboardHeader({
  dashboardType,
  dashboardName,
  dashboardColor,
  extra,
}: DashboardHeaderProps) {
  const preset = TYPE_CONFIG[dashboardType];
  const config = preset ?? {
    title: dashboardName || '自定义数据看板',
    icon: <BarChartOutlined />,
    color: dashboardColor || '#1677ff',
  };

  return (
    <section className="bi-dashboard-hero">
      <div className="bi-dashboard-hero-main">
        <div
          className="bi-dashboard-hero-icon"
          style={{ '--bi-accent': config.color } as React.CSSProperties}
        >
          <span>{config.icon}</span>
        </div>
        <div className="bi-dashboard-hero-copy">
          <div className="bi-dashboard-eyebrow">
            <ShoppingCartOutlined /> SERVHUB BUSINESS INTELLIGENCE
          </div>
          <div className="bi-dashboard-title-row">
            <Title level={2}>
              {config.title}
            </Title>
            {extra}
          </div>
          <Paragraph className="bi-dashboard-description">
            聚合业务数据、核心指标与趋势洞察，为运营决策提供统一分析视图。
          </Paragraph>
        </div>
      </div>
    </section>
  );
}
