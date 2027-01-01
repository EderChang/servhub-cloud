// 课程详情：左侧课时目录 + 右侧正文阅读区（HTML 渲染 / 视频播放 / 学习计时）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, Card, Empty, Input, Rate, Skeleton, Space, Tag, Tooltip, Typography, message } from 'antd';
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  BookOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CustomerServiceOutlined,
  EditOutlined,
  FileAddOutlined,
  FileTextOutlined,
  FormOutlined,
  MessageOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingCourseCommentItem, type TrainingCourseDetail, type TrainingLessonItem } from '../../api';
import { useAuthStore } from '../../stores/auth';
import { BADGE_NAME_MAP, KIND_LABELS, LEVEL_NAMES, celebrateBadges } from './shared';
import TrainingVideoPlayer from './TrainingVideoPlayer';
import { CourseIcon } from './course-icons';
import { viewportHeightCss } from '../../utils';
import { prefixHtmlInternalUrls, withBase } from '../../utils/basePath';

// 课时类型 → antd Icon（SVG）
const KIND_ICON: Record<string, React.ReactNode> = {
  reading: <BookOutlined />,
  video: <VideoCameraOutlined />,
  audio: <CustomerServiceOutlined />,
  slides: <FileAddOutlined />,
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
  const user = useAuthStore((state) => state.user);
  const watermarkName = `${user?.lastName ?? ''}${user?.firstName ?? ''}` || user?.username || '';
  const [course, setCourse] = useState<TrainingCourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [completing, setCompleting] = useState(false);
  const [enrolling, setEnrolling] = useState(false);

  // ── 学习计时：elapsedRef=未上报秒数，reportedRef=本次会话已上报秒数 ──
  const [elapsed, setElapsed] = useState(0);
  const [reported, setReported] = useState(0);
  const elapsedRef = useRef(0);
  const reportedRef = useRef(0);
  const lessonIdRef = useRef<string | null>(null);
  const failRef = useRef(0); // 连续上报失败次数
  const backoffRef = useRef(0); // 失败退避：下次触发需额外累计的秒数
  const stoppedRef = useRef(false); // 课时已失效（404）后停止本会话上报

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

  /** 报名课程 */
  const handleEnroll = async () => {
    if (!id) return;
    setEnrolling(true);
    try {
      const r = await trainingApi.enrollCourse(id);
      message.success(r.message || '报名成功');
      load();
    } catch (e) {
      message.error((e as { message?: string })?.message || '报名失败');
    } finally {
      setEnrolling(false);
    }
  };

  /** 取消报名 */
  const handleCancelEnroll = async () => {
    if (!id) return;
    setEnrolling(true);
    try {
      await trainingApi.cancelEnrollment(id);
      message.success('已取消报名');
      load();
    } catch (e) {
      message.error((e as { message?: string })?.message || '取消失败');
    } finally {
      setEnrolling(false);
    }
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
    failRef.current = 0;
    backoffRef.current = 0;
    stoppedRef.current = false;
    setElapsed(0);
    setReported(0);
    return () => {
      const sec = elapsedRef.current;
      if (lessonId && sec > 0) {
        trainingApi.reportLessonTime(lessonId, sec).catch(() => undefined);
      }
    };
  }, [active?.id]);

  // 每秒计时（页面隐藏时暂停），满 30 秒上报一次心跳。
  // 失败不能简单把时长补回去：补回后累计值仍 ≥30，下一秒立刻再报，会变成每秒刷一次 404。
  // 所以失败按 30s 递增退避，遇到「课时不存在」直接停掉本会话上报。
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || !lessonIdRef.current || stoppedRef.current) return;
      elapsedRef.current += 1;
      setElapsed(elapsedRef.current);
      if (elapsedRef.current >= 30 + backoffRef.current) {
        const lessonId = lessonIdRef.current;
        const sec = elapsedRef.current;
        elapsedRef.current = 0;
        setElapsed(0);
        trainingApi.reportLessonTime(lessonId, sec)
          .then(() => {
            failRef.current = 0;
            backoffRef.current = 0;
            reportedRef.current += sec;
            setReported(reportedRef.current);
          })
          .catch((e: unknown) => {
            const status = (e as { response?: { status?: number } })?.response?.status;
            elapsedRef.current += sec; // 失败先回补，等退避时间到了再重报
            if (status === 404) {
              stoppedRef.current = true;
              elapsedRef.current = 0;
              setElapsed(0);
              message.warning('该课时已失效（可能被删除或重建），请刷新页面后重新进入');
              return;
            }
            failRef.current += 1;
            backoffRef.current = Math.min(30 * failRef.current, 300);
          });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // ── 课程评价（hooks 必须在提前 return 之前，否则触发 React #310） ──
  const [comments, setComments] = useState<TrainingCourseCommentItem[]>([]);
  const [myRating, setMyRating] = useState<number>(5);
  const [myBody, setMyBody] = useState('');
  const [posting, setPosting] = useState(false);

  const loadComments = useCallback(() => {
    trainingApi.courseComments(id ?? '').then(setComments).catch(() => undefined);
  }, [id]);
  useEffect(() => { loadComments(); }, [loadComments]);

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

  // 课时完成门控：学习时长（历史累计 + 本次会话）达到课时标注时长后才允许点击「完成本课时」
  const requiredSec = (active?.durationMin ?? 0) * 60;
  const completeBlocked = Boolean(active) && !active?.done && requiredSec > 0 && totalSec < requiredSec;

  const submitComment = async () => {
    if (!myBody.trim()) {
      message.warning('写两句评价再提交吧');
      return;
    }
    setPosting(true);
    try {
      await trainingApi.postCourseComment(id ?? '', { rating: myRating, body: myBody.trim() });
      message.success('评价已提交');
      setMyBody('');
      loadComments();
    } catch {
      message.error('提交失败');
    } finally {
      setPosting(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/training/courses')} />
        <div style={{ flex: 1 }}>
          <Typography.Title level={3} style={{ margin: 0 }}>
            <CourseIcon name={course.icon} size={24} style={{ marginRight: 10, verticalAlign: '-2px' }} />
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

      {/* 报名区块：课程对所有人员可见，报名（可能需审核）后加入学习。
          open=自由报名即通过；approval=需审批中心审核；closed=不开放报名 */}
      {course.enrollmentMode === 'closed' ? (
        <Alert showIcon style={{ marginBottom: 16 }} message="本课程当前未开放报名" />
      ) : course.enrollmentStatus === 'approved' || course.canLearn ? (
        course.enrollmentStatus === 'approved' && (
          <Alert
            type="success"
            showIcon
            style={{ marginBottom: 16 }}
            message="你已报名本课程"
            action={<Button size="small" onClick={handleCancelEnroll}>取消报名</Button>}
          />
        )
      ) : (
        <Alert
          type={course.enrollmentStatus === 'pending' ? 'warning' : course.enrollmentStatus === 'rejected' ? 'error' : 'info'}
          showIcon
          style={{ marginBottom: 16 }}
          message={
            course.enrollmentStatus === 'pending' ? '报名已提交，等待审核'
              : course.enrollmentStatus === 'rejected' ? '你之前的报名未通过'
                : course.requireApproval ? '本课程采用报名制（需审核），报名通过后即可学习'
                  : '报名后即可开始学习本课程'
          }
          description={
            <div>
              <div style={{ marginBottom: 10 }}>
                {course.enrollmentStatus === 'pending'
                  ? '报名已进入审批流程，审批通过后即可开始学习。审核期间可以先浏览课程目录。'
                  : course.enrollmentStatus === 'rejected'
                    ? '可重新提交报名，通过审核后开始学习。'
                    : course.requireApproval
                      ? '提交报名后将进入系统审批流程，审核通过即可学习全部课时。'
                      : '点击下方按钮即可完成报名，立即开始学习。'}
                {(course.enrolledCount ?? 0) > 0 && (
                  <>已有 {course.enrolledCount} 人报名{course.maxEnrollments ? `，名额上限 ${course.maxEnrollments} 人` : ''}。</>
                )}
              </div>
              <Space>
                <Button
                  type="primary"
                  loading={enrolling}
                  icon={<CheckCircleOutlined />}
                  onClick={handleEnroll}
                >
                  {course.enrollmentStatus === 'pending' ? '重新提交报名'
                    : course.enrollmentStatus === 'rejected' ? '重新报名'
                      : course.requireApproval ? '提交报名（需审核）' : '立即报名'}
                </Button>
                {course.enrollmentStatus === 'pending' && (
                  <Button onClick={handleCancelEnroll}>取消报名</Button>
                )}
              </Space>
            </div>
          }
        />
      )}

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        {/* 课时目录：滚动时固定在左侧，列表过长时内部滚动 */}
        <Card
          title={`课时目录（${course.lessons.length}）`}
          styles={{ body: { padding: '8px 0' } }}
          className="course-side-card"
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
                borderLeft: `3px solid ${l.id === active?.id ? '#0085d0' : 'transparent'}`,
              }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
            >
              {l.done
                ? <CheckCircleOutlined style={{ color: '#5e9a22', fontSize: 16 }} />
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
          {active && course.requireApproval && !course.canLearn ? (
            /* 未报名（或待审核）：只展示课件标题，不允许播放内容 */
            <div>
              <Typography.Title level={4} style={{ marginTop: 0 }}>{active.title}</Typography.Title>
              {active.summary && (
                <Typography.Paragraph type="secondary">{active.summary}</Typography.Paragraph>
              )}
              <Alert
                type="warning"
                showIcon
                message={course.enrollmentStatus === 'pending' ? '报名审核中，暂不能学习' : '需要报名后才能学习本课时'}
                description={
                  course.enrollmentStatus === 'pending'
                    ? '管理员审核通过后即可播放本课时。'
                    : '完成报名并通过审核后，即可播放全部课时。'
                }
                style={{ marginTop: 16 }}
              />
            </div>
          ) : active ? (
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

              {/* 视频课时：上传文件 / 直链 / m3u8 / 接口取址统一由播放器处理 */}
              {active.kind === 'video' && (
                (active.hasVideo ?? Boolean(active.videoUrl)) ? (
                  <TrainingVideoPlayer lessonId={active.id} />
                ) : (
                  <Alert
                    style={{ marginBottom: 16 }}
                    type="info"
                    showIcon
                    message="视频课时"
                    description="该课时还没有配置视频，请联系培训管理员在「培训管理 → 课时管理」中上传或填写视频地址。"
                  />
                )
              )}

              {/* 音频课时：复用视频取址链路，前端用原生音频控件 */}
              {active.kind === 'audio' && (
                (active.hasVideo ?? Boolean(active.videoUrl)) ? (
                  <AudioLessonPlayer lessonId={active.id} onEnded={() => handleComplete()} />
                ) : (
                  <Alert
                    style={{ marginBottom: 16 }}
                    type="info"
                    showIcon
                    message="音频课时"
                    description="该课时还没有配置音频，请联系培训管理员在「培训管理 → 课时管理」中上传音频文件。"
                  />
                )
              )}

              {/* HTML PPT：逐页幻灯片放映 */}
              {active.kind === 'slides' && (
                active.content.trim() ? (
                  <SlidesViewer content={active.content} watermarkText={watermarkName} />
                ) : (
                  <Alert
                    style={{ marginBottom: 16 }}
                    type="info"
                    showIcon
                    message="HTML PPT 课时"
                    description="该课件还没有编写幻灯片，请联系培训管理员在「培训管理 → 课时管理」中添加。"
                  />
                )
              )}

              {/* 正文：HTML 富文本渲染；纯文本内容按原样换行展示。
                  video / audio / slides / quiz 课时的正文已由上方专用播放器呈现，这里不再重复渲染，
                  否则整份 HTML 课件的内部标记会原样漏到页面上。 */}
              {active.kind !== 'video'
                && active.kind !== 'audio'
                && active.kind !== 'slides'
                && active.kind !== 'quiz' && (
                contentIsHtml ? (
                  <div
                    className="kb-rich-text"
                    style={{ lineHeight: 1.9, color: '#333', fontSize: 15 }}
                    dangerouslySetInnerHTML={{ __html: prefixHtmlInternalUrls(active.content) }}
                  />
                ) : (
                  <div style={{ lineHeight: 1.9, color: '#333', whiteSpace: 'pre-wrap' }}>
                    {active.content || '（内容准备中）'}
                  </div>
                )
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
                      <span style={{ color: '#5e9a22', alignSelf: 'center' }}>已完成本课程，继续加油！</span>
                    )}
                  </div>
                ) : (
                  <>
                    <Tooltip title={completeBlocked ? `需学习满 ${active.durationMin} 分钟后才能完成本课时（当前累计 ${fmtSec(totalSec)}）` : ''}>
                      <Button
                        type="primary"
                        size="large"
                        icon={<CheckCircleOutlined />}
                        loading={completing}
                        disabled={completeBlocked}
                        onClick={handleComplete}
                      >
                        完成本课时（+{active.xpReward} XP）
                      </Button>
                    </Tooltip>
                    {completeBlocked && (
                      <Typography.Text type="secondary" style={{ marginLeft: 12 }}>
                        还需学习 {fmtSec(Math.max(0, requiredSec - totalSec))} 才能完成本课时
                      </Typography.Text>
                    )}
                  </>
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

        {/* 课程评价：滚动时固定在右侧 */}
        <Card
          title={<span><MessageOutlined /> 课程评价（{comments.length}）</span>}
          className="course-side-card"
          style={{ width: 300, flexShrink: 0 }}
        >
          <div style={{ display: 'flex', gap: 12, marginBottom: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <Rate value={myRating} onChange={setMyRating} />
            <Input
              value={myBody}
              onChange={(e) => setMyBody(e.target.value)}
              placeholder="这门课对你有帮助吗？写点评价吧（每人一条，可修改）"
              style={{ flex: 1, minWidth: 240 }}
              maxLength={300}
              onPressEnter={submitComment}
            />
            <Button type="primary" loading={posting} onClick={submitComment}>提交评价</Button>
          </div>
          {comments.length === 0 ? (
            <Typography.Text type="secondary">还没有评价，来抢沙发</Typography.Text>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {comments.map((c) => (
                <div key={c.id} style={{ borderBottom: '1px solid var(--servhub-divider, #f0f0f0)', paddingBottom: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{c.authorName || '学员'}</span>
                    <Rate disabled value={c.rating} style={{ fontSize: 12 }} />
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {new Date(c.createdAt).toLocaleDateString()}
                    </Typography.Text>
                  </div>
                  <div style={{ fontSize: 13, marginTop: 2 }}>{c.body}</div>
                  {c.reply && (
                    <div style={{ marginTop: 6, padding: '6px 10px', background: 'var(--servhub-fill-soft, #f8f9fa)', borderRadius: 8, fontSize: 12 }}>
                      <b>讲师回复：</b>{c.reply}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}


/** 音频课时播放器：走与视频相同的取址接口，展示原生音频控件 + 播放状态 */
function AudioLessonPlayer({ lessonId, onEnded }: { lessonId: string; onEnded?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    trainingApi
      .lessonVideo(lessonId)
      .then((info) => {
        if (!alive) return;
        setSrc(info.url);
      })
      .catch(() => alive && setError('音频地址解析失败'));
    return () => {
      alive = false;
    };
  }, [lessonId]);

  if (error) return <Alert type="warning" showIcon message={error} />;
  if (!src) return <Skeleton.Input active style={{ width: '100%' }} />;
  return (
    <audio
      controls
      autoPlay={false}
      src={src}
      onEnded={onEnded}
      style={{ width: '100%', marginBottom: 16 }}
    >
      您的浏览器不支持音频播放
    </audio>
  );
}


/** 整份 HTML 课件页标记（与 TrainingAdmin.tsx 保持一致） */
const HTMLDOC_PREFIX = '<!--servhub-htmldoc:';
const HTMLDOC_SUFFIX = '-->';
type SlidePage = { type: 'html'; html: string } | { type: 'doc'; attachmentId: string };

function parseSlidePage(entry: string): SlidePage | null {
  if (entry.startsWith(HTMLDOC_PREFIX) && entry.endsWith(HTMLDOC_SUFFIX)) {
    const attachmentId = entry.slice(HTMLDOC_PREFIX.length, entry.length - HTMLDOC_SUFFIX.length);
    return attachmentId ? { type: 'doc', attachmentId } : null;
  }
  return entry.trim() ? { type: 'html', html: entry } : null;
}

/** HTML PPT 放映器：逐页渲染幻灯片，支持左右方向键 / 按钮 / 进度点翻页 */
function SlidesViewer({ content, watermarkText }: { content: string; watermarkText: string }) {
  const slides = useMemo<SlidePage[]>(() => {
    let entries: string[];
    try {
      const parsed = JSON.parse(content) as unknown;
      if (Array.isArray(parsed)) {
        entries = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      } else {
        entries = [content];
      }
    } catch {
      // 非 JSON：按单页 HTML 兼容旧数据
      entries = [content];
    }
    return entries.map(parseSlidePage).filter((x): x is SlidePage => x !== null);
  }, [content]);

  const [idx, setIdx] = useState(0);
  const total = slides.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') {
        setIdx((v) => Math.min(v + 1, total - 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        setIdx((v) => Math.max(v - 1, 0));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [total]);

  useEffect(() => {
    if (idx > total - 1) setIdx(Math.max(total - 1, 0));
  }, [idx, total]);

  if (total === 0) return null;
  const page = slides[Math.min(idx, total - 1)];

  return (
    <div style={{ marginBottom: 16 }}>
      {page.type === 'doc' ? (
        /* 整份 HTML 课件：iframe 原样嵌入，保留课件自带的翻页/缩放/动画 */
        <div
          style={{
            position: 'relative',
            border: '1px solid var(--servhub-divider, #f0f0f0)',
            borderRadius: 10,
            background: '#fff',
            aspectRatio: '16 / 9',
            maxHeight: viewportHeightCss('260px'),
            minHeight: 320,
            overflow: 'hidden',
          }}
        >
          <iframe
            key={page.attachmentId}
            title={`HTML 课件 ${idx + 1}`}
            src={withBase(`/api/attachments/training-doc/${page.attachmentId}`)}
            allowFullScreen
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, display: 'block' }}
          />
          {/* 防拷贝水印：学习人 + 日期 */}
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none', zIndex: 6 }}>
            <div
              style={{
                margin: '8px 10px',
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 12,
                color: 'rgba(0,0,0,0.28)',
              }}
            >
              <span>{watermarkText}</span>
              <span>{new Date().toLocaleDateString('zh-CN')}</span>
            </div>
          </div>
        </div>
      ) : (
        <div
          style={{
            border: '1px solid var(--servhub-divider, #f0f0f0)',
            borderRadius: 10,
            background: '#fff',
            minHeight: 320,
            padding: '28px 36px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'auto',
          }}
        >
          <div
            className="rich-text-content"
            style={{ width: '100%' }}
            {...(/<\w+[^>]*>/.test(page.html)
              ? { dangerouslySetInnerHTML: { __html: prefixHtmlInternalUrls(page.html) } }
              : { children: page.html })}
          />
        </div>
      )}

      {/* 翻页控制条 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 10,
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <Button icon={<ArrowLeftOutlined />} disabled={idx === 0} onClick={() => setIdx((v) => v - 1)}>
          上一页
        </Button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          {slides.map((_, i) => (
            <span
              key={i}
              onClick={() => setIdx(i)}
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                cursor: 'pointer',
                background: i === idx ? 'var(--servhub-primary, #0085d0)' : 'var(--servhub-divider, #e0e0e0)',
              }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
            />
          ))}
          <Typography.Text type="secondary" style={{ fontSize: 13, marginInlineStart: 8 }}>
            {idx + 1} / {total}（← → 方向键翻页）
          </Typography.Text>
        </div>
        <Button disabled={idx >= total - 1} onClick={() => setIdx((v) => v + 1)}>
          下一页 <ArrowRightOutlined style={{ marginInlineStart: 4 }} />
        </Button>
      </div>
    </div>
  );
}
