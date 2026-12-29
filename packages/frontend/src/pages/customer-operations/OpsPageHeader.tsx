import type { ReactNode } from 'react';
import { Card } from 'antd';

interface OpsPageHeaderProps {
  title: string;
  description?: string;
  /** 右侧操作区（日期选择、刷新、新增等） */
  children?: ReactNode;
}

/**
 * 运营管理各子页面统一页头：左侧标题 + 说明，右侧操作区。
 * 保证工作台、项目与合同、质检考核、绩效结算、数据风控五个页面入口视觉一致。
 */
export default function OpsPageHeader({ title, description, children }: OpsPageHeaderProps) {
  return (
    <Card size="small" className="ops-brandbar">
      <div className="ops-brandbar-row">
        <div className="ops-brandbar-copy">
          <div className="ops-brandbar-title">{title}</div>
          {description ? <div className="ops-brandbar-desc">{description}</div> : null}
        </div>
        {children ? <div className="ops-toolbar">{children}</div> : null}
      </div>
    </Card>
  );
}
