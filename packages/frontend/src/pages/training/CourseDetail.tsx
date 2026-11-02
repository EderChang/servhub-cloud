// 课程详情：左侧课时目录 + 右侧正文阅读区
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, Card, Empty, Input, Skeleton, Tag, Typography, message } from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  EditOutlined,
  PlayCircleOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingCourseDetail, type TrainingLessonItem } from '../../api';
import { BADGE_NAME_MAP, KIND_LABELS, LEVEL_NAMES, celebrateBadges } from './shared';

const KIND_ICON: Record<string, string> = {
  reading: '📖',
  video: '🎬',
  dialogue: '💬',
  quiz: '✏️',
};

export default function CourseDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [course, setCourse] = useState<TrainingCourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [completing, setCompleting] = useState(false);

  const load = () => {
    if (!id) return;
    setLoading(true);
    trainingApi.courseDetail(id)
      .then((c) => {
        setCourse(c);
        setActiveId((prev) => prev ?? c.lessons[0]?.id ?? null);
      })
      .catch(() => message.error('课程加载失败'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [id]);

  const active: TrainingLessonItem | undefined = useMemo(
    () => course?.lessons.find((l) => l.id === activeId) ?? course?.lessons[0],
    [course, activeId],
  );

  if (loading && !course) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (!course) return <Empty description="课程不存在或已下架" />;

  const doneCount = course.lessons.filter((l) => l.done).length;
  const isLast = active ? course.lessons[course.lessons.length - 1]?.id === active.id : false;

  const handleComplete = async () => {
    if (!active) return;
    setCompleting(true);
    try {
      const res = await trainingApi.completeLesson(active.id, note.trim() || undefined);
      if (res.alreadyDone) {
        message.info('该课时此前已完成');
      } else {
        message.success(`完成！获得 ${res.xpGained} XP`);
      }
      setNote('');
      celebrateBadges(res.newBadges, BADGE_NAME_MAP);
      load();
    } catch {
      message.error('操作失败，请重试');
    } finally {
      setCompleting(false);
    }
  };

  const goNext = () => {
    if (!active || !course) return;
    const idx = course.lessons.findIndex((l) => l.id === active.id);
    const next = course.lessons[idx + 1];
    if (next) setActiveId(next.id);
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/training/courses')} />
        <div style={{ flex: 1 }}>
          <Typography.Title level={3} style={{ margin: 0 }}>
            <span style={{ marginRight: 10 }}>{course.icon || '📚'}</span>
            {course.title}
          </Typography.Title>
          <div style={{ marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Tag color="blue">{LEVEL_NAMES[course.level] ?? `L${course.level}`}</Tag>
            <Tag>{course.category}</Tag>
            <Tag bordered={false}>{doneCount}/{course.lessons.length} 课时</Tag>
            {course.finished && <Tag color="success">✓ 已学完</Tag>}
            {course.skills.map((s) => <Tag key={s} bordered={false} color="blue">{s}</Tag>)}
          </div>
        </div>
      </div>

      {course.objectives?.length > 0 && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="学完本课你将能够"
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {course.objectives.map((o, i) => <li key={i}>{o}</li>)}
            </ul>
          }
        />
      )}

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        {/* 课时目录 */}
        <Card
          title={`课时目录（${course.lessons.length}）`}
          styles={{ body: { padding: '8px 0' } }}
          style={{ width: 320, flexShrink: 0 }}
        >
          {course.lessons.map((l, i) => (
            <div
              key={l.id}
              onClick={() => setActiveId(l.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 16px',
                cursor: 'pointer',
                background: l.id === active?.id ? '#e6f4ff' : 'transparent',
                borderLeft: `3px solid ${l.id === active?.id ? '#1677ff' : 'transparent'}`,
              }}
            >
              {l.done
                ? <CheckCircleOutlined style={{ color: '#52c41a', fontSize: 16 }} />
                : <span style={{ width: 16, textAlign: 'center', color: '#8c8c8c' }}>{i + 1}</span>}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{
                  fontWeight: l.id === active?.id ? 600 : 400,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}>
                  {KIND_ICON[l.kind] ?? '📄'} {l.title}
                </div>
                <div style={{ color: '#8c8c8c', fontSize: 12 }}>
                  {KIND_LABELS[l.kind] ?? l.kind} · {l.durationMin} 分钟
                </div>
              </div>
            </div>
          ))}
          {course.lessons.length === 0 && (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无课时" style={{ padding: 20 }} />
          )}
        </Card>

        {/* 正文阅读区 */}
        <Card style={{ flex: 1, minHeight: 420 }} styles={{ body: { padding: '24px 32px' } }}>
          {active ? (
            <>
              <Typography.Title level={4} style={{ marginTop: 0 }}>{active.title}</Typography.Title>
              {active.summary && (
                <Typography.Paragraph type="secondary">{active.summary}</Typography.Paragraph>
              )}
              <div
                style={{ lineHeight: 1.9, color: '#333', whiteSpace: 'pre-wrap' }}
              >
                {active.content || '（内容准备中）'}
              </div>

              {active.kind === 'quiz' && (
                <Alert
                  style={{ marginTop: 20 }}
                  type="warning"
                  showIcon
                  message="本课时是随堂测验"
                  description="学完本节内容，去做几道练习题检验一下学习效果吧。"
                  action={
                    <Button
                      type="primary"
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => navigate(`/training/practice?courseId=${course.id}`)}
                    >
                      去做练习
                    </Button>
                  }
                />
              )}
              {active.kind === 'video' && (
                <Alert
                  style={{ marginTop: 20 }}
                  type="info"
                  showIcon
                  icon={<PlayCircleOutlined />}
                  message="视频课时"
                  description="请在观看完视频后再点击「完成课时」。"
                />
              )}

              <div style={{ marginTop: 28, borderTop: '1px solid #f0f0f0', paddingTop: 16 }}>
                {!active.done && (
                  <Input.TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="学习笔记（选填，将随完成记录一起保存）"
                    autoSize={{ minRows: 2, maxRows: 4 }}
                    maxLength={500}
                    style={{ marginBottom: 12 }}
                  />
                )}
                {active.done ? (
                  <div style={{ display: 'flex', gap: 12 }}>
                    <Tag color="success" style={{ fontSize: 13, padding: '4px 10px' }}>
                      <CheckOutlined /> 已完成 · {active.xpReward} XP
                    </Tag>
                    {isLast && course.finished && (
                      <span style={{ color: '#52c41a', alignSelf: 'center' }}>🎉 恭喜学完本课程！</span>
                    )}
                  </div>
                ) : (
                  <Button
                    type="primary"
                    size="large"
                    icon={<CheckCircleOutlined />}
                    loading={completing}
                    onClick={handleComplete}
                  >
                    完成本课时（+{active.xpReward} XP）
                  </Button>
                )}
                {!isLast && active.done && (
                  <Button style={{ marginLeft: 12 }} onClick={goNext}>下一课时 →</Button>
                )}
              </div>
            </>
          ) : (
            <Empty description="请选择左侧课时开始学习" />
          )}
        </Card>
      </div>
    </div>
  );
}
