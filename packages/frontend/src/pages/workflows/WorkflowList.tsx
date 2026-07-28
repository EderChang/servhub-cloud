import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
  Timeline,
  Tooltip,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import {
  workflowsApi,
  type Workflow,
  type WorkflowLog,
} from '../../api';
import {
  WORKFLOW_ACTION_LABELS,
  WORKFLOW_TRIGGER_LABELS,
  formatDateTime,
  fromNow,
} from '../../utils';

const TRIGGER_COLORS: Record<string, string> = {
  recordCreated: 'green',
  recordUpdated: 'blue',
  recordDeleted: 'red',
  fieldChanged: 'orange',
  statusChanged: 'gold',
  scheduled: 'purple',
  manual: 'cyan',
};

const LOG_STATUS_COLORS: Record<string, string> = {
  success: 'green',
  failed: 'red',
  skipped: 'default',
};

const LOG_STATUS_LABELS: Record<string, string> = {
  success: '成功',
  failed: '失败',
  skipped: '跳过',
};

export default function WorkflowList() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Workflow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // 手动执行
  const [executeTarget, setExecuteTarget] = useState<Workflow | null>(null);
  const [executeRecordId, setExecuteRecordId] = useState('');
  const [executing, setExecuting] = useState(false);

  // 日志抽屉
  const [logsTarget, setLogsTarget] = useState<Workflow | null>(null);
  const [logs, setLogs] = useState<WorkflowLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await workflowsApi.list({
        page,
        pageSize,
        search: search.trim() || undefined,
      });
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载工作流列表失败');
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

  const handleToggle = async (record: Workflow) => {
    setTogglingId(record.id);
    try {
      await workflowsApi.toggle(record.id);
      message.success(record.isActive ? '已禁用工作流' : '已启用工作流');
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '切换状态失败');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (record: Workflow) => {
    setDeletingId(record.id);
    try {
      await workflowsApi.remove(record.id);
      message.success('工作流已删除');
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  const openExecute = (record: Workflow) => {
    setExecuteTarget(record);
    setExecuteRecordId('');
  };

  const closeExecute = () => {
    setExecuteTarget(null);
    setExecuteRecordId('');
  };

  const handleExecute = async () => {
    if (!executeTarget) return;
    const recordId = executeRecordId.trim();
    if (!recordId) {
      message.warning('请输入记录 ID');
      return;
    }
    setExecuting(true);
    try {
      await workflowsApi.execute(executeTarget.id, recordId);
      message.success('已触发执行');
      closeExecute();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '执行失败');
    } finally {
      setExecuting(false);
    }
  };

  const openLogs = async (record: Workflow) => {
    setLogsTarget(record);
    setLogs([]);
    setLogsLoading(true);
    try {
      const res = await workflowsApi.logs(record.id, { pageSize: 20 });
      setLogs(res.items);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '加载日志失败');
    } finally {
      setLogsLoading(false);
    }
  };

  const closeLogs = () => {
    setLogsTarget(null);
    setLogs([]);
  };

  const columns: TableColumnsType<Workflow> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      ellipsis: true,
      render: (name: string, record) => (
        <Link to={`/workflows/${record.id}`}>{name || '(未命名)'}</Link>
      ),
    },
    {
      title: '触发类型',
      dataIndex: 'triggerType',
      key: 'triggerType',
      width: 140,
      render: (triggerType: string) => (
        <Tag color={TRIGGER_COLORS[triggerType] ?? 'default'}>
          {WORKFLOW_TRIGGER_LABELS[triggerType] ?? triggerType}
        </Tag>
      ),
    },
    {
      title: '动作数',
      key: 'actionCount',
      width: 90,
      align: 'center',
      render: (_, record) => record.actions?.length ?? 0,
    },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 90,
      render: (isActive: boolean, record) => (
        <Switch
          checked={isActive}
          loading={togglingId === record.id}
          onChange={() => handleToggle(record)}
          size="small"
        />
      ),
    },
    {
      title: '系统预置',
      dataIndex: 'isSystem',
      key: 'isSystem',
      width: 100,
      render: (isSystem: boolean) =>
        isSystem ? (
          <Tag color="geekblue">系统</Tag>
        ) : (
          <span style={{ color: '#999' }}>-</span>
        ),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 160,
      render: (val: string) => (
        <Tooltip title={formatDateTime(val)}>{fromNow(val)}</Tooltip>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 180,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Link to={`/workflows/${record.id}`}>
            <Tooltip title="编辑">
              <Button type="text" size="small" icon={<EditOutlined />} />
            </Tooltip>
          </Link>
          <Tooltip title="查看日志">
            <Button
              type="text"
              size="small"
              icon={<FileTextOutlined />}
              onClick={() => openLogs(record)}
            />
          </Tooltip>
          <Tooltip title="手动执行">
            <Button
              type="text"
              size="small"
              icon={<PlayCircleOutlined />}
              onClick={() => openExecute(record)}
            />
          </Tooltip>
          <Popconfirm
            title="删除工作流"
            description="确定要删除此工作流吗？此操作不可恢复。"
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
                loading={deletingId === record.id}
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Card size="small" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'center',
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
            placeholder="搜索工作流名称..."
            allowClear
            style={{ width: 260 }}
            prefix={<SearchOutlined style={{ color: '#999' }} />}
          />
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          <div style={{ flex: 1 }} />
          <Link to="/workflows/new">
            <Button type="primary" icon={<PlusOutlined />}>
              新建工作流
            </Button>
          </Link>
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
            <Table<Workflow>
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

      {/* 手动执行 Modal */}
      <Modal
        open={!!executeTarget}
        title={executeTarget ? `手动执行 - ${executeTarget.name}` : '手动执行'}
        onCancel={closeExecute}
        onOk={handleExecute}
        confirmLoading={executing}
        okText="执行"
        cancelText="取消"
        destroyOnClose
      >
        <div style={{ marginBottom: 8 }}>请输入要触发执行的记录 ID：</div>
        <Input
          value={executeRecordId}
          onChange={(e) => setExecuteRecordId(e.target.value)}
          placeholder="输入记录 ID"
          onPressEnter={handleExecute}
          autoFocus
        />
      </Modal>

      {/* 日志抽屉 */}
      <Drawer
        title={logsTarget ? `执行日志 - ${logsTarget.name}` : '执行日志'}
        open={!!logsTarget}
        onClose={closeLogs}
        width={560}
        destroyOnClose
      >
        <Spin spinning={logsLoading}>
          {logs.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#999', padding: 24 }}>
              暂无日志
            </div>
          ) : (
            <Timeline
              items={logs.map((log) => ({
                color: LOG_STATUS_COLORS[log.status] ?? 'gray',
                children: (
                  <div>
                    <Space size={6} style={{ marginBottom: 4 }}>
                      <Tag color={LOG_STATUS_COLORS[log.status] ?? 'default'}>
                        {LOG_STATUS_LABELS[log.status] ?? log.status}
                      </Tag>
                      <span style={{ color: '#999', fontSize: 12 }}>
                        耗时 {log.duration}ms
                      </span>
                      <Tooltip title={formatDateTime(log.createdAt)}>
                        <span style={{ color: '#999', fontSize: 12 }}>
                          {fromNow(log.createdAt)}
                        </span>
                      </Tooltip>
                    </Space>
                    {log.message && (
                      <div style={{ marginBottom: 4 }}>{log.message}</div>
                    )}
                    <div style={{ color: '#999', fontSize: 12 }}>
                      <div>记录 ID: {log.recordId}</div>
                      <div>实体: {log.entityName}</div>
                      {log.workflowName && (
                        <div>工作流: {log.workflowName}</div>
                      )}
                    </div>
                    {log.actions?.length > 0 && (
                      <div style={{ marginTop: 8 }}>
                        {log.actions.map((act, idx) => (
                          <div
                            key={idx}
                            style={{
                              fontSize: 12,
                              padding: '2px 0',
                              display: 'flex',
                              gap: 6,
                              alignItems: 'center',
                            }}
                          >
                            <Tag
                              color={LOG_STATUS_COLORS[act.status] ?? 'default'}
                              style={{ margin: 0 }}
                            >
                              {WORKFLOW_ACTION_LABELS[act.type] ?? act.type}
                            </Tag>
                            <span style={{ color: '#999' }}>
                              {LOG_STATUS_LABELS[act.status] ?? act.status}
                            </span>
                            {act.message && (
                              <span style={{ color: '#666' }}>
                                - {act.message}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              }))}
            />
          )}
        </Spin>
      </Drawer>
    </div>
  );
}
