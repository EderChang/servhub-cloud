import { Typography, Tag, Space } from 'antd';
import {
  BarChartOutlined,
  CustomerServiceOutlined,
  FundOutlined,
  InfoCircleOutlined,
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
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 16,
        flexWrap: 'wrap',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: 8,
            background: `${config.color}15`,
            color: config.color,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 20,
          }}
        >
          {config.icon}
        </div>
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {config.title}
          </Title>
          <Text type="secondary" style={{ fontSize: 12 }}>
            <InfoCircleOutlined style={{ marginRight: 4 }} />
            实时数据分析与可视化
          </Text>
        </div>
      </div>

      <Space size="middle" wrap>
        {dateRange && (
          <Tag color="blue" style={{ margin: 0 }}>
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
