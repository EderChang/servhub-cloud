import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Result,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Timeline,
  Tooltip,
  message,
} from 'antd';
import {
  BellOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  SaveOutlined,
  SendOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  commentsApi,
  entitiesApi,
  recordsApi,
  type Activity,
  type CommentItem as ApiCommentItem,
  type DynamicRecord,
  type EntityDef,
  type FieldDef,
  type Team,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import { FieldValue } from '../../components/DynamicField';
import AttachmentPanel from '../../components/AttachmentPanel';
import {
  getDefaultLayout,
  getLayoutPanels,
  LayoutDetailRenderer,
} from '../../components/LayoutFormRenderer';
import { isFieldVisible } from '../../utils/fieldVisibility';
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
} from '../../utils';

const STATUS_OPTIONS = Object.entries(STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}));

interface Assignee {
  id: string;
  username: string;
  firstName?: string | null;
  lastName?: string | null;
}

function readData(record: DynamicRecord): Record<string, unknown> {
  return record.data ?? {};
}

export default function TicketDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canAssign = hasPermission('Ticket', 'assign');
  const canUpdate = hasPermission('Ticket', 'update');
  const canDelete = hasPermission('Ticket', 'delete');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<DynamicRecord | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [comments, setComments] = useState<ApiCommentItem[]>([]);
  const [commentInput, setCommentInput] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignTeamId, setAssignTeamId] = useState<string | undefined>();
  const [assignUserId, setAssignUserId] = useState<string | undefined>();
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembers, setTeamMembers] = useState<Assignee[]>([]);
  const [assigning, setAssigning] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [editingStatus, setEditingStatus] = useState(false);
  const [remindModalOpen, setRemindModalOpen] = useState(false);
  const [remindReason, setRemindReason] = useState('');
  const [reminding, setReminding] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [resolutionDraft, setResolutionDraft] = useState('');
  const [savingResolution, setSavingResolution] = useState(false);
  
  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [rec, ent, acts, cmts] = await Promise.all([
        recordsApi.get('Ticket', id),
        entitiesApi.getByName('Ticket'),
        recordsApi.activities('Ticket', id),
        commentsApi.list('Ticket', id),
      ]);
      setTicket(rec);
      setEntity(ent);
      setActivities(acts);
      setComments(cmts);
      setAssignTeamId(rec.assignedTeamId ?? undefined);
      setAssignUserId(rec.assignedToId ?? undefined);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载工单失败');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setResolutionDraft(String(ticket?.data?.resolution ?? ''));
  }, [ticket]);

  const loadTeamMembers = (teamId?: string, sourceTeams = teams) => {
    const team = sourceTeams.find((item) => item.id === teamId);
    setTeamMembers(
      (team?.members ?? [])
        .map((membership) => membership.user)
        .filter(Boolean) as Assignee[],
    );
  };

  const openAssignModal = async () => {
    let availableTeams = teams;
    if (availableTeams.length === 0) {
      try {
        const options = await recordsApi.assignmentOptions('Ticket');
        availableTeams = options.teams;
        setTeams(options.teams);
      } catch {
        availableTeams = [];
        setTeams([]);
      }
    }
    setAssignTeamId(ticket?.assignedTeamId ?? undefined);
    setAssignUserId(ticket?.assignedToId ?? undefined);
    loadTeamMembers(ticket?.assignedTeamId ?? undefined, availableTeams);
    setAssignModalOpen(true);
  };

  const handleAssign = async () => {
    if (!id || !assignTeamId) {
      message.warning('请选择负责团队');
      return;
    }
    setAssigning(true);
    try {
      await recordsApi.assign(
        'Ticket',
        id,
        assignUserId ?? null,
        assignTeamId,
      );
      message.success('分配成功');
      setAssignModalOpen(false);
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '分配失败');
    } finally {
      setAssigning(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    try {
      await recordsApi.remove('Ticket', id);
      message.success('工单已删除');
      navigate('/tickets');
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    }
  };

  const handleCopyContent = async () => {
    if (!ticket || !entity) return;
    const copyTemplate = entity.options?.copyTemplate;
    const data = readData(ticket);
    const allFields = entity?.fields ?? [];
    const fieldMap = new Map(allFields.map((f) => [f.name, f]));

    let text = '';
    if (copyTemplate?.enabled && copyTemplate.template) {
      text = copyTemplate.template.replace(/\{\{(\w+)\}\}/g, (_match, fieldName) => {
        const value = data[fieldName];
        if (value === null || value === undefined) return '';
        const field = fieldMap.get(fieldName);
        if (field && (field.type === 'enum' || field.type === 'multiEnum')) {
          const opts = field.options?.enumOptions ?? [];
          const arr = Array.isArray(value) ? value : [value];
          return arr.map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ');
        }
        return String(value);
      });
    } else {
      const copyFields = copyTemplate?.fields && copyTemplate.fields.length > 0
        ? copyTemplate.fields
        : allFields.filter((f) => f.name !== 'name').map((f) => f.name);
      const lines = copyFields
        .map((fieldName) => {
          const field = fieldMap.get(fieldName);
          if (!field) return null;
          const value = data[fieldName];
          if (value === null || value === undefined || value === '') return null;
          let displayValue = String(value);
          if (field.type === 'enum' || field.type === 'multiEnum') {
            const opts = field.options?.enumOptions ?? [];
            const arr = Array.isArray(value) ? value : [value];
            displayValue = arr.map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ');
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

  const handleAddComment = async () => {
    if (!id) return;
    const body = commentInput.trim();
    if (!body) {
      message.warning('请输入处理动态');
      return;
    }
    setSubmittingComment(true);
    try {
      await commentsApi.create('Ticket', id, body);
      setCommentInput('');
      message.success('处理动态已发布');
      const [cmts, acts] = await Promise.all([
        commentsApi.list('Ticket', id),
        recordsApi.activities('Ticket', id),
      ]);
      setComments(cmts);
      setActivities(acts);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '发布处理动态失败');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleStatusQuickChange = async (newStatus: string) => {
    if (!id || !ticket) return;
    const currentStatus = String(readData(ticket).status ?? 'open');
    if (newStatus === currentStatus) {
      setEditingStatus(false);
      return;
    }
    setSavingStatus(true);
    try {
      await recordsApi.update('Ticket', id, { data: { status: newStatus } });
      message.success('状态已更新');
      setEditingStatus(false);
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '更新状态失败');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleSaveResolution = async () => {
    if (!id || !ticket) return;
    setSavingResolution(true);
    try {
      const updated = await recordsApi.update('Ticket', id, {
        data: { resolution: resolutionDraft },
      });
      setTicket(updated);
      setActivities(await recordsApi.activities('Ticket', id));
      message.success('解决方案已保存');
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存解决方案失败');
    } finally {
      setSavingResolution(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip="加载工单..." />
      </div>
    );
  }

  if (error) {
    return (
      <Result
        status="error"
        title="加载失败"
        subTitle={error}
        extra={
          <Button type="primary" onClick={load}>
            重试
          </Button>
        }
      />
    );
  }

  if (!ticket) {
    return (
      <Result
        status="404"
        title="工单不存在"
        extra={
          <Link to="/tickets">
            <Button type="primary">返回列表</Button>
          </Link>
        }
      />
    );
  }

  const data = readData(ticket);
  const status = String(data.status ?? 'new');
  const priority = String(data.priority ?? 'normal');
  const fields: FieldDef[] = (entity?.fields ?? []).filter(
    (f) =>
      f.name !== 'name' &&
      f.name !== 'status' &&
      f.name !== 'priority' &&
      f.name !== 'resolution' &&
      isFieldVisible(f, data),
  );
  const layoutFields: FieldDef[] = (entity?.fields ?? []).filter(
    (f) =>
      f.name !== 'name' &&
      f.name !== 'status' &&
      f.name !== 'priority' &&
      f.name !== 'resolution',
  );
  const detailLayout = getDefaultLayout(entity?.layouts, 'detail');
  const detailPanels = getLayoutPanels(detailLayout)
    .map((panel) => ({
      ...panel,
      rows: panel.rows
        .map((row) => ({
          ...row,
          cells: row.cells.filter((cell) => cell.field !== 'resolution'),
        }))
        .filter((row) => row.cells.length > 0),
    }))
    .filter((panel) => panel.rows.length > 0);
  const resolutionField = (entity?.fields ?? []).find((field) => field.name === 'resolution');
  
  // 侧边栏配置
  const sidebar = (detailLayout as any)?.sidebar;
  const showSidebar = sidebar?.enabled ?? true;
  const sidebarWidth = sidebar?.width ?? 8;
  const showSystemFields = sidebar?.showSystemFields ?? true;
  
  const systemFieldLabels = {
    name: '工单标题',
    status: '状态',
    priority: '优先级',
    assignedTeam: '负责团队',
    assignedTo: '指派人员',
    createdBy: '创建人',
    createdAt: '创建时间',
    updatedAt: '更新时间',
  };
  const systemValues = {
    name: ticket.name,
    status: STATUS_LABELS[status] ?? status,
    priority: PRIORITY_LABELS[priority] ?? priority,
    assignedTeam: ticket.assignedTeam?.name,
    assignedTo: ticket.assignedTo ? fullName(ticket.assignedTo) : undefined,
    createdBy: ticket.createdBy ? fullName(ticket.createdBy) : undefined,
    createdAt: formatDateTime(ticket.createdAt),
    updatedAt: formatDateTime(ticket.updatedAt),
  };

  const renderResolutionEditor = (value: unknown) => (
    <div>
      <Input.TextArea
        value={resolutionDraft}
        onChange={(event) => setResolutionDraft(event.target.value)}
        placeholder="请输入解决方案"
        autoSize={{ minRows: 4, maxRows: 12 }}
        maxLength={resolutionField?.maxLength ?? undefined}
        showCount={Boolean(resolutionField?.maxLength)}
        disabled={!canUpdate}
      />
      {canUpdate && <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
        <Button
          type="primary"
          size="small"
          icon={<SaveOutlined />}
          loading={savingResolution}
          disabled={resolutionDraft === String(value ?? '')}
          onClick={handleSaveResolution}
        >
          保存解决方案
        </Button>
      </div>}
    </div>
  );

  return (
    <div className="ticket-page ticket-detail-page">
      {}
      <Card style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <h2 style={{ margin: 0 }}>{ticket.name || '(未命名)'}</h2>
            {editingStatus ? (
              <Spin size="small" spinning={savingStatus}>
                <Space size={4}>
                  {STATUS_OPTIONS.filter((opt) => opt.value !== status).map((opt) => (
                    <Tag
                      key={opt.value}
                      color={STATUS_COLORS[opt.value] ?? 'default'}
                      style={{ cursor: 'pointer', userSelect: 'none' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleStatusQuickChange(opt.value);
                      }}
                    >
                      {opt.label}
                    </Tag>
                  ))}
                  <Tag
                    style={{ cursor: 'pointer', userSelect: 'none' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingStatus(false);
                    }}
                  >
                    取消
                  </Tag>
                </Space>
              </Spin>
            ) : (
              <Tooltip title={canUpdate ? '点击快速修改状态' : '当前角色仅可查看'}>
                <Tag
                  color={STATUS_COLORS[status] ?? 'default'}
                  style={{ cursor: canUpdate ? 'pointer' : 'default', userSelect: 'none' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canUpdate) setEditingStatus(true);
                  }}
                >
                  {STATUS_LABELS[status] ?? status}
                </Tag>
              </Tooltip>
            )}
            <Tag color={PRIORITY_COLORS[priority] ?? 'default'}>
              {PRIORITY_LABELS[priority] ?? priority}
            </Tag>
          </div>
          <Space wrap>
            {canUpdate && <Button
              icon={<EditOutlined />}
              onClick={() => navigate(`/tickets/${ticket.id}/edit`)}
            >
              编辑
            </Button>}
            {canAssign && <Button icon={<UserOutlined />} onClick={openAssignModal}>
              分配
            </Button>}
            <Button
              icon={<CopyOutlined />}
              onClick={handleCopyContent}
            >
              复制内容
            </Button>
            <Button
              icon={<BellOutlined />}
              onClick={() => {
                if (!ticket?.assignedToId && !ticket?.assignedTeamId) {
                  message.warning('工单尚未分配，无法催办');
                  return;
                }
                setRemindModalOpen(true);
                setRemindReason('');
              }}
            >
              催办
            </Button>
            {canDelete && <Popconfirm
              title="删除工单"
              description="确定要删除此工单吗？此操作不可恢复。"
              okText="删除"
              okType="danger"
              cancelText="取消"
              onConfirm={handleDelete}
            >
              <Button danger icon={<DeleteOutlined />}>
                删除
              </Button>
            </Popconfirm>}
          </Space>
        </div>
      </Card>

      <Row gutter={[16, 16]}>
        {}
        <Col xs={24} md={showSidebar ? 24 - sidebarWidth : 24}>
          {detailPanels.length > 0 ? (
            <LayoutDetailRenderer
              panels={detailPanels}
              fields={layoutFields}
              data={data}
              systemValues={systemValues}
              systemFieldLabels={systemFieldLabels}
              mailContext={entity ? { entity, recordId: ticket.id, recordName: ticket.name, data } : undefined}
            />
          ) : (
            <Card title="工单详情" size="small" style={{ marginBottom: 16 }}>
              {fields.length === 0 ? (
                <Empty description="无字段" />
              ) : (
                <Descriptions column={1} size="small">
                  {fields.map((field) => (
                    <Descriptions.Item key={field.id} label={field.label}>
                      <FieldValue field={field} value={data[field.name]} mailContext={entity ? { entity, recordId: ticket.id, recordName: ticket.name, data } : undefined} />
                    </Descriptions.Item>
                  ))}
                </Descriptions>
              )}
            </Card>
          )}
          <Card title="解决方案与处理动态" size="small">
            <div style={{ paddingBottom: 16 }}>
              <div style={{ marginBottom: 10, fontWeight: 600 }}>
                {resolutionField?.label || '当前解决方案'}
              </div>
              {renderResolutionEditor(data.resolution)}
              <div style={{ marginTop: 16 }}>
                <AttachmentPanel entityType="Ticket" entityId={ticket.id} />
              </div>
            </div>

            <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: 16 }}>
              <div style={{ marginBottom: 10, fontWeight: 600 }}>处理动态</div>
              {comments.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无处理动态" />
              ) : (
                <List
                  dataSource={[...comments].reverse()}
                  renderItem={(item) => (
                    <List.Item>
                      <List.Item.Meta
                        avatar={
                          <Avatar
                            size="small"
                            style={{ backgroundColor: getAvatarColor(item.createdBy?.id) }}
                          >
                            {getAvatarText(fullName(item.createdBy))}
                          </Avatar>
                        }
                        title={
                          <Space size={8}>
                            <span>{fullName(item.createdBy)}</span>
                            <span style={{ fontSize: 12, color: '#999', fontWeight: 400 }}>
                              {fromNow(item.createdAt)}
                            </span>
                          </Space>
                        }
                        description={<div style={{ whiteSpace: 'pre-wrap' }}>{item.body}</div>}
                      />
                    </List.Item>
                  )}
                />
              )}
              <div style={{ marginTop: 12 }}>
                <Input.TextArea
                  value={commentInput}
                  onChange={(event) => setCommentInput(event.target.value)}
                  placeholder="补充解决方案、处理进展或说明..."
                  autoSize={{ minRows: 2, maxRows: 5 }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <Button
                    type="primary"
                    icon={<SendOutlined />}
                    loading={submittingComment}
                    onClick={handleAddComment}
                  >
                    发布动态
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        </Col>

        {}
        {showSidebar && (
        <Col xs={24} md={sidebarWidth}>
          {}
          {showSystemFields && (
          <Card title="分配信息" size="small" style={{ marginBottom: 16 }}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="负责团队">
                {ticket.assignedTeam ? (
                  <Space size={6}>
                    <TeamOutlined style={{ color: '#1677ff' }} />
                    {ticket.assignedTeam.name}
                  </Space>
                ) : (
                  <span style={{ color: '#999' }}>未分配</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="指派人员">
                {ticket.assignedTo ? (
                  <Space size={6}>
                    <Avatar
                      size="small"
                      style={{
                        backgroundColor: getAvatarColor(ticket.assignedTo.id),
                      }}
                    >
                      {getAvatarText(fullName(ticket.assignedTo))}
                    </Avatar>
                    {fullName(ticket.assignedTo)}
                  </Space>
                ) : (
                  <span style={{ color: '#999' }}>未分配</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="创建人">
                {ticket.createdBy ? fullName(ticket.createdBy) : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">
                {formatDateTime(ticket.createdAt)}
              </Descriptions.Item>
              <Descriptions.Item label="更新时间">
                <Tooltip title={formatDateTime(ticket.updatedAt)}>
                  {formatDateTime(ticket.updatedAt)} ({fromNow(ticket.updatedAt)})
                </Tooltip>
              </Descriptions.Item>
            </Descriptions>
          </Card>
          )}

          {}
          <Card title="活动记录" size="small" style={{ marginBottom: 16 }}>
            {activities.length === 0 ? (
              <Empty description="暂无活动" />
            ) : (
              <Timeline
                items={activities.map((act) => ({
                  color: 'blue',
                  children: (
                    <div>
                      <div>{act.description}</div>
                      <div style={{ fontSize: 12, color: '#999' }}>
                        {fullName(act.user)} · {fromNow(act.createdAt)}
                      </div>
                    </div>
                  ),
                }))}
              />
            )}
          </Card>
        </Col>
        )}
      </Row>

      {}
      <Modal
        title="分配工单"
        open={assignModalOpen}
        onOk={handleAssign}
        onCancel={() => setAssignModalOpen(false)}
        confirmLoading={assigning}
        okText="分配"
        cancelText="取消"
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <div style={{ marginBottom: 8 }}>负责团队</div>
            <Select
              value={assignTeamId}
              onChange={(teamId) => {
                setAssignTeamId(teamId);
                setAssignUserId(undefined);
                loadTeamMembers(teamId);
              }}
              showSearch
              optionFilterProp="label"
              placeholder="选择负责团队"
              style={{ width: '100%' }}
              options={teams.map((team) => ({
                value: team.id,
                label: team.name,
              }))}
            />
          </div>
          <div>
            <div style={{ marginBottom: 8 }}>指派人员（可选）</div>
            <Select
              value={assignUserId}
              onChange={setAssignUserId}
              showSearch
              optionFilterProp="label"
              placeholder={
                assignTeamId ? '选择团队成员' : '请先选择负责团队'
              }
              style={{ width: '100%' }}
              disabled={!assignTeamId}
              allowClear
              options={teamMembers.map((user) => ({
                value: user.id,
                label: fullName(user),
              }))}
            />
          </div>
        </Space>
      </Modal>

      <Modal
        title="发起催办"
        open={remindModalOpen}
        onOk={async () => {
          try {
            setReminding(true);
            const res = await recordsApi.remind('Ticket', id!, remindReason || undefined);
            message.success(`已通知 ${res.notified} 人`);
            setRemindModalOpen(false);
            load();
          } catch (e: any) {
            message.error(e?.message ?? '催办失败');
          } finally {
            setReminding(false);
          }
        }}
        onCancel={() => setRemindModalOpen(false)}
        confirmLoading={reminding}
        okText="发送催办"
        cancelText="取消"
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message={
              <div>
                <div>将通知以下人员：</div>
                <div style={{ marginTop: 4 }}>
                  {ticket?.assignedTo && (
                    <Tag>指派人：{fullName(ticket.assignedTo)}</Tag>
                  )}
                  {ticket?.assignedTeam && (
                    <Tag>团队：{ticket.assignedTeam.name}</Tag>
                  )}
                </div>
              </div>
            }
          />
          <div>
            <div style={{ marginBottom: 8 }}>催办理由（可选）</div>
            <Input.TextArea
              value={remindReason}
              onChange={(e) => setRemindReason(e.target.value)}
              rows={4}
              placeholder="请输入催办理由..."
              maxLength={500}
              showCount
            />
          </div>
        </Space>
      </Modal>
    </div>
  );
}
