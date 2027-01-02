import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Col, Empty, Input, Row, Select, Space, Spin, Tag, Tooltip, Typography, message } from 'antd';
import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import {
  commentsApi,
  recordsApi,
  teamsApi,
  type CommentItem,
  type DynamicRecord,
} from '../../api';
import {
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
  formatDateTime,
  fullName,
  fromNow,
  viTagColor,
} from '../../utils';

const { Text, Title } = Typography;

interface TeamOption {
  id: string;
  name: string;
}

interface TicketData {
  status?: string;
  priority?: string;
  ticketNumber?: string;
  description?: string;
  [key: string]: unknown;
}

/** 从动态记录读取工单业务字段 */
function readData(record: DynamicRecord): TicketData {
  return (record.data ?? {}) as TicketData;
}

/**
 * 工单处理台：左侧部门工单池（我所在团队的待认领工单），右侧处理区。
 * 刻意保持简单：列表 + 处理动作（认领 / 状态推进 / 回复评论），无额外面板。
 */
export default function TicketConsole() {
  const navigate = useNavigate();
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [items, setItems] = useState<DynamicRecord[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DynamicRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [reply, setReply] = useState('');
  const [posting, setPosting] = useState(false);
  const [acting, setActing] = useState(false);
  const [nextStatus, setNextStatus] = useState<string | undefined>(undefined);
  const [tick, setTick] = useState(0);

  const teamNameMap = useMemo(
    () => new Map(teams.map((team) => [team.id, team.name])),
    [teams],
  );

  useEffect(() => {
    let active = true;
    teamsApi
      .getMine()
      .then((res) => {
        if (!active) return;
        setTeams((Array.isArray(res) ? res : []).map((team) => ({ id: team.id, name: team.name })));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const loadList = useCallback(
    (silent = false) => {
      if (!silent) setListLoading(true);
      const teamIds = teamFilter === 'all' ? teams.map((team) => team.id) : [teamFilter];
      if (teamIds.length === 0) {
        setItems([]);
        setListLoading(false);
        return;
      }
      recordsApi
        .list('Ticket', {
          poolState: 'unclaimed',
          pageSize: 100,
          orderBy: 'createdAt',
          orderDir: 'desc',
          filters: [{ field: 'assignedTeamId', operator: 'in', value: teamIds }],
        })
        .then((res) => {
          setItems(res.items ?? []);
        })
        .catch(() => {
          message.error('工单池加载失败');
        })
        .finally(() => setListLoading(false));
    },
    [teamFilter, teams],
  );

  useEffect(() => {
    loadList();
  }, [loadList, tick]);

  // 列表 30 秒自动刷新，保持池内数据新鲜
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const openTicket = useCallback((id: string) => {
    setActiveId(id);
    setDetailLoading(true);
    setReply('');
    setNextStatus(undefined);
    Promise.all([
      recordsApi.get('Ticket', id),
      commentsApi.list('Ticket', id),
    ])
      .then(([record, commentItems]) => {
        setDetail(record);
        setComments(commentItems);
      })
      .catch(() => {
        message.error('工单详情加载失败');
        setDetail(null);
      })
      .finally(() => setDetailLoading(false));
  }, []);

  useEffect(() => {
    // 列表刷新后默认选中第一条，右侧即刻进入处理区
    if (!activeId && items.length > 0) openTicket(items[0].id);
  }, [items, activeId, openTicket]);

  const refreshCurrent = useCallback(() => {
    setTick((value) => value + 1);
    if (activeId) openTicket(activeId);
  }, [activeId, openTicket]);

  const doClaim = async () => {
    if (!activeId || acting) return;
    setActing(true);
    try {
      await recordsApi.claim('Ticket', activeId);
      message.success('已认领');
      refreshCurrent();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '认领失败');
    }
    setActing(false);
  };

  const doAdvance = async () => {
    if (!activeId || !nextStatus || acting) return;
    setActing(true);
    try {
      await recordsApi.update('Ticket', activeId, { data: { status: nextStatus } });
      message.success(`状态已更新为 ${STATUS_LABELS[nextStatus] ?? nextStatus}`);
      setNextStatus(undefined);
      refreshCurrent();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '状态更新失败');
    }
    setActing(false);
  };

  const doReply = async () => {
    const body = reply.trim();
    if (!activeId || !body || posting) return;
    setPosting(true);
    try {
      await commentsApi.create('Ticket', activeId, body);
      setReply('');
      const res = await commentsApi.list('Ticket', activeId);
      setComments(res);
      message.success('已回复');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '回复失败');
    }
    setPosting(false);
  };

  const priority = detail ? String(readData(detail).priority ?? 'medium') : 'medium';
  const statusValue = detail ? String(readData(detail).status ?? 'open') : '';
  const statusOptions = Object.entries(STATUS_LABELS)
    .filter(([value]) => value !== statusValue)
    .map(([value, label]) => ({ value, label }));

  return (
    <div style={{ display: 'flex', gap: 12, height: 'calc(100vh - 150px)', minHeight: 480 }}>
      {/* 左：部门工单池 */}
      <Card
        size="small"
        title={`部门工单池 · 待处理（${items.length}）`}
        styles={{ body: { padding: 0, height: 'calc(100% - 46px)', overflow: 'auto' } }}
        style={{ width: 380, flexShrink: 0 }}
        extra={
          <Tooltip title="刷新工单池">
            <Button type="text" size="small" icon={<ReloadOutlined />} onClick={() => refreshCurrent()} />
          </Tooltip>
        }
      >
        <div style={{ padding: '8px 12px 4px' }}>
          <Select
            size="small"
            style={{ width: '100%' }}
            value={teamFilter}
            onChange={setTeamFilter}
            options={[
              { value: 'all', label: `全部部门（${teams.length}）` },
              ...teams.map((team) => ({ value: team.id, label: team.name })),
            ]}
            placeholder="选择部门"
          />
        </div>
        {listLoading && items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
        ) : items.length === 0 ? (
          <Empty description="部门工单池暂无待处理工单" style={{ padding: 40 }} />
        ) : (
          items.map((item) => {
            const data = readData(item);
            const itemStatus = String(data.status ?? 'open');
            const itemPriority = String(data.priority ?? 'medium');
            const teamId = String(item.assignedTeamId ?? '');
            const active = item.id === activeId;
            return (
              <div
                key={item.id}
                onClick={() => openTicket(item.id)}
                style={{
                  padding: '10px 12px',
                  borderBottom: '1px solid var(--servhub-border, #f0f0f0)',
                  cursor: 'pointer',
                  background: active ? 'var(--servhub-primary-bg, #e6f4ff)' : undefined,
                  borderLeft: active ? '3px solid var(--servhub-primary, #0085d0)' : '3px solid transparent',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Tag color={viTagColor(PRIORITY_COLORS[itemPriority] ?? 'default')} style={{ marginRight: 0 }}>
                    {PRIORITY_LABELS[itemPriority] ?? itemPriority}
                  </Tag>
                  <Text strong ellipsis style={{ flex: 1 }}>
                    {item.name}
                  </Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>{fromNow(String(item.createdAt ?? ''))}</Text>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  <Tag color={viTagColor(STATUS_COLORS[itemStatus] ?? 'default')} style={{ marginRight: 0 }}>
                    {STATUS_LABELS[itemStatus] ?? itemStatus}
                  </Tag>
                  <Text type="secondary" style={{ fontSize: 12 }} ellipsis>
                    {teamNameMap.get(teamId) ?? '—'} · {String(readData(item).ticketNumber ?? item.id)}
                  </Text>
                </div>
              </div>
            );
          })
        )}
      </Card>

      {/* 右：工单处理区 */}
      <Card
        size="small"
        title={detail ? detail.name : '工单处理区'}
        style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}
        styles={{ body: { height: 'calc(100% - 46px)', overflow: 'auto', padding: 16 } }}
        extra={
          detail ? (
            <Space>
              <Button type="link" size="small" onClick={() => navigate(`/tickets/${activeId}`)}>
                完整详情 <RightOutlined />
              </Button>
            </Space>
          ) : null
        }
      >
        {detailLoading && !detail ? (
          <div style={{ textAlign: 'center', padding: 60 }}><Spin /></div>
        ) : !detail ? (
          <Empty description="从左侧选择一张工单开始处理" style={{ paddingTop: 80 }} />
        ) : (
          <div>
            <Space size={8} wrap style={{ marginBottom: 12 }}>
              <Tag color={viTagColor(STATUS_COLORS[statusValue] ?? 'default')}>
                {STATUS_LABELS[statusValue] ?? statusValue}
              </Tag>
              <Tag color={viTagColor(PRIORITY_COLORS[priority] ?? 'default')}>
                {PRIORITY_LABELS[priority] ?? priority} 优先级
              </Tag>
              <Text type="secondary">{String(readData(detail).ticketNumber ?? detail.id)}</Text>
            </Space>

            <Row gutter={[16, 8]} style={{ marginBottom: 12 }}>
              <Col span={12}><Text type="secondary">负责团队：</Text>{teamNameMap.get(String(detail.assignedTeamId ?? '')) ?? '—'}</Col>
              <Col span={12}><Text type="secondary">处理人：</Text>{detail.assignedTo ? fullName(detail.assignedTo) : '未分配（池内待认领）'}</Col>
              <Col span={12}><Text type="secondary">创建人：</Text>{detail.createdBy ? fullName(detail.createdBy) : '—'}</Col>
              <Col span={12}><Text type="secondary">创建时间：</Text>{formatDateTime(String(detail.createdAt ?? ''))}</Col>
            </Row>

            <div style={{ marginBottom: 12, whiteSpace: 'pre-wrap', background: 'var(--servhub-surface-variant, #fafafa)', borderRadius: 8, padding: '10px 12px' }}>
              {String(readData(detail).description ?? '').trim() || '（无描述）'}
            </div>

            {/* 处理动作 */}
            <Space size={8} wrap style={{ marginBottom: 16 }}>
              {!detail.assignedToId && (
                <Button type="primary" size="small" loading={acting} onClick={doClaim}>
                  认领处理
                </Button>
              )}
              <Select
                size="small"
                placeholder="推进状态…"
                style={{ minWidth: 140 }}
                value={nextStatus}
                onChange={setNextStatus}
                options={statusOptions}
              />
              <Button size="small" disabled={!nextStatus || acting} onClick={doAdvance}>
                更新状态
              </Button>
            </Space>

            {/* 回复评论 */}
            <Title level={5} style={{ marginTop: 0 }}>处理沟通（{comments.length}）</Title>
            <Space.Compact style={{ width: '100%', marginBottom: 16 }}>
              <Input
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                placeholder="填写处理说明或回复客户…"
                onPressEnter={doReply}
              />
              <Button type="primary" loading={posting} disabled={!reply.trim()} onClick={doReply}>
                回复
              </Button>
            </Space.Compact>
            {comments.length === 0 ? (
              <Text type="secondary">还没有沟通记录</Text>
            ) : (
              comments.map((comment) => (
                <div
                  key={String(comment.id)}
                  style={{ borderBottom: '1px solid var(--servhub-border, #f0f0f0)', padding: '10px 0' }}
                >
                  <Space size={8}>
                    <Text strong>{comment.createdBy ? fullName(comment.createdBy) : '同事'}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>{fromNow(String(comment.createdAt ?? ''))}</Text>
                  </Space>
                  <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{comment.body}</div>
                </div>
              ))
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
