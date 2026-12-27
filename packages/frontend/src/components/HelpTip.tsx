import type { ReactNode } from 'react';
import { Tooltip } from 'antd';
import { QuestionCircleOutlined } from '@ant-design/icons';

interface HelpTipProps {
  title: ReactNode;
  placement?: 'top' | 'bottom' | 'left' | 'right';
}

/** 说明提示统一收口为问号图标：悬停/聚焦显示，不占用页面正文空间 */
export default function HelpTip({ title, placement = 'top' }: HelpTipProps) {
  if (!title) return null;
  return (
    <Tooltip title={title} placement={placement} styles={{ root: { maxWidth: 360 } }}>
      <button type="button" className="servhub-help-tip" aria-label="说明">
        <QuestionCircleOutlined />
      </button>
    </Tooltip>
  );
}
