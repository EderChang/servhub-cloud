// 培训学院背景图裁剪：统一的裁剪参数模型 + 统一的渲染样式
//
// 这里最重要的一条约定：裁剪编辑器的预览框、首页横幅、课程卡封面，
// 三者必须共用 coverImgStyle() 与同一个宽高比常量。
// 以前编辑器用一个固定 260px 高、宽度铺满弹窗的框，比例和真实横幅（约 6:1 的扁长条）
// 完全不是一回事，于是「裁剪框里看到的」和「页面上显示的」必然不一致；
// 长条图在这种又高又窄的框里还会被 cover 逻辑放大好几倍，看起来就是「一导入就变大」。
import type { CSSProperties } from 'react';

/** 首页横幅宽高比（宽 / 高）。渲染与裁剪框共用，保证所见即所得 */
export const BANNER_ASPECT = 6;
/** 课程卡封面宽高比（封面高 96px，常见卡片宽约 288px） */
export const COURSE_COVER_ASPECT = 3;

export type CoverFit = 'cover' | 'width';

export const COVER_FIT_LABELS: Record<CoverFit, string> = {
  cover: '铺满裁切',
  width: '完整显示',
};

export const COVER_FIT_HINTS: Record<CoverFit, string> = {
  cover: '图片铺满整个区域，超出部分被裁掉（适合普通照片）',
  width: '按宽度完整显示整张图，上下空出的部分用同图模糊铺底（适合长条图 / 全景图）',
};

export interface CoverCropParams {
  /** 缩放百分比，100 = 基准尺寸不缩放 */
  scale?: number;
  /** 水平偏移，相对容器宽度的百分比（正数向右） */
  offsetX?: number;
  /** 垂直偏移，相对容器高度的百分比（正数向下） */
  offsetY?: number;
  /** 基准适配方式，缺省按 cover（兼容历史数据） */
  fit?: CoverFit;
}

function clamp(v: number, min: number, max: number) {
  if (!Number.isFinite(v)) return min;
  return Math.min(Math.max(v, min), max);
}

/** 归一化裁剪参数：脏数据 / 历史数据（只有 scale+offset，单位是 px）也不会把图渲染飞 */
export function normalizeCrop(crop?: CoverCropParams | null) {
  return {
    scale: clamp(crop?.scale ?? 100, 20, 400),
    // 历史数据里 offset 是像素，量级通常个位数；按百分比解释最多偏移几 %，几乎无感。
    // 新编辑器写入的一律是百分比，两者可以共存。
    offsetX: clamp(crop?.offsetX ?? 0, -200, 200),
    offsetY: clamp(crop?.offsetY ?? 0, -200, 200),
    fit: (crop?.fit === 'width' ? 'width' : 'cover') as CoverFit,
  };
}

/**
 * 背景图 <img> 的样式。容器需为 position: relative + overflow: hidden。
 * 偏移用 left/top 的百分比（相对容器尺寸），因此同一组参数在任何宽度下观感一致。
 */
export function coverImgStyle(crop?: CoverCropParams | null): CSSProperties {
  const c = normalizeCrop(crop);
  const base: CSSProperties = {
    position: 'absolute',
    left: `calc(50% + ${c.offsetX}%)`,
    top: `calc(50% + ${c.offsetY}%)`,
    transform: `translate(-50%, -50%) scale(${c.scale / 100})`,
    transformOrigin: 'center center',
    pointerEvents: 'none',
    userSelect: 'none',
    maxWidth: 'none',
    maxHeight: 'none',
  };
  // 完整显示：宽度贴合容器，高度按原图比例自然撑开（纵向溢出被容器裁掉）
  if (c.fit === 'width') return { ...base, width: '100%', height: 'auto' };
  // 铺满裁切：等比覆盖整个容器
  return { ...base, width: '100%', height: '100%', objectFit: 'cover' };
}

/**
 * 依据原图比例推荐基准适配方式。
 * 原图明显比目标区域更「长条」时用完整显示，否则按铺满裁切。
 */
export function suggestFit(naturalRatio: number, targetAspect: number): CoverFit {
  if (!Number.isFinite(naturalRatio) || naturalRatio <= 0) return 'cover';
  return naturalRatio > targetAspect * 1.08 ? 'width' : 'cover';
}
