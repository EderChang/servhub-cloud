import { Card, Statistic, Tag, Tooltip, theme } from 'antd';
import {
  ArrowUpOutlined,
  ArrowDownOutlined,
  InfoCircleOutlined,
  MinusOutlined,
} from '@ant-design/icons';
import { chartColor } from './chartTheme';

interface KpiCardProps {
  title: string;
  value: number | string;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  changePercent?: number | null;
  changeStatus?: 'up' | 'down' | 'no_data';
  avg?: number;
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
  changePercent = null,
  changeStatus = 'no_data',
  avg,
  count,
  description,
  loading = false,
  color = '#1677ff',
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
        background: token.colorBgContainer,
      }}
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
          <span aria-hidden style={{ width: 4, height: 14, borderRadius: 2, background: chartColor(color), flexShrink: 0 }} />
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
        prefix={prefix ? <span style={{ fontSize: 18 }}>{prefix}</span> : undefined}
        suffix={suffix}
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
            <span>均值: {Number.isFinite(avg) ? avg.toFixed(2) : '—'}</span>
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
