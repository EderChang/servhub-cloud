// 课程详情：左侧课时目录 + 右侧正文阅读区（HTML 渲染 / 视频播放 / 学习计时）
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, Card, Empty, Input, Skeleton, Tag, Typography, message } from 'antd';
import {
  ArrowLeftOutlined,
  BookOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CustomerServiceOutlined,
  EditOutlined,
  FileTextOutlined,
  FormOutlined,
  MessageOutlined,
  PlayCircleOutlined,
  QuestionCircleOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingCourseDetail, type TrainingLessonItem } from '../../api';
import { BADGE_NAME_MAP, KIND_LABELS, LEVEL_NAMES, celebrateBadges } from './shared';
import '../../components/rich-text.css';

// 课时类型 → antd Icon（SVG）
const KIND_ICON: Record<string, React.ReactNode> = {
  reading: <BookOutlined />,
  video: <VideoCameraOutlined />,
  dialogue: <CustomerServiceOutlined />,
  quiz: <FormOutlined />,
};

function fmtSec(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function CourseDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [course, setCourse] = useState<TrainingCourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [completing, setCompleting] = useState(false);

  // ── 学习计时：elapsedRef=未上报秒数，reportedRef=本次会话已上报秒数 ──
  const [elapsed, setElapsed] = useState(0);
  const [reported, setReported] = useState(0);
  const elapsedRef = useRef(0);
  const reportedRef = useRef(0);
  const lessonIdRef = useRef<string | null>(null);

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

  // 切换课时：重置计时；卸载/切换前把未上报时长补报给旧课时
  useEffect(() => {
    const lessonId = active?.id ?? null;
    lessonIdRef.current = lessonId;
    elapsedRef.current = 0;
    reportedRef.current = 0;
    setElapsed(0);
    setReported(0);
    return () => {
      const sec = elapsedRef.current;
      if (lessonId && sec > 0) {
        trainingApi.reportLessonTime(lessonId, sec).catch(() => undefined);
      }
    };
  }, [active?.id]);

  // 每秒计时（页面隐藏时暂停），满 30 秒上报一次心跳
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || !lessonIdRef.current) return;
      elapsedRef.current += 1;
      setElapsed(elapsedRef.current);
      if (elapsedRef.current >= 30) {
        const lessonId = lessonIdRef.current;
        const sec = elapsedRef.current;
        elapsedRef.current = 0;
        setElapsed(0);
        trainingApi.reportLessonTime(lessonId, sec)
          .then(() => {
            reportedRef.current += sec;
            setReported(reportedRef.current);
          })
          .catch(() => {
            elapsedRef.current += sec; // 失败回补，下次重报
          });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (loading && !course) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (!course) return <Empty description="课程不存在或已下架" />;

  const doneCount = course.lessons.filter((l) => l.done).length;
  const isLast = active ? course.lessons[course.lessons.length - 1]?.id === active.id : false;
  const sessionSec = reported + elapsed;
  const totalSec = (active?.durationSec ?? 0) + sessionSec;

  const handleComplete = async () => {
    if (!active) return;
    setCompleting(true);
    const unsent = elapsedRef.current;
    try {
      const res = await trainingApi.completeLesson(
        active.id,
        note.trim() || undefined,
        unsent > 0 ? unsent : undefined,
      );
      elapsedRef.current = 0;
      setElapsed(0);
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

  const contentIsHtml = active ? /<\w+[^>]*>/.test(active.content) : false;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/training/courses')} />
        <div style={{ flex: 1 }}>
          <Typography.Title level={3} style={{ margin: 0 }}>
            <span style={{ marginRight: 10 }}>{course.icon || '教程'}</span>
            {course.title}
          </Typography.Title>
          <div style={{ marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Tag color="blue">{LEVEL_NAMES[course.level] ?? `L${course.level}`}</Tag>
            <Tag>{course.category}</Tag>
            <Tag bordered={false}>{doneCount}/{course.lessons.length} 课时</Tag>
            {course.finished && <Tag color="success">已学完</Tag>}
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
                  {KIND_ICON[l.kind] ?? <FileTextOutlined />} {l.title}
                </div>
                <div style={{ color: '#8c8c8c', fontSize: 12 }}>
                  {KIND_LABELS[l.kind] ?? l.kind} · {l.durationMin} 分钟
                  {l.durationSec > 0 && ` · 已学 ${fmtSec(l.durationSec + (l.id === active?.id ? sessionSec : 0))}`}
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
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <Typography.Title level={4} style={{ marginTop: 0 }}>{active.title}</Typography.Title>
                  {active.summary && (
                    <Typography.Paragraph type="secondary">{active.summary}</Typography.Paragraph>
                  )}
                </div>
                <Tag icon={<ClockCircleOutlined />} color="processing" style={{ flexShrink: 0, marginTop: 4 }}>
                  本次 {fmtSec(sessionSec)} · 累计 {fmtSec(totalSec)}
                </Tag>
              </div>

              {/* 视频课时：优先播放已上传视频 */}
              {active.kind === 'video' && (
                active.videoUrl ? (
                  <video
                    controls
                    controlsList="nodownload"
                    style={{ width: '100%', maxHeight: 480, borderRadius: 8, background: '#000', marginBottom: 16 }}
                    src={`${import.meta.env.BASE_URL}api/attachments/training-video/${active.videoUrl}`}
                  />
                ) : (
                  <Alert
                    style={{ marginBottom: 16 }}
                    type="info"
                    showIcon
                    message="视频课时"
                    description="该课时的视频暂未上传，请联系培训管理员在「培训管理 → 课时管理」中上传。"
                  />
                )
              )}

              {/* 正文：HTML 富文本渲染；纯文本内容按原样换行展示 */}
              {contentIsHtml ? (
                <div
                  className="kb-rich-text"
                  style={{ lineHeight: 1.9, color: '#333', fontSize: 15 }}
                  dangerouslySetInnerHTML={{ __html: active.content }}
                />
              ) : (
                <div style={{ lineHeight: 1.9, color: '#333', whiteSpace: 'pre-wrap' }}>
                  {active.content || '（内容准备中）'}
                </div>
              )}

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
                      <span style={{ color: '#52c41a', alignSelf: 'center' }}>已完成本课程，继续加油！</span>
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
