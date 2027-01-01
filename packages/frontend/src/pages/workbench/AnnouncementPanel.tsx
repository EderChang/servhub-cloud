import { BellPanelIcon } from '../../components/ui/StatIcons';
import { Badge, Button, Drawer, Empty, Tag, Tooltip, message } from 'antd';
import { CheckOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { announcementsApi, type AnnouncementActiveItem } from '../../api';
import { formatDateTime, relativeTime } from './format';
import { prefixHtmlInternalUrls } from '../../utils/basePath';

interface AnnouncementPanelProps {
  items: AnnouncementActiveItem[];
  loading: boolean;
  canCompose: boolean;
  canManage: boolean;
  onOpenCompose: () => void;
  onOpenManage: () => void;
  onAck: (id: string) => Promise<void>;
  onRefresh: () => void;
}

export const LEVEL_META: Record<string, { label: string; color: string }> = {
  normal: { label: '通知', color: 'default' },
  important: { label: '重要', color: 'orange' },
  urgent: { label: '紧急', color: 'red' },
};

interface DetailState {
  id: string;
  title: string;
  content: string;
  level: string;
  publishAt: string;
  requireAck: boolean;
  acknowledgedAt: string | null;
}

export default function AnnouncementPanel({
  items,
  loading,
  canCompose,
  canManage,
  onOpenCompose,
  onOpenManage,
  onAck,
  onRefresh,
}: AnnouncementPanelProps) {
  const navigate = useNavigate();
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [acking, setAcking] = useState(false);

  const unread = items.filter((item) => !item.isRead).length;
  const pendingAck = items.filter((item) => item.requireAck && !item.acknowledgedAt).length;

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    try {
      const data = await announcementsApi.detail(id);
      setDetail({
        id: data.id,
        title: data.title,
        content: data.content,
        level: data.level,
        publishAt: data.publishAt,
        requireAck: data.requireAck,
        acknowledgedAt: data.acknowledgedAt,
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '打开通知失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const confirmRead = async () => {
    if (!detail) return;
    setAcking(true);
    try {
      await onAck(detail.id);
      setDetail({ ...detail, acknowledgedAt: new Date().toISOString() });
      message.success('已确认阅读');
      onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '确认失败');
    } finally {
      setAcking(false);
    }
  };

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><BellPanelIcon /></span>
        <span className="wb-card__title">通知动态</span>
        {unread > 0 && (
          <Badge count={unread} size="small" style={{ backgroundColor: 'var(--servhub-error, #d93f3f)' }} />
        )}
        <div className="wb-card__extra">
          {canCompose && (
            <Button size="small" type="text" icon={<PlusOutlined />} onClick={onOpenCompose}>
              发布
            </Button>
          )}
          {canManage && (
            <Tooltip title="通知管理与阅读状态">
              <Button size="small" type="text" icon={<SettingOutlined />} onClick={onOpenManage} />
            </Tooltip>
          )}
        </div>
      </div>

      <div className="wb-card__body wb-card__body--flush">
        {items.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={loading ? '加载中…' : '还没有通知'}
            style={{ padding: '22px 0' }}
          />
        ) : (
          items.slice(0, 6).map((item) => {
            const level = LEVEL_META[item.level] ?? LEVEL_META.normal;
            const needAck = item.requireAck && !item.acknowledgedAt;
            return (
              <div key={item.id} className="wb-ann__item" onClick={() => void openDetail(item.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                <span
                  className={`wb-ann__dot ${!item.isRead ? 'wb-ann__dot--unread' : ''} ${
                    item.level === 'urgent' ? 'wb-ann__dot--urgent' : ''
                  }`}
                />
                <div className="wb-ann__main">
                  <div className="wb-ann__title-row">
                    {item.pinned && <Tag color="blue" bordered={false}>置顶</Tag>}
                    <span
                      className="wb-ann__title"
                      style={{ fontWeight: item.isRead ? 400 : 600 }}
                    >
                      {item.title}
                    </span>
                    {item.level !== 'normal' && (
                      <Tag bordered={false} color={level.color}>{level.label}</Tag>
                    )}
                    {needAck && (
                      <Tag bordered={false} color="red" icon={<CheckOutlined />}>
                        需确认
                      </Tag>
                    )}
                  </div>
                  <div className="wb-ann__summary">{item.summary}</div>
                  <div className="wb-ann__meta">
                    {formatDateTime(item.publishAt)}
                    <span style={{ marginLeft: 8 }}>{relativeTime(item.publishAt)}</span>
                    {item.requireAck && item.acknowledgedAt && (
                      <span style={{ marginLeft: 8, color: 'var(--servhub-success, #5e9a22)' }}>已确认</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="wb-card__foot">
        <span>
          {items.length} 条动态
          {pendingAck > 0 ? ` · ${pendingAck} 条待确认` : ''}
        </span>
        <Button type="link" size="small" onClick={() => navigate('/notifications')}>
          查看全部
        </Button>
      </div>

      <Drawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width={560}
        title={detail?.title}
        destroyOnClose
        loading={detailLoading}
        extra={detail ? (
          <Tag bordered={false} color={LEVEL_META[detail.level]?.color ?? 'default'}>
            {LEVEL_META[detail.level]?.label ?? '通知'}
          </Tag>
        ) : null}
        footer={
          detail?.requireAck ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                {detail.acknowledgedAt
                  ? `已于 ${formatDateTime(detail.acknowledgedAt)} 确认`
                  : '这是一条强通知，需要你确认阅读'}
              </span>
              {detail.acknowledgedAt ? (
                <Button disabled icon={<CheckOutlined />}>已确认</Button>
              ) : (
                <Button type="primary" loading={acking} icon={<CheckOutlined />} onClick={() => void confirmRead()}>
                  我已知晓
                </Button>
              )}
            </div>
          ) : null
        }
      >
        {detail && (
          <>
            <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)', marginBottom: 14 }}>
              发布时间 {formatDateTime(detail.publishAt)}
            </div>
            <div className="wb-ann__body" dangerouslySetInnerHTML={{ __html: prefixHtmlInternalUrls(detail.content) }} />
          </>
        )}
      </Drawer>
    </section>
  );
}
