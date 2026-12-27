import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  DatePicker,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Spin,
  Switch,
  message,
} from 'antd';
import dayjs from 'dayjs';
import {
  ArrowLeftOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
  ShareAltOutlined,
  UndoOutlined,
  VerticalAlignTopOutlined,
} from '@ant-design/icons';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { BoardDetail, BoardWidget, ChartSummary, FieldMeta, TableSummary } from './types';
import {
  BOARD_BACKGROUNDS,
  CANVAS_PRESETS,
  getBoardTheme,
} from './themes';
import { ThemeSelect } from './ThemePicker';
import { BOARD_COMPONENT_GROUPS, chartTypeLabel } from './constants';
import { formatTime } from './format';
import BoardRenderer, { WidgetCard } from './BoardRenderer';
import ChartTypeIcon from './ChartTypeIcon';
import {
  SlicerFilterContext,
  SlicerFilterMap,
  getCompositeChildren,
} from './BoardWidgets';

interface DragState {
  mode: 'move' | 'resize';
  id: string;
  startX: number;
  startY: number;
  orig: { x: number; y: number; w: number; h: number };
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

let widgetSeed = 0;
function nextWidgetId(): string {
  widgetSeed += 1;
  return `w_${Date.now().toString(36)}${widgetSeed}${Math.random().toString(36).slice(2, 5)}`;
}

export default function BoardDesigner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [description, setDescription] = useState('');
  const [width, setWidth] = useState(1440);
  const [height, setHeight] = useState(900);
  const [theme, setTheme] = useState('classic');
  const [background, setBackground] = useState('');
  const [widgets, setWidgets] = useState<BoardWidget[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [charts, setCharts] = useState<ChartSummary[]>([]);
  const [chartsLoading, setChartsLoading] = useState(false);
  const [chartSearch, setChartSearch] = useState('');
  const [addingId, setAddingId] = useState<string | null>(null);
  const [scale, setScale] = useState(0.5);
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [tableFieldCache, setTableFieldCache] = useState<Record<string, FieldMeta[]>>({});
  const [slicerFilters, setSlicerFilters] = useState<SlicerFilterMap>({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const visitedRef = useRef(false);

  const currentTheme = useMemo(() => getBoardTheme(theme), [theme]);
  const slicerContextValue = useMemo(() => ({
    filters: slicerFilters,
    setFilter: (tableId: string, field: string, values: any[]) => {
      setSlicerFilters((prev) => ({
        ...prev,
        [tableId]: { ...(prev[tableId] || {}), [field]: values },
      }));
    },
  }), [slicerFilters]);

  const applyBoard = useCallback((detail: BoardDetail) => {
    const nextWidgets = Array.isArray(detail.content?.widgets) ? detail.content.widgets : [];
    const nextDesc = detail.description ?? '';
    const nextBg = detail.background ?? '';
    const nextTheme = detail.theme || 'classic';
    setBoard(detail);
    setNameDraft(detail.name);
    setDescription(nextDesc);
    setWidth(detail.width);
    setHeight(detail.height);
    setTheme(nextTheme);
    setBackground(nextBg);
    setWidgets(nextWidgets);
    setSelectedId((prev) => (prev && nextWidgets.some((widget) => widget.id === prev) ? prev : null));
    setSavedKey(JSON.stringify({
      name: detail.name,
      description: nextDesc,
      width: detail.width,
      height: detail.height,
      theme: nextTheme,
      background: nextBg,
      widgets: nextWidgets,
    }));
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const detail = await biCenterApi.getBoard(id);
      applyBoard(detail);
      setLoadError(null);
      if (!visitedRef.current) {
        visitedRef.current = true;
        biCenterApi.touchVisit({ resourceType: 'board', resourceId: id }).catch(() => undefined);
      }
    } catch (e) {
      setLoadError(errorText(e, '看板加载失败'));
    } finally {
      setLoading(false);
    }
  }, [id, applyBoard]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadCharts = useCallback(() => {
    setChartsLoading(true);
    biCenterApi.listCharts()
      .then((rows) => setCharts(rows))
      .catch((e) => message.error(errorText(e, '图表列表加载失败')))
      .finally(() => setChartsLoading(false));
  }, []);

  useEffect(() => {
    loadCharts();
  }, [loadCharts]);

  useEffect(() => {
    biCenterApi.listTables()
      .then((rows) => setTables(Array.isArray(rows) ? rows : []))
      .catch(() => undefined);
  }, []);

  // 画布按容器宽度等比缩放
  const hasBoard = Boolean(board);
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return undefined;
    const update = () => {
      const available = node.clientWidth - 28;
      if (available > 0) setScale(clamp(available / width, 0.15, 1));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width, hasBoard]);

  const currentKey = useMemo(() => JSON.stringify({
    name: nameDraft.trim(),
    description: description.trim(),
    width,
    height,
    theme,
    background: background.trim(),
    widgets,
  }), [nameDraft, description, width, height, theme, background, widgets]);
  const dirty = savedKey !== null && currentKey !== savedKey;

  // Delete / Backspace 删除选中组件（输入框聚焦时不响应）
  useEffect(() => {
    if (!selectedId) return undefined;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      const target = event.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      event.preventDefault();
      setWidgets((prev) => prev.filter((widget) => widget.id !== selectedId));
      setSelectedId(null);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedId]);

  const selected = useMemo(
    () => widgets.find((widget) => widget.id === selectedId) ?? null,
    [widgets, selectedId],
  );

  // ── 组件增删改 ──────────────────────────────────────────────
  const patchWidget = (widgetId: string, patch: Partial<BoardWidget>) => {
    setWidgets((prev) => prev.map((widget) => {
      if (widget.id !== widgetId) return widget;
      const next = { ...widget, ...patch };
      next.w = clamp(Math.round(Number(next.w) || 100), 80, width);
      next.h = clamp(Math.round(Number(next.h) || 60), 60, height);
      next.x = clamp(Math.round(Number(next.x) || 0), 0, Math.max(0, width - next.w));
      next.y = clamp(Math.round(Number(next.y) || 0), 0, Math.max(0, height - next.h));
      if (next.name !== undefined) next.name = next.name.slice(0, 80);
      return next;
    }));
  };

  const removeWidget = (widgetId: string) => {
    setWidgets((prev) => prev.filter((widget) => widget.id !== widgetId));
    setSelectedId((prev) => (prev === widgetId ? null : prev));
  };

  // ── 选中组件的属性（含组件库专属配置） ──────────────────────
  const selectedStyle = (selected?.style || {}) as Record<string, any>;
  const patchSelectedStyle = (patch: Record<string, any>) => {
    if (!selected) return;
    patchWidget(selected.id, { style: { ...(selected.style || {}), ...patch } });
  };
  const selectedTableId = typeof selectedStyle.tableId === 'string' ? selectedStyle.tableId : '';
  const selectedTableFields = selectedTableId ? (tableFieldCache[selectedTableId] || []) : [];
  useEffect(() => {
    if (!selectedTableId || tableFieldCache[selectedTableId]) return;
    biCenterApi.getTable(selectedTableId)
      .then((detail) => setTableFieldCache((prev) => ({ ...prev, [selectedTableId]: detail.fields || [] })))
      .catch(() => undefined);
  }, [selectedTableId, tableFieldCache]);

  const duplicateWidget = (widgetId: string) => {
    const source = widgets.find((widget) => widget.id === widgetId);
    if (!source) return;
    const copy: BoardWidget = {
      ...source,
      id: nextWidgetId(),
      x: clamp(source.x + 24, 0, Math.max(0, width - source.w)),
      y: clamp(source.y + 24, 0, Math.max(0, height - source.h)),
      query: JSON.parse(JSON.stringify(source.query)),
      style: JSON.parse(JSON.stringify(source.style ?? {})),
    };
    setWidgets((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  };

  const bringToFront = (widgetId: string) => {
    setWidgets((prev) => {
      const target = prev.find((widget) => widget.id === widgetId);
      if (!target) return prev;
      return [...prev.filter((widget) => widget.id !== widgetId), target];
    });
  };

  const computeWidgetSize = (chartType: string) => {
    switch (chartType) {
      case 'indicator':
        return { w: 480, h: 140 };
      case 'table':
        return { w: 620, h: 320 };
      case 'pivot':
        return { w: 680, h: 340 };
      case 'gauge':
        return { w: 360, h: 280 };
      case 'pie':
      case 'ring':
      case 'rose':
      case 'funnel':
      case 'radar':
        return { w: 420, h: 320 };
      case 'ranking':
      case 'progress':
      case 'nps':
        return { w: 420, h: 320 };
      case 'wordCloud':
        return { w: 480, h: 320 };
      case 'calendar':
        return { w: 480, h: 380 };
      case 'gantt':
      case 'kanban':
        return { w: 720, h: 360 };
      case 'gallery':
        return { w: 560, h: 360 };
      case 'text':
        return { w: 360, h: 120 };
      case 'image':
        return { w: 320, h: 220 };
      case 'button':
        return { w: 200, h: 90 };
      case 'countdown':
        return { w: 380, h: 150 };
      case 'slicer':
        return { w: 280, h: 190 };
      case 'ai':
        return { w: 480, h: 300 };
      case 'composite':
        return { w: 640, h: 360 };
      default:
        return { w: 680, h: 340 };
    }
  };

  /** 在画布空白处为指定尺寸寻找位置（优先放在现有组件下方，放不下再扫描空白） */
  const findCanvasPlacement = (w: number, h: number) => {
    let x = 16;
    let crowded = false;
    const maxBottom = widgets.reduce((max, item) => Math.max(max, item.y + item.h), 0);
    let y = widgets.length === 0 ? 16 : maxBottom + 12;
    if (y + h > height - 16) {
      const gap = 12;
      const overlaps = (px: number, py: number) =>
        widgets.some(
          (item) =>
            px < item.x + item.w + gap &&
            px + w + gap > item.x &&
            py < item.y + item.h + gap &&
            py + h + gap > item.y,
        );
      let placed = false;
      for (let py = 16; py <= height - h - 16 && !placed; py += 24) {
        for (let px = 16; px <= width - w - 16; px += 24) {
          if (!overlaps(px, py)) {
            x = px;
            y = py;
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        y = Math.max(16, height - h - 16);
        crowded = true;
      }
    }
    return { x, y, crowded };
  };

  // ── 组件库：直接添加看板内容组件 ────────────────────────────
  const addBoardComponent = (type: string) => {
    if (!board) return;
    if (widgets.length >= 80) {
      message.warning('单个看板最多放置 80 个组件');
      return;
    }
    const label = chartTypeLabel(type);
    const sameCount = widgets.filter((item) => item.chartType === type).length;
    const name = sameCount > 0 ? `${label} ${sameCount + 1}` : label;
    let style: Record<string, any> = {};
    let showTitle = true;
    switch (type) {
      case 'text':
        style = { text: '标题文本\n支持多行文字，选中后在右侧属性中修改内容、字号与颜色。', fontSize: 18, align: 'left', bold: true };
        showTitle = false;
        break;
      case 'image':
        style = { src: '', fit: 'cover', radius: 8 };
        showTitle = false;
        break;
      case 'button':
        style = { label: '查看详情', href: '', variant: 'primary', newTab: true };
        showTitle = false;
        break;
      case 'countdown':
        style = { targetTime: dayjs().add(7, 'day').format('YYYY-MM-DD HH:mm:ss'), finishText: '活动已结束' };
        showTitle = false;
        break;
      case 'slicer':
        style = { tableId: '', tableField: '', tableName: '', fieldLabel: '' };
        showTitle = true;
        break;
      case 'ai':
        style = { tableId: '', tableName: '', question: '' };
        showTitle = true;
        break;
      case 'composite':
        style = { children: [], padding: 0, border: true };
        showTitle = false;
        break;
      default:
        return;
    }
    const size = computeWidgetSize(type);
    const w = clamp(size.w, 120, Math.max(120, width - 32));
    const h = clamp(size.h, 60, Math.max(60, height - 32));
    const { x, y, crowded } = findCanvasPlacement(w, h);
    const widget: BoardWidget = {
      id: nextWidgetId(),
      name,
      chartType: type as BoardWidget['chartType'],
      query: { tableId: '', dimensions: [], measures: [] },
      style,
      showTitle,
      x,
      y,
      w,
      h,
    };
    setWidgets((prev) => [...prev, widget]);
    setSelectedId(widget.id);
    message.success(crowded ? `已添加「${label}」，画布空间不足，请拖动组件调整位置` : `已添加「${label}」到画布`);
  };

  const addWidgetFromChart = async (chart: ChartSummary, parentCompositeId?: string) => {
    if (!board) return;
    if (!parentCompositeId && widgets.length >= 80) {
      message.warning('单个看板最多放置 80 个组件');
      return;
    }
    const parentComposite = parentCompositeId
      ? widgets.find((item) => item.id === parentCompositeId && item.chartType === 'composite')
      : undefined;
    if (parentCompositeId && !parentComposite) return;
    setAddingId(chart.id);
    try {
      const detail = await biCenterApi.getChart(chart.id);
      const size = computeWidgetSize(detail.chartType);
      const baseQuery = detail.config?.query ?? { tableId: detail.tableId };
      const baseWidget: BoardWidget = {
        id: nextWidgetId(),
        chartId: detail.id,
        name: detail.name,
        chartType: detail.chartType,
        query: { ...JSON.parse(JSON.stringify(baseQuery)), tableId: detail.tableId },
        style: JSON.parse(JSON.stringify(detail.config?.style ?? {})),
        showTitle: true,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
      };

      // 组合布局：作为子组件放入容器内部，按容器坐标系自动寻找空位
      if (parentComposite) {
        const children = getCompositeChildren(parentComposite);
        if (children.length >= 40) {
          message.warning('单个组合布局最多放入 40 个组件');
          return;
        }
        const w = clamp(size.w, 120, Math.max(120, parentComposite.w - 16));
        const h = clamp(size.h, 80, Math.max(80, parentComposite.h - 16));
        const gap = 8;
        const overlapsChild = (px: number, py: number) =>
          children.some(
            (item) =>
              px < item.x + item.w + gap &&
              px + w + gap > item.x &&
              py < item.y + item.h + gap &&
              py + h + gap > item.y,
          );
        let px = gap;
        let py = gap;
        let placed = false;
        for (let scanY = gap; scanY <= parentComposite.h - h - gap && !placed; scanY += 12) {
          for (let scanX = gap; scanX <= parentComposite.w - w - gap; scanX += 12) {
            if (!overlapsChild(scanX, scanY)) {
              px = scanX;
              py = scanY;
              placed = true;
              break;
            }
          }
        }
        if (!placed) {
          const maxChildBottom = children.reduce((max, item) => Math.max(max, item.y + item.h), 0);
          py = clamp(maxChildBottom + gap, gap, Math.max(gap, parentComposite.h - h - gap));
          px = gap;
        }
        const child: BoardWidget = { ...baseWidget, x: px, y: py, w, h };
        setWidgets((prev) => prev.map((item) => {
          if (item.id !== parentComposite.id) return item;
          return {
            ...item,
            style: { ...(item.style || {}), children: [...getCompositeChildren(item), child] },
          };
        }));
        message.success(`已把「${detail.name}」加入组合布局`);
        return;
      }

      const w = clamp(size.w, 160, Math.max(160, width - 32));
      const h = clamp(size.h, 100, Math.max(100, height - 32));
      const { x, y, crowded } = findCanvasPlacement(w, h);
      const widget: BoardWidget = { ...baseWidget, x, y, w, h };
      setWidgets((prev) => [...prev, widget]);
      setSelectedId(widget.id);
      message.success(
        crowded
          ? `已添加「${detail.name}」，画布空间不足，请拖动组件调整位置`
          : `已添加「${detail.name}」到画布`,
      );
    } catch (e) {
      message.error(errorText(e, '添加图表失败'));
    } finally {
      setAddingId(null);
    }
  };

  /** 取消组合：把子组件按画布绝对坐标还原为独立组件 */
  const ungroupWidget = (composite: BoardWidget) => {
    const children = getCompositeChildren(composite);
    setWidgets((prev) => {
      const idx = prev.findIndex((item) => item.id === composite.id);
      const placed = children.map((child) => {
        const w = clamp(child.w, 80, width);
        const h = clamp(child.h, 60, height);
        return {
          ...child,
          id: nextWidgetId(),
          x: clamp(composite.x + child.x, 0, Math.max(0, width - w)),
          y: clamp(composite.y + child.y, 0, Math.max(0, height - h)),
          w,
          h,
        };
      });
      const next = prev.filter((item) => item.id !== composite.id);
      next.splice(idx < 0 ? next.length : idx, 0, ...placed);
      return next;
    });
    setSelectedId(null);
    message.success(`已取消组合，还原 ${children.length} 个子组件`);
  };

  // ── 画布设置 ────────────────────────────────────────────────
  const resizeCanvas = (nextWidth: number, nextHeight: number) => {
    const safeW = clamp(Math.round(nextWidth), 320, 7680);
    const safeH = clamp(Math.round(nextHeight), 240, 4320);
    setWidth(safeW);
    setHeight(safeH);
    setWidgets((prev) => prev.map((widget) => {
      const w = Math.min(widget.w, safeW);
      const h = Math.min(widget.h, safeH);
      return {
        ...widget,
        w,
        h,
        x: clamp(widget.x, 0, Math.max(0, safeW - w)),
        y: clamp(widget.y, 0, Math.max(0, safeH - h)),
      };
    }));
  };

  // ── 拖拽与缩放 ──────────────────────────────────────────────
  const beginDrag = (event: React.PointerEvent, widget: BoardWidget, mode: 'move' | 'resize') => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持指针捕获的环境
    }
    setSelectedId(widget.id);
    dragRef.current = {
      mode,
      id: widget.id,
      startX: event.clientX,
      startY: event.clientY,
      orig: { x: widget.x, y: widget.y, w: widget.w, h: widget.h },
    };
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (event.clientX - drag.startX) / scale;
    const dy = (event.clientY - drag.startY) / scale;
    setWidgets((prev) => prev.map((widget) => {
      if (widget.id !== drag.id) return widget;
      if (drag.mode === 'move') {
        return {
          ...widget,
          x: clamp(Math.round(drag.orig.x + dx), 0, Math.max(0, width - widget.w)),
          y: clamp(Math.round(drag.orig.y + dy), 0, Math.max(0, height - widget.h)),
        };
      }
      const maxW = Math.max(80, width - widget.x);
      const maxH = Math.max(60, height - widget.y);
      return {
        ...widget,
        w: clamp(Math.round(drag.orig.w + dx), Math.min(100, maxW), maxW),
        h: clamp(Math.round(drag.orig.h + dy), Math.min(60, maxH), maxH),
      };
    }));
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  // ── 保存 / 发布 / 恢复 ──────────────────────────────────────
  const persist = async (publishAfter: boolean) => {
    if (!id || !board) return;
    const name = nameDraft.trim();
    if (!name) {
      message.warning('请填写看板名称');
      return;
    }
    if (publishAfter) setPublishing(true);
    else setSaving(true);
    try {
      const updated = await biCenterApi.updateBoard(id, {
        name,
        description: description.trim(),
        width,
        height,
        theme,
        background: background.trim(),
        content: { widgets },
      });
      if (publishAfter) {
        const published = await biCenterApi.publishBoard(id);
        applyBoard(published);
        message.success(`已发布 v${published.version}，分享链接将展示本次发布的内容`);
      } else {
        applyBoard(updated);
        message.success('草稿已保存');
      }
    } catch (e) {
      message.error(errorText(e, publishAfter ? '发布失败' : '保存失败'));
    } finally {
      setSaving(false);
      setPublishing(false);
    }
  };

  const restorePublished = async () => {
    if (!id) return;
    try {
      const restored = await biCenterApi.restoreBoard(id);
      applyBoard(restored);
      message.success('已恢复为上一次发布的内容');
    } catch (e) {
      message.error(errorText(e, '恢复失败'));
    }
  };

  const filteredCharts = useMemo(() => {
    const keyword = chartSearch.trim().toLowerCase();
    if (!keyword) return charts;
    return charts.filter((chart) =>
      chart.name.toLowerCase().includes(keyword)
      || (chart.tableName || '').toLowerCase().includes(keyword));
  }, [charts, chartSearch]);

  const presetValue = useMemo(() => {
    const hit = CANVAS_PRESETS.find((preset) => preset.width === width && preset.height === height);
    return hit ? `${hit.width}x${hit.height}` : undefined;
  }, [width, height]);

  if (loading && !board) {
    return (
      <div className="bic-page">
        <div className="bic-loading-block"><Spin tip="正在加载看板..." /></div>
      </div>
    );
  }

  if (loadError || !board) {
    return (
      <div className="bic-page">
        <Alert
          type="error"
          showIcon
          message={loadError || '看板不存在或已被删除'}
          action={<Button size="small" onClick={() => navigate('/bi-center/boards')}>返回看板列表</Button>}
        />
      </div>
    );
  }

  return (
    <div className="bic-page">
      <div className="bic-designer-head">
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/bi-center/boards')}>返回</Button>
        <Input
          className="bic-designer-name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          maxLength={80}
          placeholder="看板名称"
        />
        <span className="bic-tag is-primary">{board.kind === 'screen' ? '数据大屏' : '仪表板'}</span>
        {!board.isPublished ? (
          <span className="bic-tag">未发布</span>
        ) : (
          <>
            <span className="bic-tag is-green">已发布 v{board.version}</span>
            {board.hasDraftChanges && <span className="bic-tag is-warn">发布后有草稿改动</span>}
          </>
        )}
        {dirty && <span className="bic-tag is-warn">未保存</span>}
        <span className="bic-inline-note" style={{ whiteSpace: 'nowrap' }}>
          {board.publishedAt ? `上次发布 ${formatTime(board.publishedAt)}` : '尚未发布，分享前需先发布'}
        </span>
        <div style={{ flex: 1 }} />
        <Button icon={<ShareAltOutlined />} onClick={() => navigate(`/bi-center/shares?boardId=${board.id}&create=1`)}>分享管理</Button>
        <Button icon={<SaveOutlined />} loading={saving} disabled={publishing} onClick={() => persist(false)}>保存草稿</Button>
        <Button type="primary" icon={<CloudUploadOutlined />} loading={publishing} disabled={saving} onClick={() => persist(true)}>
          发布
        </Button>
      </div>

      <div className="bic-board-editor">
        {/* 左：图表列表 + 组件库 */}
        <div className="bic-panel bic-board-side">
          <div className="bic-panel-head">
            <span>{selected?.chartType === 'composite' ? '添加到组合布局' : '添加图表'}</span>
            <small>{filteredCharts.length} / {charts.length}</small>
          </div>
          <div className="bic-panel-body">
            {selected?.chartType === 'composite' && (
              <div className="bic-composite-target-tip">
                当前选中组合布局「{selected.name}」，点击下方图表会加入其中
              </div>
            )}
            <Input
              size="small"
              allowClear
              prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
              placeholder="搜索图表名称或数据集"
              value={chartSearch}
              onChange={(e) => setChartSearch(e.target.value)}
            />
            {chartsLoading && charts.length === 0 ? (
              <div className="bic-empty" style={{ padding: '20px 0' }}><Spin size="small" /></div>
            ) : (
              <div className="bic-chart-pick-list">
                {filteredCharts.map((chart) => (
                  <button
                    type="button"
                    key={chart.id}
                    className="bic-chart-pick"
                    disabled={addingId === chart.id}
                    onClick={() => addWidgetFromChart(
                      chart,
                      selected?.chartType === 'composite' ? selected.id : undefined,
                    )}
                  >
                    <ChartTypeIcon type={chart.chartType} size={20} />
                    <span className="bic-chart-pick-main">
                      <span className="bic-chart-pick-name">{chart.name}</span>
                      <span className="bic-chart-pick-sub">
                        {chartTypeLabel(chart.chartType)} · {chart.tableName || '数据集'}
                      </span>
                    </span>
                    <PlusOutlined style={{ color: 'var(--bic-primary)', fontSize: 12 }} />
                  </button>
                ))}
                {filteredCharts.length === 0 && (
                  <div className="bic-ds-empty">
                    {charts.length === 0
                      ? '还没有图表，请先到「图表」页面创建'
                      : '没有匹配的图表'}
                  </div>
                )}
              </div>
            )}
            <div className="bic-ds-hint">
              点击图表即可添加到画布。组件保存的是图表当时的查询与样式副本，不会随原图表后续修改自动变化。
            </div>

            <div className="bic-ds-block" style={{ paddingTop: 10, borderTop: '1px solid var(--bic-border)' }}>
              <div className="bic-ds-title"><span>内容组件</span><span>7</span></div>
              {BOARD_COMPONENT_GROUPS.map((group) => (
                <div key={group.label} style={{ marginBottom: 8 }}>
                  <div className="bic-component-group-label">{group.label}</div>
                  <div className="bic-component-grid">
                    {group.types.map((type) => (
                      <button
                        type="button"
                        key={type}
                        className="bic-component-btn"
                        title={chartTypeLabel(type)}
                        onClick={() => addBoardComponent(type)}
                      >
                        <ChartTypeIcon type={type} size={20} />
                        <span>{chartTypeLabel(type)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="bic-ds-hint">
                文本 / 图片 / 按钮 / 倒计时 / 切片器 / 智能体 / 组合布局可直接拖到画布，选中后在右侧配置属性。切片器可联动筛选同数据集的其他组件。
              </div>
            </div>
          </div>
        </div>

        {/* 中：画布舞台 */}
        <div
          className="bic-board-center"
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div className="bic-board-stage-tools">
            <span>画布 {width} × {height}</span>
            <span>缩放 {Math.round(scale * 100)}%</span>
            <span>组件 {widgets.length} / 80</span>
            <span>拖动组件移动 · 拖动右下角手柄缩放 · Delete 删除选中组件</span>
            <div style={{ flex: 1 }} />
            <Button size="small" icon={<ReloadOutlined />} onClick={() => setRefreshKey((key) => key + 1)}>刷新数据</Button>
            <Button size="small" icon={<EyeOutlined />} onClick={() => setPreviewOpen(true)}>预览画布</Button>
            {board.isPublished && (
              <Popconfirm
                title="恢复已发布版本"
                description="将丢弃当前草稿内容，恢复为上次发布时的看板内容，确定继续吗？"
                okText="恢复"
                cancelText="取消"
                onConfirm={restorePublished}
              >
                <Button size="small" icon={<UndoOutlined />}>恢复已发布</Button>
              </Popconfirm>
            )}
          </div>

          <div
            className="bic-board-stage-scroll"
            ref={scrollRef}
            onPointerDown={() => setSelectedId(null)}
          >
            <SlicerFilterContext.Provider value={slicerContextValue}>
            <div style={{ width: width * scale, height: height * scale, position: 'relative' }}>
              <div
                className="bic-stage"
                style={{
                  width,
                  height,
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  transform: `scale(${scale})`,
                  background: background || currentTheme.canvas,
                }}
              >
                {widgets.map((widget, index) => (
                  <div
                    key={widget.id}
                    className={`bic-stage-widget${selectedId === widget.id ? ' is-selected' : ''}`}
                    style={{ left: widget.x, top: widget.y, width: widget.w, height: widget.h, zIndex: index + 1 }}
                    onPointerDown={(event) => beginDrag(event, widget, 'move')}
                  >
                    <span className="bic-stage-widget-badge">
                      {widget.name} · {widget.w}×{widget.h}
                    </span>
                    <WidgetCard widget={widget} theme={currentTheme} refreshKey={refreshKey} compact />
                    <span
                      className="bic-stage-widget-handle"
                      title="拖动调整组件大小"
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        beginDrag(event, widget, 'resize');
                      }}
                    />
                  </div>
                ))}
                {widgets.length === 0 && (
                  <div className="bic-board-empty" style={{ color: currentTheme.muted }}>
                    从左侧点击图表或内容组件放入画布；拖动组件调整位置，拖动右下角手柄调整大小
                  </div>
                )}
              </div>
            </div>
            </SlicerFilterContext.Provider>
          </div>
        </div>

        {/* 右：画布设置 / 组件属性 */}
        <div className="bic-panel bic-board-side-right">
          <div className="bic-panel-head">
            <span>{selected ? '组件属性' : '画布设置'}</span>
            {selected && <small>{chartTypeLabel(selected.chartType)}</small>}
          </div>
          <div className="bic-panel-body">
            {selected ? (
              <>
                <div className="bic-prop-list">
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">显示标题</span>
                    <Switch
                      size="small"
                      checked={selected.showTitle !== false}
                      onChange={(checked) => patchWidget(selected.id, { showTitle: checked })}
                    />
                  </div>
                </div>
                <div className="bic-form-row">
                  <label className="bic-form-label">组件标题</label>
                  <Input
                    size="small"
                    value={selected.name}
                    maxLength={80}
                    onChange={(e) => patchWidget(selected.id, { name: e.target.value })}
                  />
                </div>
                <div className="bic-form-row">
                  <label className="bic-form-label">组件背景</label>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <Input
                      size="small"
                      value={selected.background || ''}
                      placeholder="留空跟随主题"
                      onChange={(e) => patchWidget(selected.id, { background: e.target.value || undefined })}
                    />
                    {selected.background && (
                      <Button size="small" onClick={() => patchWidget(selected.id, { background: undefined })}>清除</Button>
                    )}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
                  {([
                    ['X', 'x', 0],
                    ['Y', 'y', 0],
                    ['宽', 'w', 80],
                    ['高', 'h', 60],
                  ] as Array<[string, 'x' | 'y' | 'w' | 'h', number]>).map(([label, key, min]) => (
                    <div className="bic-form-row" key={key}>
                      <label className="bic-form-label">{label}</label>
                      <InputNumber
                        size="small"
                        min={min}
                        max={key === 'x' ? Math.max(0, width - selected.w) : key === 'y' ? Math.max(0, height - selected.h) : key === 'w' ? width : height}
                        value={selected[key]}
                        style={{ width: '100%' }}
                        onChange={(value) => {
                          if (typeof value === 'number') patchWidget(selected.id, { [key]: value } as Partial<BoardWidget>);
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="bic-ds-hint">位置与尺寸使用画布设计坐标（px），画布在屏幕上会按容器宽度整体等比缩放。</div>

                {/* 组件专属属性 */}
                {selected.chartType === 'text' && (
                  <>
                    <div className="bic-form-row">
                      <label className="bic-form-label">文本内容</label>
                      <Input.TextArea
                        value={selectedStyle.text || ''}
                        rows={4}
                        maxLength={1000}
                        placeholder="输入要展示的文字，支持换行"
                        onChange={(e) => patchSelectedStyle({ text: e.target.value })}
                      />
                    </div>
                    <div className="bic-prop-list">
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">字号</span>
                        <InputNumber
                          size="small"
                          min={10}
                          max={72}
                          style={{ width: 100 }}
                          value={Number(selectedStyle.fontSize) || 16}
                          onChange={(value) => patchSelectedStyle({ fontSize: typeof value === 'number' ? value : undefined })}
                        />
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">文字颜色</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <input
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(selectedStyle.color || '') ? selectedStyle.color : '#1f2329'}
                            onChange={(e) => patchSelectedStyle({ color: e.target.value })}
                            style={{ width: 26, height: 24, padding: 0, border: '1px solid var(--bic-border)', borderRadius: 4, background: 'transparent', cursor: 'pointer' }}
                          />
                          <Input
                            size="small"
                            style={{ width: 92 }}
                            value={selectedStyle.color || ''}
                            placeholder="跟随主题"
                            maxLength={20}
                            onChange={(e) => patchSelectedStyle({ color: e.target.value || undefined })}
                          />
                        </div>
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">对齐方式</span>
                        <Select
                          size="small"
                          style={{ width: 100 }}
                          value={selectedStyle.align || 'left'}
                          onChange={(value) => patchSelectedStyle({ align: value })}
                          options={[
                            { value: 'left', label: '左对齐' },
                            { value: 'center', label: '居中' },
                            { value: 'right', label: '右对齐' },
                          ]}
                        />
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">加粗</span>
                        <Switch size="small" checked={Boolean(selectedStyle.bold)} onChange={(checked) => patchSelectedStyle({ bold: checked })} />
                      </div>
                    </div>
                  </>
                )}

                {selected.chartType === 'image' && (
                  <>
                    <div className="bic-form-row">
                      <label className="bic-form-label">图片地址</label>
                      <Input
                        size="small"
                        value={selectedStyle.src || ''}
                        placeholder="https://... 图片 URL"
                        onChange={(e) => patchSelectedStyle({ src: e.target.value })}
                      />
                    </div>
                    <div className="bic-prop-list">
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">填充方式</span>
                        <Select
                          size="small"
                          style={{ width: 100 }}
                          value={selectedStyle.fit || 'cover'}
                          onChange={(value) => patchSelectedStyle({ fit: value })}
                          options={[
                            { value: 'cover', label: '裁剪铺满' },
                            { value: 'contain', label: '完整显示' },
                            { value: 'fill', label: '拉伸铺满' },
                          ]}
                        />
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">圆角</span>
                        <InputNumber
                          size="small"
                          min={0}
                          max={64}
                          style={{ width: 100 }}
                          value={Number(selectedStyle.radius) || 0}
                          onChange={(value) => patchSelectedStyle({ radius: typeof value === 'number' ? value : 0 })}
                        />
                      </div>
                    </div>
                    <div className="bic-ds-hint">支持 http(s) 图片地址或站内相对路径（如 /uploads/xxx.png）。</div>
                  </>
                )}

                {selected.chartType === 'button' && (
                  <>
                    <div className="bic-form-row">
                      <label className="bic-form-label">按钮文字</label>
                      <Input
                        size="small"
                        value={selectedStyle.label || ''}
                        maxLength={20}
                        placeholder="查看详情"
                        onChange={(e) => patchSelectedStyle({ label: e.target.value })}
                      />
                    </div>
                    <div className="bic-form-row">
                      <label className="bic-form-label">跳转链接</label>
                      <Input
                        size="small"
                        value={selectedStyle.href || ''}
                        placeholder="https://... 或 /bi-center/boards"
                        onChange={(e) => patchSelectedStyle({ href: e.target.value })}
                      />
                    </div>
                    <div className="bic-prop-list">
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">按钮样式</span>
                        <Select
                          size="small"
                          style={{ width: 100 }}
                          value={selectedStyle.variant || 'primary'}
                          onChange={(value) => patchSelectedStyle({ variant: value })}
                          options={[
                            { value: 'primary', label: '主色按钮' },
                            { value: 'default', label: '描边按钮' },
                            { value: 'ghost', label: '文字按钮' },
                          ]}
                        />
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">新窗口打开</span>
                        <Switch size="small" checked={selectedStyle.newTab !== false} onChange={(checked) => patchSelectedStyle({ newTab: checked })} />
                      </div>
                    </div>
                  </>
                )}

                {selected.chartType === 'countdown' && (
                  <>
                    <div className="bic-form-row">
                      <label className="bic-form-label">目标时间</label>
                      <DatePicker
                        size="small"
                        showTime={{ format: 'HH:mm:ss' }}
                        format="YYYY-MM-DD HH:mm:ss"
                        style={{ width: '100%' }}
                        value={selectedStyle.targetTime && dayjs(selectedStyle.targetTime).isValid() ? dayjs(selectedStyle.targetTime) : null}
                        onChange={(value) => patchSelectedStyle({ targetTime: value ? value.format('YYYY-MM-DD HH:mm:ss') : undefined })}
                      />
                    </div>
                    <div className="bic-form-row">
                      <label className="bic-form-label">结束文案</label>
                      <Input
                        size="small"
                        value={selectedStyle.finishText || ''}
                        maxLength={30}
                        placeholder="活动已结束"
                        onChange={(e) => patchSelectedStyle({ finishText: e.target.value })}
                      />
                    </div>
                    <div className="bic-ds-hint">组件每秒实时刷新剩余天 / 时 / 分 / 秒，到达目标时间后显示结束文案。</div>
                  </>
                )}

                {selected.chartType === 'slicer' && (
                  <>
                    <div className="bic-form-row">
                      <label className="bic-form-label">数据集</label>
                      <Select
                        size="small"
                        style={{ width: '100%' }}
                        placeholder="选择数据集"
                        value={selectedStyle.tableId || undefined}
                        onChange={(value) => {
                          const table = tables.find((item) => item.id === value);
                          patchSelectedStyle({
                            tableId: value,
                            tableName: table?.name || '',
                            tableField: '',
                            fieldLabel: '',
                          });
                        }}
                        options={tables.map((item) => ({ value: item.id, label: item.name }))}
                      />
                    </div>
                    <div className="bic-form-row">
                      <label className="bic-form-label">筛选字段</label>
                      <Select
                        size="small"
                        style={{ width: '100%' }}
                        placeholder={selectedTableId ? '选择字段' : '请先选择数据集'}
                        disabled={!selectedTableId}
                        showSearch
                        optionFilterProp="label"
                        value={selectedStyle.tableField || undefined}
                        onChange={(value) => {
                          const field = selectedTableFields.find((item) => item.name === value);
                          patchSelectedStyle({ tableField: value, fieldLabel: field?.displayName || value });
                        }}
                        options={selectedTableFields
                          .filter((field) => field.visible !== false)
                          .map((field) => ({ value: field.name, label: `${field.displayName}（${field.name}）` }))}
                      />
                    </div>
                    <div className="bic-ds-hint">
                      切片器会列出所选字段的全部去重值，点击值即可联动筛选同一数据集的其他组件；再次点击取消，点「全部」清空筛选。
                    </div>
                  </>
                )}

                {selected.chartType === 'ai' && (
                  <>
                    <div className="bic-form-row">
                      <label className="bic-form-label">分析数据集</label>
                      <Select
                        size="small"
                        style={{ width: '100%' }}
                        placeholder="选择数据集"
                        value={selectedStyle.tableId || undefined}
                        onChange={(value) => {
                          const table = tables.find((item) => item.id === value);
                          patchSelectedStyle({ tableId: value, tableName: table?.name || '' });
                        }}
                        options={tables.map((item) => ({ value: item.id, label: item.name }))}
                      />
                    </div>
                    <div className="bic-form-row">
                      <label className="bic-form-label">提问 / 分析要求</label>
                      <Input.TextArea
                        value={selectedStyle.question || ''}
                        rows={3}
                        maxLength={500}
                        placeholder="例如：概括这份数据的核心情况，并给出 3 条可执行的运营建议"
                        onChange={(e) => patchSelectedStyle({ question: e.target.value })}
                      />
                    </div>
                    <div className="bic-ds-hint">
                      预留空时使用默认问题。已在「系统设置 → AI 设置」配置大模型时调用模型生成，否则自动返回本地统计摘要（合计 / 均值 / 分布 / 趋势）。
                    </div>
                  </>
                )}

                {selected.chartType === 'composite' && (
                  <>
                    <div className="bic-prop-list">
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">显示边框</span>
                        <Switch size="small" checked={selectedStyle.border !== false} onChange={(checked) => patchSelectedStyle({ border: checked })} />
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">内边距</span>
                        <InputNumber
                          size="small"
                          min={0}
                          max={32}
                          style={{ width: 100 }}
                          value={Number(selectedStyle.padding) || 0}
                          onChange={(value) => patchSelectedStyle({ padding: typeof value === 'number' ? value : 0 })}
                        />
                      </div>
                      <div className="bic-prop-row">
                        <span className="bic-prop-label">子组件</span>
                        <span className="bic-inline-note">{getCompositeChildren(selected).length} 个</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <Button
                        size="small"
                        disabled={getCompositeChildren(selected).length === 0}
                        onClick={() => ungroupWidget(selected)}
                      >
                        取消组合
                      </Button>
                    </div>
                    <div className="bic-ds-hint">
                      保持选中本组合布局，点击左侧图表即可加入其中；组件整体拖动与缩放。取消组合后子组件会按原位置还原为独立组件，可单独调整。
                    </div>
                  </>
                )}

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Button size="small" icon={<CopyOutlined />} onClick={() => duplicateWidget(selected.id)}>复制组件</Button>
                  <Button size="small" icon={<VerticalAlignTopOutlined />} onClick={() => bringToFront(selected.id)}>置顶</Button>
                  <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeWidget(selected.id)}>删除组件</Button>
                </div>
              </>
            ) : (
              <>
                <div className="bic-prop-list">
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">尺寸预设</span>
                    <Select
                      size="small"
                      style={{ width: 168 }}
                      value={presetValue}
                      placeholder="自定义"
                      onChange={(value) => {
                        const [w, h] = value.split('x').map((part) => Number(part));
                        if (w && h) resizeCanvas(w, h);
                      }}
                      options={CANVAS_PRESETS.map((preset) => ({
                        value: `${preset.width}x${preset.height}`,
                        label: preset.label,
                      }))}
                    />
                  </div>
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">宽度</span>
                    <InputNumber
                      size="small"
                      min={320}
                      max={7680}
                      value={width}
                      style={{ width: 110 }}
                      onChange={(value) => { if (typeof value === 'number') resizeCanvas(value, height); }}
                    />
                  </div>
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">高度</span>
                    <InputNumber
                      size="small"
                      min={240}
                      max={4320}
                      value={height}
                      style={{ width: 110 }}
                      onChange={(value) => { if (typeof value === 'number') resizeCanvas(width, value); }}
                    />
                  </div>
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">主题风格</span>
                    <ThemeSelect value={theme} onChange={setTheme} width={168} />
                  </div>
                  <div className="bic-prop-row">
                    <span className="bic-prop-label">画布背景</span>
                    <Select
                      size="small"
                      style={{ width: 168 }}
                      value={background}
                      onChange={setBackground}
                      options={BOARD_BACKGROUNDS.map((item) => ({ value: item.value, label: item.label }))}
                    />
                  </div>
                </div>
                <div className="bic-form-row">
                  <label className="bic-form-label">看板说明</label>
                  <Input.TextArea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={2}
                    maxLength={200}
                    placeholder="可选：描述看板用途与更新频率"
                  />
                </div>
                <div className="bic-ds-hint">
                  画布背景留空时会跟随主题画布。选中画布上的组件后，可在此调整标题、背景、位置与尺寸。
                </div>
                <div className="bic-ds-hint">
                  提示：发布后看板内容会快照为已发布版本，分享链接只读取发布快照；修改草稿后需重新发布才会生效。
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <Modal
        open={previewOpen}
        title={`${nameDraft.trim() || board.name} · 画布预览（当前草稿）`}
        width="88vw"
        style={{ maxWidth: 1440, top: 24 }}
        footer={<Button onClick={() => setPreviewOpen(false)}>关闭</Button>}
        onCancel={() => setPreviewOpen(false)}
        destroyOnClose
      >
        <div style={{ padding: '4px 0 8px' }}>
          <BoardRenderer
            content={{ widgets }}
            width={width}
            height={height}
            themeKey={theme}
            background={background || undefined}
            refreshKey={refreshKey}
          />
        </div>
      </Modal>
    </div>
  );
}
