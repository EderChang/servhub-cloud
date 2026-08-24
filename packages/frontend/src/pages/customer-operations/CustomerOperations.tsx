import { Space, Typography } from 'antd';
import OverviewPanel from './OverviewPanel';

export default function CustomerOperations() {
  return (
    <Space direction="vertical" size={24} style={{ width: '100%' }}>
      <div>
        <Typography.Title level={2} style={{ marginBottom: 4 }}>
          运营总览
        </Typography.Title>
        <Typography.Text type="secondary">
          按店铺查看客服质量、响应时效、满意度、工单 SLA、人力工时与经营风险概况。
        </Typography.Text>
      </div>
      <OverviewPanel />
    </Space>
  );
}
