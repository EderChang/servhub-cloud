import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  Button,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  HolderOutlined,
  LayoutOutlined,
  LockOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { FieldDef, LayoutCell, LayoutDef, LayoutPanel, SidebarConfig } from '@shared/types';
import ServhubSelect from './ServhubSelect';
import {
  getDefaultSidebarGroups,
  getSidebarFieldLabel,
  isSidebarSystemField,
  resolveSidebarConfig,
  serializeSidebarConfig,
  SIDEBAR_ACTIVITY_FIELD,
  SIDEBAR_SYSTEM_FIELDS,
  SIDEBAR_WIDTH_OPTIONS,
} from '../utils/layoutSidebar';
import {
  isTicketDetailBlock,
  TICKET_DETAIL_BLOCK_LABELS,
  TICKET_DETAIL_BLOCKS,
} from '../utils/ticketLayoutBlocks';

const { Text } = Typography;

interface DesignerPanel {
  label: string;
  columns: number;
  cells: LayoutCell[];
}

type Selection =
  | { kind: 'cell'; panelIndex: number; cellIndex: number }
  | { kind: 'panel'; panelIndex: number }
  | { kind: 'group'; groupIndex: number }
  | { kind: 'sidebar' }
  | null;

interface PaletteItem {
  key: string;
  label: string;
  kind: 'system' | 'block' | 'field';
}

export interface DetailLayoutDesignerProps {
  open: boolean;
  layout: LayoutDef | null;
  entityName?: string;
  fields: FieldDef[];
  saving?: boolean;
  onCancel: () => void;
  onSave: (payload: { panels: LayoutPanel[]; sidebar: SidebarConfig }) => void | Promise<void>;
}

const MAIN_SYSTEM_FIELDS = [
  { value: 'name', label: '名称' },
  { value: 'assignedTeam', label: '负责团队' },
  { value: 'assignedTo', label: '指派人员' },
  { value: 'createdBy', label: '创建人' },
  { value: 'createdAt', label: '创建时间' },
  { value: 'updatedAt', label: '更新时间' },
];

const MAIN_SYSTEM_KEYS = new Set(MAIN_SYSTEM_FIELDS.map((item) => item.value));

const FIELD_TYPE_TAGS: Record<string, string> = {
  text: '长文本',
  string: '文本',
  enum: '单选',
  multiEnum: '多选',
  bool: '是/否',
  number: '数字',
  date: '日期',
  datetime: '日期时间',
};

function clampColumns(columns: number): number {
  return [1, 2, 3].includes(columns) ? columns : 2;
}

function normalizeColumns(value: unknown): number {
  return clampColumns(Number(value));
}

function getInitialPanels(layout: LayoutDef | null, entityName?: string): DesignerPanel[] {
  if (!layout || !Array.isArray(layout.panels)) return [];
  return (layout.panels as LayoutPanel[]).map((panel) => ({
    label: panel.label ?? '',
    columns: clampColumns(panel.columns ?? 2),
    cells: (panel.rows ?? [])
      .flatMap((row) => (Array.isArray(row?.cells) ? row.cells : []))
      .filter((cell) => !(entityName === 'Ticket' && cell.field === 'resolution'))
      .map((cell) => ({ ...cell })),
  }));
}

const labelStyle: CSSProperties = {
  fontSize: 13,
  fontWeight: 500,
  marginBottom: 6,
};
const hintStyle: CSSProperties = {
  fontSize: 12,
  color: '#8c8c8c',
  lineHeight: 1.5,
  marginTop: 4,
};
const inspectorBlockStyle: CSSProperties = { marginBottom: 16 };

/**
 * 详情/编辑布局设计器：
 * 左侧字段库 + 中间所见即所得画布（主内容面板与右侧栏）+ 右侧属性面板。
 * 右侧栏在详情布局中按分组编辑，分组内容会在详情页原样渲染。
 */
export default function DetailLayoutDesigner({
  open,
  layout,
  entityName,
  fields,
  saving,
  onCancel,
  onSave,
}: DetailLayoutDesignerProps) {
  const isDetailLayout = layout?.type === 'detail';
  const [panels, setPanels] = useState<DesignerPanel[]>([]);
  const [sidebarEnabled, setSidebarEnabled] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(8);
  const [sidebarGroups, setSidebarGroups] = useState(() => getDefaultSidebarGroups());
  const [showSystemFields, setShowSystemFields] = useState(true);
  const [selection, setSelection] = useState<Selection>(null);
  const [activePanelIndex, setActivePanelIndex] = useState(0);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [dragPaletteKey, setDragPaletteKey] = useState<string | null>(null);
  const [dragCell, setDragCell] = useState<{ panelIndex: number; cellIndex: number } | null>(null);

  useEffect(() => {
    if (!open || !layout) return;
    setPanels(getInitialPanels(layout, entityName));
    const resolved = resolveSidebarConfig(layout.sidebar);
    const defaultEnabled =
      layout.sidebar?.enabled ?? (isDetailLayout || entityName === 'Ticket');
    setSidebarEnabled(defaultEnabled);
    setSidebarWidth(resolved.width);
    setSidebarGroups(resolved.groups);
    setShowSystemFields(layout.sidebar?.showSystemFields ?? true);
    setSelection(null);
    setActivePanelIndex(0);
    setPaletteSearch('');
    setDragPaletteKey(null);
    setDragCell(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, layout?.id, layout]);

  const usedFields = useMemo(
    () => new Set(panels.flatMap((panel) => panel.cells.map((cell) => cell.field))),
    [panels],
  );

  const getMainFieldLabel = (fieldName: string): string => {
    if (isTicketDetailBlock(fieldName)) return TICKET_DETAIL_BLOCK_LABELS[fieldName] || fieldName;
    const system = MAIN_SYSTEM_FIELDS.find((item) => item.value === fieldName);
    if (system) {
      return entityName === 'Ticket' && fieldName === 'name' ? '工单标题' : system.label;
    }
    return fields.find((field) => field.name === fieldName)?.label || fieldName;
  };

  const paletteSections = useMemo(() => {
    const systemItems: PaletteItem[] = MAIN_SYSTEM_FIELDS.map((item) => ({
      key: item.value,
      label: entityName === 'Ticket' && item.value === 'name' ? '工单标题' : item.label,
      kind: 'system' as const,
    }));

    const blockItems: PaletteItem[] =
      isDetailLayout && entityName === 'Ticket'
        ? [
            {
              key: TICKET_DETAIL_BLOCKS.attachments,
              label: '附件区块',
              kind: 'block',
            },
            {
              key: TICKET_DETAIL_BLOCKS.activityFeed,
              label: '处理动态区块',
              kind: 'block',
            },
          ]
        : [];

    const businessItems: PaletteItem[] = fields
      .filter((field) => {
        if (MAIN_SYSTEM_KEYS.has(field.name)) return false;
        if (entityName === 'Ticket' && field.name === 'resolution') return false;
        return true;
      })
      .map((field) => ({
        key: field.name,
        label: field.label,
        kind: 'field' as const,
      }));

    const keyword = paletteSearch.trim().toLowerCase();
    const filterItems = (items: PaletteItem[]) =>
      keyword
        ? items.filter(
            (item) =>
              item.label.toLowerCase().includes(keyword) ||
              item.key.toLowerCase().includes(keyword),
          )
        : items;

    return [
      { title: '系统字段', items: filterItems(systemItems) },
      ...(blockItems.length > 0 ? [{ title: '布局区块', items: filterItems(blockItems) }] : []),
      { title: '业务字段', items: filterItems(businessItems) },
    ].filter((section) => section.items.length > 0);
  }, [entityName, fields, isDetailLayout, paletteSearch]);

  const addPanel = () => {
    const newPanel: DesignerPanel = {
      label: `面板 ${panels.length + 1}`,
      columns: 2,
      cells: [],
    };
    setPanels((current) => [...current, newPanel]);
    const index = panels.length;
    setActivePanelIndex(index);
    setSelection({ kind: 'panel', panelIndex: index });
  };

  const addFieldToPanel = (fieldName: string, targetPanelIndex?: number) => {
    if (!fieldName) return;
    if (usedFields.has(fieldName)) {
      message.info('该字段已在布局中，请直接在画布中调整');
      return;
    }
    if (panels.length === 0) {
      const newPanel: DesignerPanel = {
        label: '基本信息',
        columns: 2,
        cells: [{ field: fieldName, colspan: 1 }],
      };
      setPanels([newPanel]);
      setActivePanelIndex(0);
      setSelection({ kind: 'cell', panelIndex: 0, cellIndex: 0 });
      return;
    }
    let panelIndex = targetPanelIndex ?? activePanelIndex;
    if (panelIndex < 0 || panelIndex >= panels.length) panelIndex = 0;
    const next = panels.map((panel, index) =>
      index === panelIndex
        ? { ...panel, cells: [...panel.cells, { field: fieldName, colspan: 1 }] }
        : panel,
    );
    const cellIndex = panels[panelIndex].cells.length;
    setPanels(next);
    setActivePanelIndex(panelIndex);
    setSelection({ kind: 'cell', panelIndex, cellIndex });
  };

  const updatePanel = (
    panelIndex: number,
    patch: Partial<Pick<DesignerPanel, 'label' | 'columns'>>,
  ) => {
    setPanels((current) =>
      current.map((panel, index) => {
        if (index !== panelIndex) return panel;
        const columns = patch.columns ? normalizeColumns(patch.columns) : panel.columns;
        return {
          ...panel,
          ...patch,
          columns,
          cells:
            patch.columns !== undefined
              ? panel.cells.map((cell) => ({
                  ...cell,
                  colspan: Math.min(cell.colspan ?? 1, columns),
                }))
              : panel.cells,
        };
      }),
    );
  };

  const removePanel = (panelIndex: number) => {
    setPanels((current) => current.filter((_, index) => index !== panelIndex));
    setActivePanelIndex(0);
    setSelection(null);
  };

  const movePanel = (panelIndex: number, direction: -1 | 1) => {
    const target = panelIndex + direction;
    if (target < 0 || target >= panels.length) return;
    setPanels((current) => {
      const next = [...current];
      [next[panelIndex], next[target]] = [next[target], next[panelIndex]];
      return next;
    });
    setSelection(null);
  };

  const updateCell = (
    panelIndex: number,
    cellIndex: number,
    patch: Partial<Pick<LayoutCell, 'labelOverride' | 'colspan' | 'isReadOnly' | 'isHidden'>>,
  ) => {
    setPanels((current) =>
      current.map((panel, index) => {
        if (index !== panelIndex) return panel;
        return {
          ...panel,
          cells: panel.cells.map((cell, ci) =>
            ci === cellIndex ? { ...cell, ...patch } : cell,
          ),
        };
      }),
    );
  };

  const removeCell = (panelIndex: number, cellIndex: number) => {
    setPanels((current) =>
      current.map((panel, index) =>
        index === panelIndex
          ? { ...panel, cells: panel.cells.filter((_, ci) => ci !== cellIndex) }
          : panel,
      ),
    );
    setSelection(null);
  };

  const moveCellWithinPanel = (panelIndex: number, cellIndex: number, direction: -1 | 1) => {
    const target = cellIndex + direction;
    const panel = panels[panelIndex];
    if (!panel || target < 0 || target >= panel.cells.length) return;
    setPanels((current) =>
      current.map((item, index) => {
        if (index !== panelIndex) return item;
        const cells = [...item.cells];
        [cells[cellIndex], cells[target]] = [cells[target], cells[cellIndex]];
        return { ...item, cells };
      }),
    );
    setSelection({ kind: 'cell', panelIndex, cellIndex: target });
  };

  const moveCellToPanel = (panelIndex: number, cellIndex: number, targetPanelIndex: number) => {
    if (panelIndex === targetPanelIndex) return;
    const sourcePanel = panels[panelIndex];
    const cell = sourcePanel?.cells[cellIndex];
    if (!cell) return;
    const next = panels.map((panel, index) => {
      if (index === panelIndex) {
        return { ...panel, cells: panel.cells.filter((_, ci) => ci !== cellIndex) };
      }
      if (index === targetPanelIndex) {
        return {
          ...panel,
          cells: [...panel.cells, { ...cell, colspan: Math.min(cell.colspan ?? 1, panel.columns) }],
        };
      }
      return panel;
    });
    const newCellIndex = panels[targetPanelIndex].cells.length;
    setPanels(next);
    setActivePanelIndex(targetPanelIndex);
    setSelection({ kind: 'cell', panelIndex: targetPanelIndex, cellIndex: newCellIndex });
  };

  /** 拖拽字段到目标单元格前 / 面板末尾；支持跨面板移动 */
  const handleDropOnCell = (targetPanelIndex: number, targetCellIndex: number) => {
    if (dragPaletteKey) {
      addFieldToPanel(dragPaletteKey, targetPanelIndex);
      setDragPaletteKey(null);
      return;
    }
    if (!dragCell) return;
    const { panelIndex: fromPanel, cellIndex: fromCell } = dragCell;
    if (fromPanel === targetPanelIndex && fromCell === targetCellIndex) {
      setDragCell(null);
      return;
    }
    const source = panels[fromPanel];
    const moving = source?.cells[fromCell];
    if (!moving || !panels[targetPanelIndex]) {
      setDragCell(null);
      return;
    }
    const next = panels.map((panel) => ({ ...panel, cells: [...panel.cells] }));
    next[fromPanel].cells.splice(fromCell, 1);
    const targetPanel = next[targetPanelIndex];
    let insertAt = targetCellIndex;
    if (fromPanel === targetPanelIndex && fromCell < targetCellIndex) insertAt -= 1;
    insertAt = Math.max(0, Math.min(insertAt, targetPanel.cells.length));
    targetPanel.cells.splice(insertAt, 0, moving);
    setPanels(next);
    setActivePanelIndex(targetPanelIndex);
    setSelection({ kind: 'cell', panelIndex: targetPanelIndex, cellIndex: insertAt });
    setDragCell(null);
  };

  const handleDropOnPanel = (targetPanelIndex: number) => {
    if (dragPaletteKey) {
      addFieldToPanel(dragPaletteKey, targetPanelIndex);
      setDragPaletteKey(null);
      return;
    }
    if (!dragCell) return;
    const { panelIndex: fromPanel, cellIndex: fromCell } = dragCell;
    const source = panels[fromPanel];
    const moving = source?.cells[fromCell];
    if (!moving || !panels[targetPanelIndex]) {
      setDragCell(null);
      return;
    }
    const next = panels.map((panel) => ({ ...panel, cells: [...panel.cells] }));
    next[fromPanel].cells.splice(fromCell, 1);
    const targetPanel = next[targetPanelIndex];
    targetPanel.cells.push(moving);
    const insertAt = targetPanel.cells.length - 1;
    setPanels(next);
    setActivePanelIndex(targetPanelIndex);
    setSelection({ kind: 'cell', panelIndex: targetPanelIndex, cellIndex: insertAt });
    setDragCell(null);
  };

  const addSidebarGroup = () => {
    const groups = [
      ...sidebarGroups,
      { label: `分组 ${sidebarGroups.length + 1}`, fields: [] },
    ];
    setSidebarGroups(groups);
    setSelection({ kind: 'group', groupIndex: groups.length - 1 });
  };

  const updateSidebarGroup = (
    groupIndex: number,
    patch: Partial<{ label: string; fields: string[] }>,
  ) => {
    setSidebarGroups((current) =>
      current.map((group, index) => (index === groupIndex ? { ...group, ...patch } : group)),
    );
  };

  const removeSidebarGroup = (groupIndex: number) => {
    setSidebarGroups((current) => current.filter((_, index) => index !== groupIndex));
    setSelection(null);
  };

  const moveSidebarGroup = (groupIndex: number, direction: -1 | 1) => {
    const target = groupIndex + direction;
    if (target < 0 || target >= sidebarGroups.length) return;
    setSidebarGroups((current) => {
      const next = [...current];
      [next[groupIndex], next[target]] = [next[target], next[groupIndex]];
      return next;
    });
    setSelection({ kind: 'group', groupIndex: target });
  };

  const addSidebarField = (groupIndex: number, fieldName: string) => {
    if (!fieldName) return;
    if (sidebarGroups.some((group) => group.fields.includes(fieldName))) {
      message.info('该字段已在右侧栏中');
      return;
    }
    updateSidebarGroup(groupIndex, {
      fields: [...(sidebarGroups[groupIndex]?.fields ?? []), fieldName],
    });
  };

  const removeSidebarField = (groupIndex: number, fieldName: string) => {
    updateSidebarGroup(groupIndex, {
      fields: sidebarGroups[groupIndex].fields.filter((field) => field !== fieldName),
    });
  };

  const sidebarAddOptions = useMemo(() => {
    const used = new Set(sidebarGroups.flatMap((group) => group.fields));
    const options: Array<{ value: string; label: string }> = [];
    if (!used.has(SIDEBAR_ACTIVITY_FIELD)) {
      options.push({ value: SIDEBAR_ACTIVITY_FIELD, label: '区块 · 活动记录（时间线）' });
    }
    SIDEBAR_SYSTEM_FIELDS.forEach((item) => {
      if (!used.has(item.value)) {
        options.push({ value: item.value, label: `系统字段 · ${item.label}` });
      }
    });
    fields.forEach((field) => {
      if (used.has(field.name)) return;
      if (entityName === 'Ticket' && field.name === 'resolution') return;
      options.push({ value: field.name, label: `业务字段 · ${field.label}` });
    });
    return options;
  }, [entityName, fields, sidebarGroups]);

  const handleSave = () => {
    if (panels.length === 0) {
      message.warning('请至少添加一个面板');
      return;
    }
    const payloadPanels: LayoutPanel[] = panels.map((panel, panelIndex) => {
      const columns = clampColumns(panel.columns);
      return {
        label: panel.label.trim() || `面板 ${panelIndex + 1}`,
        columns,
        rows: panel.cells.map((cell) => ({
          cells: [
            {
              ...cell,
              colspan: Math.min(cell.colspan ?? 1, columns),
              labelOverride: cell.labelOverride?.trim() ? cell.labelOverride.trim() : undefined,
            },
          ],
        })),
      };
    });
    const sidebarPayload: SidebarConfig = isDetailLayout
      ? serializeSidebarConfig({
          enabled: sidebarEnabled,
          width: sidebarWidth,
          groups: sidebarGroups,
        })
      : {
          enabled: sidebarEnabled,
          width: sidebarWidth,
          showSystemFields,
        };
    // onSave 允许返回 Promise，调用方负责提示；此处仅兜底拒绝，避免未处理 rejection
    Promise.resolve(onSave({ panels: payloadPanels, sidebar: sidebarPayload })).catch(() => undefined);
  };

  // 取得当前选中对象（校验索引，避免删除后面板数量变化导致越界）
  const selectedCell =
    selection?.kind === 'cell' && panels[selection.panelIndex]?.cells[selection.cellIndex]
      ? {
          panelIndex: selection.panelIndex,
          cellIndex: selection.cellIndex,
          panel: panels[selection.panelIndex],
          cell: panels[selection.panelIndex].cells[selection.cellIndex],
        }
      : null;
  const selectedPanel =
    selection?.kind === 'panel' && panels[selection.panelIndex]
      ? { panelIndex: selection.panelIndex, panel: panels[selection.panelIndex] }
      : null;
  const selectedGroup =
    selection?.kind === 'group' && isDetailLayout && sidebarGroups[selection.groupIndex]
      ? { groupIndex: selection.groupIndex, group: sidebarGroups[selection.groupIndex] }
      : null;

  const renderPaletteItem = (item: PaletteItem) => {
    const used = usedFields.has(item.key);
    return (
      <div
        key={item.key}
        draggable={!used}
        onDragStart={(event) => {
          if (used) {
            event.preventDefault();
            return;
          }
          setDragPaletteKey(item.key);
          event.dataTransfer.effectAllowed = 'copy';
          event.dataTransfer.setData('text/plain', item.key);
        }}
        onDragEnd={() => setDragPaletteKey(null)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
        onClick={() => {
          if (used) {
            message.info('该字段已在布局中，请直接在画布中调整');
            return;
          }
          addFieldToPanel(item.key);
        }}
        title={used ? '已添加到布局' : `点击添加到当前面板，或拖拽到指定面板`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 8px',
          borderRadius: 6,
          border: '1px solid #f0f0f0',
          background: used ? '#fafafa' : '#fff',
          marginBottom: 6,
          cursor: used ? 'not-allowed' : 'grab',
          opacity: used ? 0.5 : 1,
        }}
      >
        <HolderOutlined style={{ color: '#bfbfbf', fontSize: 12 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 13,
              lineHeight: '18px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {item.label}
          </div>
          {!isTicketDetailBlock(item.key) && (
            <div
              style={{
                fontSize: 11,
                color: '#8c8c8c',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {item.key}
            </div>
          )}
        </div>
        {used ? (
          <Tag style={{ marginInlineEnd: 0, fontSize: 11 }} color="default">
            已用
          </Tag>
        ) : (
          <PlusOutlined style={{ color: '#8c8c8c', fontSize: 11 }} />
        )}
      </div>
    );
  };

  const renderCanvasCell = (
    panel: DesignerPanel,
    panelIndex: number,
    cell: LayoutCell,
    cellIndex: number,
  ) => {
    const isSelected =
      selection?.kind === 'cell' &&
      selection.panelIndex === panelIndex &&
      selection.cellIndex === cellIndex;
    const fieldLabel = getMainFieldLabel(cell.field);
    const displayLabel = cell.labelOverride?.trim() || fieldLabel;
    const isBlock = isTicketDetailBlock(cell.field);
    const colspan = Math.min(cell.colspan ?? 1, panel.columns);
    return (
      <div
        key={`${cell.field}-${cellIndex}`}
        draggable
        onDragStart={(event) => {
          event.stopPropagation();
          setDragCell({ panelIndex, cellIndex });
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', cell.field);
        }}
        onDragEnd={() => setDragCell(null)}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          handleDropOnCell(panelIndex, cellIndex);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
        onClick={(event) => {
          event.stopPropagation();
          setActivePanelIndex(panelIndex);
          setSelection({ kind: 'cell', panelIndex, cellIndex });
        }}
        style={{
          gridColumn: `span ${colspan}`,
          position: 'relative',
          padding: '8px 10px',
          minHeight: 60,
          borderRadius: 6,
          border: isSelected ? '1px solid #1677ff' : '1px solid #e5e7eb',
          background: isSelected ? '#e6f4ff' : cell.isHidden ? '#fafafa' : '#fff',
          boxShadow: isSelected ? '0 0 0 2px rgba(22, 119, 255, 0.12)' : undefined,
          cursor: 'pointer',
          opacity: cell.isHidden ? 0.65 : 1,
          transition: 'border-color 0.15s, box-shadow 0.15s',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            paddingRight: 22,
            fontSize: 13,
            fontWeight: 500,
            lineHeight: '20px',
          }}
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textDecoration: cell.isHidden ? 'line-through' : undefined,
            }}
          >
            {displayLabel}
          </span>
          {isBlock && (
            <Tag color="purple" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>
              区块
            </Tag>
          )}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 4,
            marginTop: 4,
            fontSize: 11,
            color: '#8c8c8c',
            lineHeight: '16px',
          }}
        >
          {!isBlock && <code style={{ fontSize: 11 }}>{cell.field}</code>}
          {cell.isReadOnly && (
            <Tag
              icon={<LockOutlined />}
              color="gold"
              style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px', paddingInline: 4 }}
            >
              只读
            </Tag>
          )}
          {cell.isHidden && (
            <Tag
              icon={<EyeInvisibleOutlined />}
              color="default"
              style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px', paddingInline: 4 }}
            >
              隐藏
            </Tag>
          )}
          {colspan > 1 && (
            <Tag
              color="blue"
              style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px', paddingInline: 4 }}
            >
              跨 {colspan} 列
            </Tag>
          )}
        </div>
        <Button
          type="text"
          size="small"
          danger
          icon={<DeleteOutlined />}
          onClick={(event) => {
            event.stopPropagation();
            removeCell(panelIndex, cellIndex);
          }}
          style={{
            position: 'absolute',
            top: 4,
            right: 4,
            width: 22,
            height: 22,
            minWidth: 22,
            padding: 0,
            color: isSelected ? '#ff4d4f' : '#bfbfbf',
          }}
        />
      </div>
    );
  };

  const renderCanvas = () => (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#f5f7fa',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '10px 16px',
          background: '#fff',
          borderBottom: '1px solid #f0f0f0',
        }}
      >
        <Text type="secondary" style={{ fontSize: 12 }}>
          画布为{isDetailLayout ? '详情页' : '编辑页'}实际排布效果：点击左侧字段添加，或拖拽字段到面板 / 单元格；点击画布元素后在右侧调整属性。
        </Text>
        <Space size={8} wrap>
          <Text style={{ fontSize: 13 }}>右侧栏</Text>
          <Switch
            size="small"
            checked={sidebarEnabled}
            onChange={(checked) => {
              setSidebarEnabled(checked);
              if (!checked && selection?.kind === 'group') setSelection(null);
            }}
          />
          <Tooltip title={sidebarEnabled ? '右侧栏宽度（24 栅格）' : '开启右侧栏后可调整宽度'}>
            <div>
              <ServhubSelect
                size="small"
                value={sidebarWidth}
                disabled={!sidebarEnabled}
                style={{ width: 116 }}
                options={SIDEBAR_WIDTH_OPTIONS}
                onChange={(value) => setSidebarWidth(Number(value) || 8)}
              />
            </div>
          </Tooltip>
        </Space>
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        <div
          style={{
            background: '#fff',
            border: '1px solid #f0f0f0',
            borderRadius: 10,
            padding: 16,
            minHeight: 420,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: sidebarEnabled
                ? `${24 - sidebarWidth}fr ${sidebarWidth}fr`
                : '1fr',
              gap: 16,
              alignItems: 'start',
            }}
          >
            <div style={{ minWidth: 0 }}>
              {panels.map((panel, panelIndex) => {
                const panelSelected =
                  (selection?.kind === 'panel' && selection.panelIndex === panelIndex) ||
                  (selection?.kind === 'cell' && selection.panelIndex === panelIndex);
                return (
                  <div
                    key={panelIndex}
                    onClick={() => {
                      setActivePanelIndex(panelIndex);
                      setSelection({ kind: 'panel', panelIndex });
                    }}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      if (dragPaletteKey || dragCell) {
                        event.preventDefault();
                        event.stopPropagation();
                        handleDropOnPanel(panelIndex);
                      }
                    }}
                    style={{
                      border: panelSelected ? '1px solid #bae0ff' : '1px solid #f0f0f0',
                      borderRadius: 8,
                      marginBottom: 16,
                      background: '#fff',
                      boxShadow: panelSelected ? '0 0 0 2px rgba(22, 119, 255, 0.06)' : undefined,
                    }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 10px',
                        borderBottom: '1px solid #f5f5f5',
                      }}
                    >
                      <Input
                        size="small"
                        value={panel.label}
                        placeholder={`面板 ${panelIndex + 1}`}
                        onClick={(event) => event.stopPropagation()}
                        onFocus={() => {
                          setActivePanelIndex(panelIndex);
                          setSelection({ kind: 'panel', panelIndex });
                        }}
                        onChange={(event) =>
                          updatePanel(panelIndex, { label: event.target.value })
                        }
                        style={{ width: 160, fontWeight: 600 }}
                      />
                      <Segmented
                        size="small"
                        value={panel.columns}
                        options={[
                          { label: '1 列', value: 1 },
                          { label: '2 列', value: 2 },
                          { label: '3 列', value: 3 },
                        ]}
                        onChange={(value) =>
                          updatePanel(panelIndex, { columns: normalizeColumns(value) })
                        }
                      />
                      <div
                        style={{
                          marginLeft: 'auto',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 2,
                        }}
                        onClick={(event) => event.stopPropagation()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                      >
                        <Tooltip title="面板上移">
                          <Button
                            type="text"
                            size="small"
                            icon={<ArrowUpOutlined />}
                            disabled={panelIndex === 0}
                            onClick={() => movePanel(panelIndex, -1)}
                          />
                        </Tooltip>
                        <Tooltip title="面板下移">
                          <Button
                            type="text"
                            size="small"
                            icon={<ArrowDownOutlined />}
                            disabled={panelIndex === panels.length - 1}
                            onClick={() => movePanel(panelIndex, 1)}
                          />
                        </Tooltip>
                        {panel.cells.length > 0 ? (
                          <Popconfirm
                            title="删除面板"
                            description="面板及其中的字段配置将一并移除，确定删除吗？"
                            okText="删除"
                            okType="danger"
                            cancelText="取消"
                            onConfirm={() => removePanel(panelIndex)}
                          >
                            <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                          </Popconfirm>
                        ) : (
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() => removePanel(panelIndex)}
                          />
                        )}
                      </div>
                    </div>
                    <div style={{ padding: 12 }}>
                      {panel.cells.length === 0 ? (
                        <div
                          style={{
                            border: '1px dashed #d9d9d9',
                            borderRadius: 6,
                            padding: '22px 12px',
                            textAlign: 'center',
                            color: '#8c8c8c',
                            fontSize: 12,
                            background: '#fafafa',
                          }}
                        >
                          暂无字段：点击左侧字段库添加，或把字段拖拽到此处
                        </div>
                      ) : (
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: `repeat(${panel.columns}, minmax(0, 1fr))`,
                            gap: 8,
                          }}
                        >
                          {panel.cells.map((cell, cellIndex) =>
                            renderCanvasCell(panel, panelIndex, cell, cellIndex),
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {panels.length === 0 ? (
                <div
                  style={{
                    border: '1px dashed #d9d9d9',
                    borderRadius: 8,
                    padding: '36px 16px',
                    background: '#fafafa',
                  }}
                >
                  <Empty description="还没有任何面板，先添加一个面板开始设计布局">
                    <Button type="primary" icon={<PlusOutlined />} onClick={addPanel}>
                      添加面板
                    </Button>
                  </Empty>
                </div>
              ) : (
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={(event) => {
                    event.stopPropagation();
                    addPanel();
                  }}
                >
                  添加面板
                </Button>
              )}
            </div>

            {sidebarEnabled && (
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 8,
                    padding: '0 2px',
                  }}
                >
                  <Text strong style={{ fontSize: 13 }}>
                    右侧栏
                  </Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    宽度 {sidebarWidth}/24
                  </Text>
                </div>

                {isDetailLayout ? (
                  <>
                    {sidebarGroups.length === 0 && (
                      <div
                        style={{
                          border: '1px dashed #d9d9d9',
                          borderRadius: 8,
                          padding: '20px 12px',
                          textAlign: 'center',
                          color: '#8c8c8c',
                          fontSize: 12,
                          background: '#fafafa',
                          marginBottom: 12,
                        }}
                      >
                        右侧栏暂无分组，点击下方按钮添加
                      </div>
                    )}
                    {sidebarGroups.map((group, groupIndex) => {
                      const groupSelected =
                        selection?.kind === 'group' && selection.groupIndex === groupIndex;
                      return (
                        <div
                          key={groupIndex}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelection({ kind: 'group', groupIndex });
                          }}
                          style={{
                            border: groupSelected ? '1px solid #1677ff' : '1px solid #f0f0f0',
                            borderRadius: 8,
                            marginBottom: 12,
                            background: '#fff',
                            boxShadow: groupSelected
                              ? '0 0 0 2px rgba(22, 119, 255, 0.12)'
                              : undefined,
                            cursor: 'pointer',
                          }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '7px 10px',
                              borderBottom: '1px solid #f5f5f5',
                            }}
                          >
                            <Text strong style={{ fontSize: 13 }}>
                              {group.label || '未命名分组'}
                            </Text>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              {group.fields.length} 项
                            </Text>
                          </div>
                          <div style={{ padding: '8px 10px' }}>
                            {group.fields.length === 0 ? (
                              <Text type="secondary" style={{ fontSize: 12 }}>
                                点击后在右侧属性面板添加字段
                              </Text>
                            ) : (
                              group.fields.map((fieldName) => (
                                <div
                                  key={fieldName}
                                  style={{
                                    display: 'flex',
                                    gap: 8,
                                    fontSize: 12,
                                    lineHeight: '24px',
                                  }}
                                >
                                  <span
                                    title={getSidebarFieldLabel(fieldName, fields)}
                                    style={{
                                      color: '#8c8c8c',
                                      width: 64,
                                      flex: 'none',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {getSidebarFieldLabel(fieldName, fields)}
                                  </span>
                                  <span
                                    title={
                                      fieldName === SIDEBAR_ACTIVITY_FIELD
                                        ? '活动记录时间线（按记录动态自动生成）'
                                        : isSidebarSystemField(fieldName)
                                          ? '系统字段，展示记录的系统值'
                                          : `实体字段 ${fieldName} 的字段值`
                                    }
                                    style={{
                                      color:
                                        fieldName === SIDEBAR_ACTIVITY_FIELD ? '#8c8c8c' : '#333',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {fieldName === SIDEBAR_ACTIVITY_FIELD
                                      ? '活动时间线（自动生成）'
                                      : isSidebarSystemField(fieldName)
                                        ? '系统值'
                                        : `字段值（${fieldName}）`}
                                  </span>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <Button
                      type="dashed"
                      block
                      size="small"
                      icon={<PlusOutlined />}
                      onClick={(event) => {
                        event.stopPropagation();
                        addSidebarGroup();
                      }}
                    >
                      添加分组
                    </Button>
                  </>
                ) : (
                  <div
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelection({ kind: 'sidebar' });
                    }}
                    style={{
                      border:
                        selection?.kind === 'sidebar' ? '1px solid #1677ff' : '1px solid #f0f0f0',
                      borderRadius: 8,
                      background: '#fff',
                      cursor: 'pointer',
                      boxShadow:
                        selection?.kind === 'sidebar'
                          ? '0 0 0 2px rgba(22, 119, 255, 0.12)'
                          : undefined,
                    }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  >
                    <div
                      style={{
                        padding: '7px 10px',
                        borderBottom: '1px solid #f5f5f5',
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      分配与关联
                    </div>
                    <div style={{ padding: '8px 10px' }}>
                      {showSystemFields ? (
                        ['负责团队', '指派人员'].map((label) => (
                          <div
                            key={label}
                            style={{
                              display: 'flex',
                              gap: 8,
                              fontSize: 12,
                              lineHeight: '24px',
                            }}
                          >
                            <span style={{ color: '#8c8c8c', width: 64, flex: 'none' }}>{label}</span>
                            <span style={{ color: '#333' }}>下拉选择</span>
                          </div>
                        ))
                      ) : (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          已隐藏分配字段
                        </Text>
                      )}
                      <div style={{ ...hintStyle, marginTop: 6 }}>
                        编辑页右侧为固定分配表单，此处仅控制是否显示与宽度
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const renderInspector = () => {
    if (selectedCell) {
      const { panelIndex, cellIndex, panel, cell } = selectedCell;
      const fieldLabel = getMainFieldLabel(cell.field);
      const isBlock = isTicketDetailBlock(cell.field);
      const maxColspan = panel.columns;
      return (
        <>
          <div style={{ ...inspectorBlockStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
              字段属性
            </Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {panel.label || `面板 ${panelIndex + 1}`}
            </Text>
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>字段</div>
            <div style={{ fontSize: 13, fontWeight: 500 }}>{fieldLabel}</div>
            {!isBlock && (
              <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 2 }}>
                {cell.field}
                {(() => {
                  const fieldDef = fields.find((field) => field.name === cell.field);
                  const typeLabel = fieldDef ? FIELD_TYPE_TAGS[fieldDef.type] || fieldDef.type : '';
                  return typeLabel ? ` · ${typeLabel}` : '';
                })()}
              </div>
            )}
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>显示标签</div>
            <Input
              size="small"
              value={cell.labelOverride ?? ''}
              placeholder={fieldLabel}
              onChange={(event) =>
                updateCell(panelIndex, cellIndex, { labelOverride: event.target.value })
              }
            />
            <div style={hintStyle}>留空时使用字段默认名称「{fieldLabel}」</div>
          </div>
          {maxColspan > 1 && (
            <div style={inspectorBlockStyle}>
              <div style={labelStyle}>占用宽度</div>
              <Segmented
                size="small"
                value={Math.min(cell.colspan ?? 1, maxColspan)}
                options={Array.from({ length: maxColspan }, (_, index) => ({
                  label: `${index + 1} 列`,
                  value: index + 1,
                }))}
                onChange={(value) =>
                  updateCell(panelIndex, cellIndex, { colspan: Number(value) || 1 })
                }
              />
              <div style={hintStyle}>当前面板共 {maxColspan} 列，选择字段横向占用的列数</div>
            </div>
          )}
          {!isBlock && (
            <div style={inspectorBlockStyle}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ fontSize: 13 }}>只读</div>
                  <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 2 }}>
                    编辑页中该字段不可修改
                  </div>
                </div>
                <Switch
                  size="small"
                  checked={!!cell.isReadOnly}
                  onChange={(checked) =>
                    updateCell(panelIndex, cellIndex, { isReadOnly: checked })
                  }
                />
              </div>
            </div>
          )}
          <div style={inspectorBlockStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 13 }}>隐藏</div>
                <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 2 }}>
                  页面不显示该字段，但保留布局配置
                </div>
              </div>
              <Switch
                size="small"
                checked={!!cell.isHidden}
                onChange={(checked) => updateCell(panelIndex, cellIndex, { isHidden: checked })}
              />
            </div>
          </div>
          {panels.length > 1 && (
            <div style={inspectorBlockStyle}>
              <div style={labelStyle}>所属面板</div>
              <ServhubSelect
                size="small"
                value={panelIndex}
                style={{ width: '100%' }}
                options={panels.map((item, index) => ({
                  value: index,
                  label: item.label || `面板 ${index + 1}`,
                }))}
                onChange={(value) => moveCellToPanel(panelIndex, cellIndex, Number(value))}
              />
            </div>
          )}
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>顺序调整</div>
            <Space.Compact block>
              <Button
                block
                size="small"
                icon={<ArrowUpOutlined />}
                disabled={cellIndex === 0}
                onClick={() => moveCellWithinPanel(panelIndex, cellIndex, -1)}
              >
                上移
              </Button>
              <Button
                block
                size="small"
                icon={<ArrowDownOutlined />}
                disabled={cellIndex === panel.cells.length - 1}
                onClick={() => moveCellWithinPanel(panelIndex, cellIndex, 1)}
              >
                下移
              </Button>
            </Space.Compact>
          </div>
          <Button
            danger
            block
            icon={<DeleteOutlined />}
            onClick={() => removeCell(panelIndex, cellIndex)}
          >
            从布局移除
          </Button>
        </>
      );
    }

    if (selectedPanel) {
      const { panelIndex, panel } = selectedPanel;
      return (
        <>
          <div style={{ ...inspectorBlockStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
              面板属性
            </Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {panel.cells.length} 个字段
            </Text>
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>面板标题</div>
            <Input
              size="small"
              value={panel.label}
              placeholder={`面板 ${panelIndex + 1}`}
              onChange={(event) => updatePanel(panelIndex, { label: event.target.value })}
            />
            <div style={hintStyle}>将显示为详情页卡片的标题</div>
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>面板列数</div>
            <Segmented
              size="small"
              block
              value={panel.columns}
              options={[
                { label: '1 列', value: 1 },
                { label: '2 列', value: 2 },
                { label: '3 列', value: 3 },
              ]}
              onChange={(value) => updatePanel(panelIndex, { columns: normalizeColumns(value) })}
            />
            <div style={hintStyle}>列数决定字段排布密度，字段可单独设置跨列</div>
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>面板顺序</div>
            <Space.Compact block>
              <Button
                block
                size="small"
                icon={<ArrowUpOutlined />}
                disabled={panelIndex === 0}
                onClick={() => movePanel(panelIndex, -1)}
              >
                上移
              </Button>
              <Button
                block
                size="small"
                icon={<ArrowDownOutlined />}
                disabled={panelIndex === panels.length - 1}
                onClick={() => movePanel(panelIndex, 1)}
              >
                下移
              </Button>
            </Space.Compact>
          </div>
          <Popconfirm
            title="删除面板"
            description="面板及其中的字段配置将一并移除，确定删除吗？"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => removePanel(panelIndex)}
          >
            <Button danger block icon={<DeleteOutlined />}>
              删除面板
            </Button>
          </Popconfirm>
        </>
      );
    }

    if (selectedGroup) {
      const { groupIndex, group } = selectedGroup;
      return (
        <>
          <div style={{ ...inspectorBlockStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag color="purple" style={{ marginInlineEnd: 0 }}>
              右侧栏分组
            </Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              第 {groupIndex + 1} 个分组
            </Text>
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>分组标题</div>
            <Input
              size="small"
              value={group.label}
              placeholder="如 分配信息"
              onChange={(event) =>
                updateSidebarGroup(groupIndex, { label: event.target.value })
              }
            />
            <div style={hintStyle}>将显示为右侧卡片标题</div>
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>分组内容（{group.fields.length} 项）</div>
            {group.fields.length === 0 ? (
              <div
                style={{
                  border: '1px dashed #d9d9d9',
                  borderRadius: 6,
                  padding: '12px 8px',
                  textAlign: 'center',
                  color: '#8c8c8c',
                  fontSize: 12,
                  marginBottom: 8,
                }}
              >
                暂无字段
              </div>
            ) : (
              <div style={{ marginBottom: 8 }}>
                {group.fields.map((fieldName) => (
                  <div
                    key={fieldName}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '5px 8px',
                      border: '1px solid #f0f0f0',
                      borderRadius: 6,
                      marginBottom: 6,
                      background: '#fafafa',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {getSidebarFieldLabel(fieldName, fields)}
                      </div>
                      <div style={{ fontSize: 11, color: '#8c8c8c' }}>
                        {fieldName === SIDEBAR_ACTIVITY_FIELD
                          ? '活动时间线区块'
                          : isSidebarSystemField(fieldName)
                            ? '系统字段'
                            : fieldName}
                      </div>
                    </div>
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => removeSidebarField(groupIndex, fieldName)}
                    />
                  </div>
                ))}
              </div>
            )}
            <ServhubSelect
              key={`add-sidebar-field-${groupIndex}-${group.fields.length}`}
              size="small"
              value={undefined}
              style={{ width: '100%' }}
              placeholder="＋ 添加字段到该分组"
              options={sidebarAddOptions}
              onChange={(value) => {
                if (value) addSidebarField(groupIndex, String(value));
              }}
            />
          </div>
          <div style={inspectorBlockStyle}>
            <div style={labelStyle}>分组顺序</div>
            <Space.Compact block>
              <Button
                block
                size="small"
                icon={<ArrowUpOutlined />}
                disabled={groupIndex === 0}
                onClick={() => moveSidebarGroup(groupIndex, -1)}
              >
                上移
              </Button>
              <Button
                block
                size="small"
                icon={<ArrowDownOutlined />}
                disabled={groupIndex === sidebarGroups.length - 1}
                onClick={() => moveSidebarGroup(groupIndex, 1)}
              >
                下移
              </Button>
            </Space.Compact>
          </div>
          <Popconfirm
            title="删除分组"
            description="该分组及其展示字段配置将移除，确定删除吗？"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => removeSidebarGroup(groupIndex)}
          >
            <Button danger block icon={<DeleteOutlined />}>
              删除分组
            </Button>
          </Popconfirm>
        </>
      );
    }

    if (selection?.kind === 'sidebar' && !isDetailLayout) {
      return (
        <>
          <div style={{ ...inspectorBlockStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag color="purple" style={{ marginInlineEnd: 0 }}>
              编辑页右侧栏
            </Tag>
          </div>
          <div style={inspectorBlockStyle}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 13 }}>显示分配字段</div>
                <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 2 }}>
                  在编辑页右侧显示负责团队与指派人员
                </div>
              </div>
              <Switch
                size="small"
                checked={showSystemFields}
                onChange={setShowSystemFields}
              />
            </div>
          </div>
          <div style={hintStyle}>
            编辑页右侧栏为固定的分配表单，如需隐藏整个右侧栏，可使用画布上方的「右侧栏」开关。
          </div>
        </>
      );
    }

    const totalFields = panels.reduce((sum, panel) => sum + panel.cells.length, 0);
    return (
      <>
        <div style={{ ...inspectorBlockStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tag style={{ marginInlineEnd: 0 }}>使用说明</Tag>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <div
            style={{
              flex: 1,
              background: '#fafafa',
              border: '1px solid #f0f0f0',
              borderRadius: 6,
              padding: '8px 6px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 18, fontWeight: 600 }}>{panels.length}</div>
            <div style={{ fontSize: 12, color: '#8c8c8c' }}>面板</div>
          </div>
          <div
            style={{
              flex: 1,
              background: '#fafafa',
              border: '1px solid #f0f0f0',
              borderRadius: 6,
              padding: '8px 6px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 18, fontWeight: 600 }}>{totalFields}</div>
            <div style={{ fontSize: 12, color: '#8c8c8c' }}>字段</div>
          </div>
          <div
            style={{
              flex: 1,
              background: '#fafafa',
              border: '1px solid #f0f0f0',
              borderRadius: 6,
              padding: '8px 6px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 18, fontWeight: 600 }}>
              {sidebarEnabled ? sidebarGroups.length : 0}
            </div>
            <div style={{ fontSize: 12, color: '#8c8c8c' }}>侧栏分组</div>
          </div>
        </div>
        <ol
          style={{
            margin: 0,
            paddingLeft: 18,
            fontSize: 12,
            color: '#595959',
            lineHeight: 1.9,
          }}
        >
          <li>点击左侧字段库中的字段，会添加到当前选中的面板；也可以直接拖拽字段到任意面板或单元格。</li>
          <li>拖拽画布中的字段可以调整顺序或移动到其他面板，也可以点击字段后在右侧设置「所属面板」「上移 / 下移」。</li>
          <li>点击面板标题或空白区域选中面板，在右侧修改面板标题、列数和顺序。</li>
          <li>
            {isDetailLayout
              ? '右侧栏与详情页一致：点击右侧栏分组可修改分组标题、增删字段、调整分组顺序；活动记录可作为区块放进任意分组。'
              : '编辑布局的右侧栏是固定的分配表单，可通过右侧开关控制显示与宽度。'}
          </li>
          <li>带「只读 / 隐藏」标记的字段仍保留在布局中，可在右侧属性面板随时取消。</li>
        </ol>
      </>
    );
  };

  return (
    <Modal
      title={
        <Space size={8}>
          <LayoutOutlined />
          <span>布局设计器</span>
          {layout && (
            <Text type="secondary" style={{ fontSize: 13, fontWeight: 400 }}>
              {layout.name} · {layout.type === 'edit' ? '编辑布局' : '详情布局'}
            </Text>
          )}
        </Space>
      }
      open={open}
      width={1280}
      centered={false}
      style={{ top: 24, maxWidth: '96vw', paddingBottom: 0 }}
      styles={{
        header: { padding: '12px 16px', marginBottom: 0 },
        body: {
          padding: 0,
          height: 'calc(100vh - 190px)',
          minHeight: 520,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        },
        footer: { padding: '10px 16px', marginTop: 0, borderTop: '1px solid #f0f0f0' },
      }}
      onCancel={onCancel}
      onOk={handleSave}
      confirmLoading={saving}
      okText="保存布局"
      cancelText="取消"
      maskClosable={false}
    >
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <div
          style={{
            width: 220,
            flex: 'none',
            borderRight: '1px solid #f0f0f0',
            display: 'flex',
            flexDirection: 'column',
            background: '#fff',
          }}
        >
          <div style={{ padding: 12, borderBottom: '1px solid #f0f0f0' }}>
            <Text strong style={{ fontSize: 13 }}>
              字段库
            </Text>
            <Input
              size="small"
              allowClear
              prefix={<SearchOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="搜索字段"
              value={paletteSearch}
              onChange={(event) => setPaletteSearch(event.target.value)}
              style={{ marginTop: 8 }}
            />
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: 12 }}>
            {paletteSections.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的字段" />
            ) : (
              paletteSections.map((section) => (
                <div key={section.title} style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      fontSize: 12,
                      color: '#8c8c8c',
                      marginBottom: 6,
                      display: 'flex',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>{section.title}</span>
                    <span>{section.items.length}</span>
                  </div>
                  {section.items.map(renderPaletteItem)}
                </div>
              ))
            )}
          </div>
        </div>

        {renderCanvas()}

        <div
          style={{
            width: 280,
            flex: 'none',
            borderLeft: '1px solid #f0f0f0',
            display: 'flex',
            flexDirection: 'column',
            background: '#fff',
          }}
        >
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #f0f0f0' }}>
            <Text strong style={{ fontSize: 13 }}>
              属性设置
            </Text>
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>{renderInspector()}</div>
        </div>
      </div>
    </Modal>
  );
}
