import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar,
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
  Space,
  Spin,
  Tag,
  Timeline,
  Tooltip,
  message, } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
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
  formatDateTime,
  fromNow,
  fullName,
  getAvatarColor,
  getAvatarText,
} from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

interface Assignee {
  id: string;
  username: string;
  firstName?: string | null;
  lastName?: string | null;
}

function readData(record: DynamicRecord): Record<string, unknown> {
  return record.data ?? {};
}

export default function RecordDetail() {
  const { entityName, id } = useParams<{ entityName: string; id: string }>();
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canAssign = !!entityName && hasPermission(entityName, 'assign');
  const canUpdate = !!entityName && hasPermission(entityName, 'update');
  const canCreate = !!entityName && hasPermission(entityName, 'create');
  const canDelete = !!entityName && hasPermission(entityName, 'delete');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState<DynamicRecord | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [comments, setComments] = useState<ApiCommentItem[]>([]);
  const [commentInput, setCommentInput] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignTeamId, setAssignTeamId] = useState<string | undefined>();
  const [assignUserId, setAssignUserId] = useState<string | undefined>();
  const [users, setUsers] = useState<Assignee[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembers, setTeamMembers] = useState<Assignee[]>([]);
  const [assigning, setAssigning] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  const load = useCallback(async () => {
    if (!id || !entityName) return;
    setLoading(true);
    setError(null);
    try {
      const [rec, ent, acts, cmts] = await Promise.all([
        recordsApi.get(entityName, id),
        entitiesApi.getByName(entityName),
        recordsApi.activities(entityName, id),
        commentsApi.list(entityName, id),
      ]);
      setRecord(rec);
      setEntity(ent);
      setActivities(acts);
      setComments(cmts);
      setAssignTeamId(rec.assignedTeamId ?? undefined);
      setAssignUserId(rec.assignedToId ?? undefined);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载记录失败');
    } finally {
      setLoading(false);
    }
  }, [id, entityName]);

  useEffect(() => {
    load();
  }, [load]);

  const loadUsers = useCallback(async () => {
    try {
      if (!entityName) return;
      const res = await recordsApi.assignmentOptions(entityName);
      setUsers(res.users);
      setTeams(res.teams);
      const selectedTeam = res.teams.find(
        (team) => team.id === record?.assignedTeamId,
      );
      setTeamMembers(
        (selectedTeam?.members ?? [])
          .map((membership) => membership.user)
          .filter(Boolean) as Assignee[],
      );
    } catch {
      // 忽略用户列表加载失败
    }
  }, [entityName, record?.assignedTeamId]);

  const openAssignModal = () => {
    if (users.length === 0) loadUsers();
    setAssignTeamId(record?.assignedTeamId ?? undefined);
    setAssignUserId(record?.assignedToId ?? undefined);
    setAssignModalOpen(true);
  };

  const handleAssign = async () => {
    if (!id || !entityName || (!assignTeamId && !assignUserId)) {
      message.warning('请选择负责团队或指派人员');
      return;
    }
    setAssigning(true);
    try {
      await recordsApi.assign(
        entityName,
        id,
        assignUserId ?? null,
        assignTeamId ?? null,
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
    if (!id || !entityName) return;
    try {
      await recordsApi.remove(entityName, id);
      message.success('记录已删除');
      navigate(`/record/${entityName}`);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    }
  };

  const handleDuplicate = async () => {
    if (!id || !entityName) return;
    setDuplicating(true);
    try {
      const dup = await recordsApi.duplicate(entityName, id);
      message.success('记录已复制');
      navigate(`/record/${entityName}/${dup.id}`);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '复制失败');
    } finally {
      setDuplicating(false);
    }
  };

  const handleAddComment = async () => {
    if (!id || !entityName) return;
    const body = commentInput.trim();
    if (!body) {
      message.warning('请输入评论内容');
      return;
    }
    setSubmittingComment(true);
    try {
      await commentsApi.create(entityName, id, body);
      setCommentInput('');
      message.success('评论已发送');
      const [cmts, acts] = await Promise.all([
        commentsApi.list(entityName, id),
        recordsApi.activities(entityName, id),
      ]);
      setComments(cmts);
      setActivities(acts);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '评论失败');
    } finally {
      setSubmittingComment(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip="加载中..."><span /></Spin>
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

  if (!record) {
    return (
      <Result
        status="404"
        title="记录不存在"
        extra={
          <Link to={`/record/${entityName}`}>
            <Button type="primary">返回列表</Button>
          </Link>
        }
      />
    );
  }

  const data = readData(record);
  const fields: FieldDef[] = (entity?.fields ?? []).filter(
    (f) => f.name !== 'name' && isFieldVisible(f, data),
  );
  const layoutFields: FieldDef[] = (entity?.fields ?? []).filter(
    (f) => f.name !== 'name',
  );
  const entityLabel = entity?.labelSingular || entity?.label || '记录';
  const detailLayout = getDefaultLayout(entity?.layouts, 'detail');
  const detailPanels = getLayoutPanels(detailLayout);
  const sidebar = detailLayout?.sidebar;
  const showSidebar = sidebar?.enabled ?? true;
  const sidebarWidth = sidebar?.width ?? 8;
  const showSystemFields = sidebar?.showSystemFields ?? true;
  const systemFieldLabels = {
    name: '名称',
    assignedTeam: '负责团队',
    assignedTo: '指派人员',
    createdBy: '创建人',
    createdAt: '创建时间',
    updatedAt: '更新时间',
  };
  const systemValues = {
    name: record.name,
    assignedTeam: record.assignedTeam?.name,
    assignedTo: record.assignedTo ? fullName(record.assignedTo) : undefined,
    createdBy: record.createdBy ? fullName(record.createdBy) : undefined,
    createdAt: formatDateTime(record.createdAt),
    updatedAt: formatDateTime(record.updatedAt),
  };

  return (
    <div>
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
            <h2 style={{ margin: 0 }}>{record.name || '(未命名)'}</h2>
          </div>
          <Space wrap>
            {canUpdate && <Button
              icon={<EditOutlined />}
              onClick={() => navigate(`/record/${entityName}/${record.id}/edit`)}
            >
              编辑
            </Button>}
            {canAssign && <Button icon={<UserOutlined />} onClick={openAssignModal}>
              分配
            </Button>}
            {canCreate && <Button
              icon={<CopyOutlined />}
              loading={duplicating}
              onClick={handleDuplicate}
            >
              复制
            </Button>}
            {canDelete && <Popconfirm
              title="删除记录"
              description="确定要删除此记录吗？此操作不可恢复。"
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
              mailContext={entity ? { entity, recordId: record.id, recordName: record.name, data } : undefined}
            />
          ) : (
            <Card title={`${entityLabel}详情`} size="small">
              {fields.length === 0 ? (
                <Empty description="无字段" />
              ) : (
                <Descriptions column={1} size="small">
                  {fields.map((field) => (
                    <Descriptions.Item key={field.id} label={field.label}>
                      <FieldValue field={field} value={data[field.name]} mailContext={entity ? { entity, recordId: record.id, recordName: record.name, data } : undefined} />
                    </Descriptions.Item>
                  ))}
                </Descriptions>
              )}
            </Card>
          )}
          <Card title="附件" size="small" style={{ marginTop: 16 }}>
            <AttachmentPanel entityType={entityName ?? ''} entityId={record.id} />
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
                {record.assignedTeam ? (
                  <Space size={6}>
                    <TeamOutlined style={{ color: '#1677ff' }} />
                    {record.assignedTeam.name}
                  </Space>
                ) : (
                  <span style={{ color: '#999' }}>未分配</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="指派人员">
                {record.assignedTo ? (
                  <Space size={6}>
                    <Avatar
                      size="small"
                      style={{
                        backgroundColor: getAvatarColor(record.assignedTo.id),
                      }}
                    >
                      {getAvatarText(fullName(record.assignedTo))}
                    </Avatar>
                    {fullName(record.assignedTo)}
                  </Space>
                ) : (
                  <span style={{ color: '#999' }}>未分配</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="创建人">
                {record.createdBy ? fullName(record.createdBy) : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">
                {formatDateTime(record.createdAt)}
              </Descriptions.Item>
              <Descriptions.Item label="更新时间">
                <Tooltip title={formatDateTime(record.updatedAt)}>
                  {formatDateTime(record.updatedAt)} ({fromNow(record.updatedAt)})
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
                items={activities.map((act) => {
                  const data = act.data as unknown as { changes?: Record<string, { from: unknown; to: unknown }>; batch?: boolean } | null;
                  const changes = data?.changes;
                  const fieldLabel = (name: string) => entity?.fields?.find((f) => f.name === name)?.label || name;
                  const renderValue = (fieldName: string, v: unknown) => {
                    if (v === null || v === undefined || v === '') return '-';
                    const f = entity?.fields?.find((x) => x.name === fieldName);
                    if ((f?.type === 'enum' || f?.type === 'multiEnum') && f.options?.enumOptions) {
                      const arr = Array.isArray(v) ? v : [v];
                      return arr.map((x) => f.options!.enumOptions!.find((o) => o.value === x)?.label ?? x).join(', ');
                    }
                    if (f?.type === 'bool') return v ? '是' : '否';
                    return String(v);
                  };
                  return {
                    color: act.type === 'delete' ? 'red' : act.type === 'create' ? 'green' : 'blue',
                    children: (
                      <div>
                        <div>
                          {act.description}
                          {data?.batch ? <Tag color="orange" style={{ marginLeft: 8 }}>批量操作</Tag> : null}
                        </div>
                        {changes && Object.keys(changes).length > 0 && (
                          <div style={{ marginTop: 6, fontSize: 13, background: '#fafafa', padding: '8px 12px', borderRadius: 6 }}>
                            {Object.entries(changes).map(([field, change]) => (
                              <div key={field} style={{ lineHeight: '22px' }}>
                                <strong>{fieldLabel(field)}：</strong>
                                <span style={{ color: '#999', textDecoration: 'line-through' }}>{renderValue(field, change.from)}</span>
                                {' → '}
                                <span style={{ color: '#1677ff' }}>{renderValue(field, change.to)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>
                          {fullName(act.user)} · {fromNow(act.createdAt)}
                        </div>
                      </div>
                    ),
                  };
                })}
              />
            )}
          </Card>

          {}
          <Card title="评论" size="small">
            {comments.length === 0 ? (
              <Empty description="暂无评论" />
            ) : (
              <List
                dataSource={comments}
                renderItem={(c) => (
                  <List.Item>
                    <List.Item.Meta
                      avatar={
                        <Avatar
                          size="small"
                          style={{
                            backgroundColor: getAvatarColor(c.createdBy?.id),
                          }}
                        >
                          {getAvatarText(fullName(c.createdBy))}
                        </Avatar>
                      }
                      title={fullName(c.createdBy)}
                      description={
                        <div>
                          <div style={{ whiteSpace: 'pre-wrap' }}>
                            {c.body}
                          </div>
                          <span style={{ fontSize: 12, color: '#999' }}>
                            {fromNow(c.createdAt)}
                          </span>
                        </div>
                      }
                    />
                  </List.Item>
                )}
              />
            )}
            <div style={{ marginTop: 12 }}>
              <Input.TextArea
                value={commentInput}
                onChange={(e) => setCommentInput(e.target.value)}
                placeholder="输入评论..."
                autoSize={{ minRows: 2, maxRows: 5 }}
              />
              <div style={{ textAlign: 'right', marginTop: 8 }}>
                <Button
                  type="primary"
                  icon={<SendOutlined />}
                  loading={submittingComment}
                  onClick={handleAddComment}
                >
                  发送
                </Button>
              </div>
            </div>
          </Card>
        </Col>
        )}
      </Row>

      {}
      <Modal
        title="分配"
        open={assignModalOpen}
        onOk={handleAssign}
        onCancel={() => setAssignModalOpen(false)}
        confirmLoading={assigning}
        okText="分配"
        cancelText="取消"
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <ServhubSelect
            value={assignTeamId}
            onChange={(teamId) => {
              setAssignTeamId(teamId);
              setAssignUserId(undefined);
              const team = teams.find((item) => item.id === teamId);
              setTeamMembers(
                (team?.members ?? [])
                  .map((membership) => membership.user)
                  .filter(Boolean) as Assignee[],
              );
            }}
            showSearch
            optionFilterProp="label"
            placeholder="选择负责团队"
            style={{ width: '100%' }}
            allowClear
            options={teams.map((team) => ({ value: team.id, label: team.name }))}
          />
          <ServhubSelect
            value={assignUserId}
            onChange={setAssignUserId}
            showSearch
            optionFilterProp="label"
            placeholder={assignTeamId ? '选择团队成员' : '选择分配人'}
            style={{ width: '100%' }}
            allowClear
            options={(assignTeamId ? teamMembers : users).map((u) => ({
              value: u.id,
              label: fullName(u),
            }))}
          />
        </Space>
      </Modal>
    </div>
  );
}
