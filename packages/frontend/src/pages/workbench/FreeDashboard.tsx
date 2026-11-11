import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { Button } from 'antd';
import { tenantLocal } from '../../utils/tenantStorage';
import './free-dashboard.css';

const GAP = 10;
const GRID_COLS = 12;
const MIN_W = 180;
const MIN_H = 96;
const STORAGE_KEY = 'workbench:layout:v1';
/** 默认蓝图的画布总高（最后一行 y=1068 + h=310 + 24 留白），首屏直接用它，
    避免 420 → 1402 的高度跳变触发 ResizeObserver 连续回调 */
const DEFAULT_CANVAS_HEIGHT = 1402;

/** 卡片蓝图：横向用 12 栅格定位，纵向用像素定位，生成首屏默认布局 */
export interface DashboardBlueprint {
  id: string;
  label: string;
  /** 起始列 0–11 */
  col: number;
  /** 跨越列数 1–12 */
  span: number;
  /** 距画布顶部 px */
  y: number;
  /** 默认高度 px */
  h: number;
  node: ReactNode;
}

/** 运行态矩形：全部是相对当前画布的 px */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 持久化矩形：x / w 归一化为画布宽度比例，窗口变化时等比还原，不会溢出 */
interface SavedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SavedLayout {
  signature: string;
  rects: Record<string, SavedRect>;
}

type DragState = {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  origin: Rect;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** 画布极窄时收敛最小宽度，避免 clamp 的 min 大于 max 反而把卡片撑出画布 */
function minCardWidth(canvasWidth: number) {
  return Math.min(MIN_W, Math.max(80, canvasWidth));
}

/** 把 px 布局归一化成「横向 0–1 比例 + 纵向 px」基准。
    宽度变化一律从基准重算，而不是拿当前 px 反复乘 ratio，避免浮点误差累积漂移 */
function toBase(rects: Record<string, Rect>, width: number): Record<string, Rect> {
  const out: Record<string, Rect> = {};
  if (!width) return out;
  Object.entries(rects).forEach(([id, rect]) => {
    out[id] = { x: rect.x / width, y: rect.y, w: rect.w / width, h: rect.h };
  });
  return out;
}

function buildDefault(items: DashboardBlueprint[], width: number): Record<string, Rect> {
  const colWidth = (width - GAP * (GRID_COLS - 1)) / GRID_COLS;
  const out: Record<string, Rect> = {};
  items.forEach((item) => {
    const span = clamp(item.span, 1, GRID_COLS);
    out[item.id] = {
      x: item.col * (colWidth + GAP),
      y: item.y,
      w: span * colWidth + (span - 1) * GAP,
      h: item.h,
    };
  });
  return out;
}

function readSaved(): Record<string, SavedRect> | null {
  try {
    const raw = tenantLocal.get(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedLayout;
    if (!parsed || typeof parsed !== 'object' || !parsed.rects) return null;
    // 卡片集合变化时仍复用同 id 的旧位置，新增卡片自动走默认布局
    return parsed.rects;
  } catch {
    return null;
  }
}

/**
 * 工作台自由画布。
 *
 * - 「调整布局」进入编辑态：整张卡片可直接拖动，右下角手柄像素级连续调节宽高；
 *   卡片内容在编辑态禁用交互，但保持渲染，可以实时看到自适应结果。
 * - 退出编辑态后卡片恢复全部业务交互，位置与尺寸保持不变。
 * - 布局按租户隔离存 localStorage；横向量存宽度比例，窗口/侧栏宽度变化等比还原。
 * - 每张卡片是 inline-size container，内部用 @container 做内容自适应，不依赖视口宽度。
 */
export default function FreeDashboard({ items }: { items: DashboardBlueprint[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const signatureRef = useRef(items.map((item) => item.id).join(','));
  signatureRef.current = items.map((item) => item.id).join(',');

  const [rects, setRects] = useState<Record<string, Rect>>({});
  const [ready, setReady] = useState(false);
  // 用 ref 记录初始化状态：避免 ready 变化导致 ResizeObserver 反复重建
  const readyRef = useRef(false);
  const [editing, setEditing] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const widthRef = useRef(0);
  const rectsRef = useRef<Record<string, Rect>>({});
  rectsRef.current = rects;
  const dragRef = useRef<DragState | null>(null);
  const baseRef = useRef<Record<string, Rect>>({});

  const commit = useCallback((next: Record<string, Rect>) => {
    rectsRef.current = next;
    setRects(next);
  }, []);

  /** 用户改动过布局后刷新归一化基准；RO 的等比缩放不刷新，基准保持不变 */
  const syncBase = useCallback((next: Record<string, Rect>) => {
    baseRef.current = toBase(next, widthRef.current);
  }, []);

  const persist = useCallback(() => {
    const currentWidth = widthRef.current;
    if (!currentWidth) return;
    const saved: Record<string, SavedRect> = {};
    Object.entries(rectsRef.current).forEach(([id, rect]) => {
      saved[id] = {
        x: rect.x / currentWidth,
        y: rect.y,
        w: rect.w / currentWidth,
        h: rect.h,
      };
    });
    try {
      tenantLocal.set(
        STORAGE_KEY,
        JSON.stringify({ signature: signatureRef.current, rects: saved } satisfies SavedLayout),
      );
    } catch {
      // 隐私模式 / 配额不足时静默降级为「本次会话有效」
    }
  }, []);

  // 首次拿到真实宽度时生成布局；之后宽度变化按等比缩放横向坐标，避免窄屏溢出。
  // ResizeObserver 只观察画布自身宽度：卡片是 absolute，改 rect 不会反过来改变
  // 画布宽度，因此不存在「缩放 → 宽度变化 → 再缩放」的回环。
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let frame = 0;

    const applyWidth = (nextWidth: number) => {
      if (nextWidth <= 0) return;
      const previous = widthRef.current;
      // 3px 以内的亚像素抖动直接忽略，避免侧栏过渡/字体加载引发的连续重排
      if (previous > 0 && Math.abs(previous - nextWidth) <= 3) return;
      widthRef.current = nextWidth;

      if (!readyRef.current) {
        const mw = minCardWidth(nextWidth);
        const base = buildDefault(itemsRef.current, nextWidth);
        const saved = readSaved();
        if (saved) {
          Object.entries(saved).forEach(([id, value]) => {
            if (!base[id] || !Number.isFinite(value.x) || !Number.isFinite(value.w)) return;
            const x = clamp(value.x * nextWidth, 0, Math.max(0, nextWidth - mw));
            const w = clamp(value.w * nextWidth, mw, nextWidth - x);
            base[id] = { x, y: Math.max(0, value.y), w, h: Math.max(MIN_H, value.h) };
          });
        }
        readyRef.current = true;
        syncBase(base);
        commit(base);
        setReady(true);
        return;
      }

      if (previous > 0) {
        const mw = minCardWidth(nextWidth);
        const scaled: Record<string, Rect> = {};
        let changed = false;
        Object.entries(rectsRef.current).forEach(([id, rect]) => {
          // 从归一化基准重算，而不是拿上一帧 px 乘 ratio：连续 resize 不会漂移
          const base = baseRef.current[id] ?? toBase({ [id]: rect }, previous)[id];
          const x = clamp(base.x * nextWidth, 0, Math.max(0, nextWidth - mw));
          const w = clamp(base.w * nextWidth, mw, nextWidth - x);
          if (Math.abs(x - rect.x) > 0.5 || Math.abs(w - rect.w) > 0.5) changed = true;
          scaled[id] = { x, y: rect.y, w, h: rect.h };
        });
        // 宽度自适应不写盘：持久化里存的是宽度比例，写盘会把当前视口固化下来
        if (changed) commit(scaled);
      }
    };

    // 同一帧内多次 RO 回调合并为一次，避免连续 setRects
    const schedule = (nextWidth: number) => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        applyWidth(nextWidth);
      });
    };

    applyWidth(element.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) schedule(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [commit, syncBase]);

  // 编辑态：pointermove / pointerup 挂在 window 上，指针移出卡片也不会丢失拖拽
  useEffect(() => {
    if (!editing) return;
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const currentWidth = widthRef.current;
      const mw = minCardWidth(currentWidth);
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const { origin } = drag;
      const next: Rect =
        drag.mode === 'move'
          ? {
              x: clamp(origin.x + dx, 0, Math.max(0, currentWidth - origin.w)),
              y: Math.max(0, origin.y + dy),
              w: origin.w,
              h: origin.h,
            }
          : {
              x: origin.x,
              y: origin.y,
              w: clamp(origin.w + dx, mw, Math.max(mw, currentWidth - origin.x)),
              h: Math.max(MIN_H, origin.h + dy),
            };
      const nextRects = { ...rectsRef.current, [drag.id]: next };
      syncBase(nextRects);
      commit(nextRects);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      persist();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [editing, commit, persist, syncBase]);

  const startDrag = (event: ReactPointerEvent<HTMLElement>, id: string, mode: DragState['mode']) => {
    if (!editing) return;
    const rect = rectsRef.current[id];
    if (!rect) return;
    event.preventDefault();
    dragRef.current = {
      id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...rect },
    };
    setActiveId(id);
  };

  const resetLayout = () => {
    const next = buildDefault(itemsRef.current, widthRef.current);
    syncBase(next);
    commit(next);
    persist();
    tenantLocal.remove(STORAGE_KEY);
    setActiveId(null);
  };

  const canvasHeight = ready
    ? Math.max(200, ...Object.values(rects).map((rect) => rect.y + rect.h)) + 24
    : 0;

  return (
    <div className="wb-fd">
      <div className="wb-fd__bar">
        <span className="wb-fd__bar-hint">
          {editing
            ? '布局编辑：拖动卡片任意位置移动，拖右下角可连续调节大小；内容实时自适应'
            : '卡片布局已保存，可随时自由调整'}
        </span>
        {editing && (
          <Button size="small" onClick={resetLayout}>
            恢复默认
          </Button>
        )}
        <Button
          size="small"
          type={editing ? 'primary' : 'default'}
          onClick={() => {
            if (editing) persist();
            setEditing((value) => !value);
            setActiveId(null);
          }}
        >
          {editing ? '完成' : '调整布局'}
        </Button>
      </div>

      <div
        ref={containerRef}
        className={`wb-fd__canvas${editing ? ' is-editing' : ''}`}
        style={{ height: ready ? canvasHeight : DEFAULT_CANVAS_HEIGHT }}
      >
        {ready &&
          items.map((item) => {
            const rect = rects[item.id];
            if (!rect) return null;
            return (
              <div
                key={item.id}
                data-wb-card={item.id}
                className={`wb-fd__item${editing ? ' is-editing' : ''}${activeId === item.id ? ' is-active' : ''}`}
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.w,
                  height: rect.h,
                  zIndex: activeId === item.id ? 3 : 1,
                }}
                onPointerDown={(event) => startDrag(event, item.id, 'move')}
              >
                <div className="wb-fd__content">{item.node}</div>
                {editing && (
                  <>
                    <span className="wb-fd__grip" aria-hidden />
                    <span className="wb-fd__tag" aria-hidden>
                      {item.label} · {Math.round(rect.w)} × {Math.round(rect.h)}
                    </span>
                    <span
                      className="wb-fd__resizer"
                      aria-hidden
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        startDrag(event, item.id, 'resize');
                      }}
                    />
                  </>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
}
