import { Typography, Tag, Space } from 'antd';
import {
  BarChartOutlined,
  CustomerServiceOutlined,
  FundOutlined,
  InfoCircleOutlined,
  RiseOutlined,
  ShoppingCartOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';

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
}

const TYPE_CONFIG: Record<string, { title: string; icon: React.ReactNode; color: string }> = {
  operation: { title: '运营数据看板', icon: <FundOutlined />, color: '#1677ff' },
  service: { title: '客服数据看板', icon: <CustomerServiceOutlined />, color: '#52c41a' },
  ad: { title: '投放数据看板', icon: <BarChartOutlined />, color: '#722ed1' },
};

export default function DashboardHeader({
  dashboardType,
  dateRange,
  entityCount = 0,
  dataSource = '实体数据',
  generateTime,
  dashboardName,
  dashboardColor,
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
        marginBottom: 18,
        flexWrap: 'wrap',
        gap: 12,
      }}
    >
      <div className="bi-dashboard-hero-main" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div
          className="bi-dashboard-hero-icon"
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            background: `linear-gradient(145deg, ${config.color}, ${config.color}bb)`,
            color: config.color,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 22,
          }}
        >
          <span style={{ color: '#fff' }}>{config.icon}</span>
        </div>
        <div>
          <div className="bi-dashboard-eyebrow"><ShoppingCartOutlined /> 电商经营分析中心</div>
          <Title level={3} style={{ margin: '2px 0 0' }}>
            {config.title}
          </Title>
          <Text type="secondary" style={{ fontSize: 12.5 }}>
            <RiseOutlined style={{ marginRight: 5 }} />
            经营指标、渠道趋势与转化效率的统一分析视图
          </Text>
        </div>
      </div>

      <Space className="bi-dashboard-meta" size={[8, 8]} wrap>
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
