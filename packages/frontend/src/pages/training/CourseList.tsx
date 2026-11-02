// 课程列表
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Col, Empty, Progress, Row, Segmented, Skeleton, Tag } from 'antd';
import { trainingApi, type TrainingCourseListItem } from '../../api';
import { LEVEL_NAMES } from './shared';
import { CourseIcon } from './course-icons';

export default function CourseList() {
  const navigate = useNavigate();
  const [courses, setCourses] = useState<TrainingCourseListItem[] | null>(null);
  const [category, setCategory] = useState<string>('全部');

  useEffect(() => {
    trainingApi.listCourses().then(setCourses).catch(() => setCourses([]));
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    (courses ?? []).forEach((c) => set.add(c.category));
    return ['全部', ...[...set]];
  }, [courses]);

  const filtered = useMemo(
    () => (courses ?? []).filter((c) => category === '全部' || c.category === category),
    [courses, category],
  );

  if (!courses) return <Skeleton active paragraph={{ rows: 10 }} />;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>课程中心</h2>
        <Segmented options={categories} value={category} onChange={(v) => setCategory(v as string)} />
      </div>
      {filtered.length === 0 && <Empty description="暂无课程" />}
      <Row gutter={[16, 16]}>
        {filtered.map((c) => {
          const pct = c.lessonTotal > 0 ? Math.round((c.lessonDone / c.lessonTotal) * 100) : 0;
          return (
            <Col xs={24} sm={12} lg={8} xl={6} key={c.id}>
              <Card
                hoverable
                onClick={() => navigate(`/training/courses/${c.id}`)}
                styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', height: '100%' } }}
              >
                <div style={{
                  height: 96,
                  borderRadius: '8px 8px 0 0',
                  background: `linear-gradient(135deg, ${c.color || '#1677ff'} 0%, #69b1ff 100%)`,
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0 18px',
                  color: '#fff',
                }}>
                  <span style={{ marginRight: 12, display: 'inline-flex' }}>
                    <CourseIcon name={c.icon} size={34} style={{ color: '#fff' }} />
                  </span>
                  <div>
                    <Tag color="white" style={{ color: c.color, fontWeight: 600, marginBottom: 4 }}>
                      {LEVEL_NAMES[c.level] ?? `L${c.level}`}
                    </Tag>
                    <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3 }}>{c.title}</div>
                  </div>
                </div>
                <div style={{ padding: '12px 16px 16px', flex: 1, display: 'flex', flexDirection: 'column' }}>
                  <div style={{ color: '#595959', fontSize: 13, minHeight: 60, flex: 1 }}>
                    {c.summary?.length > 60 ? `${c.summary.slice(0, 60)}...` : c.summary}
                  </div>
                  <div style={{ marginTop: 10, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {c.skills.map((s) => <Tag key={s} bordered={false} color="blue">{s}</Tag>)}
                    <Tag bordered={false}>{c.lessonTotal} 课时</Tag>
                  </div>
                  {c.finished ? (
                    <Tag color="success" style={{ marginTop: 10, width: 'fit-content' }}>已学完</Tag>
                  ) : (
                    <div style={{ marginTop: 10 }}>
                      <Progress percent={pct} size="small" strokeColor={c.color} />
                    </div>
                  )}
                </div>
              </Card>
            </Col>
          );
        })}
      </Row>
    </div>
  );
}
