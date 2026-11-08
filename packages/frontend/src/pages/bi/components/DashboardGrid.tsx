import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Button, Dropdown, Card, Space, Tooltip, Modal, Form, Input, Divider, Row, Col, InputNumber, ColorPicker, Alert, Switch, message } from 'antd';
import {
  PlusOutlined,
  SettingOutlined,
  DeleteOutlined,
  DragOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  FundOutlined,
  PieChartOutlined,
  TableOutlined,
  ArrowsAltOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import type { MenuProps } from 'antd';
import FieldFilter, { type FilterCondition, type FilterField, type FilterOptionsLoader } from './FieldFilter';
import ServhubSelect from '../../../components/ServhubSelect';
import { KPI_VALUE_FORMAT_OPTIONS, type KpiValueFormat } from '../valueFormat';
import type { ColumnSetting, ColumnSortOrder } from '../columnSettings';
import type { SummaryMode, SummaryFocus } from '../summaryAnalysis';
export type { SummaryMode, SummaryFocus } from '../summaryAnalysis';

export type WidgetType = 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'horizontalBar' | 'area' | 'stackedBar' | 'summary';

export type MetricCalcType = 'sum' | 'count' | 'avg' | 'max' | 'min' | 'formula';

export interface WidgetConfig {
  metricField?: string;
  groupField?: string;
  source?: string;
  filters?: FilterCondition[];
  /** 旧版「显示字段」：只控制显隐，新版统一由 columnSettings 接管 */
  visibleFields?: string[];
  /** 表格列配置：顺序 + 显隐 */
  columnSettings?: ColumnSetting[];
  /** 表格默认排序列 */
  sortKey?: string;
  sortOrder?: ColumnSortOrder | null;
  /** 表格手动行高（px），不填按 antd 默认 */
  tableRowHeight?: number;
  /** 表格手动列宽（px），不填按各列默认宽度 */
  tableColumnWidth?: number;
  metricCalcType?: MetricCalcType;
  formula?: string;
  color?: string;
  /** KPI 显示格式：auto / number / percent / percentRaw / currency / custom */
  valueFormat?: KpiValueFormat;
  /** 小数位；不填按格式默认值 */
  valueDecimals?: number | null;
  valuePrefix?: string;
  valueSuffix?: string;
  /** 数据总结：分析引擎（local = 内置规则，ai = 调用已配置的 LLM） */
  summaryMode?: SummaryMode;
  /** 数据总结：正文侧重方向 */
  summaryFocus?: SummaryFocus;
  /** 图表：在柱/点/扇区上直接显示数值（导出快照后也能看到实际数据） */
  showDataLabels?: boolean;
  /** 折线图：固定显示近 7 天（截至 T-1）的按日数据，不受全局日期筛选影响 */
  fixedLast7Days?: boolean;
}

export interface DashboardWidgetConfig {
  id: string;
  type: WidgetType;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config?: WidgetConfig;
}

export interface DashboardWidgetTemplate {
  key: string;
  label: string;
  icon?: React.ReactNode;
  type: WidgetType;
  title: string;
  w: number;
  h: number;
  config?: WidgetConfig;
  allowDuplicate?: boolean;
}

interface DashboardGridProps {
  widgets: DashboardWidgetConfig[];
  onChange?: (widgets: DashboardWidgetConfig[]) => void;
  onEditWidget?: (widget: DashboardWidgetConfig) => void;
  renderWidget: (widget: DashboardWidgetConfig) => React.ReactNode;
  editable?: boolean;
  availableFields?: FilterField[];
  loadFilterOptions?: FilterOptionsLoader;
  widgetTemplates?: DashboardWidgetTemplate[];
  showDataConfiguration?: boolean;
  showAddButton?: boolean;
}

export const WIDGET_TYPE_OPTIONS: Array<{
  type: WidgetType;
  label: string;
  icon: React.ReactNode;
  defaultSize: { w: number; h: number };
}> = [
  { type: 'kpi', label: 'KPI 卡片', icon: <AppstoreOutlined />, defaultSize: { w: 12, h: 5 } },
  { type: 'line', label: '折线图', icon: <FundOutlined />, defaultSize: { w: 24, h: 10 } },
  { type: 'bar', label: '柱状图', icon: <BarChartOutlined />, defaultSize: { w: 24, h: 10 } },
  { type: 'horizontalBar', label: '横向柱状图', icon: <BarChartOutlined />, defaultSize: { w: 24, h: 10 } },
  { type: 'area', label: '面积图', icon: <FundOutlined />, defaultSize: { w: 24, h: 10 } },
  { type: 'stackedBar', label: '堆叠柱状图', icon: <BarChartOutlined />, defaultSize: { w: 24, h: 10 } },
  { type: 'pie', label: '饼图', icon: <PieChartOutlined />, defaultSize: { w: 16, h: 10 } },
  { type: 'table', label: '数据表格', icon: <TableOutlined />, defaultSize: { w: 24, h: 14 } },
  { type: 'summary', label: '数据总结', icon: <FileTextOutlined />, defaultSize: { w: 48, h: 14 } },
];

export function appendDashboardWidget(
  widgets: DashboardWidgetConfig[],
  type: WidgetType,
): DashboardWidgetConfig[] {
  const typeConfig = WIDGET_TYPE_OPTIONS.find((item) => item.type === type);
  if (!typeConfig) return widgets;
  const maxY = widgets.reduce((max, widget) => Math.max(max, widget.y + widget.h), 0);
  return [
    ...widgets,
    {
      id: `widget-${Date.now()}`,
      type,
      title: typeConfig.label,
      x: 0,
      y: maxY,
      w: typeConfig.defaultSize.w,
      h: typeConfig.defaultSize.h,
      config: {},
    },
  ];
}

const GRID_COLS = 48;
const WIDGET_HEIGHT = 40;
const MIN_W = 6;
const MIN_H = 3;
const GAP = 4;
const GRID_STEP = 0.5;

const snapToGrid = (value: number): number => {
  return Math.round(value / GRID_STEP) * GRID_STEP;
};

const WIDGET_MIN_SIZE: Record<WidgetType, { w: number; h: number }> = {
  // KPI 原本被强制锁成 12×5，导致拖拽手柄和配置里的宽高都无法调整。
  // 现在只保留「排版下限」：默认仍是 12×5（四张一排等高），但用户可自由放大/缩小。
  kpi: { w: 8, h: 4 },
  line: { w: 12, h: 6 },
  bar: { w: 12, h: 6 },
  horizontalBar: { w: 12, h: 6 },
  area: { w: 12, h: 6 },
  stackedBar: { w: 12, h: 6 },
  pie: { w: 10, h: 6 },
  table: { w: 16, h: 8 },
  summary: { w: 12, h: 6 },
};

/** 新建 KPI 卡片仍按四分之一宽等高排布，保证默认视觉一致 */
export const KPI_DEFAULT_SIZE = { w: 12, h: 5 } as const;

function clampWidget(widget: DashboardWidgetConfig): DashboardWidgetConfig {
  const minSize = WIDGET_MIN_SIZE[widget.type] ?? { w: MIN_W, h: MIN_H };
  const rawWidth = Number.isFinite(widget.w) ? widget.w : minSize.w;
  const rawHeight = Number.isFinite(widget.h) ? widget.h : minSize.h;
  const rawX = Number.isFinite(widget.x) ? widget.x : 0;
  const rawY = Number.isFinite(widget.y) ? widget.y : 0;
  // 所有组件类型一视同仁：只做边界约束，不再覆写用户手动调过的尺寸。
  const width = Math.min(GRID_COLS, Math.max(minSize.w, snapToGrid(rawWidth)));
  const height = Math.max(minSize.h, snapToGrid(rawHeight));
  return {
    ...widget,
    x: Math.max(0, Math.min(GRID_COLS - width, snapToGrid(rawX))),
    y: Math.max(0, snapToGrid(rawY)),
    w: width,
    h: height,
  };
}

function widgetsOverlap(a: DashboardWidgetConfig, b: DashboardWidgetConfig): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function normalizeWidgetLayout(widgets: DashboardWidgetConfig[]): DashboardWidgetConfig[] {
  const byId = new Map<string, DashboardWidgetConfig>();
  const placed: DashboardWidgetConfig[] = [];
  const ordered = widgets
    .map(clampWidget)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  for (const source of ordered) {
    const horizontalBlockers = placed.filter((other) => (
      source.x < other.x + other.w && source.x + source.w > other.x
    ));
    const candidateRows = Array.from(new Set([
      0,
      ...horizontalBlockers.map((other) => snapToGrid(other.y + other.h)),
    ])).sort((a, b) => a - b);

    let widget = { ...source, y: 0 };
    for (const candidateY of candidateRows) {
      const candidate = { ...source, y: candidateY };
      if (!placed.some((other) => widgetsOverlap(candidate, other))) {
        widget = candidate;
        break;
      }
    }

    placed.push(widget);
    byId.set(widget.id, widget);
  }

  return widgets.map((widget) => byId.get(widget.id) ?? clampWidget(widget));
}

function resolveWidgetCollisions(
  widgets: DashboardWidgetConfig[],
  activeId: string,
): DashboardWidgetConfig[] {
  const result = widgets.map(clampWidget);
  const queue = [activeId];
  let iterations = 0;

  while (queue.length > 0 && iterations < result.length * result.length + 1) {
    iterations++;
    const sourceId = queue.shift()!;
    const source = result.find((widget) => widget.id === sourceId);
    if (!source) continue;

    for (let index = 0; index < result.length; index++) {
      const target = result[index];
      if (target.id === source.id || target.id === activeId) continue;
      if (!widgetsOverlap(source, target)) continue;

      result[index] = {
        ...target,
        y: snapToGrid(source.y + source.h),
      };
      queue.push(target.id);
    }
  }

  return normalizeWidgetLayout(result);
}

export default function DashboardGrid({
  widgets,
  onChange,
  onEditWidget,
  renderWidget,
  editable = true,
  availableFields = [],
  loadFilterOptions,
  widgetTemplates,
  showDataConfiguration = true,
  showAddButton = true,
}: DashboardGridProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{
    startX: number;
    startY: number;
    startWidgetX: number;
    startWidgetY: number;
  } | null>(null);
  const [resizingId, setResizingId] = useState<string | null>(null);
  const [resizeStart, setResizeStart] = useState<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingWidget, setEditingWidget] = useState<DashboardWidgetConfig | null>(null);
  const [editForm] = Form.useForm();
  const [widgetFilters, setWidgetFilters] = useState<FilterCondition[]>([]);
  // 公式编辑器独立 state，方便光标位置插入
  const [formulaDraft, setFormulaDraft] = useState('');
  const formulaInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [localWidgets, setLocalWidgets] = useState<DashboardWidgetConfig[]>(() =>
    normalizeWidgetLayout(widgets),
  );
  const localWidgetsRef = useRef(normalizeWidgetLayout(widgets));

  // 非拖拽时同步 props.widgets 到本地
  useEffect(() => {
    if (!draggingId && !resizingId) {
      const normalized = normalizeWidgetLayout(widgets);
      localWidgetsRef.current = normalized;
      setLocalWidgets(normalized);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgets]);
  const commitChange = useCallback(
    (newWidgets: DashboardWidgetConfig[]) => {
      localWidgetsRef.current = newWidgets;
      setLocalWidgets(newWidgets);
      onChange?.(newWidgets);
    },
    [onChange],
  );

  const addWidget = useCallback(
    (type: WidgetType) => {
      commitChange(appendDashboardWidget(localWidgetsRef.current, type));
    },
    [commitChange],
  );

  const addWidgetFromTemplate = useCallback(
    (template: DashboardWidgetTemplate) => {
      const maxY = localWidgetsRef.current.reduce((max, w) => Math.max(max, w.y + w.h), 0);
      const newWidget: DashboardWidgetConfig = {
        id: `widget-${template.key}-${Date.now()}`,
        type: template.type,
        title: template.title,
        x: 0,
        y: maxY,
        w: template.w,
        h: template.h,
        config: { ...template.config },
      };
      commitChange([...localWidgetsRef.current, newWidget]);
    },
    [commitChange],
  );

  const removeWidget = useCallback(
    (id: string) => {
      Modal.confirm({
        title: '删除组件',
        content: '确定要删除这个组件吗？',
        okText: '删除',
        okType: 'danger',
        cancelText: '取消',
        onOk: () => {
          commitChange(localWidgetsRef.current.filter((w) => w.id !== id));
        },
      });
    },
    [commitChange],
  );

  const startResize = useCallback(
    (e: React.MouseEvent, widgetId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const widget = localWidgetsRef.current.find((w) => w.id === widgetId);
      if (!widget) return;
      setResizingId(widgetId);
      setResizeStart({
        startX: e.clientX,
        startY: e.clientY,
        startW: widget.w,
        startH: widget.h,
      });
    },
    [],
  );

  const handleResize = useCallback(
    (e: MouseEvent) => {
      if (!resizingId || !resizeStart) return;
      const widget = localWidgetsRef.current.find((w) => w.id === resizingId);
      if (!widget) return;
      if (!containerRef.current) return;

      const containerRect = containerRef.current.getBoundingClientRect();
      const colWidth = (containerRect.width - (GRID_COLS - 1) * GAP) / GRID_COLS;
      const rowHeight = WIDGET_HEIGHT + GAP;

      const deltaX = e.clientX - resizeStart.startX;
      const deltaY = e.clientY - resizeStart.startY;

      const deltaCols = deltaX / (colWidth + GAP);
      const deltaRows = deltaY / rowHeight;
      const minSize = WIDGET_MIN_SIZE[widget.type] ?? { w: MIN_W, h: MIN_H };

      const newW = Math.max(
        minSize.w,
        Math.min(GRID_COLS - widget.x, snapToGrid(resizeStart.startW + deltaCols)),
      );
      const newH = Math.max(minSize.h, snapToGrid(resizeStart.startH + deltaRows));

      if (newW !== widget.w || newH !== widget.h) {
        const updated = localWidgetsRef.current.map((w) =>
          w.id === resizingId ? { ...w, w: newW, h: newH } : w,
        );
        localWidgetsRef.current = updated;
        setLocalWidgets(updated);
      }
    },
    [resizingId, resizeStart],
  );

  const stopResize = useCallback(() => {
    const activeId = resizingId;
    setResizingId(null);
    setResizeStart(null);
    const latest = activeId
      ? resolveWidgetCollisions(localWidgetsRef.current, activeId)
      : normalizeWidgetLayout(localWidgetsRef.current);
    localWidgetsRef.current = latest;
    setLocalWidgets(latest);
    onChange?.(latest);
  }, [onChange, resizingId]);

  const startDrag = useCallback(
    (e: React.MouseEvent, widgetId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const widget = localWidgetsRef.current.find((w) => w.id === widgetId);
      if (!widget) return;
      setDraggingId(widgetId);
      setDragStart({
        startX: e.clientX,
        startY: e.clientY,
        startWidgetX: widget.x,
        startWidgetY: widget.y,
      });
    },
    [],
  );

  const handleDrag = useCallback(
    (e: MouseEvent) => {
      if (!draggingId || !dragStart) return;
      const widget = localWidgetsRef.current.find((w) => w.id === draggingId);
      if (!widget) return;
      if (!containerRef.current) return;

      const containerRect = containerRef.current.getBoundingClientRect();
      const colWidth = (containerRect.width - (GRID_COLS - 1) * GAP) / GRID_COLS;
      const rowHeight = WIDGET_HEIGHT + GAP;

      const deltaX = e.clientX - dragStart.startX;
      const deltaY = e.clientY - dragStart.startY;

      const deltaCols = deltaX / (colWidth + GAP);
      const deltaRows = deltaY / rowHeight;

      const newX = Math.max(
        0,
        Math.min(GRID_COLS - widget.w, snapToGrid(dragStart.startWidgetX + deltaCols)),
      );
      const newY = Math.max(0, snapToGrid(dragStart.startWidgetY + deltaRows));

      if (newX !== widget.x || newY !== widget.y) {
        const updated = localWidgetsRef.current.map((w) =>
          w.id === draggingId ? { ...w, x: newX, y: newY } : w,
        );
        localWidgetsRef.current = updated;
        setLocalWidgets(updated);
      }
    },
    [draggingId, dragStart],
  );

  const stopDrag = useCallback(() => {
    const activeId = draggingId;
    setDraggingId(null);
    setDragStart(null);
    const latest = activeId
      ? resolveWidgetCollisions(localWidgetsRef.current, activeId)
      : normalizeWidgetLayout(localWidgetsRef.current);
    localWidgetsRef.current = latest;
    setLocalWidgets(latest);
    onChange?.(latest);
  }, [draggingId, onChange]);

  useEffect(() => {
    if (resizingId) {
      window.addEventListener('mousemove', handleResize);
      window.addEventListener('mouseup', stopResize);
      return () => {
        window.removeEventListener('mousemove', handleResize);
        window.removeEventListener('mouseup', stopResize);
      };
    }
  }, [resizingId, handleResize, stopResize]);

  useEffect(() => {
    if (draggingId) {
      window.addEventListener('mousemove', handleDrag);
      window.addEventListener('mouseup', stopDrag);
      return () => {
        window.removeEventListener('mousemove', handleDrag);
        window.removeEventListener('mouseup', stopDrag);
      };
    }
  }, [draggingId, handleDrag, stopDrag]);

  useEffect(() => {
    if (!containerRef.current) return;
    const updateWidth = () => {
      if (containerRef.current) {
        setContainerWidth(containerRef.current.clientWidth);
      }
    };
    updateWidth();
    const resizeObserver = new ResizeObserver(updateWidth);
    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  // 按字段类型拆分数值字段（指标）和字符串字段（维度）
  // role='metric' 优先，否则 type='number'，再否则兜底全量
  const metricFieldOptions = useMemo(() => {
    const withRole = availableFields.filter((f) => f.role === 'metric');
    if (withRole.length > 0) return withRole.map((f) => ({ value: f.value, label: f.label }));
    const withType = availableFields.filter((f) => !f.type || f.type === 'number');
    if (withType.length > 0) return withType.map((f) => ({ value: f.value, label: f.label }));
    return availableFields.map((f) => ({ value: f.value, label: f.label }));
  }, [availableFields]);
  const dimFieldOptions = useMemo(
    () => availableFields.filter((f) => f.type !== 'number').map((f) => ({ value: f.value, label: f.label })),
    [availableFields],
  );

  const openEditModal = useCallback((widget: DashboardWidgetConfig) => {
    setEditingWidget(widget);
    editForm.setFieldsValue({
      title: widget.title,
      metricField: widget.config?.metricField,
      groupField: widget.config?.groupField,
      metricCalcType: widget.config?.metricCalcType || availableFields.find((field) => field.value === widget.config?.metricField)?.recommendedAggregation || 'sum',
      formula: widget.config?.formula,
      color: widget.config?.color,
      valueFormat: widget.config?.valueFormat,
      valueDecimals: widget.config?.valueDecimals ?? undefined,
      valuePrefix: widget.config?.valuePrefix,
      valueSuffix: widget.config?.valueSuffix,
      summaryMode: widget.config?.summaryMode ?? 'local',
      summaryFocus: widget.config?.summaryFocus ?? 'overview',
      showDataLabels: widget.config?.showDataLabels ?? false,
      fixedLast7Days: widget.config?.fixedLast7Days ?? false,
      widgetX: widget.x,
      widgetY: widget.y,
      widgetWidth: widget.w,
      widgetHeight: widget.h,
    });
    setFormulaDraft(widget.config?.formula ?? '');
    setWidgetFilters(widget.config?.filters ?? []);
    setEditModalOpen(true);
  }, [editForm, availableFields]);

  const handleEditSave = useCallback(async () => {
    try {
      const values = await editForm.validateFields();
      // formula 用独立 state 管理（formulaDraft），优先用它
      const calcType = values.metricCalcType || editingWidget?.config?.metricCalcType;
      let finalFormula = formulaDraft.trim();
      if (calcType === 'formula') {
        if (!finalFormula) {
          message.warning('请填写计算公式');
          return;
        }
      }
      if (editingWidget) {
        const candidate = clampWidget({
          ...editingWidget,
          x: Number(values.widgetX),
          y: Number(values.widgetY),
          w: Number(values.widgetWidth),
          h: Number(values.widgetHeight),
        });
        const updated = localWidgetsRef.current.map((w) =>
          w.id === editingWidget.id
            ? {
                ...w,
                title: values.title,
                x: candidate.x,
                y: candidate.y,
                w: candidate.w,
                h: candidate.h,
                config: showDataConfiguration
                  ? {
                      ...w.config,
                      metricField: values.metricField,
                      groupField: values.groupField,
                      metricCalcType: values.metricCalcType,
                      formula: calcType === 'formula' ? finalFormula : undefined,
                      color: values.color,
                      valueFormat: values.valueFormat || undefined,
                      valueDecimals: values.valueDecimals ?? undefined,
                      valuePrefix: values.valueFormat === 'custom' ? values.valuePrefix || undefined : undefined,
                      valueSuffix: values.valueFormat === 'custom' ? values.valueSuffix || undefined : undefined,
                      summaryMode: values.summaryMode ?? 'local',
                      summaryFocus: values.summaryFocus ?? 'overview',
                      showDataLabels: Boolean(values.showDataLabels),
                      fixedLast7Days: Boolean(values.fixedLast7Days),
                      filters: widgetFilters,
                    }
                  : w.config,
              }
            : w,
        );
        const resolved = resolveWidgetCollisions(updated, editingWidget.id);
        commitChange(resolved);
        onEditWidget?.(resolved.find((w) => w.id === editingWidget.id)!);
      }
      setEditModalOpen(false);
      setEditingWidget(null);
    } catch {
      // 校验失败
    }
  }, [editingWidget, commitChange, onEditWidget, editForm, showDataConfiguration, widgetFilters, formulaDraft]);

  const addMenuItems: MenuProps['items'] = widgetTemplates?.length
    ? widgetTemplates.map((template) => {
        const source = template.config?.source;
        const alreadyAdded = !template.allowDuplicate
          && Boolean(source)
          && localWidgets.some((widget) => widget.config?.source === source);
        return {
          key: template.key,
          icon: template.icon,
          label: alreadyAdded ? `${template.label}（已添加）` : template.label,
          disabled: alreadyAdded,
          onClick: () => addWidgetFromTemplate(template),
        };
      })
    : WIDGET_TYPE_OPTIONS.map((opt) => ({
        key: opt.type,
        icon: opt.icon,
        label: opt.label,
        onClick: () => addWidget(opt.type),
      }));

  const containerHeight = useMemo(() => {
    if (localWidgets.length === 0) return 300;
    const maxY = Math.max(...localWidgets.map((w) => w.y + w.h));
    return maxY * (WIDGET_HEIGHT + GAP);
  }, [localWidgets]);

  const colWidth = useMemo(() => {
    // 容器宽度还没量到时统一按 0 处理：此时不渲染组件，
    // 否则会先用「每列 100px」算出 4800px 的组件宽度，图表按这个宽度初始化后
    // 容器收窄也不会缩回来（切换视图时折线被拉长、右侧被裁掉就是这个原因）。
    if (!containerWidth) return 0;
    return (containerWidth - (GRID_COLS - 1) * GAP) / GRID_COLS;
  }, [containerWidth]);

  const getWidgetStyle = (widget: DashboardWidgetConfig): React.CSSProperties => {
    const left = widget.x * (colWidth + GAP);
    const top = widget.y * (WIDGET_HEIGHT + GAP);
    const width = widget.w * colWidth + (widget.w - 1) * GAP;
    const height = widget.h * WIDGET_HEIGHT + (widget.h - 1) * GAP;
    return {
      position: 'absolute',
      left,
      top,
      width,
      height,
      cursor: draggingId === widget.id ? 'grabbing' : (editable ? 'grab' : 'default'),
      zIndex: draggingId === widget.id || resizingId === widget.id ? 100 : 1,
    };
  };

  return (
    <div>
      {editable && showAddButton && (
        <div style={{ marginBottom: 12, textAlign: 'right' }}>
          <Dropdown menu={{ items: addMenuItems }} placement="bottomRight">
            <Button type="primary" icon={<PlusOutlined />}>
              添加组件
            </Button>
          </Dropdown>
        </div>
      )}

      <div
        ref={containerRef}
        className="dashboard-grid-container"
        style={{
          position: 'relative',
          height: containerHeight,
          minHeight: 300,
          backgroundImage: 'none',
        }}
      >
        {containerWidth > 0 && localWidgets.map((widget) => (
          <div
            key={widget.id}
            className={`dashboard-widget-shell dashboard-widget-shell-${widget.type}`}
            data-widget-type={widget.type}
            style={getWidgetStyle(widget)}
            onMouseEnter={(e) => {
              if (!editable) return;
              const actions = e.currentTarget.querySelector('.widget-actions') as HTMLElement;
              const resizeHandle = e.currentTarget.querySelector('.widget-resize-handle') as HTMLElement;
              const dragHandle = e.currentTarget.querySelector('.widget-drag-handle') as HTMLElement;
              if (actions) actions.style.opacity = '1';
              if (resizeHandle) resizeHandle.style.opacity = '1';
              if (dragHandle) dragHandle.style.opacity = '1';
            }}
            onMouseLeave={(e) => {
              if (!editable) return;
              const actions = e.currentTarget.querySelector('.widget-actions') as HTMLElement;
              const resizeHandle = e.currentTarget.querySelector('.widget-resize-handle') as HTMLElement;
              const dragHandle = e.currentTarget.querySelector('.widget-drag-handle') as HTMLElement;
              if (actions) actions.style.opacity = '0';
              if (resizeHandle && resizingId !== widget.id) resizeHandle.style.opacity = '0';
              if (dragHandle && draggingId !== widget.id) dragHandle.style.opacity = '0';
            }}
          >
            {editable && (
              <div
                className="widget-drag-handle"
                onMouseDown={(e) => startDrag(e, widget.id)}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 12,
                  cursor: 'grab',
                  zIndex: 20,
                  opacity: 0,
                  transition: 'opacity 0.2s',
                  background: 'linear-gradient(to bottom, color-mix(in srgb, var(--servhub-primary) 18%, transparent), transparent)',
                  borderTopLeftRadius: 8,
                  borderTopRightRadius: 8,
                }}
              />
            )}
            {editable && (
              <div
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  zIndex: 10,
                  opacity: 0,
                  transition: 'opacity 0.2s',
                  background: 'rgba(255,255,255,0.9)',
                  borderRadius: 4,
                  padding: 2,
                  boxShadow: '0 1px 4px rgba(0,0,0,0.1)',
                }}
                className="widget-actions"
              >
                <Space size={4}>
                  <Tooltip title="拖动">
                    <Button
                      size="small"
                      type="text"
                      icon={<DragOutlined />}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        startDrag(e, widget.id);
                      }}
                      style={{ cursor: 'grab' }}
                    />
                  </Tooltip>
                  <Tooltip title="配置">
                    <Button
                      size="small"
                      type="text"
                      icon={<SettingOutlined />}
                      onClick={() => openEditModal(widget)}
                    />
                  </Tooltip>
                  <Tooltip title="删除">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => removeWidget(widget.id)}
                    />
                  </Tooltip>
                </Space>
              </div>
            )}
            <div style={{ height: '100%' }}>
              {renderWidget(widget)}
            </div>
            {editable && (
              <div
                className="widget-resize-handle"
                onMouseDown={(e) => startResize(e, widget.id)}
                style={{
                  position: 'absolute',
                  right: 0,
                  bottom: 0,
                  width: 26,
                  height: 26,
                  cursor: 'nwse-resize',
                  zIndex: 25,
                  opacity: resizingId === widget.id ? 1 : 0,
                  transition: 'opacity 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Tooltip title="调整组件大小" placement="topRight">
                  <Button
                    aria-label="调整组件大小"
                    size="small"
                    icon={<ArrowsAltOutlined />}
                    style={{
                      width: 26,
                      height: 26,
                      minWidth: 26,
                      padding: 0,
                      color: '#1677ff',
                      cursor: 'nwse-resize',
                      borderColor: '#67e8f9',
                      borderRadius: '6px 0 7px 0',
                      background: 'var(--servhub-fill-info)',
                      boxShadow: '-1px -1px 5px rgba(22, 119, 255,0.16)',
                    }}
                  />
                </Tooltip>
              </div>
            )}
          </div>
        ))}

        {localWidgets.length === 0 && (
          <Card
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 300,
            }}
            styles={{ body: {
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
            } }}
          >
            <AppstoreOutlined style={{ fontSize: 48, color: '#d9d9d9', marginBottom: 16 }} />
            <p style={{ color: '#999', marginBottom: 16 }}>暂无组件，请使用上方“添加组件”按钮</p>
            {editable && showAddButton && (
              <Dropdown menu={{ items: addMenuItems }} placement="bottom">
                <Button type="primary" icon={<PlusOutlined />}>
                  添加组件
                </Button>
              </Dropdown>
            )}
          </Card>
        )}
      </div>

      <Modal
        title="组件配置"
        open={editModalOpen}
        onCancel={() => {
          setEditModalOpen(false);
          setEditingWidget(null);
        }}
        onOk={handleEditSave}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        width={560}
      >
        <Form form={editForm} layout="vertical">
          <Form.Item name="title" label="组件标题" rules={[{ required: true }]}>
            <Input placeholder="请输入组件标题" />
          </Form.Item>
          <Form.Item label="组件类型">
            <ServhubSelect
              disabled
              value={editingWidget?.type}
              options={WIDGET_TYPE_OPTIONS.map((o) => ({ value: o.type, label: o.label }))}
            />
          </Form.Item>

          {showDataConfiguration && editingWidget?.type === 'table' && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="列显隐 / 顺序 / 排序"
              description="保存后在这张表格右上角的「列设置」里调整：勾选控制显隐、上下箭头调整顺序、点排序图标可设默认排序，也可以直接点击表头排序。"
            />
          )}

          {showDataConfiguration && editingWidget?.type !== 'table' && editingWidget?.type !== 'summary' && (
            <>
              <Form.Item
                name="metricField"
                label="指标字段"
                tooltip="图表展示的数值字段，如 GMV、订单量、点击量等"
              >
                <ServhubSelect
                  allowClear
                  placeholder="选择指标字段（仅显示数值类型字段）"
                  showSearch
                  optionFilterProp="label"
                  options={metricFieldOptions}
                />
              </Form.Item>

              {editingWidget?.type === 'kpi' && (
                <>
                  <Form.Item
                    name="metricCalcType"
                    label="计算方式"
                    tooltip="选择指标的计算方式"
                    rules={[{ required: true, message: '请选择计算方式' }]}
                  >
                    <ServhubSelect
                      placeholder="选择计算方式"
                      options={[
                        { label: '求和 (SUM)', value: 'sum' },
                        { label: '计数 (COUNT)', value: 'count' },
                        { label: '平均值 (AVG)', value: 'avg' },
                        { label: '最大值 (MAX)', value: 'max' },
                        { label: '最小值 (MIN)', value: 'min' },
                        { label: '公式 (Formula)', value: 'formula' },
                      ]}
                    />
                  </Form.Item>

                  <Form.Item
                    noStyle
                    shouldUpdate={(prev, cur) => prev.metricCalcType !== cur.metricCalcType}
                  >
                    {({ getFieldValue }) => {
                      const showFormula = getFieldValue('metricCalcType') === 'formula';
                      if (!showFormula) return null;
                      const insertAtCursor = (fragment: string) => {
                        const textarea = formulaInputRef.current;
                        const current = formulaDraft;
                        if (!textarea) {
                          const next = current + fragment;
                          setFormulaDraft(next);
                          editForm.setFieldValue('formula', next);
                          return;
                        }
                        const start = textarea.selectionStart ?? current.length;
                        const end = textarea.selectionEnd ?? current.length;
                        const next = current.slice(0, start) + fragment + current.slice(end);
                        setFormulaDraft(next);
                        editForm.setFieldValue('formula', next);
                        const caret = start + fragment.length;
                        requestAnimationFrame(() => {
                          textarea.focus();
                          textarea.setSelectionRange(caret, caret);
                        });
                      };
                      const currentFields = metricFieldOptions;
                      const operators: Array<{ label: string; symbol: string; danger?: boolean }> = [
                        { label: '+', symbol: ' + ' },
                        { label: '-', symbol: ' - ' },
                        { label: '×', symbol: ' * ' },
                        { label: '÷', symbol: ' / ' },
                        { label: '(', symbol: '(' },
                        { label: ')', symbol: ')' },
                        { label: '%', symbol: '* 0.01' },
                        { label: '清除', symbol: '__CLEAR__', danger: true },
                      ];
                      return (
                        <Form.Item
                          label="计算公式"
                          tooltip="用字段名 + 运算符写公式，例：=总成交金额 * 0.85 / 成交订单"
                          required
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {operators.map((op) => (
                                <Button
                                  key={op.label}
                                  size="small"
                                  type={op.danger ? 'default' : 'dashed'}
                                  danger={op.danger}
                                  style={{ minWidth: 34 }}
                                  onClick={() => {
                                    if (op.symbol === '__CLEAR__') {
                                      setFormulaDraft('');
                                      editForm.setFieldValue('formula', '');
                                    } else {
                                      insertAtCursor(op.symbol);
                                    }
                                  }}
                                >
                                  {op.label}
                                </Button>
                              ))}
                            </div>
                            <div>
                              <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 4 }}>
                                可用字段（点一下插入公式）：
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                {currentFields.length === 0 ? (
                                  <span style={{ fontSize: 12, color: '#bfbfbf' }}>暂无数值字段</span>
                                ) : (
                                  currentFields.map((field) => (
                                    <Button
                                      key={field.value}
                                      size="small"
                                      type="dashed"
                                      style={{ fontSize: 12, height: 24 }}
                                      onClick={() => insertAtCursor(field.label)}
                                    >
                                      {field.label}
                                    </Button>
                                  ))
                                )}
                              </div>
                            </div>
                            <Input.TextArea
                              ref={(ref) => {
                                formulaInputRef.current = ref?.resizableTextArea?.textArea ?? null;
                              }}
                              value={formulaDraft}
                              onChange={(e) => {
                                setFormulaDraft(e.target.value);
                                editForm.setFieldValue('formula', e.target.value);
                              }}
                              placeholder="=字段A * 系数 + 字段B"
                              rows={3}
                              spellCheck={false}
                            />
                            <div style={{ fontSize: 12, color: '#8c8c8c' }}>
                              提示：点击上面的字段 / 运算符按钮即可快速构建公式；支持括号和小数；以 = 开头可选。
                            </div>
                          </div>
                        </Form.Item>
                      );
                    }}
                  </Form.Item>
                </>
              )}

              {editingWidget?.type === 'kpi' && (
                <>
                  <Row gutter={12}>
                    <Col span={15}>
                      <Form.Item
                        name="valueFormat"
                        label="显示格式"
                        tooltip="卡片数值的展示方式；百分比请区分「比例值」和「已是百分数」两种口径"
                      >
                        <ServhubSelect
                          allowClear
                          placeholder="自动（默认）"
                          options={KPI_VALUE_FORMAT_OPTIONS.map((item) => ({
                            value: item.value,
                            label: item.label,
                          }))}
                        />
                      </Form.Item>
                    </Col>
                    <Col span={9}>
                      <Form.Item
                        name="valueDecimals"
                        label="小数位"
                        tooltip="留空按格式默认：百分比/金额 2 位，其它沿用自动判断"
                      >
                        <InputNumber
                          min={0}
                          max={6}
                          style={{ width: '100%' }}
                          placeholder="自动"
                        />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Form.Item
                    noStyle
                    shouldUpdate={(prev, cur) => prev.valueFormat !== cur.valueFormat}
                  >
                    {({ getFieldValue }) => (getFieldValue('valueFormat') === 'custom' ? (
                      <Row gutter={12}>
                        <Col span={12}>
                          <Form.Item name="valuePrefix" label="数值前缀">
                            <Input placeholder="如 ¥、$" maxLength={8} />
                          </Form.Item>
                        </Col>
                        <Col span={12}>
                          <Form.Item name="valueSuffix" label="数值后缀">
                            <Input placeholder="如 元、单、%" maxLength={8} />
                          </Form.Item>
                        </Col>
                      </Row>
                    ) : null)}
                  </Form.Item>
                </>
              )}

              {editingWidget?.type === 'kpi' && (
                <Form.Item name="color" label="卡片颜色">
                  <ColorPicker showText format="hex" />
                </Form.Item>
              )}

              {(editingWidget?.type === 'line' ||
                editingWidget?.type === 'bar' ||
                editingWidget?.type === 'pie' ||
                editingWidget?.type === 'horizontalBar' ||
                editingWidget?.type === 'area' ||
                editingWidget?.type === 'stackedBar') && (
                <Form.Item
                  name="groupField"
                  label="分组字段"
                  tooltip="按此字段分组展示，如主体名称、渠道等"
                >
                  <ServhubSelect
                    allowClear
                    placeholder="选择分组字段（仅显示文本类型字段）"
                    showSearch
                    optionFilterProp="label"
                    options={dimFieldOptions}
                  />
                </Form.Item>
              )}
            </>
          )}

          {editingWidget?.type === 'summary' && (
            <>
              <Divider>总结设置</Divider>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message="默认零配置可用"
                description="内置规则会直接读取当前筛选后显示的数据，自动生成范围说明、核心指标、趋势、结构与异常要点，不依赖任何 AI。开启 AI 增强后，系统复用「AI 设置」里已配置的模型生成解读；模型不可用或未配置时会自动回退到内置结论。"
              />
              <Form.Item name="summaryMode" label="分析引擎">
                <ServhubSelect
                  options={[
                    { value: 'local', label: '内置规则分析（无需 AI）' },
                    { value: 'ai', label: 'AI 增强解读（需已配置模型）' },
                  ]}
                />
              </Form.Item>
              <Form.Item
                name="summaryFocus"
                label="重点方向"
                tooltip="决定结论与建议部分优先强调哪一类发现，完整要点仍会全部列出"
              >
                <ServhubSelect
                  options={[
                    { value: 'overview', label: '综合概览' },
                    { value: 'trend', label: '趋势变化' },
                    { value: 'structure', label: '结构分布' },
                    { value: 'anomaly', label: '异常波动' },
                  ]}
                />
              </Form.Item>
            </>
          )}

          {editingWidget && ['line', 'bar', 'horizontalBar', 'area', 'stackedBar', 'pie'].includes(editingWidget.type) && (
            <Form.Item
              name="showDataLabels"
              label="显示数据标签"
              valuePropName="checked"
              tooltip="在柱子 / 折线点 / 扇区上直接显示数值；看板快照导出为静态图片后也能看到实际数据。0 值不显示。"
            >
              <Switch />
            </Form.Item>
          )}

          {editingWidget?.type === 'line' && (
            <Form.Item
              name="fixedLast7Days"
              label="固定显示近 7 天（T-1）"
              valuePropName="checked"
              tooltip="开启后该折线图不受全局日期筛选影响，始终按日显示昨天（T-1）往前 7 天的数据，适合放在每日例会看板上不用手动调日期。"
            >
              <Switch />
            </Form.Item>
          )}

          <Divider>组件位置与尺寸</Divider>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="widgetX"
                label="X 位置（列）"
                tooltip={`组件左上角所在的列，从 0 开始，最小步长 ${GRID_STEP}`}
                rules={[
                  { required: true, message: '请输入 X 位置' },
                  {
                    validator: (_, v) => {
                      const n = Number(v);
                      if (isNaN(n) || n < 0 || n >= GRID_COLS) {
                        return Promise.reject(new Error(`范围 0-${GRID_COLS - 1}`));
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <InputNumber
                  min={0}
                  max={GRID_COLS - 1}
                  step={GRID_STEP}
                  style={{ width: '100%' }}
                  addonBefore="第"
                  addonAfter={`列 / ${GRID_COLS}`}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="widgetY"
                label="Y 位置（行）"
                tooltip={`组件左上角所在的行，从 0 开始，最小步长 ${GRID_STEP}`}
                rules={[
                  { required: true, message: '请输入 Y 位置' },
                  {
                    validator: (_, v) => {
                      const n = Number(v);
                      if (isNaN(n) || n < 0) {
                        return Promise.reject(new Error('不能小于 0'));
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <InputNumber
                  min={0}
                  step={GRID_STEP}
                  style={{ width: '100%' }}
                  addonBefore="第"
                  addonAfter="行"
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="widgetWidth"
                label="宽度（列数）"
                tooltip={`共 ${GRID_COLS} 列，每列约 ${Math.round((1200 - (GRID_COLS - 1) * GAP) / GRID_COLS)}px，最小步长 ${GRID_STEP}；也可以直接拖拽卡片右下角调整`}
                rules={[
                  { required: true, message: '请输入宽度' },
                  {
                    validator: (_, v) => {
                      const n = Number(v);
                      const minWidth = editingWidget
                        ? WIDGET_MIN_SIZE[editingWidget.type].w
                        : MIN_W;
                      if (isNaN(n) || n < minWidth || n > GRID_COLS) {
                        return Promise.reject(new Error(`范围 ${minWidth}-${GRID_COLS}`));
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <InputNumber
                  min={editingWidget ? WIDGET_MIN_SIZE[editingWidget.type].w : MIN_W}
                  max={GRID_COLS}
                  step={GRID_STEP}
                  style={{ width: '100%' }}
                  addonBefore="宽"
                  addonAfter={`列 / ${GRID_COLS}`}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="widgetHeight"
                label="高度（行数）"
                tooltip={`每行 ${WIDGET_HEIGHT}px，最小步长 ${GRID_STEP}`}
                rules={[
                  { required: true, message: '请输入高度' },
                  {
                    validator: (_, v) => {
                      const n = Number(v);
                      const minHeight = editingWidget
                        ? WIDGET_MIN_SIZE[editingWidget.type].h
                        : MIN_H;
                      if (isNaN(n) || n < minHeight) {
                        return Promise.reject(new Error(`最小 ${minHeight} 行`));
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <InputNumber
                  min={editingWidget ? WIDGET_MIN_SIZE[editingWidget.type].h : MIN_H}
                  step={GRID_STEP}
                  style={{ width: '100%' }}
                  addonBefore="高"
                  addonAfter={`行 (${WIDGET_HEIGHT}px/行)`}
                />
              </Form.Item>
            </Col>
          </Row>

          {showDataConfiguration && editingWidget?.type !== 'summary' && (
            <>
              <Divider>数据筛选条件</Divider>
              <FieldFilter
                fields={availableFields}
                value={widgetFilters}
                onChange={setWidgetFilters}
                loadOptions={loadFilterOptions}
              />
            </>
          )}
        </Form>
      </Modal>
    </div>
  );
}
