import { useEffect } from 'react';

/**
 * 表格列宽全局增强（无需改动各页面 <Table>）：
 * - 拖动表头右侧边缘：调整该列宽度，其余列宽保持不变，表格出现横向滚动而不是挤压别的列
 * - 双击表头右侧边缘：按表头 + 单元格内容自适应列宽
 * - 列宽按「页面路由 + 表头」持久化到 localStorage，刷新/切换页签后保留
 * 实现方式是在 document 级别代理指针事件并直接写 colgroup <col> 宽度，覆盖全站所有 antd Table（含弹窗、抽屉里的表格）。
 */

const STORAGE_KEY = 'servhub:table-col-widths:v1';
const EDGE_HIT = 6;
const MIN_COL_WIDTH = 48;
const MAX_COL_WIDTH = 2000;
const MAX_AUTOFIT_WIDTH = 640;

type StoredMap = Record<string, number[]>;

let stored: StoredMap | null = null;

function getStored(): StoredMap {
  if (stored) return stored;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    stored = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as StoredMap) : {};
  } catch {
    stored = {};
  }
  return stored;
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(getStored()));
  } catch {
    /* 存储不可用时仅本次会话生效 */
  }
}

function leafHeaders(table: HTMLTableElement): HTMLTableCellElement[] {
  const head = table.querySelector('thead.ant-table-thead');
  if (!head) return [];
  const rows = Array.from((head as HTMLTableSectionElement).rows);
  if (rows.length !== 1) return [];
  return Array.from(rows[0].cells).filter((cell): cell is HTMLTableCellElement => cell instanceof HTMLTableCellElement);
}

function tableCols(table: HTMLTableElement): HTMLTableColElement[] {
  return Array.from(table.querySelectorAll('colgroup > col'));
}

function headerLabel(table: HTMLTableElement): string {
  return leafHeaders(table)
    .map((th) => (th.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24))
    .join('|');
}

/** 路由 + 表头签名 + 同页同名表序号，作为列宽存储 key */
function tableKey(table: HTMLTableElement): string {
  const label = headerLabel(table);
  const base = `${window.location.pathname}${window.location.search}::${label}`;
  const all = Array.from(document.querySelectorAll<HTMLTableElement>('.ant-table table'));
  let index = 0;
  for (const other of all) {
    if (other === table) break;
    if (headerLabel(other) === label) index += 1;
  }
  return index ? `${base}#${index}` : base;
}

function hasFixedColumns(table: HTMLTableElement) {
  return Boolean(table.querySelector('.ant-table-cell-fix-left, .ant-table-cell-fix-right'));
}

/** 列宽变化后同步 antd 固定列（fixed: left/right）的 sticky 偏移 */
function recalcFixedOffsets(table: HTMLTableElement, widths: number[]) {
  if (!hasFixedColumns(table)) return;
  const rows = Array.from(table.querySelectorAll('tr'));
  for (const row of rows) {
    const cells = Array.from(row.children).filter(
      (el): el is HTMLTableCellElement => el instanceof HTMLTableCellElement,
    );
    if (!cells.length) continue;
    let left = 0;
    let col = 0;
    for (const cell of cells) {
      const span = cell.colSpan || 1;
      if (cell.classList.contains('ant-table-cell-fix-left')) {
        const value = `${Math.round(left)}px`;
        if (cell.style.left !== value) cell.style.left = value;
      }
      for (let i = 0; i < span; i += 1) left += widths[col + i] ?? 0;
      col += span;
    }
    let right = 0;
    let colR = widths.length;
    for (let i = cells.length - 1; i >= 0; i -= 1) {
      const cell = cells[i];
      const span = cell.colSpan || 1;
      if (cell.classList.contains('ant-table-cell-fix-right')) {
        const value = `${Math.round(right)}px`;
        if (cell.style.right !== value) cell.style.right = value;
      }
      for (let j = 0; j < span; j += 1) {
        colR -= 1;
        right += widths[colR] ?? 0;
      }
    }
  }
}

/** 把一组像素列宽写到 colgroup / table 上；返回是否有实际改动 */
function applyWidths(table: HTMLTableElement, widths: number[]): boolean {
  const cols = tableCols(table);
  if (!cols.length || cols.length !== widths.length) return false;
  if (widths.some((w) => !Number.isFinite(w) || w <= 0)) return false;
  let total = 0;
  let changed = false;
  cols.forEach((col, i) => {
    const px = Math.round(widths[i]);
    total += px;
    const value = `${px}px`;
    if (col.style.width !== value) {
      col.style.width = value;
      changed = true;
    }
    if (col.style.minWidth !== value) {
      col.style.minWidth = value;
      changed = true;
    }
    if (col.style.maxWidth !== value) {
      col.style.maxWidth = value;
      changed = true;
    }
  });
  const totalValue = `${Math.round(total)}px`;
  if (table.style.tableLayout !== 'fixed') {
    table.style.tableLayout = 'fixed';
    changed = true;
  }
  if (table.style.width !== totalValue) {
    table.style.width = totalValue;
    changed = true;
  }
  if (table.style.minWidth !== '100%') {
    // 列宽总和小于容器时仍撑满卡片，避免右侧留白；大于容器时由 width 生效并出现横向滚动
    table.style.minWidth = '100%';
    changed = true;
  }
  recalcFixedOffsets(table, widths.map((w) => Math.round(w)));
  return changed;
}

function applyStoredToTable(table: HTMLTableElement) {
  const widths = getStored()[tableKey(table)];
  if (!widths) return;
  applyWidths(table, widths);
}

function currentHeaderWidths(headers: HTMLTableCellElement[]): number[] {
  return headers.map((th) => Math.round(th.getBoundingClientRect().width));
}

// ---------- 文本宽度估算（双击自适应用） ----------
let measureCanvas: HTMLCanvasElement | null = null;
let measureCtx: CanvasRenderingContext2D | null = null;

function measureText(text: string, font: string): number {
  if (!text) return 0;
  if (!measureCanvas) {
    measureCanvas = document.createElement('canvas');
    measureCtx = measureCanvas.getContext('2d');
  }
  if (!measureCtx) return text.length * 12;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function fontOf(style: CSSStyleDeclaration) {
  return `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
}

function paddingX(style: CSSStyleDeclaration) {
  return (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
}

/** 按表头 + 可见行内容估算一列合适的像素宽度 */
function computeAutoFitWidth(table: HTMLTableElement, headers: HTMLTableCellElement[], index: number): number {
  const headCell = headers[index];
  const headStyle = getComputedStyle(headCell);
  let max = measureText((headCell.textContent || '').replace(/\s+/g, ' ').trim(), fontOf(headStyle)) + paddingX(headStyle) + 16;
  if (headCell.querySelector('.ant-checkbox, .ant-radio')) max = Math.max(max, 40);
  const sorterCount = headCell.querySelectorAll('.ant-table-column-sorter, .ant-table-filter-trigger').length;
  max += sorterCount * 22;

  const rows = table.querySelectorAll<HTMLTableRowElement>('tbody > tr');
  let scanned = 0;
  for (const row of rows) {
    if (row.classList.contains('ant-table-placeholder') || row.classList.contains('ant-table-measure-row')) continue;
    const cells = Array.from(row.children).filter(
      (el): el is HTMLTableCellElement => el instanceof HTMLTableCellElement,
    );
    let col = 0;
    let target: HTMLTableCellElement | null = null;
    for (const cell of cells) {
      const span = cell.colSpan || 1;
      if (col === index) {
        target = cell;
        break;
      }
      col += span;
      if (col > index) break;
    }
    scanned += 1;
    if (scanned > 80) break;
    if (!target || target.colSpan > 1) continue;
    const cs = getComputedStyle(target);
    const text = (target.innerText || target.textContent || '').replace(/\s+/g, ' ').trim();
    let content = measureText(text, fontOf(cs));
    const tags = target.querySelectorAll('.ant-tag').length;
    if (tags) content += tags * 12;
    const avatars = target.querySelectorAll('.ant-avatar').length;
    if (avatars) content += avatars * 28;
    const buttons = target.querySelectorAll('.ant-btn, button').length;
    if (buttons) content = Math.max(content, buttons * 32 + 12);
    if (target.querySelector('input[type="checkbox"], input[type="radio"]')) content = Math.max(content, 24);
    if (target.querySelector('.ant-progress, .ant-slider')) content = Math.max(content, 120);
    if (target.querySelector('.ant-image, img')) content = Math.max(content, 64);
    max = Math.max(max, content + paddingX(cs) + 16);
  }
  return Math.min(MAX_AUTOFIT_WIDTH, Math.max(MIN_COL_WIDTH, Math.ceil(max)));
}

// ---------- 拖动 / 双击边缘交互 ----------
interface DragState {
  table: HTMLTableElement;
  headers: HTMLTableCellElement[];
  index: number;
  startX: number;
  startWidth: number;
  widths: number[];
  key: string;
  moved: boolean;
}

let dragging: DragState | null = null;
let hoverTh: HTMLTableCellElement | null = null;
let guide: HTMLDivElement | null = null;
let suppressClickUntil = 0;

function isEdge(th: HTMLTableCellElement, clientX: number) {
  const rect = th.getBoundingClientRect();
  return clientX <= rect.right && rect.right - clientX <= EDGE_HIT;
}

function showGuide(th: HTMLTableCellElement) {
  const table = th.closest('table');
  if (!(table instanceof HTMLTableElement)) return;
  const thRect = th.getBoundingClientRect();
  const tableRect = table.getBoundingClientRect();
  if (!guide) {
    guide = document.createElement('div');
    guide.className = 'servhub-col-resize-guide';
    document.body.appendChild(guide);
  }
  const top = Math.max(tableRect.top, thRect.top, 0);
  const bottom = Math.min(tableRect.bottom, window.innerHeight);
  const height = Math.max(thRect.height, bottom - top);
  guide.style.display = 'block';
  guide.style.left = `${Math.round(thRect.right)}px`;
  guide.style.top = `${Math.round(top)}px`;
  guide.style.height = `${Math.round(height)}px`;
}

function hideGuide() {
  if (guide) guide.style.display = 'none';
  if (hoverTh) {
    hoverTh.classList.remove('servhub-col-edge');
    hoverTh = null;
  }
}

function suppressClicks() {
  suppressClickUntil = Date.now() + 400;
}

function findHeaderAt(target: EventTarget | null, clientX: number) {
  if (!(target instanceof Element)) return null;
  const th = target.closest('th.ant-table-cell');
  if (!(th instanceof HTMLTableCellElement)) return null;
  if (th.colSpan > 1 || th.rowSpan > 1) return null;
  const table = th.closest('table');
  if (!(table instanceof HTMLTableElement)) return null;
  const headers = leafHeaders(table);
  if (!headers.includes(th)) return null;
  if (tableCols(table).length !== headers.length) return null;
  if (!isEdge(th, clientX)) return null;
  return { th, table, headers };
}

function onPointerMove(e: PointerEvent) {
  if (dragging) {
    const { table, headers, index, startX, startWidth, widths } = dragging;
    const next = Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, Math.round(startWidth + e.clientX - startX)));
    if (next !== widths[index]) {
      widths[index] = next;
      applyWidths(table, widths);
      dragging.moved = true;
    }
    showGuide(headers[index]);
    return;
  }
  const hit = findHeaderAt(e.target, e.clientX);
  if (!hit) {
    hideGuide();
    return;
  }
  if (hoverTh !== hit.th) {
    if (hoverTh) hoverTh.classList.remove('servhub-col-edge');
    hoverTh = hit.th;
    hoverTh.classList.add('servhub-col-edge');
  }
  showGuide(hit.th);
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0 || e.pointerType === 'touch') return;
  const hit = findHeaderAt(e.target, e.clientX);
  if (!hit) return;
  const { th, table, headers } = hit;
  const widths = currentHeaderWidths(headers);
  if (widths.some((w) => w <= 0)) return;
  e.preventDefault();
  e.stopPropagation();
  suppressClicks();
  const index = headers.indexOf(th);
  dragging = {
    table,
    headers,
    index,
    startX: e.clientX,
    startWidth: widths[index],
    widths,
    key: tableKey(table),
    moved: false,
  };
  document.documentElement.classList.add('servhub-col-resizing');
  showGuide(th);
}

function finishDrag() {
  if (!dragging) return;
  const state = dragging;
  dragging = null;
  document.documentElement.classList.remove('servhub-col-resizing');
  if (state.moved) {
    const map = getStored();
    map[state.key] = state.widths.map((w) => Math.round(w));
    persist();
  }
}

function onPointerUp() {
  finishDrag();
}

function onDoubleClick(e: MouseEvent) {
  if (e.button !== 0) return;
  const hit = findHeaderAt(e.target, e.clientX);
  if (!hit) return;
  e.preventDefault();
  e.stopPropagation();
  suppressClicks();
  const { table, headers } = hit;
  const widths = currentHeaderWidths(headers);
  if (widths.some((w) => w <= 0)) return;
  const index = headers.indexOf(hit.th);
  widths[index] = computeAutoFitWidth(table, headers, index);
  applyWidths(table, widths);
  const map = getStored();
  map[tableKey(table)] = widths;
  persist();
  hideGuide();
}

function onScrollOrResize() {
  if (!dragging) hideGuide();
}

/** 在 MainLayout 中调用一次，全局启用表格列宽拖拽 / 双击自适应 */
export function useTableColumnResize() {
  useEffect(() => {
    // 清理旧版本可能残留的存储结构
    getStored();

    // 表头右键双击自适应
    const clickSuppressor = (ev: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        ev.stopPropagation();
        ev.preventDefault();
      }
    };
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('dblclick', onDoubleClick, true);
    window.addEventListener('click', clickSuppressor, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);

    // 新挂载 / 重渲染的表格自动套用已保存的列宽
    const pending = new Set<HTMLTableElement>();
    let scheduled = false;
    const scheduleApply = (tables: Iterable<HTMLTableElement>) => {
      for (const table of tables) pending.add(table);
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const list = Array.from(pending);
        pending.clear();
        for (const table of list) {
          if (table.isConnected) applyStoredToTable(table);
        }
      });
    };

    const observer = new MutationObserver((mutations) => {
      const found = new Set<HTMLTableElement>();
      for (const mutation of mutations) {
        if (mutation.type !== 'childList') continue;
        const target = mutation.target;
        if (target instanceof Element) {
          const near = target.closest('table');
          if (near instanceof HTMLTableElement) found.add(near);
        }
        mutation.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node instanceof HTMLTableElement) found.add(node);
          node.querySelectorAll<HTMLTableElement>('table').forEach((table) => found.add(table));
          const near = node.closest('table');
          if (near instanceof HTMLTableElement) found.add(near);
        });
      }
      if (found.size) scheduleApply(found);
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scheduleApply(Array.from(document.querySelectorAll<HTMLTableElement>('.ant-table table')));
    });

    return () => {
      finishDrag();
      hideGuide();
      observer.disconnect();
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('dblclick', onDoubleClick, true);
      window.removeEventListener('click', clickSuppressor, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, []);
}

export default useTableColumnResize;
