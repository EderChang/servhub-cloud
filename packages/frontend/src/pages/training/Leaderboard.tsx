// 经验排行榜
import { useEffect, useState } from 'react';
import { Avatar, Card, Empty, Skeleton, Table, Tag } from 'antd';
import { CrownFilled, FireOutlined } from '@ant-design/icons';
import { trainingApi, type TrainingLeaderboardItem } from '../../api';
import { LevelTag } from './shared';

const TOP_COLORS = ['#d97706', '#bfbfbf', '#d48806'];

export default function Leaderboard() {
  const [list, setList] = useState<TrainingLeaderboardItem[] | null>(null);

  useEffect(() => {
    trainingApi.leaderboard().then(setList).catch(() => setList([]));
  }, []);

  if (!list) return <Skeleton active paragraph={{ rows: 10 }} />;

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>
          <FireOutlined style={{ color: '#fa541c' }} /> 经验排行榜
        </h2>
        <p style={{ color: '#8c8c8c', margin: '8px 0 0' }}>
          完成课时、刷题、考试、实战演练均可获得经验值，上榜方式只有一种：多学多练。
        </p>
      </div>
      <Card styles={{ body: { paddingTop: 8 } }}>
        {list.length === 0 ? (
          <Empty description="暂无上榜数据" />
        ) : (
          <Table
            rowKey="userId"
            dataSource={list}
            pagination={false}
            columns={[
              {
                title: '排名',
                dataIndex: 'rank',
                width: 80,
                render: (r: number) =>
                  r <= 3 ? (
                    <span style={{ fontSize: 16 }}>
                      <CrownFilled style={{ color: TOP_COLORS[r - 1] }} /> {r}
                    </span>
                  ) : (
                    <span style={{ color: '#8c8c8c', paddingLeft: 4 }}>{r}</span>
                  ),
              },
              {
                title: '学员',
                dataIndex: 'name',
                render: (name: string, row) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Avatar style={{ background: '#1677ff' }} size="small">
                      {name?.charAt(0) ?? '?'}
                    </Avatar>
                    <span style={{ fontWeight: row.rank <= 3 ? 600 : 400 }}>{name}</span>
                  </div>
                ),
              },
              {
                title: '等级',
                dataIndex: 'level',
                width: 170,
                render: (lv) => <LevelTag level={lv} size="small" />,
              },
              {
                title: '经验值',
                dataIndex: ['level', 'xp'],
                width: 110,
                render: (xp: number) => (
                  <Tag color="gold" style={{ fontWeight: 600 }}>{xp} XP</Tag>
                ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
