import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Timeline,
  Tooltip,
  message, } from 'antd';
import type { TableColumnsType } from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  MinusCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  approvalApi,
  usersApi,
  teamsApi,
  type ApprovalFlow,
  type ApprovalInstance,
  type ApprovalLevel,
} from '../../api';
import { formatDateTime, fromNow } from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

const STATUS_COLORS: Record<string, string> = {
  pending: 'processing',
  approved: 'success',
  rejected: 'error',
};

const STATUS_LABELS: Record<string, string> = {
  pending: '审批中',
  approved: '已通过',
  rejected: '已拒绝',
};

const ACTION_LABELS: Record<string, string> = {
  submit: '提交',
  approve: '同意',
  reject: '拒绝',
  rollback: '退回',
};

const ACTION_COLORS: Record<string, string> = {
  submit: 'blue',
  approve: 'green',
  reject: 'red',
  rollback: 'orange',
};

interface UserOption {
  id: string;
  label: string;
}

interface TeamOption {
  id: string;
  label: string;
}

function levelLabel(level: number): string {
  return `第 ${level} 级`;
}

function approverTypeLabel(type: string): string {
  return type === 'team' ? '团队' : '指定用户';
}

export default function ApprovalCenter() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('pending');

  const [pending, setPending] = useState<ApprovalInstance[]>([]);
  const [submitted, setSubmitted] = useState<ApprovalInstance[]>([]);
  const [flows, setFlows] = useState<ApprovalFlow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [users, setUsers] = useState<UserOption[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);

  // 操作中
  const [actionTarget, setActionTarget] = useState<ApprovalInstance | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'reject' | 'rollback'>('approve');
  const [actionComment, setActionComment] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  // 历史
  const [historyTarget, setHistoryTarget] = useState<ApprovalInstance | null>(null);

  // 流程编辑
  const [flowModalOpen, setFlowModalOpen] = useState(false);
  const [flowEditing, setFlowEditing] = useState<ApprovalFlow | null>(null);
  const [flowForm] = Form.useForm();
  const [flowSaving, setFlowSaving] = useState(false);

  // 发起审批
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitForm] = Form.useForm();
  const [submitSaving, setSubmitSaving] = useState(false);

  const loadOptions = useCallback(async () => {
    try {
      const [u, t] = await Promise.all([
        usersApi.list({ page: 1, pageSize: 200 }),
        teamsApi.list({ page: 1, pageSize: 200 }),
      ]);
      setUsers(
        (u.items || []).map((x) => ({
          id: x.id,
          label: `${x.firstName || ''} ${x.lastName || ''}`.trim() || x.username,
        })),
      );
      setTeams((t.items || []).map((x) => ({ id: x.id, label: x.name })));
    } catch {
      // 忽略选项加载失败
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, s, f] = await Promise.all([
        approvalApi.pending(),
        approvalApi.submitted(),
        approvalApi.getFlows(),
      ]);
      setPending(p || []);
      setSubmitted(s || []);
      setFlows(f || []);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载审批数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOptions();
    loadAll();
  }, [loadOptions, loadAll]);

  const approverNames = useCallback(
    (lv: ApprovalLevel) => {
      const pool = lv.approverType === 'team' ? teams : users;
      return (lv.approverIds || [])
        .map((id) => pool.find((o) => o.id === id)?.label ?? id)
        .join('、');
    },
    [teams, users],
  );

  // ---- 操作 (同意/拒绝/退回) ----
  const openAction = (inst: ApprovalInstance, type: 'approve' | 'reject' | 'rollback') => {
    setActionTarget(inst);
    setActionType(type);
    setActionComment('');
  };

  const closeAction = () => {
    setActionTarget(null);
    setActionComment('');
  };

  const handleAction = async () => {
    if (!actionTarget) return;
    setActionLoading(true);
    try {
      const fn =
        actionType === 'approve'
          ? approvalApi.approve
          : actionType === 'reject'
            ? approvalApi.reject
            : approvalApi.rollback;
      await fn(actionTarget.id, actionComment.trim() || undefined);
      message.success(ACTION_LABELS[actionType] + '成功');
      closeAction();
      await loadAll();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '操作失败');
    } finally {
      setActionLoading(false);
    }
  };

  // ---- 流程编辑 ----
  const openCreateFlow = () => {
    setFlowEditing(null);
    flowForm.resetFields();
    flowForm.setFieldsValue({
      name: '',
      description: '',
      levels: [
        { name: '', approverType: 'user', approverIds: [] },
      ],
    });
    setFlowModalOpen(true);
  };

  const openEditFlow = (flow: ApprovalFlow) => {
    setFlowEditing(flow);
    flowForm.setFieldsValue({
      name: flow.name,
      description: flow.description,
      levels: flow.levels.map((l) => ({
        name: l.name ?? '',
        approverType: l.approverType,
        approverIds: l.approverIds,
      })),
    });
    setFlowModalOpen(true);
  };

  const closeFlowModal = () => {
    setFlowModalOpen(false);
    setFlowEditing(null);
    flowForm.resetFields();
  };

  const handleSaveFlow = async () => {
    try {
      const values = await flowForm.validateFields();
      const levels: ApprovalLevel[] = (values.levels || []).map(
        (l: any, idx: number) => ({
          level: idx + 1,
          name: l.name,
          approverType: l.approverType,
          approverIds: l.approverIds || [],
        }),
      );
      if (!levels.length) {
        message.warning('至少需要 1 个审批级别');
        return;
      }
      if (levels.length > 5) {
        message.warning('最多 5 个审批级别');
        return;
      }
      setFlowSaving(true);
      await approvalApi.saveFlow({
        id: flowEditing?.id,
        name: values.name,
        description: values.description,
        levels,
      });
      message.success(flowEditing ? '流程已更新' : '流程已创建');
      closeFlowModal();
      await loadAll();
    } catch (e: any) {
      if (e?.errorFields) return; // 表单校验失败
      const err = e as { message?: string };
      message.error(err?.message ?? '保存失败');
    } finally {
      setFlowSaving(false);
    }
  };

  const handleDeleteFlow = async (flow: ApprovalFlow) => {
    try {
      await approvalApi.deleteFlow(flow.id);
      message.success('流程已删除');
      await loadAll();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    }
  };

  // ---- 发起审批 ----
  const openSubmit = () => {
    submitForm.resetFields();
    setSubmitModalOpen(true);
  };

  const closeSubmit = () => {
    setSubmitModalOpen(false);
    submitForm.resetFields();
  };

  const handleSubmitApproval = async () => {
    try {
      const values = await submitForm.validateFields();
      setSubmitSaving(true);
      await approvalApi.submit({
        flowId: values.flowId,
        title: values.title,
        content: values.content || undefined,
        entityId: values.entityId || undefined,
        entityName: values.entityName || undefined,
      });
      message.success('审批已提交');
      closeSubmit();
      await loadAll();
    } catch (e: any) {
      if (e?.errorFields) return;
      const err = e as { message?: string };
      message.error(err?.message ?? '提交失败');
    } finally {
      setSubmitSaving(false);
    }
  };

  // ---- 列定义 ----
  const pendingColumns: TableColumnsType<ApprovalInstance> = useMemo(
    () => [
      {
        title: '标题',
        dataIndex: 'title',
        key: 'title',
        ellipsis: true,
        render: (title: string, record) => (
          <div>
            <a
              onClick={() => {
                if (record.entityName && record.entityId) {
                  navigate(`/record/${record.entityName}/${record.entityId}`);
                } else {
                  setHistoryTarget(record);
                }
              }}
            >
              {title}
            </a>
            {record.content && (
              <div style={{ fontSize: 12, color: '#999', marginTop: 2, whiteSpace: 'normal' }}>
                {record.content.length > 60 ? record.content.slice(0, 60) + '...' : record.content}
              </div>
            )}
          </div>
        ),
      },
      { title: '流程', dataIndex: 'flowName', key: 'flowName', width: 140, ellipsis: true },
      {
        title: '当前级别',
        key: 'currentLevel',
        width: 110,
        render: (_, record) => (
          <Tag color="blue">{levelLabel(record.currentLevel)}</Tag>
        ),
      },
      {
        title: '当前审批人',
        key: 'approver',
        width: 200,
        ellipsis: true,
        render: (_, record) => {
          const lv = record.levels.find((l) => l.level === record.currentLevel);
          return lv ? approverNames(lv) : '-';
        },
      },
      {
        title: '提交人',
        dataIndex: 'submittedByName',
        key: 'submittedByName',
        width: 120,
        ellipsis: true,
      },
      {
        title: '提交时间',
        dataIndex: 'submittedAt',
        key: 'submittedAt',
        width: 160,
        render: (val: string) => (
          <Tooltip title={formatDateTime(val)}>{fromNow(val)}</Tooltip>
        ),
      },
      {
        title: '操作',
        key: 'actions',
        width: 260,
        fixed: 'right',
        render: (_, record) => (
          <Space size={4}>
            <Button type="link" size="small" onClick={() => openAction(record, 'approve')}>
              同意
            </Button>
            <Button type="link" size="small" danger onClick={() => openAction(record, 'reject')}>
              拒绝
            </Button>
            <Button
              type="link"
              size="small"
              disabled={record.currentLevel <= Math.min(...record.levels.map((l) => l.level))}
              onClick={() => openAction(record, 'rollback')}
            >
              退回
            </Button>
            <Button type="link" size="small" onClick={() => setHistoryTarget(record)}>
              历史
            </Button>
          </Space>
        ),
      },
    ],
    [navigate, approverNames],
  );

  const submittedColumns: TableColumnsType<ApprovalInstance> = useMemo(
    () => [
      {
        title: '标题',
        dataIndex: 'title',
        key: 'title',
        ellipsis: true,
        render: (title: string, record) => (
          <div>
            <a
              onClick={() => {
                if (record.entityName && record.entityId) {
                  navigate(`/record/${record.entityName}/${record.entityId}`);
                } else {
                  setHistoryTarget(record);
                }
              }}
            >
              {title}
            </a>
            {record.content && (
              <div style={{ fontSize: 12, color: '#999', marginTop: 2, whiteSpace: 'normal' }}>
                {record.content.length > 60 ? record.content.slice(0, 60) + '...' : record.content}
              </div>
            )}
          </div>
        ),
      },
      { title: '流程', dataIndex: 'flowName', key: 'flowName', width: 140, ellipsis: true },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 100,
        render: (status: string) => (
          <Tag color={STATUS_COLORS[status] ?? 'default'}>
            {STATUS_LABELS[status] ?? status}
          </Tag>
        ),
      },
      {
        title: '当前级别',
        key: 'currentLevel',
        width: 110,
        render: (_, record) => <Tag color="blue">{levelLabel(record.currentLevel)}</Tag>,
      },
      {
        title: '提交时间',
        dataIndex: 'submittedAt',
        key: 'submittedAt',
        width: 160,
        render: (val: string) => (
          <Tooltip title={formatDateTime(val)}>{fromNow(val)}</Tooltip>
        ),
      },
      {
        title: '操作',
        key: 'actions',
        width: 110,
        fixed: 'right',
        render: (_, record) => (
          <Button type="link" size="small" onClick={() => setHistoryTarget(record)}>
            查看历史
          </Button>
        ),
      },
    ],
    [navigate],
  );

  const flowColumns: TableColumnsType<ApprovalFlow> = useMemo(
    () => [
      { title: '流程名称', dataIndex: 'name', key: 'name', ellipsis: true },
      {
        title: '描述',
        dataIndex: 'description',
        key: 'description',
        ellipsis: true,
        render: (v: string) => v || '-',
      },
      {
        title: '级别数',
        key: 'levelCount',
        width: 90,
        align: 'center',
        render: (_, record) => record.levels?.length ?? 0,
      },
      {
        title: '审批链',
        key: 'chain',
        render: (_, record) => (
          <Space wrap size={[4, 4]}>
            {(record.levels || [])
              .slice()
              .sort((a, b) => a.level - b.level)
              .map((lv) => (
                <Tag key={lv.level} color="geekblue">
                  {levelLabel(lv.level)}
                  {lv.name ? `·${lv.name}` : ''}（{approverTypeLabel(lv.approverType)}）
                </Tag>
              ))}
          </Space>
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
        width: 140,
        fixed: 'right',
        render: (_, record) => (
          <Space size={2}>
            <Tooltip title="编辑">
              <Button
                type="text"
                size="small"
                icon={<EditOutlined />}
                onClick={() => openEditFlow(record)}
              />
            </Tooltip>
            <Popconfirm
              title="删除审批流程"
              description="确定删除该流程吗？"
              okText="删除"
              okType="danger"
              cancelText="取消"
              onConfirm={() => handleDeleteFlow(record)}
            >
              <Tooltip title="删除">
                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
              </Tooltip>
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [flows, approverNames],
  );

  const tabItems = [
    {
      key: 'pending',
      label: `待审批 (${pending.length})`,
      children: (
        <Card size="small">
          <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
            <Button icon={<ReloadOutlined />} onClick={loadAll} loading={loading}>
              刷新
            </Button>
          </div>
          <Table<ApprovalInstance>
            rowKey="id"
            columns={pendingColumns}
            dataSource={pending}
            loading={loading}
            pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 条` }}
            scroll={{ x: 1100 }}
            size="middle"
          />
        </Card>
      ),
    },
    {
      key: 'submitted',
      label: `我提交的 (${submitted.length})`,
      children: (
        <Card size="small">
          <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
            <Button icon={<ReloadOutlined />} onClick={loadAll} loading={loading}>
              刷新
            </Button>
            <div style={{ flex: 1 }} />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={openSubmit}
              disabled={flows.length === 0}
            >
              发起审批
            </Button>
          </div>
          <Table<ApprovalInstance>
            rowKey="id"
            columns={submittedColumns}
            dataSource={submitted}
            loading={loading}
            pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 条` }}
            scroll={{ x: 900 }}
            size="middle"
          />
        </Card>
      ),
    },
    {
      key: 'flows',
      label: `审批流程 (${flows.length})`,
      children: (
        <Card size="small">
          <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
            <Button icon={<ReloadOutlined />} onClick={loadAll} loading={loading}>
              刷新
            </Button>
            <div style={{ flex: 1 }} />
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreateFlow}>
              新建流程
            </Button>
          </div>
          <Table<ApprovalFlow>
            rowKey="id"
            columns={flowColumns}
            dataSource={flows}
            loading={loading}
            pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 条` }}
            scroll={{ x: 1000 }}
            size="middle"
          />
        </Card>
      ),
    },
  ];

  return (
    <div>
      {error && (
        <Alert
          type="error"
          message="加载失败"
          description={error}
          showIcon
          style={{ marginBottom: 16 }}
          action={
            <Button size="small" onClick={loadAll} icon={<ReloadOutlined />}>
              重试
            </Button>
          }
        />
      )}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        destroyOnHidden
      />

      {/* 同意/拒绝/退回 备注 */}
      <Modal
        open={!!actionTarget}
        title={
          actionTarget
            ? `${ACTION_LABELS[actionType]} - ${actionTarget.title}`
            : ACTION_LABELS[actionType]
        }
        onCancel={closeAction}
        onOk={handleAction}
        confirmLoading={actionLoading}
        okText={ACTION_LABELS[actionType]}
        cancelText="取消"
        okButtonProps={actionType === 'reject' ? { danger: true } : undefined}
        destroyOnHidden
      >
        <Input.TextArea
          value={actionComment}
          onChange={(e) => setActionComment(e.target.value)}
          placeholder="请输入审批意见（可选）"
          rows={3}
          maxLength={500}
          showCount
          autoFocus
        />
      </Modal>

      {/* 审批历史 */}
      <Drawer
        title={historyTarget ? `审批历史 - ${historyTarget.title}` : '审批历史'}
        open={!!historyTarget}
        onClose={() => setHistoryTarget(null)}
        width="min(560px, 100vw)"
        destroyOnHidden
      >
        {historyTarget && (
          <Spin spinning={false}>
            <div style={{ marginBottom: 16 }}>
              <Space wrap size={[8, 8]}>
                <Tag color={STATUS_COLORS[historyTarget.status] ?? 'default'}>
                  {STATUS_LABELS[historyTarget.status] ?? historyTarget.status}
                </Tag>
                <Tag color="blue">{historyTarget.flowName}</Tag>
                <Tag>当前级别：{levelLabel(historyTarget.currentLevel)}</Tag>
              </Space>
              {historyTarget.content && (
                <div style={{ marginTop: 12, padding: 12, background: 'var(--servhub-fill)', borderRadius: 6, whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.6 }}>
                  {historyTarget.content}
                </div>
              )}
              <Space wrap size={[8, 8]} style={{ marginTop: 12 }}>
              </Space>
            </div>
            <Timeline
              items={(historyTarget.steps || [])
                .slice()
                .reverse()
                .map((step) => ({
                  color: ACTION_COLORS[step.action] ?? 'gray',
                  children: (
                    <div>
                      <Space size={6} style={{ marginBottom: 4 }}>
                        <Tag color={ACTION_COLORS[step.action] ?? 'default'} style={{ margin: 0 }}>
                          {ACTION_LABELS[step.action] ?? step.action}
                        </Tag>
                        <span style={{ fontWeight: 500 }}>{step.userName}</span>
                        <span style={{ color: '#999', fontSize: 12 }}>
                          {levelLabel(step.level)}
                        </span>
                        <Tooltip title={formatDateTime(step.at)}>
                          <span style={{ color: '#999', fontSize: 12 }}>{fromNow(step.at)}</span>
                        </Tooltip>
                      </Space>
                      {step.comment && (
                        <div style={{ color: '#666', marginTop: 2 }}>{step.comment}</div>
                      )}
                    </div>
                  ),
                }))}
            />
          </Spin>
        )}
      </Drawer>

      {/* 流程编辑 */}
      <Modal
        open={flowModalOpen}
        title={flowEditing ? '编辑审批流程' : '新建审批流程'}
        onCancel={closeFlowModal}
        onOk={handleSaveFlow}
        confirmLoading={flowSaving}
        okText="保存"
        cancelText="取消"
        width={720}
        destroyOnHidden
      >
        <Form form={flowForm} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label="流程名称"
            rules={[{ required: true, message: '请输入流程名称' }]}
          >
            <Input placeholder="如：差旅报销审批" maxLength={50} />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input placeholder="可选" maxLength={200} />
          </Form.Item>
          <Form.List
            name="levels"
            rules={[
              {
                validator: async (_, value) => {
                  if (!value || value.length < 1) {
                    return Promise.reject(new Error('至少需要 1 个审批级别'));
                  }
                  if (value.length > 5) {
                    return Promise.reject(new Error('最多 5 个审批级别'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            {(fields, { add, remove }, { errors }) => (
              <>
                <div style={{ marginBottom: 8, fontWeight: 500 }}>
                  审批级别（1-5 级，按顺序逐级审批）
                </div>
                {fields.map((field, index) => (
                  <div
                    key={field.key}
                    style={{
                      border: '1px solid #f0f0f0',
                      borderRadius: 6,
                      padding: 12,
                      marginBottom: 8,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        marginBottom: 8,
                      }}
                    >
                      <span style={{ fontWeight: 500 }}>{levelLabel(index + 1)}</span>
                      {fields.length > 1 && (
                        <Button
                          type="text"
                          size="small"
                          danger
                          icon={<MinusCircleOutlined />}
                          onClick={() => remove(field.name)}
                        >
                          移除
                        </Button>
                      )}
                    </div>
                    <Space wrap size={[8, 8]} style={{ width: '100%' }}>
                      <Form.Item
                        name={[field.name, 'name']}
                        style={{ marginBottom: 0, width: 180 }}
                      >
                        <Input placeholder="级别名称（可选）" maxLength={30} />
                      </Form.Item>
                      <Form.Item
                        name={[field.name, 'approverType']}
                        rules={[{ required: true, message: '请选择类型' }]}
                        style={{ marginBottom: 0, width: 130 }}
                      >
                        <ServhubSelect
                          placeholder="审批人类型"
                          options={[
                            { value: 'user', label: '指定用户' },
                            { value: 'team', label: '团队' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item
                        shouldUpdate={(prev, cur) => {
                          const prevType = prev.levels?.[field.name]?.approverType;
                          const curType = cur.levels?.[field.name]?.approverType;
                          return prevType !== curType;
                        }}
                        noStyle
                      >
                        {({ getFieldValue }) => {
                          const type = getFieldValue(['levels', field.name, 'approverType']);
                          const options = type === 'team' ? teams : users;
                          return (
                            <Form.Item
                              name={[field.name, 'approverIds']}
                              rules={[{ required: true, message: '请选择审批人' }]}
                              style={{ marginBottom: 0, minWidth: 260, flex: 1 }}
                            >
                              <ServhubSelect
                                mode="multiple"
                                placeholder={type === 'team' ? '选择团队' : '选择用户'}
                                options={options.map((o) => ({ value: o.id, label: o.label }))}
                                optionFilterProp="label"
                                showSearch
                                maxTagCount="responsive"
                              />
                            </Form.Item>
                          );
                        }}
                      </Form.Item>
                    </Space>
                  </div>
                ))}
                {fields.length < 5 && (
                  <Button
                    type="dashed"
                    onClick={() => add({ name: '', approverType: 'user', approverIds: [] })}
                    icon={<PlusOutlined />}
                    block
                  >
                    添加级别
                  </Button>
                )}
                <Form.ErrorList errors={errors} />
              </>
            )}
          </Form.List>
        </Form>
      </Modal>

      {/* 发起审批 */}
      <Modal
        open={submitModalOpen}
        title="发起审批"
        onCancel={closeSubmit}
        onOk={handleSubmitApproval}
        confirmLoading={submitSaving}
        okText="提交"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={submitForm} layout="vertical" preserve={false}>
          <Form.Item
            name="flowId"
            label="审批流程"
            rules={[{ required: true, message: '请选择审批流程' }]}
          >
            <ServhubSelect
              placeholder="选择审批流程"
              options={flows.map((f) => ({ value: f.id, label: f.name }))}
            />
          </Form.Item>
          <Form.Item
            name="title"
            label="审批标题"
            rules={[{ required: true, message: '请输入审批标题' }]}
          >
            <Input placeholder="如：8月份差旅报销" maxLength={100} />
          </Form.Item>
          <Form.Item name="content" label="审批内容">
            <Input.TextArea
              placeholder="请输入审批内容详情"
              rows={4}
              maxLength={2000}
              showCount
            />
          </Form.Item>
          <Form.Item name="entityName" label="关联实体名（可选）">
            <Input placeholder="如：Ticket" maxLength={50} />
          </Form.Item>
          <Form.Item name="entityId" label="关联记录 ID（可选）">
            <Input placeholder="关联的业务记录 ID" maxLength={50} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
