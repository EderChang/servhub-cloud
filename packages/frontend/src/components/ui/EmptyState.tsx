import type { ReactNode } from 'react';
import { Empty } from 'antd';

export interface EmptyStateProps {
  title?: ReactNode;
  description?: ReactNode;
  /** 自定义图标；不传使用 antd 默认 Empty 图标 */
  icon?: ReactNode;
  /** 主操作按钮等 */
  action?: ReactNode;
  className?: string;
}

/**
 * 统一的空状态：用于列表为空、暂无数据、未配置等场景。
 */
export default function EmptyState({ title, description, icon, action, className }: EmptyStateProps) {
  return (
    <div className={`servhub-empty ${className ?? ''}`}>
      {icon ? <div className="servhub-empty-icon">{icon}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={null} />}
      {title ? <div className="servhub-empty-title">{title}</div> : null}
      {description ? <div className="servhub-empty-desc">{description}</div> : null}
      {action ? <div className="servhub-empty-action">{action}</div> : null}
    </div>
  );
}
