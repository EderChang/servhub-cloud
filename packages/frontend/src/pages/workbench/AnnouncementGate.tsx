import { useMemo, useState } from 'react';
import { Button, Modal, Tag, message } from 'antd';
import { CheckOutlined, ExclamationCircleFilled } from '@ant-design/icons';
import type { AnnouncementPendingItem } from '../../api';
import { formatDateTime, relativeTime } from './format';
import { LEVEL_META } from './AnnouncementPanel';
import { prefixHtmlInternalUrls } from '../../utils/basePath';
import './workbench.css';

interface AnnouncementGateProps {
  items: AnnouncementPendingItem[];
  onAck: (id: string) => Promise<void>;
  onRefresh: () => void;
}

/**
 * 强通知闸门：只要还有未确认的强通知，就用不可关闭的弹窗拦住，
 * 必须逐条点「我已知晓」。放在工作台与通知中心之外的全局位置也可复用。
 */
export default function AnnouncementGate({ items, onAck, onRefresh }: AnnouncementGateProps) {
  const [acking, setAcking] = useState(false);
  const current = items[0];
  const level = useMemo(() => LEVEL_META[current?.level ?? 'normal'] ?? LEVEL_META.normal, [current?.level]);

  if (!current) return null;

  const confirm = async () => {
    setAcking(true);
    try {
      await onAck(current.id);
      message.success('已确认阅读');
      onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '确认失败');
    } finally {
      setAcking(false);
    }
  };

  return (
    <Modal
      open
      closable={false}
      maskClosable={false}
      keyboard={false}
      width={640}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ExclamationCircleFilled
            style={{ color: current.level === 'urgent' ? 'var(--servhub-error, #d93f3f)' : 'var(--servhub-warning, #ffd000)' }}
          />
          <span
            className={`wb-gate__level ${
              current.level === 'urgent'
                ? 'wb-gate__level--urgent'
                : current.level === 'important'
                  ? 'wb-gate__level--important'
                  : ''
            }`}
          >
            {level.label}
          </span>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{current.title}</span>
        </div>
      }
      footer={
        <div className="wb-gate__foot">
          <span className="wb-gate__hint">
            这是一条需要阅读确认的通知，确认后才能继续使用系统。
            {items.length > 1 ? `（还有 ${items.length} 条待确认）` : ''}
          </span>
          <Button type="primary" icon={<CheckOutlined />} loading={acking} onClick={() => void confirm()}>
            我已知晓
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <Tag bordered={false} color={level.color}>{level.label}</Tag>
        <span style={{ fontSize: 12, color: 'var(--servhub-muted-foreground, #7f8d9f)' }}>
          {formatDateTime(current.publishAt)} · {relativeTime(current.publishAt)}
        </span>
      </div>
      <div
        className="wb-gate__body"
        dangerouslySetInnerHTML={{ __html: prefixHtmlInternalUrls(current.content || '<p>（无正文，请查看通知中心）</p>') }}
      />
    </Modal>
  );
}
