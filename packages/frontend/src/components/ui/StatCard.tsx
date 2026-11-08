import type { CSSProperties, ReactNode } from 'react';
import { Card } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';

export interface StatTrend {
  /** 变化百分比，例如 12.5 表示 +12.5% */
  value: number;
  /** 趋势说明文字，默认「较上周」之类 */
  label?: ReactNode;
  /** 显式指定正负；不传时按 value 正负自动判定 */
  positive?: boolean;
}

export interface StatCardProps {
  /** 指标名称 */
  title: ReactNode;
  /** 指标主数值 */
  value: ReactNode;
  /** 数值前缀（如 ¥、+） */
  prefix?: ReactNode;
  /** 数值后缀（如 %、单） */
  suffix?: ReactNode;
  /**
   * 图标识别色：作为图标描边色，并自动混出淡底。
   * 顶部色条已移除，颜色只保留在卡片图标上。
   */
  accentColor?: string;
  /** 卡片内的手绘 SVG 图标（不带 .anticon，不受设置里的全局 SVG 开关影响） */
  icon?: ReactNode;
  /** 显式覆盖图标颜色 */
  iconColor?: string;
  /** 显式覆盖图标底色 */
  iconBackground?: string;
  /** 辅助信息；不传时仍渲染等高占位，保证并排卡片的三行基线一致 */
  trend?: StatTrend | ReactNode;
  loading?: boolean;
  /** 可点击（整卡作为入口） */
  onClick?: () => void;
  className?: string;
  style?: CSSProperties;
}

function renderTrend(trend: StatTrend | ReactNode) {
  if (!trend) return null;
  if (typeof trend === 'object' && 'value' in (trend as StatTrend)) {
    const t = trend as StatTrend;
    const positive = t.positive ?? t.value >= 0;
    const Arrow = positive ? ArrowUpOutlined : ArrowDownOutlined;
    return (
      <div className={`servhub-stat-trend ${positive ? 'servhub-stat-trend-up' : 'servhub-stat-trend-down'}`}>
        <Arrow style={{ fontSize: 12 }} />
        <span>{Math.abs(t.value)}%</span>
        {t.label ? <span className="servhub-stat-trend-label">{t.label}</span> : null}
      </div>
    );
  }
  return <div className="servhub-stat-trend">{trend as ReactNode}</div>;
}

/**
 * 统计卡片：图标 + 标题 + 数值 + 辅助信息。
 * 三行采用固定高度，无论某张卡有没有辅助信息，标题与数值都落在同一水平线上。
 */
export default function StatCard({
  title,
  value,
  prefix,
  suffix,
  accentColor,
  icon,
  iconColor,
  iconBackground,
  trend,
  loading,
  onClick,
  className,
  style,
}: StatCardProps) {
  const resolvedIconColor = iconColor ?? accentColor;
  const resolvedIconBackground =
    iconBackground ??
    (accentColor ? `color-mix(in srgb, ${accentColor} 13%, transparent)` : undefined);

  return (
    <Card
      className={`servhub-stat-card${onClick ? ' servhub-stat-card-clickable' : ''}${className ? ` ${className}` : ''}`}
      loading={loading}
      onClick={onClick}
      style={style}
      styles={{ body: { padding: 18 } }}
    >
      <div className="servhub-stat-inner">
        {icon ? (
          <div
            className="servhub-stat-icon servhub-stat-svg"
            style={{
              ...(resolvedIconColor ? { color: resolvedIconColor } : {}),
              ...(resolvedIconBackground ? { background: resolvedIconBackground } : {}),
            }}
          >
            {icon}
          </div>
        ) : null}
        <div className="servhub-stat-body">
          <div className="servhub-stat-label">{title}</div>
          <div className="servhub-stat-value">
            {prefix ? <span className="servhub-stat-affix">{prefix}</span> : null}
            <span className="servhub-stat-number">{value}</span>
            {suffix ? <span className="servhub-stat-affix servhub-stat-suffix">{suffix}</span> : null}
          </div>
          <div className="servhub-stat-foot">{trend ? renderTrend(trend) : null}</div>
        </div>
      </div>
    </Card>
  );
}
