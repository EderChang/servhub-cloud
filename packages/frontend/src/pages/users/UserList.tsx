import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert,
  Avatar,
  Button,
  Card,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message, } from 'antd';
import type { TableColumnsType } from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import {
  authApi,
  usersApi,
  type ServerListResponse,
  type UserWithRelations,
} from '../../api';
import {
  formatDateTime,
  fromNow,
  fullName,
  getAvatarColor,
  getAvatarText,
} from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

const { Title } = Typography;

const USER_STATUS_LABELS: Record<string, string> = {
  active: '正常',
  inactive: '停用',
  suspended: '已封禁',
};
const USER_STATUS_COLORS: Record<string, string> = {
  active: 'success',
  inactive: 'default',
  suspended: 'error',
};
const STATUS_OPTIONS = Object.entries(USER_STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}));

export default function UserList() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<UserWithRelations[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string | undefined>(undefined);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<UserWithRelations | null>(null);
  const [resetInput, setResetInput] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetResult, setResetResult] = useState<{ username: string; temporaryPassword: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filters: Array<{ field: string; operator: string; value: unknown }> = [];
      if (statusFilter) {
        filters.push({ field: 'status', operator: 'equals', value: statusFilter });
      }
      const res: ServerListResponse<UserWithRelations> = await usersApi.list({
        page,
        pageSize,
        search: search.trim() || undefined,
        filters: filters.length > 0 ? filters : undefined,
      });
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载用户列表失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const handleDelete = async (id: string) => {
    setRemovingId(id);
    try {
      await usersApi.remove(id);
      message.success('用户已删除');
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    } finally {
      setRemovingId(null);
    }
  };

  // 管理员重置密码：不填新密码则由后端生成一次性临时密码，同时踢掉该账号全部会话
  const handleResetPassword = async () => {
    if (!resetTarget) return;
    setResetBusy(true);
    try {
      const result = await authApi.adminResetPassword({
        userId: resetTarget.id,
        newPassword: resetInput.trim() || undefined,
      });
      setResetResult({ username: result.username, temporaryPassword: result.temporaryPassword });
    } catch (err) {
      message.error(err instanceof Error && err.message ? err.message : '重置失败');
    } finally {
      setResetBusy(false);
    }
  };

  const columns: TableColumnsType<UserWithRelations> = [
    {
      title: '用户',
      key: 'user',
      width: 220,
      render: (_, record) => {
        const name = fullName(record);
        return (
          <Space size={8}>
            <Avatar
              size="small"
              src={record.avatar ?? undefined}
              style={{ backgroundColor: getAvatarColor(record.id) }}
            >
              {getAvatarText(name)}
            </Avatar>
            <Link to={`/users/${record.id}`}>{record.username}</Link>
          </Space>
        );
      },
    },
    {
      title: '姓名',
      key: 'fullName',
      render: (_, record) => fullName(record) || '-',
    },
    {
      title: '邮箱',
      dataIndex: 'email',
      key: 'email',
      ellipsis: true,
      render: (val: string) => val || '-',
    },
    {
      title: '角色',
      key: 'roles',
      render: (_, record) => {
        const roles = record.roles ?? [];
        if (roles.length === 0) return <span style={{ color: '#999' }}>-</span>;
        return (
          <Space size={[0, 4]} wrap>
            {roles.map((r) => (
              <Tag key={r.id} color="blue">
                {r.label || r.name}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: '团队',
      key: 'teams',
      render: (_, record) => {
        const teams = record.teams ?? [];
        if (teams.length === 0) return <span style={{ color: '#999' }}>-</span>;
        return (
          <Space size={[0, 4]} wrap>
            {teams.map((t) => (
              <Tag key={t.id} color="cyan">
                {t.name}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (val: string) => (
        <Tag color={USER_STATUS_COLORS[val] ?? 'default'}>
          {USER_STATUS_LABELS[val] ?? val}
        </Tag>
      ),
    },
    {
      title: '最后登录',
      dataIndex: 'lastLoginAt',
      key: 'lastLoginAt',
      width: 160,
      render: (val?: string | null) => (
        <Tooltip title={formatDateTime(val)}>{fromNow(val)}</Tooltip>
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
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => navigate(`/users/${record.id}/edit`)}
            />
          </Tooltip>
          <Tooltip title="重置密码">
            <Button
              type="text"
              size="small"
              icon={<KeyOutlined />}
              onClick={() => {
                setResetTarget(record);
                setResetInput('');
                setResetResult(null);
              }}
            />
          </Tooltip>
          <Popconfirm
            title="删除用户"
            description={`确定要删除用户 "${record.username}" 吗？此操作不可恢复。`}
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
          用户管理
        </Title>
        <Link to="/users/new">
          <Button type="primary" icon={<PlusOutlined />}>
            新建用户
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
            placeholder="搜索用户名 / 姓名 / 邮箱..."
            allowClear
            style={{ width: 280 }}
            prefix={<SearchOutlined style={{ color: '#999' }} />}
          />
          <ServhubSelect
            value={statusFilter}
            onChange={(v) => {
              setStatusFilter(v);
              setPage(1);
            }}
            options={STATUS_OPTIONS}
            placeholder="状态筛选"
            allowClear
            style={{ width: 160 }}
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
            <Table<UserWithRelations>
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
              scroll={{ x: 1100 }}
              size="middle"
            />
          </Spin>
        </Card>
      )}

      <Modal
        title="重置登录密码"
        open={Boolean(resetTarget)}
        onCancel={() => { setResetTarget(null); setResetResult(null); }}
        onOk={handleResetPassword}
        confirmLoading={resetBusy}
        okText={resetResult ? '完成' : '重置密码'}
        cancelText="取消"
        okButtonProps={{ disabled: Boolean(resetResult) }}
      >
        {resetResult ? (
          <Alert
            type="success"
            showIcon
            message={`账号 ${resetResult.username} 的密码已重置`}
            description={(
              <div style={{ marginTop: 8 }}>
                <div>临时密码：<code style={{ fontSize: 14 }}>{resetResult.temporaryPassword}</code></div>
                <div style={{ marginTop: 6, color: '#8c8c8c' }}>
                  请通过安全渠道转告本人，登录后建议立即修改；该账号的所有登录会话已失效。
                </div>
              </div>
            )}
          />
        ) : (
          <>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message={`将为 ${resetTarget?.username ?? ''} 重置密码，该账号所有登录会话会立即失效`}
            />
            <Input.Password
              value={resetInput}
              onChange={(event) => setResetInput(event.target.value)}
              placeholder="留空则自动生成一次性临时密码（至少 8 位）"
            />
          </>
        )}
      </Modal>
    </div>
  );
}
