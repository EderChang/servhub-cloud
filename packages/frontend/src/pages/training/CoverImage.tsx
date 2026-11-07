// 背景图渲染：横幅 / 课程卡 / 裁剪器缩略图共用
//
// 1. 历史数据里只存了 scale + offset，没有 fit（当年固定按 cover 渲染）。
//    横幅原图常常是 9:1 那种长条，按 cover 塞进 6:1 会被放大裁掉两侧，
//    所以这里在图片加载后按真实比例自动补一个 fit，页面不用重新保存就是对的。
// 2. 「完整显示」模式下长条图按宽度铺开，上下会空出来 —— 用同一张图加模糊铺底，
//    视觉上不留白，图片本身也不被裁切或拉伸。
import { useState } from 'react';
import type { CSSProperties } from 'react';
import { coverImgStyle, suggestFit, type CoverCropParams, type CoverFit } from './cover-crop';

interface Props {
  src: string;
  crop?: CoverCropParams | null;
  /** 目标区域宽高比，用于推断缺失的 fit */
  aspectRatio: number;
  style?: CSSProperties;
  className?: string;
  /** 是否渲染模糊铺底（完整显示时用），默认开启 */
  blurBackdrop?: boolean;
}

export default function CoverImage({ src, crop, aspectRatio, style, className, blurBackdrop = true }: Props) {
  const [autoFit, setAutoFit] = useState<CoverFit | undefined>(undefined);
  const fit = crop?.fit ?? autoFit;
  const showBackdrop = blurBackdrop && fit === 'width';

  return (
    <div
      className={className}
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', ...style }}
      aria-hidden
    >
      {showBackdrop && (
        <img
          src={src}
          alt=""
          aria-hidden
          draggable={false}
          style={{
            ...coverImgStyle({ fit: 'cover' }),
            transform: 'translate(-50%, -50%) scale(1.15)',
            filter: 'blur(28px) saturate(1.15)',
            opacity: 0.9,
          }}
        />
      )}
      <img
        src={src}
        alt=""
        aria-hidden
        draggable={false}
        onLoad={(e) => {
          if (crop?.fit || autoFit) return;
          const el = e.currentTarget;
          if (!el.naturalWidth || !el.naturalHeight) return;
          setAutoFit(suggestFit(el.naturalWidth / el.naturalHeight, aspectRatio));
        }}
        style={coverImgStyle({ ...(crop ?? {}), fit })}
      />
    </div>
  );
}
