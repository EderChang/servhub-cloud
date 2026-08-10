import { Typography, Tag, Space } from 'antd';
import {
  BarChartOutlined,
  CustomerServiceOutlined,
  FundOutlined,
  InfoCircleOutlined,
  ShoppingCartOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';

const { Title, Text } = Typography;

export type DashboardType = string;

interface DashboardHeaderProps {
  dashboardType: DashboardType;
  dateRange?: [string, string];
  entityCount?: number;
  dataSource?: string;
  generateTime?: string;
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
  dateRange,
  entityCount = 0,
  dataSource = '实体数据',
  generateTime,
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
    <div
      className="bi-dashboard-hero"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
        flexWrap: 'wrap',
        gap: 10,
      }}
    >
      <div className="bi-dashboard-hero-main" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          className="bi-dashboard-hero-icon"
          style={{
            width: 40,
            height: 40,
            borderRadius: 8,
            background: config.color,
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
          }}
        >
          <span>{config.icon}</span>
        </div>
        <div className="bi-dashboard-hero-copy">
          <div className="bi-dashboard-eyebrow"><ShoppingCartOutlined /> 电商经营分析中心</div>
          <div className="bi-dashboard-title-row">
            <Title level={4} style={{ margin: 0, lineHeight: 1.25 }}>
              {config.title}
            </Title>
            {extra}
          </div>
        </div>
      </div>

      <Space className="bi-dashboard-meta" size={[6, 6]} wrap>
        {dateRange && (
          <Tag color="blue" style={{ margin: 0 }} icon={<InfoCircleOutlined />}>
            数据区间：{dateRange[0]} ~ {dateRange[1]}
          </Tag>
        )}
        <Tag color="green" style={{ margin: 0 }}>
          主体数量：{entityCount.toLocaleString()}
        </Tag>
        <Tag color="purple" style={{ margin: 0 }}>
          数据源：{dataSource}
        </Tag>
        <Tag style={{ margin: 0 }}>
          生成时间：{generateTime || dayjs().format('YYYY-MM-DD HH:mm:ss')}
        </Tag>
      </Space>
    </div>
  );
}
