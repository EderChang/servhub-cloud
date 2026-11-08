import { useEffect, useRef, useState } from 'react';

/**
 * 图例长名称的省略上限。
 * 主体名（店铺等）的区分信息主要在开头（品牌 / 门店名），
 * 保留开头省略结尾；完整名称在提示框与「数据标签」里仍可见。
 */
export const LEGEND_LABEL_MAX = 11;

export function truncateLegendLabel(name: string): string {
  const text = String(name ?? '');
  return text.length <= LEGEND_LABEL_MAX ? text : `${text.slice(0, LEGEND_LABEL_MAX - 1)}…`;
}

/**
 * 估算图例折行后的行数（用于把绘图区往下让位）。
 * 图例项宽 ≈ 图标(24px) + 文本（超长按省略后的 11 个字算，中文约 11px/字）。
 */
export function estimateLegendRows(names: string[], containerWidth: number): number {
  if (!names || names.length === 0) return 1;
  const usable = Math.max(180, (containerWidth || 1080) - 24);
  let rows = 1;
  let current = 0;
  for (const raw of names) {
    const text = String(raw ?? '');
    const width = 24 + Math.min(text.length, LEGEND_LABEL_MAX) * 11;
    if (current > 0 && current + width > usable) {
      rows += 1;
      current = width;
    } else {
      current += width;
    }
  }
  return rows;
}

/** 图例行高（含 itemGap），供 grid 让位计算 */
export const LEGEND_ROW_HEIGHT = 18;

/**
 * 监听容器宽度：图例折行数随容器宽度变化，需要响应式重算 grid 位置。
 */
export function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.round(el.clientWidth || 0));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * 剔除「整段无数据」的系列（店铺等分组主体）：
 * 系列数 > 1 时，所有值都是 0 / NaN 的系列不参与绘制与图例；
 * 单一系列（例如单一指标曲线）保持原样，避免整图被清空。
 * 日期等类目轴保持不动——某天为 0 是真实数据，不因此删日期。
 */
export function dropEmptySeries<T extends { name: string; data: ArrayLike<unknown> }>(series: T[]): T[] {
  if (!Array.isArray(series) || series.length <= 1) return series;
  const hasValue = (value: unknown) => Number.isFinite(Number(value)) && Number(value) !== 0;
  const kept = series.filter((item) => Array.from(item.data ?? []).some(hasValue));
  // 全部都是空系列时不剔除，交由「暂无数据」兜底
  return kept.length > 0 ? kept : series;
}

/** 饼图：剔除 0 / 空值扇区（无数据的主体不显示） */
export function pickNonEmptyPieData<T extends { value: unknown }>(data: T[]): T[] {
  if (!Array.isArray(data)) return [];
  return data.filter((item) => Number.isFinite(Number(item.value)) && Number(item.value) > 0);
}
