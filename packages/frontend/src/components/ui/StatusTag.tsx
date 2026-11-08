import type { ReactNode } from 'react';

export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'processing' | 'neutral';

export interface StatusTagProps {
  /** 语义色调，决定圆点颜色 */
  tone?: StatusTone;
  children: ReactNode;
  /** 是否显示前导圆点，默认显示 */
  dot?: boolean;
  className?: string;
}

const TONE_LABEL: Record<StatusTone, string> = {
  success: '成功',
  warning: '警告',
  error: '错误',
  info: '信息',
  processing: '进行中',
  neutral: '默认',
};

/**
 * 状态标签：语义色圆点 + 文字，统一各页面的状态展示（待处理/已完成/异常等）。
 */
export default function StatusTag({ tone = 'neutral', children, dot = true, className }: StatusTagProps) {
  return (
    <span
      className={`servhub-status servhub-status-${tone}${className ? ` ${className}` : ''}`}
      data-tone={tone}
      title={typeof children === 'string' ? children : TONE_LABEL[tone]}
    >
      {dot ? <span className="servhub-status-dot" /> : null}
      <span className="servhub-status-text">{children}</span>
    </span>
  );
}
