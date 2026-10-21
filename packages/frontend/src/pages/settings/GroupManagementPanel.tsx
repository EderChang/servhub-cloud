import { useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  message,
  Popconfirm,
  Space,
  Switch,
  Table,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import type { NavigationItemSetting, NavigationSettings } from '../../api';

const { Text } = Typography;

interface GroupManagementPanelProps {
  config: NavigationSettings;
  onUpdate: (nextConfig: NavigationSettings) => boolean | void | Promise<boolean | void>;
  saving: boolean;
}

interface GroupItem {
  key: string;
  label: string;
  sortOrder: number;
  visible: boolean;
  isSystem: boolean;
}

function isSystemGroup(key: string): boolean {
  return [
    'group-entities',
    'group-collab',
    'group-bi',
    'group-analysis',
    'group-hrms',
    'group-admin',
  ].includes(key);
}

export default function GroupManagementPanel({
  config,
  onUpdate,
  saving,
}: GroupManagementPanelProps) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [addingGroup, setAddingGroup] = useState(false);
  const [form] = Form.useForm();

  const groupItems: GroupItem[] = config.items
    .filter((item) => item.key.startsWith('group-'))
    .map((item) => ({
      key: item.key,
      label: item.label,
      sortOrder: item.sortOrder,
      visible: item.visible,
      isSystem: isSystemGroup(item.key),
    }))
    .sort((left, right) => left.sortOrder - right.sortOrder);

  const handleAddGroup = async () => {
    try {
      const values = await form.validateFields();
      const normalizedLabel = String(values.label || '').trim();
      if (groupItems.some((item) => item.label.trim() === normalizedLabel)) {
        form.setFields([{ name: 'label', errors: ['分组名称已存在'] }]);
        return;
      }
      const newKey = `group-${Date.now()}`;
      const nextConfig: NavigationSettings = {
        ...config,
        items: [
          ...config.items,
          {
            key: newKey,
            label: normalizedLabel,
            sortOrder: values.sortOrder ?? 500,
            visible: true,
          },
        ],
      };
      const saved = await onUpdate(nextConfig);
      if (saved === false) return;
      setAddingGroup(false);
      form.resetFields();
      message.success('分组已添加');
    } catch (error) {
      const err = error as { message?: string };
      if (err.message) message.error(err.message);
    }
  };

  const handleEditGroup = async (key: string) => {
    try {
      const values = await form.validateFields();
      const nextConfig: NavigationSettings = {
        ...config,
        items: config.items.map((item) =>
          item.key === key
            ? { ...item, label: values.label, sortOrder: values.sortOrder }
            : item,
        ),
      };
      const saved = await onUpdate(nextConfig);
      if (saved === false) return;
      setEditingKey(null);
      form.resetFields();
      message.success('分组已更新');
    } catch (error) {
      const err = error as { message?: string };
      if (err.message) message.error(err.message);
    }
  };

  const handleDeleteGroup = async (key: string) => {
    if (isSystemGroup(key)) {
      message.warning('系统分组不可删除，可在导航布局中关闭显示');
      return;
    }
    const nextConfig: NavigationSettings = {
      ...config,
      items: config.items.filter((item) => item.key !== key),
      iframePages: config.iframePages.map((item) =>
        item.group === key.replace(/^group-/, '')
          ? { ...item, group: 'root' }
          : item,
      ),
    };
    const saved = await onUpdate(nextConfig);
    if (saved === false) return;
    message.success('分组已删除');
  };

  const handleToggleVisible = async (key: string, visible: boolean) => {
    const nextConfig: NavigationSettings = {
      ...config,
      items: config.items.map((item) =>
        item.key === key ? { ...item, visible } : item,
      ),
    };
    await onUpdate(nextConfig);
  };

  const startEdit = (record: GroupItem) => {
    setEditingKey(record.key);
    form.setFieldsValue({
      label: record.label,
      sortOrder: record.sortOrder,
    });
  };

  const cancelEdit = () => {
    setEditingKey(null);
    form.resetFields();
  };

  const columns = [
    {
      title: '分组名称',
      dataIndex: 'label',
      key: 'label',
      render: (text: string, record: GroupItem) =>
        editingKey === record.key ? (
          <Form.Item
            name="label"
            noStyle
            rules={[{ required: true, message: '请输入分组名称' }]}
          >
            <Input placeholder="分组名称" maxLength={20} />
          </Form.Item>
        ) : (
          <Text strong>{text}</Text>
        ),
    },
    {
      title: '分组标识',
      dataIndex: 'key',
      key: 'key',
      render: (text: string) => <Text type="secondary">{text}</Text>,
    },
    {
      title: '排序',
      dataIndex: 'sortOrder',
      key: 'sortOrder',
      width: 120,
      render: (value: number, record: GroupItem) =>
        editingKey === record.key ? (
          <Form.Item name="sortOrder" noStyle>
            <InputNumber min={0} max={1000} placeholder="排序" style={{ width: '100%' }} />
          </Form.Item>
        ) : (
          <Text>{value}</Text>
        ),
    },
    {
      title: '显示',
      dataIndex: 'visible',
      key: 'visible',
      width: 80,
      render: (visible: boolean, record: GroupItem) => (
        <Switch
          checked={visible}
          onChange={(checked) => handleToggleVisible(record.key, checked)}
          disabled={saving}
        />
      ),
    },
    {
      title: '类型',
      dataIndex: 'isSystem',
      key: 'isSystem',
      width: 100,
      render: (isSystem: boolean) =>
        isSystem ? <Text type="secondary">系统分组</Text> : <Text>自定义</Text>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 160,
      render: (_: unknown, record: GroupItem) => {
        if (editingKey === record.key) {
          return (
            <Space size={4}>
              <Button
                type="link"
                size="small"
                onClick={() => handleEditGroup(record.key)}
                loading={saving}
              >
                保存
              </Button>
              <Button type="link" size="small" onClick={cancelEdit}>
                取消
              </Button>
            </Space>
          );
        }
        return (
          <Space size={4}>
            <Button
              type="text"
              icon={<EditOutlined />}
              title="编辑"
              onClick={() => startEdit(record)}
            />
            {!record.isSystem && (
              <Popconfirm
                title="删除分组"
                description="确定删除此分组吗？分组内的菜单项需要重新分配位置。"
                okText="删除"
                okType="danger"
                cancelText="取消"
                onConfirm={() => handleDeleteGroup(record.key)}
              >
                <Button type="text" danger icon={<DeleteOutlined />} title="删除" />
              </Popconfirm>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <Text type="secondary">管理导航分组，支持新增、编辑、删除自定义分组。系统分组不可删除。</Text>
        </div>
        {!addingGroup && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setAddingGroup(true)}
            disabled={saving}
          >
            新增分组
          </Button>
        )}
      </div>

      {addingGroup && (
        <div
          style={{
            marginBottom: 16,
            padding: 16,
            border: '1px solid var(--servhub-divider)',
            borderRadius: 6,
            backgroundColor: 'var(--servhub-fill-soft)',
          }}
        >
          <Form form={form} layout="inline">
            <Form.Item
              name="label"
              label="分组名称"
              rules={[{ required: true, message: '请输入分组名称' }]}
            >
              <Input placeholder="例如：报表中心" maxLength={20} style={{ width: 180 }} />
            </Form.Item>
            <Form.Item name="sortOrder" label="排序" initialValue={500}>
              <InputNumber min={0} max={1000} placeholder="500" style={{ width: 100 }} />
            </Form.Item>
            <Form.Item>
              <Space>
                <Button type="primary" onClick={handleAddGroup} loading={saving}>
                  添加
                </Button>
                <Button onClick={() => {
                  setAddingGroup(false);
                  form.resetFields();
                }}>
                  取消
                </Button>
              </Space>
            </Form.Item>
          </Form>
        </div>
      )}

      <Form form={form}>
        <Table
          rowKey="key"
          columns={columns}
          dataSource={groupItems}
          pagination={false}
          size="small"
          scroll={{ x: 800 }}
        />
      </Form>
    </div>
  );
}
