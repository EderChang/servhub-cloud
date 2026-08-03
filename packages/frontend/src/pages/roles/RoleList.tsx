import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
import { rolesApi, type RoleWithPermissions, type ServerListResponse } from '../../api';
import { DATA_SCOPE_LABELS, formatDateTime } from '../../utils';

const { Title } = Typography;

export default function RoleList() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<RoleWithPermissions[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [removingId, setRemovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res: ServerListResponse<RoleWithPermissions> = await rolesApi.list({
        page,
        pageSize,
        search: search.trim() || undefined,
      });
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载角色列表失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const handleDelete = async (record: RoleWithPermissions) => {
    setRemovingId(record.id);
    try {
      await rolesApi.remove(record.id);
      message.success('角色已删除');
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    } finally {
      setRemovingId(null);
    }
  };

  const columns: TableColumnsType<RoleWithPermissions> = [
    {
      title: '标识',
      dataIndex: 'name',
      key: 'name',
      render: (val: string, record) => (
        <Link to={`/roles/${record.id}`}>{val || '-'}</Link>
      ),
    },
    {
      title: '标签',
      dataIndex: 'label',
      key: 'label',
      render: (val: string) => val || '-',
    },
    {
      title: '数据范围',
      dataIndex: 'dataScope',
      key: 'dataScope',
      width: 110,
      render: (val?: string | null) => (
        <Tag color="geekblue">
          {val ? DATA_SCOPE_LABELS[val] ?? val : '按权限项'}
        </Tag>
      ),
    },
    {
      title: '用户数',
      dataIndex: 'userCount',
      key: 'userCount',
      width: 90,
      align: 'center',
      render: (val?: number) => val ?? 0,
    },
    {
      title: '权限数',
      dataIndex: 'permissionCount',
      key: 'permissionCount',
      width: 90,
      align: 'center',
      render: (val?: number) => val ?? 0,
    },
    {
      title: '系统预置',
      dataIndex: 'isSystem',
      key: 'isSystem',
      width: 100,
      render: (val: boolean) =>
        val ? <Tag color="gold">系统</Tag> : <Tag>自定义</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: (val: string) => formatDateTime(val),
    },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => navigate(`/roles/${record.id}/edit`)}
            />
          </Tooltip>
          {record.isProtected || record.name === 'admin' ? (
            <Tooltip title="超级管理员角色不可删除">
              <Button type="text" size="small" disabled icon={<DeleteOutlined />} />
            </Tooltip>
          ) : (
            <Popconfirm
              title="删除角色"
              description={
                record.userCount
                  ? `确定删除角色“${record.label || record.name}”吗？将同时解除 ${record.userCount} 个用户的该角色关联。`
                  : `确定要删除角色“${record.label || record.name}”吗？`
              }
              okText="删除"
              okType="danger"
              cancelText="取消"
              onConfirm={() => handleDelete(record)}
            >
              <Tooltip title="删除">
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  loading={removingId === record.id}
                />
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
          角色管理
        </Title>
        <Link to="/roles/new">
          <Button type="primary" icon={<PlusOutlined />}>
            新建角色
          </Button>
        </Link>
      </div>

      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <Input.Search
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (e.target.value === '' && search !== '') {
                setSearch('');
                setPage(1);
              }
            }}
            onSearch={handleSearch}
            placeholder="搜索角色标识 / 标签..."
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
            <Table<RoleWithPermissions>
              rowKey="id"
              columns={columns}
              dataSource={items}
              pagination={{
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                showTotal: (t) => `共 ${t} 条`,
                onChange: (p, ps) => {
                  setPage(p);
                  setPageSize(ps);
                },
              }}
              scroll={{ x: 1000 }}
              size="middle"
            />
          </Spin>
        </Card>
      )}
    </div>
  );
}
