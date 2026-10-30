import type { ReactNode } from 'react';
import { Card, Table } from 'antd';
import type { TableProps } from 'antd';
import './data-table.css';

interface DataTableProps<RecordType extends Record<string, unknown> = Record<string, unknown>> {
  title?: ReactNode;
  /** 卡片右上角操作区（如「列设置」） */
  extra?: ReactNode;
  columns: TableProps<RecordType>['columns'];
  dataSource: RecordType[];
  rowKey?: string | ((record: RecordType) => string);
  pagination?: TableProps<RecordType>['pagination'];
  loading?: boolean;
  height?: number;
  size?: 'small' | 'middle' | 'large';
}

export default function DataTable<
  RecordType extends Record<string, unknown> = Record<string, unknown>,
>({
  title,
  extra,
  columns,
  dataSource,
  rowKey = 'id',
  pagination = { pageSize: 10 },
  loading = false,
  height,
  size = 'small',
}: DataTableProps<RecordType>) {
  return (
    <Card
      className="bi-visual-card bi-data-table-card"
      title={title}
      extra={extra}
      size="small"
      loading={loading}
      style={{ height: '100%', overflow: 'hidden' }}
      styles={{
        body: {
          height: title ? 'calc(100% - 40px)' : '100%',
          padding: 12,
          overflow: 'hidden',
          boxSizing: 'border-box',
        },
      }}
    >
      <Table<RecordType>
        columns={columns}
        dataSource={dataSource}
        rowKey={rowKey}
        pagination={pagination}
        size={size}
        scroll={{ x: 'max-content', ...(height ? { y: height } : {}) }}
        sticky={height ? { offsetHeader: 0, offsetScroll: 0 } : false}
      />
    </Card>
  );
}
