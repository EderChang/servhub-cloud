import { useCallback, useEffect, useState } from 'react';
import { Button, Drawer, Empty, Popconfirm, Space, Spin, Tag, Typography, message } from 'antd';
import { DeleteOutlined, UndoOutlined } from '@ant-design/icons';
import { knowledgeApi, type KnowledgeTrashItem } from '../../api';
import { formatDateTime } from '../../utils';

const { Text } = Typography;

interface TrashDrawerProps {
  open: boolean;
  onClose: () => void;
  /** 恢复或彻底删除后通知父级刷新树 */
  onChanged: () => void;
}

/**
 * 回收站：知识条目删除后是软删（deletedAt），以前只能改数据库才能救回来。
 * 这里提供恢复与彻底删除，恢复会连带父级链和整棵子树。
 */
export default function TrashDrawer({ open, onClose, onChanged }: TrashDrawerProps) {
  const [items, setItems] = useState<KnowledgeTrashItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await knowledgeApi.trash({ page: 1, pageSize: 100 });
      setItems(result.items ?? []);
    } catch (error: any) {
      message.error(error?.message ?? '回收站加载失败');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const handleRestore = async (item: KnowledgeTrashItem) => {
    try {
      const result = await knowledgeApi.restore([item.id]);
      message.success(`已恢复 ${result.restored} 个条目`);
      onChanged();
      void load();
    } catch (error: any) {
      message.error(error?.message ?? '恢复失败');
    }
  };

  const handlePurge = async (item: KnowledgeTrashItem) => {
    try {
      await knowledgeApi.purge(item.id);
      message.success('已彻底删除');
      void load();
    } catch (error: any) {
      message.error(error?.message ?? '删除失败');
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="回收站"
      width={560}
      destroyOnHidden
      extra={
        <Button size="small" onClick={() => void load()} loading={loading}>
          刷新
        </Button>
      }
    >
      <Text type="secondary" style={{ fontSize: 12 }}>
        删除的文档会先进入这里，恢复时会连带父级目录与子文档。彻底删除后无法找回。
      </Text>
      <div style={{ marginTop: 12 }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : items.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="回收站是空的" />
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {items.map((item) => (
              <div
                key={item.id}
                style={{
                  border: '1px solid var(--servhub-border, #f0f0f0)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.type === 'folder' ? '📁 ' : ''}
                      {item.title}
                    </span>
                    {item.withParent && (
                      <Tag bordered={false} color="default">
                        随父级删除
                      </Tag>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                    删除于 {item.deletedAt ? formatDateTime(item.deletedAt) : '-'}
                  </div>
                </div>
                <Button
                  size="small"
                  icon={<UndoOutlined />}
                  onClick={() => void handleRestore(item)}
                >
                  恢复
                </Button>
                <Popconfirm
                  title="彻底删除？"
                  description="该条目及其子文档、历史版本都会被清除，无法恢复。"
                  okText="删除"
                  okType="danger"
                  cancelText="取消"
                  onConfirm={() => void handlePurge(item)}
                >
                  <Button size="small" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </div>
            ))}
          </Space>
        )}
      </div>
    </Drawer>
  );
}
