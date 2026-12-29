import { useEffect, useMemo, useState } from 'react';
import { Button, Descriptions, Drawer, Empty, Space, Spin, Tag, message as antdMessage } from 'antd';
import { ExportOutlined, IdcardOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import ActivityTimeline from '../../components/ActivityTimeline';
import { entitiesApi, recordsApi } from '../../api';
import { chatFileUrl, livechatApi, type ChatMessage, type ChatSessionDetail } from '../../api/livechat';
import type { Activity, DynamicRecord, EntityDef, FieldDef } from '@shared/types';

/** 工单详情里按固定顺序展示的字段 */
const TICKET_FIELD_ORDER = [
  'ticketNumber',
  'subject',
  'status',
  'priority',
  'type',
  'source',
  'customerId',
  'dueDate',
  'description',
  'tags',
];

function fieldText(field: FieldDef | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    if (field && (field.type === 'enum' || field.type === 'multiEnum')) {
      const options = field.options?.enumOptions ?? [];
      return value.map((item) => options.find((option) => option.value === item)?.label ?? String(item)).join('、');
    }
    return value.map((item) => String(item)).join('、');
  }
  if (field && (field.type === 'enum' || field.type === 'multiEnum')) {
    const options = field.options?.enumOptions ?? [];
    return options.find((option) => option.value === value)?.label ?? String(value);
  }
  if (field && (field.type === 'date' || field.type === 'datetime')) {
    const parsed = dayjs(String(value));
    if (parsed.isValid()) {
      return parsed.format(field.type === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:mm');
    }
  }
  return String(value);
}

interface TicketPeekDrawerProps {
  open: boolean;
  ticketId: string | null;
  /** 从接待台带过来的客户名，接口没返回客户字段时兜底显示 */
  customerName?: string;
  customerId?: string | null;
  onClose: () => void;
  onOpenFull: (ticketId: string) => void;
  onOpenCustomer?: (customerId: string) => void;
}

/** 接待台右侧「工单」卡片点开后弹出的工单详情卡片 */
export function TicketPeekDrawer({
  open,
  ticketId,
  customerName,
  customerId,
  onClose,
  onOpenFull,
  onOpenCustomer,
}: TicketPeekDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [record, setRecord] = useState<DynamicRecord | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useMemo(
    () => async (id: string) => {
      setLoading(true);
      setFailed(false);
      try {
        const [detail, entityDef, acts] = await Promise.all([
          recordsApi.get('Ticket', id),
          entitiesApi.getByName('Ticket'),
          recordsApi.activities('Ticket', id).catch(() => [] as Activity[]),
        ]);
        setRecord(detail);
        setEntity(entityDef);
        setActivities(acts);
      } catch (error) {
        setFailed(true);
        antdMessage.error((error as Error)?.message || '工单加载失败');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || !ticketId) return;
    setRecord(null);
    setActivities([]);
    void load(ticketId);
  }, [open, ticketId, load]);

  const fieldMap = useMemo(() => {
    const map = new Map<string, FieldDef>();
    (entity?.fields ?? []).forEach((field) => map.set(field.name, field));
    return map;
  }, [entity]);

  const data = (record?.data ?? {}) as Record<string, unknown>;
  const statusField = fieldMap.get('status');
  const statusValue = data.status;
  const statusLabel = fieldText(statusField, statusValue);
  const statusColor =
    statusValue === 'resolved' || statusValue === 'closed'
      ? 'green'
      : statusValue === 'inProgress'
        ? 'blue'
        : statusValue === 'pending'
          ? 'orange'
          : 'default';

  return (
    <Drawer
      title={
        <Space size={8}>
          <span>工单详情</span>
          {record ? (
            <>
              <span className="lc-mono lc-peek-number">{fieldText(fieldMap.get('ticketNumber'), data.ticketNumber)}</span>
              <Tag color={statusColor} bordered={false}>
                {statusLabel}
              </Tag>
            </>
          ) : null}
        </Space>
      }
      open={open}
      onClose={onClose}
      width={560}
      destroyOnClose
      extra={
        <Space size={6}>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => ticketId && void load(ticketId)}>
            刷新
          </Button>
          <Button size="small" type="primary" ghost icon={<ExportOutlined />} onClick={() => ticketId && onOpenFull(ticketId)}>
            打开工单页
          </Button>
        </Space>
      }
    >
      {loading ? (
        <div className="lc-peek-loading">
          <Spin />
        </div>
      ) : failed || !record ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有加载到工单内容" />
      ) : (
        <>
          <Descriptions column={1} size="small" colon={false} className="lc-peek-desc">
            {TICKET_FIELD_ORDER.map((name) => {
              const field = fieldMap.get(name);
              if (name === 'customerId') {
                const target = (data.customerId as string | undefined) || customerId || '';
                return (
                  <Descriptions.Item key={name} label="客户">
                    {target ? (
                      <Button
                        type="link"
                        size="small"
                        style={{ padding: 0, height: 'auto' }}
                        icon={<IdcardOutlined />}
                        onClick={() => onOpenCustomer?.(target)}
                      >
                        {customerName || String(data.customerName || target)}
                      </Button>
                    ) : (
                      '未关联客户'
                    )}
                  </Descriptions.Item>
                );
              }
              const value = data[name];
              if (value === undefined && !field) return null;
              return (
                <Descriptions.Item key={name} label={field?.label ?? name}>
                  {name === 'description' ? (
                    <div className="lc-peek-text">{fieldText(field, value)}</div>
                  ) : (
                    fieldText(field, value)
                  )}
                </Descriptions.Item>
              );
            })}
            <Descriptions.Item label="创建时间">
              {record.createdAt ? dayjs(record.createdAt).format('YYYY-MM-DD HH:mm') : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="更新时间">
              {record.updatedAt ? dayjs(record.updatedAt).format('YYYY-MM-DD HH:mm') : '—'}
            </Descriptions.Item>
          </Descriptions>

          <div className="lc-peek-section-title">活动记录</div>
          <ActivityTimeline activities={activities} entity={entity} emptyText="暂无活动" />
        </>
      )}
    </Drawer>
  );
}

function messageSenderLabel(message: ChatMessage): string {
  if (message.senderType === 'visitor') return '访客';
  if (message.senderType === 'system') return '系统';
  return message.senderName || '客服';
}

interface HistoryChatDrawerProps {
  open: boolean;
  sessionId: string | null;
  onClose: () => void;
}

/** 接待台右侧「历史咨询」卡片点开后弹出的历史聊天记录 */
export function HistoryChatDrawer({ open, sessionId, onClose }: HistoryChatDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<ChatSessionDetail | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !sessionId) return;
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setError('');
    void livechatApi
      .sessionDetail(sessionId)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err?.message || '历史会话加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sessionId]);

  return (
    <Drawer title="历史咨询记录" open={open} onClose={onClose} width={520} destroyOnClose>
      {loading ? (
        <div className="lc-peek-loading">
          <Spin />
        </div>
      ) : error ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={error} />
      ) : !detail ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有加载到会话内容" />
      ) : (
        <>
          <Descriptions column={1} size="small" colon={false} className="lc-peek-desc">
            <Descriptions.Item label="咨询主题">{detail.subject || '未选主题'}</Descriptions.Item>
            <Descriptions.Item label="接待客服">{detail.agent?.displayName || '未接待'}</Descriptions.Item>
            <Descriptions.Item label="发起时间">
              {detail.queuedAt ? dayjs(detail.queuedAt).format('YYYY-MM-DD HH:mm') : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="结束时间">
              {detail.closedAt ? dayjs(detail.closedAt).format('YYYY-MM-DD HH:mm') : '进行中'}
            </Descriptions.Item>
            {detail.rating ? <Descriptions.Item label="评价">{detail.rating} 星</Descriptions.Item> : null}
            {detail.summary ? <Descriptions.Item label="会话小结">{detail.summary}</Descriptions.Item> : null}
          </Descriptions>

          <div className="lc-peek-section-title">
            聊天记录（{detail.messages.length} 条）
          </div>
          {detail.messages.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="这次咨询没有留下消息" />
          ) : (
            <div className="lc-peek-chat">
              {detail.messages.map((message) => (
                <div
                  key={message.id}
                  className={`lc-peek-msg lc-peek-msg-${message.senderType === 'visitor' ? 'visitor' : message.senderType === 'system' ? 'system' : 'agent'}`}
                >
                  <div className="lc-peek-msg-meta">
                    <span>{messageSenderLabel(message)}</span>
                    <span>{dayjs(message.createdAt).format('MM-DD HH:mm')}</span>
                  </div>
                  <div className="lc-peek-msg-body">
                    {message.contentType === 'image' && message.fileId ? (
                      <a href={chatFileUrl(message.fileId)} target="_blank" rel="noreferrer">
                        [图片] {message.fileName || ''}
                      </a>
                    ) : message.contentType === 'file' && message.fileId ? (
                      <a href={chatFileUrl(message.fileId)} target="_blank" rel="noreferrer">
                        [文件] {message.fileName || ''}
                      </a>
                    ) : (
                      message.content
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}
