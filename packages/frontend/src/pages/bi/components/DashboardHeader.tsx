import { Typography } from 'antd';
import type { ReactNode } from 'react';

const { Title } = Typography;

export type DashboardType = string;

interface DashboardHeaderProps {
  dashboardType: DashboardType;
  dashboardName?: string;
  dashboardColor?: string;
  extra?: ReactNode;
}

const TYPE_TITLES: Record<string, string> = {
  operation: '运营数据看板',
  service: '客服数据看板',
};

/**
 * 看板页眉：只保留标题与右侧操作区。
 * 图标、英文 eyebrow、说明性副标题属于装饰性赘述，已移除。
 */
export default function DashboardHeader({
  dashboardType,
  dashboardName,
  extra,
}: DashboardHeaderProps) {
  const title = TYPE_TITLES[dashboardType] ?? (dashboardName || '自定义数据看板');

  return (
    <section className="bi-dashboard-hero">
      <div className="bi-dashboard-title-row">
        <Title level={4}>{title}</Title>
        {extra}
      </div>
    </section>
  );
}
