import { useCallback, useEffect, useState } from 'react';
import type { Key } from 'react';
import { Alert,
  Avatar,
  Button,
  Card,
  Empty,
  Form,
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
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import {
  teamsApi,
  usersApi,
  type ServerListResponse,
  type Team,
  type User,
  type UserWithRelations,
} from '../../api';
import {
  formatDateTime,
  fullName,
  getAvatarColor,
  getAvatarText,
} from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

const { Text } = Typography;

interface TeamRow extends Team {
  memberCount?: number;
}

interface MemberRow {
  userId: string;
  role: 'member' | 'leader';
  user?: User;
}

const ROLE_OPTIONS = [
  { value: 'leader', label: '负责人 (Leader)' },
  { value: 'member', label: '成员 (Member)' },
];
const ROLE_LABELS: Record<string, string> = { leader: '负责人', member: '成员' };
const ROLE_COLORS: Record<string, string> = { leader: 'gold', member: 'blue' };

export default function TeamList() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<TeamRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Key[]>([]);
  const [membersByTeam, setMembersByTeam] = useState<Record<string, MemberRow[]>>({});
  const [loadingMembers, setLoadingMembers] = useState<Record<string, boolean>>({});
  const [removingId, setRemovingId] = useState<string | null>(null);

  // 团队弹窗
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [addMemberForm] = Form.useForm();
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editingTeam, setEditingTeam] = useState<TeamRow | null>(null);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addMemberTeamId, setAddMemberTeamId] = useState<string | null>(null);
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [savingTeam, setSavingTeam] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [userOptions, setUserOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [usersLoading, setUsersLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res: ServerListResponse<TeamRow> = await teamsApi.list({
        page,
        pageSize,
        search: search.trim() || undefined,
      });
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载团队列表失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMembers = useCallback(async (teamId: string) => {
    setLoadingMembers((prev) => ({ ...prev, [teamId]: true }));
    try {
      const team = await teamsApi.get(teamId);
      const members = (team.members ?? []).map((m) => ({
        userId: m.userId,
        role: m.role,
        user: m.user,
      }));
      setMembersByTeam((prev) => ({ ...prev, [teamId]: members }));
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '加载成员失败');
    } finally {
      setLoadingMembers((prev) => ({ ...prev, [teamId]: false }));
    }
  }, []);

  const toggleExpand = (teamId: string) => {
    setExpandedKeys((prev) => {
      if (prev.includes(teamId)) {
        return prev.filter((k) => k !== teamId);
      }
      void loadMembers(teamId);
      return [...prev, teamId];
    });
  };

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };
const handleCreateTeam = async () => {
    let values: Record<string, unknown>;
    try {
      values = (await createForm.validateFields()) as Record<string, unknown>;
    } catch {
      return;
    }
    setCreatingTeam(true);
    try {
      await teamsApi.create({
        name: values.name as string,
        description: (values.description as string) || undefined,
      });
      message.success('团队已创建');
      setCreateOpen(false);
      createForm.resetFields();
      setPage(1);
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '创建失败');
    } finally {
      setCreatingTeam(false);
    }
  };

  const openEdit = (team: TeamRow) => {
    setEditingTeam(team);
    editForm.setFieldsValue({ name: team.name, description: team.description ?? '' });
    setEditOpen(true);
  };

  const handleEditTeam = async () => {
    if (!editingTeam) return;
    let values: Record<string, unknown>;
    try {
      values = (await editForm.validateFields()) as Record<string, unknown>;
    } catch {
      return;
    }
    setSavingTeam(true);
    try {
      await teamsApi.update(editingTeam.id, {
        name: values.name as string,
        description: (values.description as string) || undefined,
      });
      message.success('团队已更新');
      setEditOpen(false);
      setEditingTeam(null);
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '更新失败');
    } finally {
      setSavingTeam(false);
    }
  };

  const handleDeleteTeam = async (team: TeamRow) => {
    setRemovingId(team.id);
    try {
      await teamsApi.remove(team.id);
      message.success('团队已删除');
      setExpandedKeys((prev) => prev.filter((k) => k !== team.id));
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    } finally {
      setRemovingId(null);
    }
  };
const openAddMember = async (teamId: string) => {
    setAddMemberTeamId(teamId);
    setAddMemberOpen(true);
    addMemberForm.resetFields();
    addMemberForm.setFieldsValue({ role: 'member' });
    if (userOptions.length === 0) {
      setUsersLoading(true);
      try {
        const res = await usersApi.list({ pageSize: 200 });
        setUserOptions(
          res.items.map((u: UserWithRelations) => ({
            value: u.id,
            label: `${fullName(u)} (@${u.username})`,
          })),
        );
      } catch (e) {
        const err = e as { message?: string };
        message.error(err?.message ?? '加载用户失败');
      } finally {
        setUsersLoading(false);
      }
    }
  };

  const handleAddMember = async () => {
    if (!addMemberTeamId) return;
    let values: Record<string, unknown>;
    try {
      values = (await addMemberForm.validateFields()) as Record<string, unknown>;
    } catch {
      return;
    }
    setAddingMember(true);
    try {
      await teamsApi.addMember(
        addMemberTeamId,
        values.userId as string,
        (values.role as 'member' | 'leader') || 'member',
      );
      message.success('成员已添加');
      setAddMemberOpen(false);
      await loadMembers(addMemberTeamId);
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '添加成员失败');
    } finally {
      setAddingMember(false);
    }
  };

  const handleRemoveMember = async (teamId: string, userId: string) => {
    try {
      await teamsApi.removeMember(teamId, userId);
      message.success('成员已移除');
      await loadMembers(teamId);
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '移除失败');
    }
  };

  const handleChangeRole = async (
    teamId: string,
    userId: string,
    role: 'member' | 'leader',
  ) => {
    try {
      await teamsApi.updateMember(teamId, userId, role);
      message.success('角色已更新');
      await loadMembers(teamId);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '更新角色失败');
    }
  };

  const columns: TableColumnsType<TeamRow> = [
    {
      title: '团队名',
      dataIndex: 'name',
      key: 'name',
      render: (val: string, record) => (
        <a onClick={() => toggleExpand(record.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>{val || '-'}</a>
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
      title: '成员数',
      dataIndex: 'memberCount',
      key: 'memberCount',
      width: 90,
      align: 'center',
      render: (v?: number) => v ?? 0,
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
      width: 160,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="添加成员">
            <Button
              type="text"
              size="small"
              icon={<UserAddOutlined />}
              onClick={() => openAddMember(record.id)}
            />
          </Tooltip>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openEdit(record)}
            />
          </Tooltip>
          <Popconfirm
            title="删除团队"
            description={`确定要删除团队 "${record.name}" 吗？`}
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => handleDeleteTeam(record)}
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

  const renderExpanded = (record: TeamRow) => {
    const members = membersByTeam[record.id] ?? [];
    const isLoading = loadingMembers[record.id];
    return (
      <div style={{ padding: '4px 0' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
          }}
        >
          <Text strong>成员 ({members.length})</Text>
          <Button
            size="small"
            type="primary"
            ghost
            icon={<UserAddOutlined />}
            onClick={() => openAddMember(record.id)}
          >
            添加成员
          </Button>
        </div>
        {isLoading ? (
          <Spin size="small" />
        ) : members.length === 0 ? (
          <Empty description="暂无成员" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          members.map((m) => (
            <div
              key={m.userId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 0',
                borderBottom: '1px solid #f0f0f0',
              }}
            >
              <Space>
                <Avatar
                  size="small"
                  style={{ backgroundColor: getAvatarColor(m.userId) }}
                >
                  {getAvatarText(fullName(m.user))}
                </Avatar>
                <span>{fullName(m.user) || m.userId}</span>
                {m.user?.username ? (
                  <Text type="secondary">@{m.user.username}</Text>
                ) : null}
              </Space>
              <Space>
                <Tag color={ROLE_COLORS[m.role] ?? 'blue'}>
                  {ROLE_LABELS[m.role] ?? m.role}
                </Tag>
                <ServhubSelect
                  size="small"
                  value={m.role}
                  options={ROLE_OPTIONS}
                  style={{ width: 150 }}
                  onChange={(v) =>
                    handleChangeRole(record.id, m.userId, v as 'member' | 'leader')
                  }
                />
                <Popconfirm
                  title="移除成员"
                  description="确定要移除该成员吗？"
                  okText="移除"
                  okType="danger"
                  cancelText="取消"
                  onConfirm={() => handleRemoveMember(record.id, m.userId)}
                >
                  <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          marginBottom: 16,
        }}
      >
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            createForm.resetFields();
            setCreateOpen(true);
          }}
        >
          新建团队
        </Button>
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
            placeholder="搜索团队名..."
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
            <Table<TeamRow>
              rowKey="id"
              columns={columns}
              dataSource={items}
              expandable={{
                expandedRowKeys: expandedKeys,
                onExpandedRowsChange: (keys) => setExpandedKeys(keys as Key[]),
                onExpand: (expanded, record) => {
                  if (expanded) {
                    void loadMembers(record.id);
                  }
                },
                expandedRowRender: renderExpanded,
              }}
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
              scroll={{ x: 900 }}
              size="middle"
            />
          </Spin>
        </Card>
      )}

      <Modal
        title="新建团队"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreateTeam}
        confirmLoading={creatingTeam}
        okText="创建"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={createForm} layout="vertical">
          <Form.Item
            name="name"
            label="团队名"
            rules={[{ required: true, message: '请输入团队名' }]}
          >
            <Input placeholder="团队名称" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={2} placeholder="团队描述" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="编辑团队"
        open={editOpen}
        onCancel={() => {
          setEditOpen(false);
          setEditingTeam(null);
        }}
        onOk={handleEditTeam}
        confirmLoading={savingTeam}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical">
          <Form.Item
            name="name"
            label="团队名"
            rules={[{ required: true, message: '请输入团队名' }]}
          >
            <Input placeholder="团队名称" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={2} placeholder="团队描述" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="添加成员"
        open={addMemberOpen}
        onCancel={() => setAddMemberOpen(false)}
        onOk={handleAddMember}
        confirmLoading={addingMember}
        okText="添加"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={addMemberForm} layout="vertical">
          <Form.Item
            name="userId"
            label="用户"
            rules={[{ required: true, message: '请选择用户' }]}
          >
            <ServhubSelect
              showSearch
              optionFilterProp="label"
              placeholder="选择用户"
              loading={usersLoading}
              options={userOptions}
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
            />
          </Form.Item>
          <Form.Item name="role" label="角色" rules={[{ required: true }]}>
            <ServhubSelect options={ROLE_OPTIONS} placeholder="选择角色" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
