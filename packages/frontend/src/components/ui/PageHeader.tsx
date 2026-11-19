import type { CSSProperties, ReactNode } from 'react';
import { Tooltip } from 'antd';
import { QuestionCircleOutlined } from '@ant-design/icons';

export interface PageHeaderProps {
  /** 页面主标题 */
  title: ReactNode;
  /** 标题下方的补充说明 */
  description?: ReactNode;
  /** 标题旁的小问号提示：悬停显示补充说明，用于解释性文案 */
  hint?: ReactNode;
  /** 右侧操作区（按钮、筛选器等） */
  extra?: ReactNode;
  /** 标题左侧的图标 / 图形标识 */
  icon?: ReactNode;
  /** 额外类名 */
  className?: string;
  style?: CSSProperties;
}

/**
 * 统一的页面头部：标题 + 描述 + 右侧操作区。
 * 所有页面复用，保证视觉一致性。配合 design-tokens 的色板与字号。
 * 提示性说明统一放标题旁的小问号（hint），悬停展示，不再散落在页面各处。
 */
export default function PageHeader({ title, description, hint, extra, icon, className, style }: PageHeaderProps) {
  return (
    <div className={`servhub-page-header ${className ?? ''}`} style={style}>
      <div className="servhub-page-header-row">
        <div className="servhub-page-header-main">
          {icon ? <div className="servhub-page-header-icon">{icon}</div> : null}
          <div className="servhub-page-header-text">
            <div className="servhub-page-title">
              {title}
              {hint ? (
                <Tooltip title={hint}>
                  <QuestionCircleOutlined
                    style={{
                      marginLeft: 8,
                      fontSize: 13,
                      color: 'var(--servhub-muted-foreground)',
                      cursor: 'help',
                    }}
                  />
                </Tooltip>
              ) : null}
            </div>
            {description ? <div className="servhub-page-desc">{description}</div> : null}
          </div>
        </div>
        {extra ? <div className="servhub-page-actions">{extra}</div> : null}
      </div>
    </div>
  );
}
