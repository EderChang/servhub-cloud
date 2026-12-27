// 成就墙：徽章总览与获得状态
import { useEffect, useState } from 'react';
import { Card, Col, Empty, Row, Skeleton, Tag, Tooltip, Typography } from 'antd';
import { LockFilled, TrophyOutlined } from '@ant-design/icons';
import { trainingApi, type TrainingBadgeDef } from '../../api';
import { BADGE_DESCRIPTIONS, BADGE_NAME_MAP, formatDateTime } from './shared';

/** 徽章图标统一使用奖杯图标，不渲染 emoji 或字符图标 */
function BadgeIcon({ color, size = 40 }: { icon?: string; color?: string; size?: number }) {
  return <TrophyOutlined style={{ fontSize: size, color: color || '#d08a0a' }} />;
}

export default function Achievements() {
  const [badges, setBadges] = useState<TrainingBadgeDef[] | null>(null);

  useEffect(() => {
    trainingApi.badges().then(setBadges).catch(() => setBadges([]));
  }, []);

  if (!badges) return <Skeleton active paragraph={{ rows: 10 }} />;

  return (
    <div style={{ maxWidth: 1000, margin: '0 auto' }}>

      {badges.length === 0 && <Empty description="暂无徽章定义" />}

      <Row gutter={[16, 16]}>
        {badges.map((b) => (
          <Col xs={12} sm={8} md={6} key={b.key}>
            <Tooltip title={b.desc || BADGE_DESCRIPTIONS[b.key]}>
              <Card
                styles={{ body: { padding: 20, textAlign: 'center' } }}
                style={{
                  filter: b.earned ? 'none' : 'grayscale(1)',
                  opacity: b.earned ? 1 : 0.55,
                }}
              >
                <div style={{ fontSize: 40, lineHeight: 1 }}>
                  {b.earned ? (
                    <BadgeIcon icon={b.icon} color={b.color} />
                  ) : (
                    <LockFilled style={{ color: '#bfbfbf' }} />
                  )}
                </div>
                <div style={{ fontWeight: 700, marginTop: 10 }}>
                  {b.name || BADGE_NAME_MAP.get(b.key) || b.key}
                </div>
                <Typography.Paragraph
                  type="secondary"
                  style={{ fontSize: 12, marginTop: 6, marginBottom: 0, minHeight: 32 }}
                  ellipsis={{ rows: 2 }}
                >
                  {b.desc || BADGE_DESCRIPTIONS[b.key]}
                </Typography.Paragraph>
                <div style={{ marginTop: 8 }}>
                  {b.earned ? (
                    <Tag color="gold">已解锁{b.earnedAt ? ` · ${formatDateTime(b.earnedAt).slice(0, 10)}` : ''}</Tag>
                  ) : (
                    <Tag>未解锁</Tag>
                  )}
                </div>
              </Card>
            </Tooltip>
          </Col>
        ))}
      </Row>
    </div>
  );
}
