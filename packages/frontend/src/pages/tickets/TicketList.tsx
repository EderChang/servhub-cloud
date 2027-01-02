import { useCallback, useEffect, useRef, useState, type Key } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert,
  Avatar,
  Button,
  Card,
  Checkbox,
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
import type { TableColumnsType, TableProps } from 'antd';
import { ApartmentOutlined, CopyOutlined, DeleteOutlined, EditOutlined, ReloadOutlined, TeamOutlined, ThunderboltOutlined } from '@ant-design/icons';
import {
  entitiesApi,
  recordsApi,
  teamsApi,
  type DynamicRecord,
  type EntityDef,
  type FieldDef,
  type ListColumn,
} from '../../api';
import { FieldValue } from '../../components/DynamicField';
import { collectLinkIds, formatLinkValue, loadLinkOptions } from '../../utils/linkOptions';
import { useAuthStore } from '../../stores/auth';
import {
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
  copyToClipboard,
  formatDateTime,
  fromNow,
  fullName,
  getAvatarColor,
  getAvatarText,
  viTagColor,
} from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';
import { ticketRoutingApi } from '../../api/ticketRouting';

const STATUS_OPTIONS = Object.entries(STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}));

const PRIORITY_OPTIONS = Object.entries(PRIORITY_LABELS).map(([value, label]) => ({
  value,
  label,
}));

interface TicketData {
  status?: string;
  priority?: string;
  subject?: string;
  ticketNumber?: string;
  description?: string;
  [key: string]: unknown;
}

const { Text } = Typography;

function readData(record: DynamicRecord): TicketData {
  return (record.data ?? {}) as TicketData;
}

const DEFAULT_LIST_COLUMNS: ListColumn[] = [
  {
    field: 'subject',
    label: '工单',
    width: 260,
    isLink: true,
  },
  { field: 'status', label: '状态', width: 110 },
  { field: 'priority', label: '优先级', width: 100 },
  { field: 'assignedTeam', label: '负责团队', width: 150 },
  { field: 'assignedTo', label: '指派人员', width: 170 },
  {
    field: 'createdAt',
    label: '创建时间',
    width: 150,
    isSortable: true,
  },
];

function readListColumns(entity: EntityDef | null): ListColumn[] {
  const layout = entity?.layouts
    ?.filter((item) => item.type === 'list')
    .sort((left, right) => Number(right.isDefault) - Number(left.isDefault))[0];
  const panels = layout?.panels as unknown;
  if (
    panels &&
    !Array.isArray(panels) &&
    typeof panels === 'object' &&
    Array.isArray((panels as { columns?: unknown }).columns)
  ) {
    const configured = (panels as { columns: ListColumn[] }).columns;
    if (configured.length > 0) return configured;
  }
  return DEFAULT_LIST_COLUMNS;
}

export default function TicketList() {
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canCreate = hasPermission('Ticket', 'create');
  const canUpdate = hasPermission('Ticket', 'update');
  const canDelete = hasPermission('Ticket', 'delete');
  const canExport = hasPermission('Ticket', 'export');
  const canAssign = hasPermission('Ticket', 'assign');
  const me = useAuthStore((state) => state.user);
  const [poolFilter, setPoolFilter] = useState<'' | 'unclaimed' | 'claimed'>('');
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [transferTarget, setTransferTarget] = useState<DynamicRecord | null>(null);
  const [transferMembers, setTransferMembers] = useState<Array<{ id: string; name: string }>>([]);
  const [transferUserId, setTransferUserId] = useState<string | null>(null);
  const [backToPool, setBackToPool] = useState(false);
  const [transferring, setTransferring] = useState(false);

  const handleClaim = async (record: DynamicRecord) => {
    setClaimingId(record.id);
    try {
      await recordsApi.claim('Ticket', record.id);
      message.success('认领成功，该工单已指派给你');
      void load();
    } catch (e) {
      message.error((e as { message?: string })?.message ?? '认领失败');
    } finally {
      setClaimingId(null);
    }
  };

  const openTransfer = async (record: DynamicRecord) => {
    setTransferTarget(record);
    setTransferUserId(null);
    setBackToPool(false);
    setTransferMembers([]);
    const teamId = record.assignedTeamId;
    if (teamId) {
      try {
        const team = (await teamsApi.get(teamId)) as unknown as {
          members?: Array<{ userId: string; user?: { id: string; username: string; firstName?: string; lastName?: string } }>;
        };
        const list = (team.members ?? [])
          .map((m) => {
            const u = m.user;
            const name = u ? `${u.lastName ?? ''}${u.firstName ?? ''}`.trim() || u.username : m.userId;
            return { id: u?.id ?? m.userId, name };
          });
        setTransferMembers(list);
      } catch {
        // 成员加载失败时仍可退回认领池
      }
    }
  };

  const doTransfer = async () => {
    if (!transferTarget || transferring) return;
    if (!backToPool && !transferUserId) {
      message.warning('请选择转派对象');
      return;
    }
    setTransferring(true);
    try {
      await recordsApi.transfer('Ticket', transferTarget.id, { assignedToId: backToPool ? null : transferUserId });
      message.success(backToPool ? '已退回认领池' : '转派成功');
      setTransferTarget(null);
      void load();
    } catch (e) {
      message.error((e as { message?: string })?.message ?? '转派失败');
    } finally {
      setTransferring(false);
    }
  };
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<DynamicRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [orderBy, setOrderBy] = useState<string>('createdAt');
  const [orderDir, setOrderDir] = useState<'asc' | 'desc'>('desc');
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFields, setExportFields] = useState<string[]>([]);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null); // 保留用于可能的后续扩展
  const [editingStatusId, setEditingStatusId] = useState<string | null>(null);
  const [savingStatusId, setSavingStatusId] = useState<string | null>(null);
  const [routingId, setRoutingId] = useState<string | null>(null);
  const [linkOptionsByEntity, setLinkOptionsByEntity] = useState<
    Record<string, Array<{ label: string; value: string }>>
  >({});
  const statusEditRef = useRef<HTMLDivElement | null>(null);
  const listRequestIdRef = useRef(0);

  useEffect(() => {
    entitiesApi
      .getByName('Ticket')
      .then(setEntity)
      .catch(() => setEntity(null));
  }, []);

  // 关联字段只存 id，列表里要换成名称，否则客户等字段会直接显示一串 cuid
  useEffect(() => {
    const fields = entity?.fields ?? [];
    if (fields.length === 0) return undefined;
    let cancelled = false;
    const extraIds = collectLinkIds(fields, items);
    void loadLinkOptions(fields, extraIds).then((map) => {
      if (!cancelled) setLinkOptionsByEntity(map);
    });
    return () => {
      cancelled = true;
    };
  }, [entity, items]);

  const load = useCallback(async () => {
    const requestId = ++listRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const filters: Array<{ field: string; operator: string; value: unknown }> = [];
      if (statusFilter.length > 0) {
        filters.push({ field: 'status', operator: 'in', value: statusFilter });
      }
      if (priorityFilter.length > 0) {
        filters.push({ field: 'priority', operator: 'in', value: priorityFilter });
      }
      const res = await recordsApi.list('Ticket', {
        page,
        pageSize,
        search: search.trim() || undefined,
        filters: filters.length > 0 ? filters : undefined,
        orderBy,
        orderDir,
        poolState: poolFilter || undefined,
      });
      if (requestId !== listRequestIdRef.current) return;
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      if (requestId !== listRequestIdRef.current) return;
      const err = e as { message?: string };
      setError(err?.message ?? '加载工单列表失败');
    } finally {
      if (requestId === listRequestIdRef.current) setLoading(false);
    }
  }, [page, pageSize, search, statusFilter, priorityFilter, poolFilter, orderBy, orderDir]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const handleStatusChange = (values: string[]) => {
    setStatusFilter(values);
    setPage(1);
  };

  const handlePriorityChange = (values: string[]) => {
    setPriorityFilter(values);
    setPage(1);
  };

  const handleTableChange: TableProps<DynamicRecord>['onChange'] = (
    pagination,
    _filters,
    sorter,
  ) => {
    if (pagination.current) setPage(pagination.current);
    if (pagination.pageSize) setPageSize(pagination.pageSize);
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (s?.field && s?.order) {
      setOrderBy(String(s.field));
      setOrderDir(s.order === 'ascend' ? 'asc' : 'desc');
    } else {
      setOrderBy('createdAt');
      setOrderDir('desc');
    }
  };

  const handleCopyContent = async (record: DynamicRecord) => {
    const copyTemplate = entity?.options?.copyTemplate;
    const data = readData(record);
    const allFields = entity?.fields ?? [];
    const fieldMap = new Map(allFields.map((f) => [f.name, f]));
    // 关联字段库里只存目标记录 id，复制成文本前先把名称查出来，否则会复制出一串 cuid
    const copyLinkMap = await loadLinkOptions(allFields, collectLinkIds(allFields, [record]));

    let text = '';
    if (copyTemplate?.enabled && copyTemplate.template) {
      // 使用自定义模板
      text = copyTemplate.template.replace(/\{\{(\w+)\}\}/g, (_match, fieldName) => {
        const value = data[fieldName];
        if (value === null || value === undefined) return '';
        const field = fieldMap.get(fieldName);
        if (field && (field.type === 'enum' || field.type === 'multiEnum')) {
          const opts = field.options?.enumOptions ?? [];
          const arr = Array.isArray(value) ? value : [value];
          return arr.map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ');
        }
        if (field && field.type === 'link') return formatLinkValue(field, value, copyLinkMap);
        return String(value);
      });
    } else {
      // 自动拼接字段
      const copyFields = copyTemplate?.fields && copyTemplate.fields.length > 0
        ? copyTemplate.fields
        : allFields.filter((f) => f.name !== 'name').map((f) => f.name);
      const lines = copyFields
        .map((fieldName) => {
          const field = fieldMap.get(fieldName);
          if (!field) return null;
          const value = data[fieldName];
          if (value === null || value === undefined || value === '') return null;
          // 空数组（如未选标签）不应输出一行只有字段名的空值
          if (Array.isArray(value) && value.length === 0) return null;
          let displayValue = String(value);
          if (field.type === 'enum' || field.type === 'multiEnum') {
            const opts = field.options?.enumOptions ?? [];
            const arr = Array.isArray(value) ? value : [value];
            displayValue = arr.map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ');
          } else if (field.type === 'link') {
            displayValue = formatLinkValue(field, value, copyLinkMap);
          }
          return `${field.label}: ${displayValue}`;
        })
        .filter(Boolean);
      text = lines.join('\n');
    }

    if (!text.trim()) {
      message.warning('没有可复制的内容');
      return;
    }

    const ok = await copyToClipboard(text);
    if (ok) {
      message.success('内容已复制到剪贴板');
    } else {
      message.error('复制失败，请手动复制');
    }
  };

  const handleDelete = async (record: DynamicRecord) => {
    try {
      await recordsApi.remove('Ticket', record.id);
      message.success('工单已删除');
      setSelectedRowKeys((keys) => keys.filter((k) => k !== record.id));
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    }
  };

  const handleBatchDelete = () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要删除的工单');
      return;
    }
    const count = selectedRowKeys.length;
    Modal.confirm({
      zIndex: 3000,
      title: '批量删除工单',
      content: `确定要删除选中的 ${count} 条工单吗？此操作不可恢复。`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        setBatchDeleting(true);
        try {
          const ids = selectedRowKeys.map((k) => String(k));
          await recordsApi.batchDelete('Ticket', ids);
          message.success(`已删除 ${ids.length} 条工单`);
          setSelectedRowKeys([]);
          setPage(1);
          void load();
        } catch (e) {
          const err = e as { message?: string };
          message.error(err?.message ?? '批量删除失败');
        } finally {
          setBatchDeleting(false);
        }
      },
    });
  };

  const handleExport = () => {
    setExportModalOpen(true);
  };

  const handleConfirmExport = async () => {
    try {
      const fieldsParam = exportFields.length > 0 ? exportFields.join(',') : undefined;
      const filters: Array<{ field: string; operator: string; value: unknown }> = [];
      if (statusFilter.length > 0) filters.push({ field: 'status', operator: 'in', value: statusFilter });
      if (priorityFilter.length > 0) filters.push({ field: 'priority', operator: 'in', value: priorityFilter });
      const blob = await recordsApi.export('Ticket', {
        search: search.trim() || undefined,
        filters: filters.length > 0 ? filters : undefined,
        orderBy,
        orderDir,
        fields: fieldsParam,
      });
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `工单导出_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.URL.revokeObjectURL(url);
      message.success('导出成功');
      setExportModalOpen(false);
    } catch {
      message.error('导出失败');
    }
  };

  const fieldMap = new Map<string, FieldDef>(
    (entity?.fields ?? []).map((field) => [field.name, field]),
  );
  // 从实体字段定义中读取状态/优先级的选项（支持自定义状态选项）
  const statusField = fieldMap.get('status');
  const priorityField = fieldMap.get('priority');
  const statusOptions = statusField?.options?.enumOptions ?? [];
  const priorityOptions = priorityField?.options?.enumOptions ?? [];
  const statusLabelMap = new Map(statusOptions.map((o) => [o.value, o.label]));
  const statusColorMap = new Map(statusOptions.map((o) => [o.value, viTagColor(o.color)]));
  const priorityLabelMap = new Map(priorityOptions.map((o) => [o.value, o.label]));
  const priorityColorMap = new Map(priorityOptions.map((o) => [o.value, viTagColor(o.color)]));
  const statusFilterOptions = statusOptions.length > 0
    ? statusOptions.map((option) => ({ value: option.value, label: option.label }))
    : STATUS_OPTIONS;
  const priorityFilterOptions = priorityOptions.length > 0
    ? priorityOptions.map((option) => ({ value: option.value, label: option.label }))
    : PRIORITY_OPTIONS;
  const configuredColumns = readListColumns(entity);
  const dataColumns: TableColumnsType<DynamicRecord> = configuredColumns.map(
    (column) => {
      const baseColumn = {
        title: column.label || column.field,
        key: column.field,
        width: column.width,
        ellipsis: true,
        sorter: column.isSortable,
        sortOrder:
          orderBy === column.field
            ? orderDir === 'asc'
              ? ('ascend' as const)
              : ('descend' as const)
            : undefined,
      };

      if (column.field === 'name') {
        return {
          ...baseColumn,
          dataIndex: 'name',
          render: (value: string, record: DynamicRecord) =>
            column.isLink ? (
              <Link to={`/tickets/${record.id}`}>{value || '(未命名)'}</Link>
            ) : (
              value || '(未命名)'
            ),
        };
      }

      if (column.field === 'assignedTeam') {
        return {
          ...baseColumn,
          render: (_value: unknown, record: DynamicRecord) =>
            record.assignedTeam ? (
              <Space size={6}>
                <TeamOutlined style={{ color: 'var(--servhub-primary)' }} />
                <span>{record.assignedTeam.name}</span>
              </Space>
            ) : (
              <Text type="secondary">未分配</Text>
            ),
        };
      }

      if (column.field === 'assignedTo') {
        return {
          ...baseColumn,
          render: (_value: unknown, record: DynamicRecord) => {
            const user = record.assignedTo;
            if (!user) return <Text type="secondary">未指派</Text>;
            const name = fullName(user);
            return (
              <Space size={8}>
                <Avatar
                  size="small"
                  style={{ backgroundColor: getAvatarColor(user.id) }}
                >
                  {getAvatarText(name)}
                </Avatar>
                <span>{name}</span>
              </Space>
            );
          },
        };
      }

      if (
        column.field === 'createdAt' ||
        column.field === 'updatedAt'
      ) {
        return {
          ...baseColumn,
          dataIndex: column.field,
          render: (value: string) => (
            <Tooltip title={formatDateTime(value)}>{fromNow(value)}</Tooltip>
          ),
        };
      }

      if (column.field === 'status') {
        return {
          ...baseColumn,
          render: (_value: unknown, record: DynamicRecord) => {
            const status = String(readData(record).status ?? 'open');
            const label = statusLabelMap.get(status) ?? STATUS_LABELS[status] ?? status;
            const color = statusColorMap.get(status) ?? STATUS_COLORS[status] ?? 'default';
            return <Tag color={color}>{label}</Tag>;
          },
        };
      }

      if (column.field === 'priority') {
        return {
          ...baseColumn,
          render: (_value: unknown, record: DynamicRecord) => {
            const priority = String(readData(record).priority ?? 'medium');
            const pLabel = priorityLabelMap.get(priority) ?? PRIORITY_LABELS[priority] ?? priority;
            const pColor = priorityColorMap.get(priority) ?? PRIORITY_COLORS[priority] ?? 'default';
            return (
              <Tag color={pColor}>
                {pLabel}
              </Tag>
            );
          },
        };
      }

      const field = fieldMap.get(column.field);
      return {
        ...baseColumn,
        render: (_value: unknown, record: DynamicRecord) => {
          const value = readData(record)[column.field];
          const content = field ? (
            <FieldValue
              field={field}
              value={value}
              linkOptions={
                field.options?.linkEntity ? linkOptionsByEntity[field.options.linkEntity] : undefined
              }
              mailContext={entity ? { entity, recordId: record.id, recordName: record.name, data: readData(record) } : undefined}
            />
          ) : (
            <span>{value == null ? '-' : String(value)}</span>
          );
          // 关联字段自带链接（指向客户等被关联记录），不再套指向本工单的链接
          return column.isLink && field?.type !== 'link' ? (
            <Link to={`/tickets/${record.id}`}>{content}</Link>
          ) : (
            content
          );
        },
      };
    },
  );

  const handleStatusQuickChange = async (record: DynamicRecord, newStatus: string) => {
    const currentStatus = String(readData(record).status ?? 'open');
    if (newStatus === currentStatus) {
      setEditingStatusId(null);
      return;
    }
    setSavingStatusId(record.id);
    try {
      await recordsApi.update('Ticket', record.id, { data: { status: newStatus } });
      message.success('状态已更新');
      setEditingStatusId(null);
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '更新状态失败');
    } finally {
      setSavingStatusId(null);
    }
  };

  // 点击外部关闭编辑
  useEffect(() => {
    if (!editingStatusId) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (statusEditRef.current && !statusEditRef.current.contains(e.target as Node)) {
        setEditingStatusId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [editingStatusId]);

  const handleReroute = async (record: DynamicRecord) => {
    setRoutingId(record.id);
    try {
      const result = await ticketRoutingApi.rerouteTicket(record.id);
      if (result.matched) message.success(result.message || '路由完成');
      else message.info(result.message || '未命中任何路由规则');
      await load();
    } catch {
      // HTTP 客户端已展示错误
    } finally {
      setRoutingId(null);
    }
  };

  const columns: TableColumnsType<DynamicRecord> = [
    ...dataColumns,
    {
      title: '操作',
      key: 'actions',
      width: 210,
      fixed: 'right',
      responsive: ['sm'],
      render: (_, record) => (
        <Space size={2}>
          {record.assignedTeamId && !record.assignedToId && (
            <Popconfirm title="认领该工单到自己名下？" onConfirm={() => void handleClaim(record)}>
              <Button type="link" size="small" style={{ padding: 0 }} loading={claimingId === record.id}>
                认领
              </Button>
            </Popconfirm>
          )}
          {record.assignedToId && (canAssign || record.assignedTo?.id === me?.id) && (
            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => void openTransfer(record)}>
              转派
            </Button>
          )}
          {canAssign && <Tooltip title="重新路由">
            <Button
              type="text"
              size="small"
              icon={<ThunderboltOutlined />}
              loading={routingId === record.id}
              disabled={routingId !== null && routingId !== record.id}
              onClick={() => void handleReroute(record)}
            />
          </Tooltip>}
          {canUpdate && <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => navigate(`/tickets/${record.id}/edit`)}
            />
          </Tooltip>}
          <Tooltip title="复制内容">
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              onClick={() => handleCopyContent(record)}
            />
          </Tooltip>
          {canDelete && <Popconfirm
            title="删除工单"
            description="确定要删除此工单吗？此操作不可恢复。"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => handleDelete(record)}
            getPopupContainer={() => document.body}
            zIndex={3000}
          >
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              aria-label="删除工单"
              title="删除"
            />
          </Popconfirm>}
        </Space>
      ),
    },
  ];

  const hasSelection = selectedRowKeys.length > 0;

  return (
    <div className="ticket-page">
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
        <Space>
          <Button
            icon={<ApartmentOutlined />}
            onClick={() => navigate('/tickets/routing')}
          >
            路由规则
          </Button>
          {canCreate && <Button
            type="primary"
            onClick={() => navigate('/tickets/new')}
          >
            创建工单
          </Button>}
        </Space>
      </div>

      {error ? (
        <Alert
          type="error"
          message="加载失败"
          description={error}
          showIcon
          action={
            <Button size="small" onClick={load}>
              重试
            </Button>
          }
        />
      ) : (
        <Card size="small" styles={{ body: { padding: 0 } }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            padding: '14px 16px',
            borderBottom: '1px solid #f0f0f0',
          }}
        >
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
            placeholder="搜索工单名称..."
            allowClear
            style={{ width: 300, maxWidth: '100%' }}
          />
          <ServhubSelect
            mode="multiple"
            value={statusFilter}
            onChange={handleStatusChange}
            options={statusFilterOptions}
            placeholder="状态筛选"
            allowClear
            style={{ width: 180, maxWidth: '100%' }}
            maxTagCount="responsive"
          />
          <ServhubSelect
            mode="multiple"
            value={priorityFilter}
            onChange={handlePriorityChange}
            options={priorityFilterOptions}
            placeholder="优先级筛选"
            allowClear
            style={{ width: 170, maxWidth: '100%' }}
            maxTagCount="responsive"
          />
          <ServhubSelect
            value={poolFilter}
            onChange={(v) => { setPoolFilter((v ?? '') as '' | 'unclaimed' | 'claimed'); setPage(1); }}
            options={[
              { value: '', label: '全部认领状态' },
              { value: 'unclaimed', label: '池内待认领' },
              { value: 'claimed', label: '已认领' },
            ]}
            placeholder="认领状态"
            allowClear
            style={{ width: 150, maxWidth: '100%' }}
          />
          <Tooltip title="刷新">
            <Button
              aria-label="刷新工单"
              icon={<ReloadOutlined />}
              onClick={load}
              loading={loading}
            />
          </Tooltip>
          {canExport && <Button onClick={handleExport}>
            导出
          </Button>}
          <div style={{ flex: 1 }} />
          {canDelete && hasSelection && (
            <>
              <Text type="secondary">
                已选择 {selectedRowKeys.length} 条
              </Text>
              <Button
                danger
                onClick={handleBatchDelete}
                loading={batchDeleting}
              >
                批量删除
              </Button>
            </>
          )}
        </div>

          <Spin spinning={loading}>
            <Table<DynamicRecord>
              className="ticket-list-table"
              rowKey="id"
              columns={columns}
              dataSource={items}
              onChange={handleTableChange}
              rowSelection={canDelete ? {
                selectedRowKeys,
                onChange: (keys) => setSelectedRowKeys(keys),
              } : undefined}
              pagination={{
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                showTotal: (t) => `共 ${t} 条`,
                style: { margin: '16px 16px 12px' },
              }}
              scroll={{
                x: Math.max(
                  920,
                  configuredColumns.reduce(
                    (totalWidth, column) =>
                      totalWidth + (column.width ?? 140),
                    128,
                  ),
                ),
              }}
              size="middle"
            />
          </Spin>
        </Card>
      )}

      <Modal
        open={exportModalOpen}
        title="导出字段选择"
        onCancel={() => setExportModalOpen(false)}
        onOk={handleConfirmExport}
        okText="导出"
        width={520}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 8 }}>
            <Button
              size="small"
              onClick={() =>
                setExportFields([
                  'name',
                  ...(entity?.fields ?? []).map((f) => f.name),
                  'createdAt',
                  'updatedAt',
                ])
              }
            >
              全选
            </Button>
            <Button size="small" onClick={() => setExportFields([])}>
              取消全选
            </Button>
          </div>
          {transferTarget ? (
            <Modal
              title={`转派工单：${transferTarget.name || transferTarget.data?.subject || ''}`}
              open
              onCancel={() => setTransferTarget(null)}
              footer={null}
              width={420}
            >
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <ServhubSelect
                  style={{ width: '100%' }}
                  placeholder={transferMembers.length ? '选择团队成员' : '该团队暂无其他成员'}
                  value={transferUserId ?? undefined}
                  onChange={(v) => { setTransferUserId((v as string) ?? null); setBackToPool(false); }}
                  options={transferMembers.filter((m) => m.id !== me?.id).map((m) => ({ value: m.id, label: m.name }))}
                  disabled={backToPool || transferMembers.length === 0}
                  allowClear
                />
                <Checkbox checked={backToPool} onChange={(e) => { setBackToPool(e.target.checked); if (e.target.checked) setTransferUserId(null); }}>
                  退回认领池（清空处理人）
                </Checkbox>
                <Button type="primary" block loading={transferring} disabled={!backToPool && !transferUserId} onClick={() => void doTransfer()}>
                  确认转派
                </Button>
              </Space>
            </Modal>
          ) : null}
          <Checkbox.Group
            value={exportFields}
            onChange={(vals) => setExportFields(vals as string[])}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <Checkbox value="name">名称</Checkbox>
            {(entity?.fields ?? []).map((field) => (
              <Checkbox key={field.name} value={field.name}>
                {field.label}
              </Checkbox>
            ))}
            <Checkbox value="createdAt">创建时间</Checkbox>
            <Checkbox value="updatedAt">更新时间</Checkbox>
          </Checkbox.Group>
        </Space>
      </Modal>
    </div>
  );
}
