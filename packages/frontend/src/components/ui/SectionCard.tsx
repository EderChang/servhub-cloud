import type { CSSProperties, ReactNode } from 'react';
import { Card } from 'antd';

export interface SectionCardProps {
  /** 区块标题（带左侧强调条） */
  title?: ReactNode;
  /** 标题前的小图标 */
  icon?: ReactNode;
  /** 标题右侧的额外操作 */
  extra?: ReactNode;
  children: ReactNode;
  /** 鼠标悬停浮起效果 */
  hoverable?: boolean;
  /** 移除卡片内边距（用于图表、列表等需要铺满的场景） */
  noPadding?: boolean;
  className?: string;
  style?: CSSProperties;
  bodyStyle?: CSSProperties;
}

/**
 * 统一的区块卡片：白色卡片 + 柔和阴影 + 带强调条的标题。
 * 是工作台与各业务页面最主要的容器单元。
 */
export default function SectionCard({
  title,
  icon,
  extra,
  children,
  hoverable = false,
  noPadding = false,
  className,
  style,
  bodyStyle,
}: SectionCardProps) {
  const header = title ? (
    <span className="servhub-card-title">
      {icon ? <span className="servhub-card-title-icon">{icon}</span> : null}
      {title}
    </span>
  ) : undefined;

  return (
    <Card
      className={`servhub-card${hoverable ? ' servhub-card-hover' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      styles={{ body: { ...(noPadding ? { padding: 0 } : {}), ...bodyStyle } }}
      title={header}
      extra={extra}
    >
      {children}
    </Card>
  );
}
