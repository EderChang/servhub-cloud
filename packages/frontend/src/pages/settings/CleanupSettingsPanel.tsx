import { useState } from 'react';
import { Alert, Button, Card, Col, Divider, InputNumber, Row, Space, Typography, message, Popconfirm } from 'antd';
import { DeleteOutlined, ExclamationCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { cleanupApi, settingsApi } from '../../api';

const { Text, Title } = Typography;

export default function CleanupSettingsPanel() {
  const [loading, setLoading] = useState(false);
  const [activityDays, setActivityDays] = useState(90);
  const [notificationDays, setNotificationDays] = useState(30);
  const [ticketDays, setTicketDays] = useState(180);

  const handleRunAll = async () => {
    setLoading(true);
    try {
      const result = await cleanupApi.run();
      message.success(`清理完成：活动${result.activities.deleted}条，通知${result.notifications.deleted}条，工单归档${result.tickets.archived}条，图片${result.images.deleted}个`);
    } catch {
      message.error('清理失败');
    } finally {
      setLoading(false);
    }
  };

  const handleCleanActivities = async () => {
    setLoading(true);
    try {
      const result = await cleanupApi.cleanActivities(activityDays);
      message.success(`已清理 ${result.deleted} 条活动日志`);
    } catch {
      message.error('清理失败');
    } finally {
      setLoading(false);
    }
  };

  const handleCleanNotifications = async () => {
    setLoading(true);
    try {
      const result = await cleanupApi.cleanNotifications(notificationDays);
      message.success(`已清理 ${result.deleted} 条通知`);
    } catch {
      message.error('清理失败');
    } finally {
      setLoading(false);
    }
  };

  const handleArchiveTickets = async () => {
    setLoading(true);
    try {
      const result = await cleanupApi.archiveTickets(ticketDays);
      message.success(`已归档 ${result.archived} 条历史工单`);
    } catch {
      message.error('归档失败');
    } finally {
      setLoading(false);
    }
  };

  const handleCleanImages = async () => {
    setLoading(true);
    try {
      const result = await cleanupApi.cleanImages();
      message.success(`已清理 ${result.deleted} 个超期图片`);
    } catch {
      message.error('清理失败');
    } finally {
      setLoading(false);
    }
  };

  const handleCleanByCategory = async (category: string, label: string) => {
    setLoading(true);
    try {
      const result = await cleanupApi.cleanByCategory(category);
      message.success(`已清理 ${result.deleted} 个${label}附件`);
    } catch {
      message.error('清理失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <Alert
        message="数据清理"
        description="定期清理老旧数据可提升系统性能。系统每6小时自动执行一次清理。手动清理仅超级管理员可操作。"
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
      />

      <Card title={<Space><ThunderboltOutlined />一键清理全部</Space>} size="small" style={{ marginBottom: 16 }}>
        <Popconfirm
          title="确认执行一键清理？"
          description="将清理活动日志、通知、归档工单、删除超期图片"
          okText="确认清理"
          okType="danger"
          cancelText="取消"
          onConfirm={handleRunAll}
        >
          <Button type="primary" danger icon={<DeleteOutlined />} loading={loading}>
            执行全部清理
          </Button>
        </Popconfirm>
      </Card>

      <Card title="活动日志" size="small" style={{ marginBottom: 16 }}>
        <Row gutter={16} align="middle">
          <Col flex="auto">
            <Space>
              <Text>保留天数：</Text>
              <InputNumber min={1} max={3650} value={activityDays} onChange={(v) => setActivityDays(v ?? 90)} />
              <Text type="secondary">天前的活动日志将被清理</Text>
            </Space>
          </Col>
          <Col>
            <Popconfirm title="确认清理？" okText="清理" okType="danger" cancelText="取消" onConfirm={handleCleanActivities}>
              <Button danger icon={<DeleteOutlined />} loading={loading}>清理活动日志</Button>
            </Popconfirm>
          </Col>
        </Row>
      </Card>

      <Card title="通知" size="small" style={{ marginBottom: 16 }}>
        <Row gutter={16} align="middle">
          <Col flex="auto">
            <Space>
              <Text>保留天数：</Text>
              <InputNumber min={1} max={3650} value={notificationDays} onChange={(v) => setNotificationDays(v ?? 30)} />
              <Text type="secondary">天前的已读通知将被清理</Text>
            </Space>
          </Col>
          <Col>
            <Popconfirm title="确认清理？" okText="清理" okType="danger" cancelText="取消" onConfirm={handleCleanNotifications}>
              <Button danger icon={<DeleteOutlined />} loading={loading}>清理通知</Button>
            </Popconfirm>
          </Col>
        </Row>
      </Card>

      <Card title="历史工单归档" size="small" style={{ marginBottom: 16 }}>
        <Row gutter={16} align="middle">
          <Col flex="auto">
            <Space>
              <Text>归档阈值：</Text>
              <InputNumber min={30} max={3650} value={ticketDays} onChange={(v) => setTicketDays(v ?? 180)} />
              <Text type="secondary">天前已关闭的工单将被归档（软删除）</Text>
            </Space>
          </Col>
          <Col>
            <Popconfirm title="确认归档？" okText="归档" okType="danger" cancelText="取消" onConfirm={handleArchiveTickets}>
              <Button danger icon={<DeleteOutlined />} loading={loading}>归档工单</Button>
            </Popconfirm>
          </Col>
        </Row>
      </Card>

      <Card title="附件清理" size="small">
        <Alert
          message="图片附件超过3个月将自动删除"
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
        />
        <Space wrap>
          <Popconfirm title="确认删除所有超期图片？" okText="删除" okType="danger" cancelText="取消" onConfirm={handleCleanImages}>
            <Button danger icon={<DeleteOutlined />} loading={loading}>删除超期图片</Button>
          </Popconfirm>
          <Popconfirm title="确认删除所有文档附件？" okText="删除" okType="danger" cancelText="取消" onConfirm={() => handleCleanByCategory('document', '文档')}>
            <Button danger icon={<DeleteOutlined />} loading={loading}>删除所有文档</Button>
          </Popconfirm>
          <Popconfirm title="确认删除所有视频附件？" okText="删除" okType="danger" cancelText="取消" onConfirm={() => handleCleanByCategory('video', '视频')}>
            <Button danger icon={<DeleteOutlined />} loading={loading}>删除所有视频</Button>
          </Popconfirm>
          <Popconfirm title="确认删除所有音频附件？" okText="删除" okType="danger" cancelText="取消" onConfirm={() => handleCleanByCategory('audio', '音频')}>
            <Button danger icon={<DeleteOutlined />} loading={loading}>删除所有音频</Button>
          </Popconfirm>
          <Popconfirm title="确认删除所有其他附件？" okText="删除" okType="danger" cancelText="取消" onConfirm={() => handleCleanByCategory('other', '其他')}>
            <Button danger icon={<DeleteOutlined />} loading={loading}>删除其他附件</Button>
          </Popconfirm>
        </Space>
      </Card>
    </div>
  );
}
