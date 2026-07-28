import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Input,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { entitiesApi, type EntityDef } from '../../api';
import { formatDateTime } from '../../utils';

const { Title } = Typography;

export default function EntityList() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<EntityDef[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await entitiesApi.list({ search: search.trim() || undefined });
      setItems(res.items);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载实体列表失败');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSearch = (value: string) => {
    setSearch(value);
  };

  const handleDelete = async (record: EntityDef) => {
    if (record.isSystem) {
      message.warning('系统预置实体不可删除');
      return;
    }
    try {
      await entitiesApi.remove(record.id);
      message.success('实体已删除');
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    }
  };

  const columns: TableColumnsType<EntityDef> = [
    {
      title: '实体名',
      dataIndex: 'name',
      key: 'name',
      ellipsis: true,
      render: (_, record) => (
        <Link to={`/entities/${record.id}`}>{record.name || '(未命名)'}</Link>
      ),
    },
    {
      title: '标签',
      dataIndex: 'label',
      key: 'label',
      ellipsis: true,
      render: (_, record) => record.label || '-',
    },
    {
      title: '字段数',
      key: 'fieldCount',
      width: 90,
      align: 'center',
      render: (_, record) => (record.fields ? record.fields.length : 0),
    },
    {
      title: '系统预置',
      dataIndex: 'isSystem',
      key: 'isSystem',
      width: 100,
      align: 'center',
      render: (val: boolean) =>
        val ? <Tag color="purple">系统</Tag> : <Tag>自定义</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 90,
      align: 'center',
      render: (val: boolean) =>
        val ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: (val: string) => (
        <Tooltip title={formatDateTime(val)}>{formatDateTime(val)}</Tooltip>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="编辑">
            <Link to={`/entities/${record.id}`}>
              <Button type="text" size="small" icon={<EditOutlined />} />
            </Link>
          </Tooltip>
          {record.isSystem ? (
            <Tooltip title="系统实体不可删除">
              <Button
                type="text"
                size="small"
                disabled
                icon={<DeleteOutlined />}
              />
            </Tooltip>
          ) : (
            <Popconfirm
              title="删除实体"
              description={
                record.isSystem
                  ? '系统预置实体不可删除'
                  : '确定要删除此实体吗？关联的字段和布局也会一并删除，此操作不可恢复。'
              }
              okText="删除"
              okType="danger"
              cancelText="取消"
              onConfirm={() => handleDelete(record)}
            >
              <Tooltip title="删除">
                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
              </Tooltip>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <Title level={4} style={{ margin: 0 }}>
          实体构建器
        </Title>
        <Link to="/entities/new">
          <Button type="primary" icon={<PlusOutlined />}>
            新建实体
          </Button>
        </Link>
      </div>

      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Input.Search
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (e.target.value === '' && search !== '') {
                setSearch('');
              }
            }}
            onSearch={handleSearch}
            placeholder="搜索实体名称或标签..."
            allowClear
            style={{ width: 280 }}
            prefix={<SearchOutlined style={{ color: '#999' }} />}
          />
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
        </div>
      </Card>

      {error ? (
        <Alert
          type="error"
          message="加载失败"
          description={error}
          showIcon
          action={
            <Button size="small" onClick={load} icon={<ReloadOutlined />}>
              重试
            </Button>
          }
        />
      ) : (
        <Card size="small">
          <Spin spinning={loading}>
            <Table<EntityDef>
              rowKey="id"
              columns={columns}
              dataSource={items}
              pagination={{
                showSizeChanger: true,
                showTotal: (t) => `共 ${t} 条`,
              }}
              scroll={{ x: 900 }}
              size="middle"
            />
          </Spin>
        </Card>
      )}
    </div>
  );
}
