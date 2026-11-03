import { useMemo, useState } from 'react';
import { Button, Checkbox, Empty, Space, Tooltip } from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  ClearOutlined,
  CheckSquareOutlined,
  HolderOutlined,
  SortAscendingOutlined,
  SortDescendingOutlined,
} from '@ant-design/icons';
import type { ColumnSetting, ColumnSortOrder } from '../columnSettings';
import './column-settings.css';

export interface ColumnSettingsEditorProps {
  /** 完整列配置（顺序即展示顺序） */
  columns: ColumnSetting[];
  /** 列 key → 展示名 */
  labelOf: (key: string) => string;
  onChange: (columns: ColumnSetting[]) => void;
  /** 默认排序列 */
  sortKey?: string;
  sortOrder?: ColumnSortOrder | null;
  onSortChange?: (sortKey: string | undefined, sortOrder: ColumnSortOrder | null) => void;
  /** 列表最大高度，超出滚动 */
  maxHeight?: number;
}

/**
 * 明细表列配置器：勾选显隐、上下移动调整顺序、指定默认排序列。
 * 画布视图的表格组件与分析视图的明细表共用，保证两边配置方式一致。
 */
export default function ColumnSettingsEditor({
  columns,
  labelOf,
  onChange,
  sortKey,
  sortOrder,
  onSortChange,
  maxHeight = 320,
}: ColumnSettingsEditorProps) {
  const visibleCount = useMemo(
    () => columns.filter((item) => item.visible).length,
    [columns],
  );

  // 拖动调整列顺序：从 handle 或列名处按下都能拖，按钮和勾选框保持原有点击行为
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (index < 0 || target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const reorder = (from: number, to: number) => {
    if (from === to) return;
    const next = [...columns];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const toggle = (key: string, visible: boolean) => {
    onChange(columns.map((item) => (item.key === key ? { ...item, visible } : item)));
  };

  const cycleSort = (key: string) => {
    if (!onSortChange) return;
    if (sortKey !== key) {
      onSortChange(key, 'descend');
      return;
    }
    if (sortOrder === 'descend') {
      onSortChange(key, 'ascend');
      return;
    }
    onSortChange(undefined, null);
  };

  if (columns.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="当前没有可配置的列"
        style={{ margin: '12px 0' }}
      />
    );
  }

  return (
    <div className="bi-column-settings">
      <div className="bi-column-settings-head">
        <span>
          已展示 <strong>{visibleCount}</strong> / {columns.length} 列
        </span>
        <Space size={4}>
          <Tooltip title="全部展示">
            <Button
              size="small"
              type="text"
              icon={<CheckSquareOutlined />}
              onClick={() => onChange(columns.map((item) => ({ ...item, visible: true })))}
            />
          </Tooltip>
          <Tooltip title="全部隐藏">
            <Button
              size="small"
              type="text"
              icon={<ClearOutlined />}
              onClick={() => onChange(columns.map((item) => ({ ...item, visible: false })))}
            />
          </Tooltip>
        </Space>
      </div>

      <div className="bi-column-settings-list" style={{ maxHeight }}>
        {columns.map((item, index) => {
          const active = sortKey === item.key;
          const dragging = dragIndex === index;
          const dropTarget = dragIndex !== null && overIndex === index && dragIndex !== index;
          return (
            <div
              className={`bi-column-settings-row${item.visible ? '' : ' is-hidden'}${active ? ' is-sorted' : ''}${dragging ? ' is-dragging' : ''}${dropTarget ? ' is-drop-target' : ''}`}
              key={item.key}
              draggable
              onDragStart={(event) => {
                // 勾选框和按钮上的拖动会误触发排序，直接忽略
                const target = event.target as HTMLElement;
                if (target.closest('button') || target.closest('.ant-checkbox-wrapper')) {
                  event.preventDefault();
                  return;
                }
                setDragIndex(index);
                setOverIndex(index);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', item.key);
              }}
              onDragOver={(event) => {
                if (dragIndex === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                if (overIndex !== index) setOverIndex(index);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragIndex !== null) reorder(dragIndex, index);
                setDragIndex(null);
                setOverIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setOverIndex(null);
              }}
            >
              <span className="bi-column-drag-handle" title="按住拖动调整列顺序">
                <HolderOutlined />
              </span>
              <Checkbox
                checked={item.visible}
                onChange={(event) => toggle(item.key, event.target.checked)}
              >
                <span className="bi-column-settings-name" title={labelOf(item.key)}>
                  {labelOf(item.key)}
                </span>
              </Checkbox>
              <Space size={0}>
                {onSortChange && (
                  <Tooltip
                    title={
                      active
                        ? sortOrder === 'descend'
                          ? '当前：降序，点击改为升序'
                          : '当前：升序，点击取消排序'
                        : '设为默认排序列（降序）'
                    }
                  >
                    <Button
                      size="small"
                      type="text"
                      className={`bi-column-sort-btn${active ? ' is-active' : ''}`}
                      icon={
                        active && sortOrder === 'ascend'
                          ? <SortAscendingOutlined />
                          : <SortDescendingOutlined />
                      }
                      onClick={() => cycleSort(item.key)}
                    />
                  </Tooltip>
                )}
                <Tooltip title="上移">
                  <Button
                    size="small"
                    type="text"
                    disabled={index === 0}
                    icon={<ArrowUpOutlined />}
                    onClick={() => move(index, -1)}
                  />
                </Tooltip>
                <Tooltip title="下移">
                  <Button
                    size="small"
                    type="text"
                    disabled={index === columns.length - 1}
                    icon={<ArrowDownOutlined />}
                    onClick={() => move(index, 1)}
                  />
                </Tooltip>
              </Space>
            </div>
          );
        })}
      </div>

      <div className="bi-column-settings-tip">
        勾选控制显隐，按住左侧把手可拖动排序（也可用箭头微调）；点排序图标可设为默认排序列，也可直接点击表头排序。
      </div>
    </div>
  );
}
