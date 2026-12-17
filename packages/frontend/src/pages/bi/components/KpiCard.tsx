import { Card, Statistic, Tag, Tooltip, theme } from 'antd';
import {
  ArrowUpOutlined,
  ArrowDownOutlined,
  InfoCircleOutlined,
  MinusOutlined,
} from '@ant-design/icons';

interface KpiCardProps {
  title: string;
  value: number | string;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  /** 数值前缀（如 ¥），来自卡片「显示格式」配置 */
  valuePrefix?: string;
  /** 数值后缀（如 % 元 单），来自卡片「显示格式」配置 */
  valueSuffix?: string;
  changePercent?: number | null;
  changeStatus?: 'up' | 'down' | 'no_data';
  avg?: number | string;
  count?: number;
  description?: string;
  loading?: boolean;
  color?: string;
  precision?: number;
  subLabel?: string;
}

export default function KpiCard({
  title,
  value,
  prefix,
  suffix,
  valuePrefix,
  valueSuffix,
  changePercent = null,
  changeStatus = 'no_data',
  avg,
  count,
  description,
  loading = false,
  color = '#0085d0',
  precision,
  subLabel,
}: KpiCardProps) {
  const { token } = theme.useToken();
  const safeValue = typeof value === 'number' || typeof value === 'string' ? value : '-';
  const safeChangePercent = typeof changePercent === 'number' && Number.isFinite(changePercent)
    ? changePercent
    : null;
  const hasChange = safeChangePercent !== null && changeStatus !== 'no_data';
  const isUp = changeStatus === 'up';

  return (
    <Card
      className="bi-kpi-card"
      size="small"
      loading={loading}
      style={{
        height: '100%',
        minWidth: 0,
        overflow: 'hidden',
        position: 'relative',
        // 底色保持中性（玻璃由全局样式提供），识别色只落在标题前的小圆点上，
        // 不再给卡片染彩色底、也不再叠顶部色条造成多层边。
        ['--kpi-accent' as string]: color,
      } as React.CSSProperties}
      styles={{
        body: {
          height: '100%',
          minWidth: 0,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        },
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          minHeight: 22,
        }}
      >
        <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="bi-kpi-accent-dot" aria-hidden />
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              color: token.colorTextSecondary,
              fontSize: 13,
              fontWeight: 500,
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {title}
          </span>
          {subLabel && (
            <span style={{ flexShrink: 0, color: token.colorTextTertiary, fontSize: 11 }}>
              {subLabel}
            </span>
          )}
        </div>
        {description && (
          <Tooltip title={description}>
            <InfoCircleOutlined style={{ flexShrink: 0, color: token.colorTextQuaternary, fontSize: 12 }} />
          </Tooltip>
        )}
      </div>

      <Statistic
        value={safeValue}
        precision={precision}
        style={{ minWidth: 0, marginTop: 6 }}
        valueStyle={{
          display: 'block',
          overflow: 'hidden',
          color: token.colorText,
          fontSize: 29,
          fontWeight: 700,
          lineHeight: 1.2,
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        prefix={(
          prefix || valuePrefix
            ? (
              <span style={{ fontSize: 18 }}>
                {valuePrefix ? <span style={{ marginRight: 2 }}>{valuePrefix}</span> : null}
                {prefix}
              </span>
            )
            : undefined
        )}
        suffix={(
          suffix || valueSuffix
            ? (
              <span style={{ fontSize: 16 }}>
                {valueSuffix ? <span style={{ marginLeft: 2 }}>{valueSuffix}</span> : null}
                {suffix}
              </span>
            )
            : undefined
        )}
      />

      {(avg !== undefined || count !== undefined) && (
        <div
          style={{
            minHeight: 18,
            marginTop: 6,
            fontSize: 12,
            color: token.colorTextTertiary,
            display: 'flex',
            gap: 12,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {avg !== undefined && (
            <span>
              均值: {typeof avg === 'number'
                ? (Number.isFinite(avg) ? avg.toFixed(2) : '—')
                : avg}
            </span>
          )}
          {count !== undefined && (
            <span>共 {Number.isFinite(count) ? count.toLocaleString() : '—'} 条</span>
          )}
        </div>
      )}

      <div
        style={{
          minHeight: 30,
          marginTop: 'auto',
          paddingTop: 9,
          borderTop: `1px solid ${token.colorSplit}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span style={{ flexShrink: 0, color: token.colorTextTertiary, fontSize: 12 }}>较上期</span>
        {hasChange ? (
          isUp ? (
            <Tag color="green" icon={<ArrowUpOutlined />} style={{ margin: 0 }}>
              +{safeChangePercent!.toFixed(1)}%
            </Tag>
          ) : (
            <Tag color="red" icon={<ArrowDownOutlined />} style={{ margin: 0 }}>
              {Math.abs(safeChangePercent!).toFixed(1)}%
            </Tag>
          )
        ) : (
          <Tag icon={<MinusOutlined />} style={{ margin: 0, color: token.colorTextTertiary }}>
            暂无上期
          </Tag>
        )}
      </div>
    </Card>
  );
}
