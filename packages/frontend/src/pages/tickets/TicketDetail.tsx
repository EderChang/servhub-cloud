import { useCallback, useEffect, useState, type ClipboardEvent as ReactClipboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert,
  Avatar,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Result,
  Row,
  Space,
  Spin,
  Tag,
  Tooltip,
  message, } from 'antd';
import {
  ApartmentOutlined,
  BellOutlined,
  BookOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  SendOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  attachmentsApi,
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
import AttachmentPanel, { AttachmentThumbnail } from '../../components/AttachmentPanel';
import ActivityTimeline from '../../components/ActivityTimeline';
import {
  getDefaultLayout,
  getLayoutPanels,
  LayoutDetailRenderer,
} from '../../components/LayoutFormRenderer';
import { isFieldVisible } from '../../utils/fieldVisibility';
import { collectLinkIds, formatLinkValue, loadLinkOptions } from '../../utils/linkOptions';
import { extractClipboardImageFiles } from '../../utils/clipboardFiles';
import {
  TICKET_DETAIL_BLOCK_LABELS,
  TICKET_DETAIL_BLOCKS,
} from '../../utils/ticketLayoutBlocks';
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
import ServhubSelect from '../../components/ServhubSelect';
import DetailSidebar from '../../components/DetailSidebar';
import { resolveSidebarConfig } from '../../utils/layoutSidebar';
import KnowledgeSuggestPanel from '../../components/KnowledgeSuggestPanel';
import { ticketRoutingApi } from '../../api/ticketRouting';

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
  const [pendingDynamicImages, setPendingDynamicImages] = useState<File[]>([]);
  const [maxDynamicImageSizeMb, setMaxDynamicImageSizeMb] = useState(10);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignTeamId, setAssignTeamId] = useState<string | undefined>();
  const [assignUserId, setAssignUserId] = useState<string | undefined>();
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembers, setTeamMembers] = useState<Assignee[]>([]);
  const [assigning, setAssigning] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [editingStatus, setEditingStatus] = useState(false);
  const [remindModalOpen, setRemindModalOpen] = useState(false);
  const [remindReason, setRemindReason] = useState('');
  const [reminding, setReminding] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [linkOptionsByEntity, setLinkOptionsByEntity] = useState<
    Record<string, Array<{ label: string; value: string }>>
  >({});
  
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
    void load();
  }, [load]);

  useEffect(() => {
    void attachmentsApi.getConfig().then((config) => {
      setMaxDynamicImageSizeMb(config.maxSizeMb);
    });
  }, []);

  // 关联字段只存目标记录 id，需要把 id 换成名称后再展示，否则详情里会显示成一串乱码 id
  useEffect(() => {
    const fields = entity?.fields ?? [];
    if (fields.length === 0) return undefined;
    let cancelled = false;
    const extraIds = collectLinkIds(fields, ticket ? [{ data: readData(ticket) }] : []);
    void loadLinkOptions(fields, extraIds).then((map) => {
      if (!cancelled) setLinkOptionsByEntity(map);
    });
    return () => {
      cancelled = true;
    };
  }, [entity, ticket]);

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
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '分配失败');
    } finally {
      setAssigning(false);
    }
  };

  const handleReroute = async () => {
    if (!id) return;
    setRerouting(true);
    try {
      const result = await ticketRoutingApi.rerouteTicket(id);
      if (result.matched) message.success(result.message || '路由完成');
      else message.info(result.message || '未命中任何路由规则');
      await load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '重新路由失败');
    } finally {
      setRerouting(false);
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
    // 关联字段库里只存目标记录 id，复制成文本前先把名称查出来，否则会复制出一串 cuid
    const copyLinkMap = await loadLinkOptions(allFields, collectLinkIds(allFields, [ticket]));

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
        if (field && field.type === 'link') return formatLinkValue(field, value, copyLinkMap);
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

  const handleAddComment = async () => {
    if (!id) return;
    const body = commentInput.trim();
    if (!body && pendingDynamicImages.length === 0) {
      message.warning('请输入处理动态或粘贴图片');
      return;
    }
    setSubmittingComment(true);
    try {
      const created = await commentsApi.create('Ticket', id, body || '图片');
      if (pendingDynamicImages.length > 0) {
        await attachmentsApi.uploadMultiple(
          pendingDynamicImages,
          'Comment',
          created.id,
        );
      }
      setCommentInput('');
      setPendingDynamicImages([]);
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

  const handleDynamicPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const imageFiles = extractClipboardImageFiles(event.clipboardData);
    if (imageFiles.length === 0) return;
    event.preventDefault();

    const maxBytes = maxDynamicImageSizeMb * 1024 * 1024;
    const oversized = imageFiles.find((file) => file.size > maxBytes);
    if (oversized) {
      message.error(`图片“${oversized.name}”超过 ${maxDynamicImageSizeMb}MB 的上传限制`);
      return;
    }

    setPendingDynamicImages((current) => {
      const next = [...current];
      imageFiles.forEach((file) => {
        if (!next.some((item) => item.name === file.name && item.size === file.size)) {
          next.push(file);
        }
      });
      if (next.length > 10) {
        message.warning('单条处理动态最多添加 10 张图片');
      }
      return next.slice(0, 10);
    });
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
      void load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '更新状态失败');
    } finally {
      setSavingStatus(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip="加载工单..."><span /></Spin>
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

  // 知识速查的检索上下文：工单标题 + 问题描述类字段（避免把状态/优先级之类的枚举值带进去）
  const knowledgeQuery = (() => {
    if (!ticket) return '';
    const parts: string[] = [ticket.name ?? ''];
    for (const field of entity?.fields ?? []) {
      if (!/问题|描述|内容|需求|备注|咨询|故障|反馈|详情/.test(field.label ?? '')) continue;
      const value = data[field.name];
      if (typeof value === 'string' && value.trim()) parts.push(value.trim());
    }
    return parts.join(' ').replace(/\s+/g, ' ').slice(0, 200);
  })();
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
  const configuredDetailBlocks = new Set(
    detailPanels.flatMap((panel) =>
      panel.rows.flatMap((row) => row.cells.map((cell) => cell.field)),
    ),
  );
  
  // 侧边栏配置（分组可在实体管理 → 布局设计中编辑）
  const sidebarConfig = resolveSidebarConfig(detailLayout?.sidebar);
  const showSidebar = sidebarConfig.enabled && sidebarConfig.groups.length > 0;
  const sidebarWidth = sidebarConfig.width;
  
  const systemFieldLabels = {
    name: '工单标题',
    status: '状态',
    priority: '优先级',
    assignedTeam: '负责团队',
    assignedTo: '指派人员',
    createdBy: '创建人',
    createdAt: '创建时间',
    updatedAt: '更新时间',
    ...TICKET_DETAIL_BLOCK_LABELS,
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

  const renderAttachments = (showTitle = true) => (
    <AttachmentPanel entityType="Ticket" entityId={ticket.id} showTitle={showTitle} />
  );
  const sidebarSystemValues = {
    assignedTeam: ticket.assignedTeam ? (
      <Space size={6}>
        <TeamOutlined style={{ color: '#0085d0' }} />
        {ticket.assignedTeam.name}
      </Space>
    ) : (
      <span style={{ color: '#999' }}>未分配</span>
    ),
    assignedTo: ticket.assignedTo ? (
      <Space size={6}>
        <Avatar
          size="small"
          style={{ backgroundColor: getAvatarColor(ticket.assignedTo.id) }}
        >
          {getAvatarText(fullName(ticket.assignedTo))}
        </Avatar>
        {fullName(ticket.assignedTo)}
      </Space>
    ) : (
      <span style={{ color: '#999' }}>未分配</span>
    ),
    createdBy: ticket.createdBy ? fullName(ticket.createdBy) : '-',
    createdAt: formatDateTime(ticket.createdAt),
    updatedAt: (
      <Tooltip title={formatDateTime(ticket.updatedAt)}>
        {formatDateTime(ticket.updatedAt)} ({fromNow(ticket.updatedAt)})
      </Tooltip>
    ),
  };

  const renderSidebarActivity = () => (
    <ActivityTimeline activities={activities} entity={entity} emptyText="暂无活动" />
  );


  const renderActivityFeed = () => (
    <div>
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
                  <Space size={8} wrap>
                    <span>{fullName(item.createdBy)}</span>
                    <span style={{ fontSize: 12, color: '#999', fontWeight: 400 }}>
                      {fromNow(item.createdAt)}
                    </span>
                  </Space>
                }
                description={
                  <div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{item.body}</div>
                    {(item.attachments?.length ?? 0) > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                        {item.attachments?.map((attachment) => (
                          <AttachmentThumbnail key={attachment.id} item={attachment} />
                        ))}
                      </div>
                    )}
                  </div>
                }
              />
            </List.Item>
          )}
        />
      )}
      <div style={{ marginTop: 12 }}>
        <Input.TextArea
          data-tour="ticket-comment-input"
          value={commentInput}
          onChange={(event) => setCommentInput(event.target.value)}
          onPaste={handleDynamicPaste}
          placeholder="输入处理进展，可直接粘贴图片..."
          autoSize={{ minRows: 2, maxRows: 5 }}
        />
        {pendingDynamicImages.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
            {pendingDynamicImages.map((file, index) => (
              <div key={`${file.name}-${file.size}-${index}`} style={{ position: 'relative' }}>
                <AttachmentThumbnail item={file} />
                <Button
                  type="primary"
                  danger
                  shape="circle"
                  size="small"
                  icon={<DeleteOutlined />}
                  aria-label={`移除图片 ${file.name}`}
                  onClick={() => setPendingDynamicImages((current) =>
                    current.filter((_item, itemIndex) => itemIndex !== index))}
                  style={{ position: 'absolute', top: -7, right: -7, transform: 'scale(0.78)' }}
                />
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          <Button
            type="primary"
            icon={<SendOutlined />}
            loading={submittingComment}
            disabled={!commentInput.trim() && pendingDynamicImages.length === 0}
            onClick={handleAddComment}
          >
            发布动态
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="ticket-page ticket-detail-page">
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
                        void handleStatusQuickChange(opt.value);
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
                  data-tour="ticket-status"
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
            {canAssign && <Button
              icon={<ApartmentOutlined />}
              loading={rerouting}
              onClick={() => void handleReroute()}
            >
              重新路由
            </Button>}
            <Button
              data-tour="ticket-knowledge"
              icon={<BookOutlined />}
              onClick={() => setKnowledgeOpen(true)}
            >
              知识速查
            </Button>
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
        <Col xs={24} md={showSidebar ? 24 - sidebarWidth : 24}>
          {detailPanels.length > 0 ? (
            <LayoutDetailRenderer
              panels={detailPanels}
              fields={layoutFields}
              data={data}
              systemValues={systemValues}
              systemFieldLabels={systemFieldLabels}
              linkOptionsByEntity={linkOptionsByEntity}
              mailContext={entity ? { entity, recordId: ticket.id, recordName: ticket.name, data } : undefined}
              renderCellValue={(cell) => {
                if (cell.field === TICKET_DETAIL_BLOCKS.attachments) {
                  return renderAttachments(false);
                }
                if (cell.field === TICKET_DETAIL_BLOCKS.activityFeed) {
                  return renderActivityFeed();
                }
                return undefined;
              }}
            />
          ) : (
            <Card title="工单详情" size="small" style={{ marginBottom: 16 }}>
              {fields.length === 0 ? (
                <Empty description="无字段" />
              ) : (
                <Descriptions column={1} size="small">
                  {fields.map((field) => (
                    <Descriptions.Item key={field.id} label={field.label}>
                      <FieldValue
                        field={field}
                        value={data[field.name]}
                        linkOptions={
                          field.options?.linkEntity
                            ? linkOptionsByEntity[field.options.linkEntity]
                            : undefined
                        }
                        mailContext={entity ? { entity, recordId: ticket.id, recordName: ticket.name, data } : undefined}
                      />
                    </Descriptions.Item>
                  ))}
                </Descriptions>
              )}
            </Card>
          )}
          {!configuredDetailBlocks.has(TICKET_DETAIL_BLOCKS.attachments) && (
            <Card size="small" style={{ marginBottom: 16 }}>
              {renderAttachments()}
            </Card>
          )}
          {!configuredDetailBlocks.has(TICKET_DETAIL_BLOCKS.activityFeed) && (
            <Card title="处理动态" size="small">
              {renderActivityFeed()}
            </Card>
          )}
        </Col>

        {showSidebar && (
        <Col xs={24} md={sidebarWidth}>
          <DetailSidebar
            groups={sidebarConfig.groups}
            fields={entity?.fields ?? []}
            data={data}
            systemValues={sidebarSystemValues}
            mailContext={
              entity
                ? { entity, recordId: ticket.id, recordName: ticket.name, data }
                : undefined
            }
            renderActivity={renderSidebarActivity}
          />
        </Col>
        )}
      </Row>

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
            <ServhubSelect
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
            <ServhubSelect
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
            void load();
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

      <Drawer
        title="知识速查"
        placement="right"
        width={460}
        open={knowledgeOpen}
        onClose={() => setKnowledgeOpen(false)}
        styles={{ body: { display: 'flex', flexDirection: 'column' } }}
      >
        <KnowledgeSuggestPanel
          query={knowledgeQuery}
          ticketId={ticket?.id}
          projectId={null}
          onInsert={(text) => {
            setCommentInput((prev) => (prev ? `${prev}\n${text}` : text));
            setKnowledgeOpen(false);
          }}
        />
      </Drawer>
    </div>
  );
}
