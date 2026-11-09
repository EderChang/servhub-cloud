import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Drawer,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import {
  apiUsersApi,
  type ApiUser,
  type ServerListResponse,
} from '../../api';
import {
  copyToClipboard,
  formatDateTime,
  fromNow,
} from '../../utils';

const { Title, Text, Paragraph } = Typography;

function formatTokenPrefix(prefix?: string): string {
  if (!prefix) return '-';
  const head = prefix.slice(0, 8);
  return prefix.length > 8 ? `${head}...` : head;
}

export default function ApiUserList() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ApiUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // 重新生成 Token
  const [regenToken, setRegenToken] = useState<string | null>(null);
  const [regenName, setRegenName] = useState<string>('');
  const [regenerating, setRegenerating] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsData, setLogsData] = useState<unknown>(null);
  const [logsName, setLogsName] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res: ServerListResponse<ApiUser> = await apiUsersApi.list({
        page,
        pageSize,
        search: search.trim() || undefined,
      });
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载 API 用户列表失败');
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

  const handleToggle = async (record: ApiUser) => {
    const prev = items;
    setItems(
      items.map((i) => (i.id === record.id ? { ...i, isActive: !i.isActive } : i)),
    );
    setTogglingId(record.id);
    try {
      await apiUsersApi.toggle(record.id);
      message.success(record.isActive ? '已禁用' : '已启用');
    } catch (e) {
      setItems(prev);
      const err = e as { message?: string };
      message.error(err?.message ?? '操作失败');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setRemovingId(id);
    try {
      await apiUsersApi.remove(id);
      message.success('API 用户已删除');
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    } finally {
      setRemovingId(null);
    }
  };

  const handleRegenerate = (record: ApiUser) => {
    Modal.confirm({
      title: '重新生成 Token',
      content: `确定要为 "${record.name}" 重新生成 Token 吗？旧 Token 将立即失效，且无法恢复。`,
      okText: '重新生成',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        setRegenerating(true);
        try {
          const res = await apiUsersApi.regenerate(record.id);
          setRegenName(record.name);
          setRegenToken(res.token);
        } catch (e) {
          const err = e as { message?: string };
          message.error(err?.message ?? '重新生成失败');
        } finally {
          setRegenerating(false);
        }
      },
    });
  };

  const handleCopyToken = async () => {
    if (!regenToken) return;
    const ok = await copyToClipboard(regenToken);
    if (ok) message.success('Token 已复制到剪贴板');
    else message.error('复制失败，请手动复制');
  };

  const handleViewLogs = async (record: ApiUser) => {
    setLogsName(record.name);
    setLogsOpen(true);
    setLogsLoading(true);
    setLogsData(null);
    try {
      const data = await apiUsersApi.logs(record.id);
      setLogsData(data);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '加载日志失败');
    } finally {
      setLogsLoading(false);
    }
  };

  /** 已有 API 客户一键升级为全平台接入（通配授权，后续新增接口自动可用） */
  const handleGrantFullAccess = (record: ApiUser) => {
    Modal.confirm({
      title: '开启全平台接入？',
      content: `「${record.name}」将获得全平台所有接口的读写权限（含后续新增功能），原有细粒度授权会被替换。请确认该集成方可信。`,
      okText: '开启',
      cancelText: '取消',
      onOk: async () => {
        await apiUsersApi.setScopes(record.id, [
          { entity: '*', actions: ['*'], scope: 'all' },
        ]);
        message.success('已开启全平台接入');
        await load();
      },
    });
  };

  const columns: TableColumnsType<ApiUser> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (val: string, record) => (
        <Link to={`/api-users/${record.id}`}>{val || '-'}</Link>
      ),
    },
    {
      title: '描述',
      dataIndex: 'description',
      key: 'description',
      ellipsis: true,
      render: (v?: string | null) => v || '-',
    },
    {
      title: '接入范围',
      key: 'scopes',
      width: 140,
      render: (_, record) => {
        const scopes = record.scopes ?? [];
        const full = scopes.some(
          (s) => s.entity === '*' && s.actions.includes('*'),
        );
        if (full) return <Tag color="green">全平台接入</Tag>;
        return (
          <Tooltip
            title={`${scopes.map((s) => s.entity).join('、') || '未授权任何能力'} · 点击开启全平台接入`}
          >
            <Tag
              style={{ cursor: 'pointer' }}
              onClick={() => handleGrantFullAccess(record)}
            >
              {scopes.length} 项授权
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: 'Token 前缀',
      dataIndex: 'tokenPrefix',
      key: 'tokenPrefix',
      width: 140,
      render: (val: string) => (
        <Text code style={{ fontSize: 12 }}>
          {formatTokenPrefix(val)}
        </Text>
      ),
    },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 90,
      render: (val: boolean, record) => (
        <Tooltip title={val ? '点击禁用' : '点击启用'}>
          <Switch
            size="small"
            checked={val}
            loading={togglingId === record.id}
            onChange={() => handleToggle(record)}
          />
        </Tooltip>
      ),
    },
    {
      title: '过期时间',
      dataIndex: 'expiresAt',
      key: 'expiresAt',
      width: 160,
      render: (val?: string | null) =>
        val ? (
          <Tooltip title={formatDateTime(val)}>{formatDateTime(val)}</Tooltip>
        ) : (
          <Tag>永久</Tag>
        ),
    },
    {
      title: '最后使用',
      dataIndex: 'lastUsedAt',
      key: 'lastUsedAt',
      width: 140,
      render: (val?: string | null) => (
        <Tooltip title={formatDateTime(val)}>{fromNow(val)}</Tooltip>
      ),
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
      width: 180,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => navigate(`/api-users/${record.id}`)}
            />
          </Tooltip>
          <Tooltip title="重新生成 Token">
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              loading={regenerating && regenName === record.name}
              onClick={() => handleRegenerate(record)}
            />
          </Tooltip>
          <Tooltip title="查看日志">
            <Button
              type="text"
              size="small"
              icon={<FileTextOutlined />}
              onClick={() => handleViewLogs(record)}
            />
          </Tooltip>
          <Popconfirm
            title="删除 API 用户"
            description={`确定要删除 "${record.name}" 吗？`}
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => handleDelete(record.id)}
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
        </Space>
      ),
    },
  ];

  const renderLogsContent = () => {
    if (logsLoading) {
      return (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin />
        </div>
      );
    }
    if (logsData == null) {
      return <Text type="secondary">暂无日志</Text>;
    }
    if (Array.isArray(logsData)) {
      if (logsData.length === 0) {
        return <Text type="secondary">暂无日志</Text>;
      }
      return (
        <div>
          <Paragraph type="secondary">共 {logsData.length} 条日志</Paragraph>
          <pre
            style={{
              background: 'var(--servhub-fill)',
              padding: 12,
              borderRadius: 4,
              maxHeight: 400,
              overflow: 'auto',
              fontSize: 12,
            }}
          >
            {JSON.stringify(logsData, null, 2)}
          </pre>
        </div>
      );
    }
    return (
      <pre
        style={{
          background: 'var(--servhub-fill)',
          padding: 12,
          borderRadius: 4,
          maxHeight: 400,
          overflow: 'auto',
          fontSize: 12,
        }}
      >
        {JSON.stringify(logsData, null, 2)}
      </pre>
    );
  };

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
          API 用户管理
        </Title>
        <Link to="/api-users/new">
          <Button type="primary" icon={<PlusOutlined />}>
            新建 API 用户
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
            placeholder="搜索名称..."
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
            <Table<ApiUser>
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
              scroll={{ x: 1200 }}
              size="middle"
            />
          </Spin>
        </Card>
      )}

      <Modal
        title="新 Token 已生成"
        open={!!regenToken}
        onCancel={() => setRegenToken(null)}
        footer={[
          <Button key="copy" icon={<CopyOutlined />} onClick={handleCopyToken}>
            复制 Token
          </Button>,
          <Button key="close" type="primary" onClick={() => setRegenToken(null)}>
            我已保存
          </Button>,
        ]}
        closable={false}
        maskClosable={false}
      >
        <Alert
          type="warning"
          showIcon
          message="该 Token 仅显示一次"
          description="请立即复制并妥善保存，关闭后将无法再次查看。"
          style={{ marginBottom: 12 }}
        />
        <Text type="secondary">API 用户：{regenName}</Text>
        <Input.Group style={{ marginTop: 8 }}>
          <Input.TextArea
            value={regenToken ?? ''}
            readOnly
            autoSize={{ minRows: 3 }}
            style={{ fontFamily: 'monospace', fontSize: 12 }}
          />
        </Input.Group>
      </Modal>

      <Drawer
        title={`调用日志 - ${logsName}`}
        open={logsOpen}
        onClose={() => setLogsOpen(false)}
        width="min(640px, 100vw)"
      >
        {renderLogsContent()}
      </Drawer>
    </div>
  );
}
