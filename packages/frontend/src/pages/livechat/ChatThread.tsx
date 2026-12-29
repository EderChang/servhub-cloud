import { useEffect, useRef } from 'react';
import { DownloadOutlined, FileTextOutlined, UserOutlined } from '@ant-design/icons';
import { Image } from 'antd';
import dayjs from 'dayjs';
import type { ChatMessage } from '../../api/livechat';
import { chatFileUrl } from '../../api/livechat';
import './chat-thread.css';

export type ChatPerspective = 'visitor' | 'agent';

interface ChatThreadProps {
  messages: ChatMessage[];
  perspective: ChatPerspective;
  /** 空会话时的占位文案 */
  emptyText?: string;
  /** 访客名 / 客服名，用于头像与系统提示 */
  otherName?: string;
  /** 自动滚动到底部 */
  autoScroll?: boolean;
}

function formatSize(size?: number | null): string {
  if (!size) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function initialOf(name?: string): string {
  const text = String(name ?? '').trim();
  if (!text) return '客';
  return text.slice(0, 1);
}

/** 会话消息流：访客端与坐席端共用，只切换「我方 / 对方」视角 */
export default function ChatThread({
  messages,
  perspective,
  emptyText = '还没有消息，先打个招呼吧',
  otherName,
  autoScroll = true,
}: ChatThreadProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!autoScroll) return;
    const timer = window.setTimeout(() => {
      bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [messages.length, autoScroll]);

  if (messages.length === 0) {
    return <div className="lc-thread-empty">{emptyText}</div>;
  }

  let lastDay = '';
  return (
    <div className="lc-thread">
      {messages.map((message) => {
        const day = dayjs(message.createdAt).format('MM月DD日');
        const showDay = day !== lastDay;
        lastDay = day;

        if (message.senderType === 'system') {
          return (
            <div key={message.id}>
              {showDay && <div className="lc-thread-day">{day}</div>}
              <div className="lc-msg-system">
                <span>{message.content}</span>
              </div>
            </div>
          );
        }

        const mine =
          perspective === 'visitor'
            ? message.senderType === 'visitor'
            : message.senderType === 'agent';
        // 自己的消息统一显示“我”，对方消息用对方名字（otherName 指当前视角的对方）
        const name = mine
          ? message.senderName || '我'
          : message.senderName ||
            otherName ||
            (message.senderType === 'agent' ? '客服' : '访客');

        return (
          <div key={message.id}>
            {showDay && <div className="lc-thread-day">{day}</div>}
            <div className={`lc-msg${mine ? ' is-mine' : ''}`}>
              <div className={`lc-avatar${message.senderType === 'agent' ? ' is-agent' : ''}`}>
                {message.senderType === 'agent' ? '客' : initialOf(name)}
              </div>
              <div className="lc-msg-body">
                <div className="lc-msg-meta">
                  <span>{name}</span>
                  <span className="lc-msg-time">{dayjs(message.createdAt).format('HH:mm')}</span>
                </div>
                <div className="lc-bubble">
                  {message.contentType === 'image' && message.fileId ? (
                    <div className="lc-bubble-image">
                      <Image
                        src={chatFileUrl(message.fileId)}
                        alt={message.fileName || '图片'}
                        width={180}
                      />
                      {message.content && message.content !== message.fileName ? (
                        <div className="lc-bubble-text">{message.content}</div>
                      ) : null}
                    </div>
                  ) : message.contentType === 'file' && message.fileId ? (
                    <a
                      className="lc-file-card"
                      href={chatFileUrl(message.fileId)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <FileTextOutlined />
                      <span className="lc-file-name">{message.fileName || '附件'}</span>
                      <span className="lc-file-size">{formatSize(message.fileSize)}</span>
                      <DownloadOutlined />
                    </a>
                  ) : (
                    <div className={message.senderType === 'system' ? '' : 'lc-bubble-text'}>
                      {message.content}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
      <div ref={bottomRef} />
    </div>
  );
}

/** 空占位头像（没有消息时右侧资料卡用） */
export function NameAvatar({ name }: { name?: string }) {
  return (
    <span className="lc-name-avatar">
      {name ? initialOf(name) : <UserOutlined />}
    </span>
  );
}
