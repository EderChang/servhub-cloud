import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Card, Table } from 'antd';
import type { TableProps } from 'antd';
import './data-table.css';

interface DataTableProps<RecordType extends Record<string, unknown> = Record<string, unknown>> {
  title?: ReactNode;
  /** 卡片右上角操作区（注意：编辑态下该区域会被组件悬浮操作栏占据） */
  extra?: ReactNode;
  /**
   * 表格上方的独立工具条（如「列设置」）。
   * 放在卡片 body 顶部而不是 header 右上角：header 右上角在编辑态会被
   * DashboardGrid 的悬浮操作栏（拖动/配置/删除）覆盖，按钮既看不见也点不到。
   */
  toolbar?: ReactNode;
  columns: TableProps<RecordType>['columns'];
  dataSource: RecordType[];
  rowKey?: string | ((record: RecordType) => string);
  pagination?: TableProps<RecordType>['pagination'];
  loading?: boolean;
  height?: number;
  size?: 'small' | 'middle' | 'large';
  /** 手动设置的行高（px），不传按 antd 默认 */
  rowHeight?: number;
  /** 表头点击排序回调；传了才会把点击结果回写到组件配置 */
  onSorterChange?: (columnKey: string | null, order: 'ascend' | 'descend' | null) => void;
}

export default function DataTable<
  RecordType extends Record<string, unknown> = Record<string, unknown>,
>({
  title,
  extra,
  toolbar,
  columns,
  dataSource,
  rowKey = 'id',
  pagination = { pageSize: 10 },
  loading = false,
  height,
  size = 'small',
  rowHeight,
  onSorterChange,
}: DataTableProps<RecordType>) {
  /**
   * 滚动态高度按「容器实际可用高度」计算，而不是按组件行数估算。
   * 估算值常常大于卡片可视高度，导致外层 .bi-data-table-body 也开始滚动，
   * 表头被一起滚走（拉到底就看不到表头）。这里量一次：容器高 - 表头 - 分页。
   */
  const bodyRef = useRef<HTMLDivElement>(null);
  const [measuredScrollY, setMeasuredScrollY] = useState<number | undefined>();

  useEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    const measure = () => {
      const header = element.querySelector<HTMLElement>('.ant-table-thead');
      const paginationEl = element.querySelector<HTMLElement>('.ant-table-pagination');
      const headerHeight = header?.offsetHeight ?? 0;
      const paginationHeight = paginationEl ? paginationEl.offsetHeight + 16 : 0;
      const available = element.clientHeight - headerHeight - paginationHeight;
      if (available <= 80) return;
      setMeasuredScrollY((previous) =>
        previous !== undefined && Math.abs(previous - available) < 2
          ? previous
          : Math.floor(available),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [columns, dataSource.length, height, pagination]);

  // 量不到（首帧 / 隐藏状态）时回落到调用方给的估算高度
  const scrollY = measuredScrollY ?? height;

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
          display: 'flex',
          flexDirection: 'column',
        },
      }}
    >
      {toolbar ? <div className="bi-data-table-toolbar">{toolbar}</div> : null}
      <div
        ref={bodyRef}
        className="bi-data-table-body"
        style={rowHeight ? ({ '--bi-table-row-height': `${rowHeight}px` } as CSSProperties) : undefined}
      >
        <Table<RecordType>
          columns={columns}
          dataSource={dataSource}
          rowKey={rowKey}
          pagination={pagination}
          size={size}
          scroll={{ x: 'max-content', ...(scrollY ? { y: scrollY } : {}) }}
          sticky={scrollY ? { offsetHeader: 0, offsetScroll: 0 } : false}
          onChange={(_pagination, _filters, sorter) => {
            if (!onSorterChange) return;
            const single = Array.isArray(sorter) ? sorter[0] : sorter;
            if (!single) return;
            onSorterChange(
              single.columnKey != null ? String(single.columnKey) : null,
              (single.order as 'ascend' | 'descend' | undefined) ?? null,
            );
          }}
        />
      </div>
    </Card>
  );
}
