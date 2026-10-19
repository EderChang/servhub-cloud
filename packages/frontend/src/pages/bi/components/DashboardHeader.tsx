import { Typography, Tag } from 'antd';
import {
  BarChartOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
  CustomerServiceOutlined,
  DatabaseOutlined,
  FundOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';

const { Title, Paragraph } = Typography;

export type DashboardType = string;

interface DashboardHeaderProps {
  dashboardType: DashboardType;
  dateRange?: [string, string];
  entityCount?: number;
  dataSource?: string;
  generateTime?: string;
  dashboardName?: string;
  dashboardColor?: string;
  /** 维度口径：运营看板=店铺，客服看板=客服 */
  subjectLabel?: string;
  extra?: ReactNode;
}

const TYPE_CONFIG: Record<string, { title: string; icon: React.ReactNode; color: string }> = {
  operation: { title: '运营数据看板', icon: <FundOutlined />, color: '#1677ff' },
  service: { title: '客服数据看板', icon: <CustomerServiceOutlined />, color: '#52c41a' },
};

export default function DashboardHeader({
  dashboardType,
  dateRange,
  entityCount = 0,
  dataSource = '实体数据',
  generateTime,
  dashboardName,
  dashboardColor,
  subjectLabel,
  extra,
}: DashboardHeaderProps) {
  const preset = TYPE_CONFIG[dashboardType];
  const config = preset ?? {
    title: dashboardName || '自定义数据看板',
    icon: <BarChartOutlined />,
    color: dashboardColor || '#1677ff',
  };
  const updatedAt = generateTime && dayjs(generateTime).isValid()
    ? dayjs(generateTime).format('YYYY-MM-DD HH:mm')
    : '等待数据更新';
  const rangeLabel = dateRange ? `${dateRange[0]} 至 ${dateRange[1]}` : '全部可用数据';
  const hasData = entityCount > 0 || dataSource !== '暂无数据';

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
        <Tag className="bi-dashboard-status" color={hasData ? 'success' : 'default'}>
          <span className={`bi-dashboard-status-dot${hasData ? ' is-ready' : ''}`} />
          {hasData ? '数据已就绪' : '等待数据接入'}
        </Tag>
      </div>

      <div className="bi-dashboard-meta" aria-label="看板数据概况">
        <div className="bi-dashboard-meta-item">
          <span className="bi-dashboard-meta-icon"><TeamOutlined /></span>
          <span className="bi-dashboard-meta-copy">
            <span>分析{subjectLabel ?? '主体'}</span>
            <strong>{entityCount.toLocaleString()}</strong>
          </span>
        </div>
        <div className="bi-dashboard-meta-item">
          <span className="bi-dashboard-meta-icon"><DatabaseOutlined /></span>
          <span className="bi-dashboard-meta-copy">
            <span>数据集</span>
            <strong title={dataSource}>{dataSource}</strong>
          </span>
        </div>
        <div className="bi-dashboard-meta-item bi-dashboard-meta-item-wide">
          <span className="bi-dashboard-meta-icon"><CalendarOutlined /></span>
          <span className="bi-dashboard-meta-copy">
            <span>统计区间</span>
            <strong title={rangeLabel}>{rangeLabel}</strong>
          </span>
        </div>
        <div className="bi-dashboard-meta-item bi-dashboard-meta-item-wide">
          <span className="bi-dashboard-meta-icon"><ClockCircleOutlined /></span>
          <span className="bi-dashboard-meta-copy">
            <span>最近更新</span>
            <strong>{updatedAt}</strong>
          </span>
        </div>
      </div>
    </section>
  );
}
