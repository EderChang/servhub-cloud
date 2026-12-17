import type { CSSProperties } from 'react';

export interface BrandMarkProps {
  /** 像素尺寸，默认 36 */
  size?: number;
  /**
   * tile：蓝底渐变圆角方块 + 白/绿双色飘带（用于白底、侧栏）
   * light：白底圆角方块 + 蓝绿飘带（用于品牌蓝底、登录页大图）
   */
  variant?: 'tile' | 'light';
  className?: string;
  style?: CSSProperties;
}

/**
 * ServHub 品牌图形：蓝绿双色飘带在圆角方块内流动。
 * 取自 VI 的「色彩 + 渐变 + 流动线条」设计语言，为 ServHub 自有标识，
 * 不使用任何第三方企业 logo。
 */
export default function BrandMark({ size = 36, variant = 'tile', className, style }: BrandMarkProps) {
  const light = variant === 'light';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={className}
      style={style}
      role="img"
      aria-label="ServHub"
    >
      <defs>
        <linearGradient id="servhub-brand-tile" x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0085d0" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="45" height="45" rx="13.5" fill={light ? '#ffffff' : 'url(#servhub-brand-tile)'} />
      {!light && (
        <rect x="1.5" y="1.5" width="45" height="45" rx="13.5" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
      )}
      {/* 上层白色飘带 */}
      <path
        d="M8.5 27.5c5.2 0 7.1-7.8 14.2-7.8 7.2 0 8.9 7.8 16.8 7.8"
        stroke={light ? '#0085d0' : '#ffffff'}
        strokeWidth="5"
        strokeLinecap="round"
      />
      {/* 下层绿色飘带 */}
      <path
        d="M12 35.2c4.6 0 6.3-4.6 11.4-4.6 5 0 6.6 4 12.8 3.4"
        stroke={light ? '#8fc31e' : '#8fc31e'}
        strokeWidth="4.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
