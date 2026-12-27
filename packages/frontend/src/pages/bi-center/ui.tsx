import type { ReactNode } from 'react';

/** 空状态提示块 */
export function EmptyHint({ text, children }: { text: ReactNode; children?: ReactNode }) {
  return (
    <div className="bic-empty">
      <div className="bic-empty-text">{text}</div>
      {children}
    </div>
  );
}

/** 各类资源在 BI 中心内的路由 */
export function resourcePath(resourceType: string, resourceId: string): string {
  switch (resourceType) {
    case 'connector':
      return '/bi-center/connectors';
    case 'table':
      return `/bi-center/tables/${resourceId}`;
    case 'chart':
      return `/bi-center/charts/${resourceId}`;
    case 'board':
      return `/bi-center/boards/${resourceId}`;
    default:
      return '/bi-center';
  }
}

export const RESOURCE_LABELS: Record<string, string> = {
  connector: '数据源',
  table: '数据集',
  chart: '图表',
  board: '看板',
};
