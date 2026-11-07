// 课程列表
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Col, Empty, Progress, Row, Segmented, Skeleton, Tag, Tooltip, message } from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingCourseListItem } from '../../api';
import { LEVEL_NAMES } from './shared';
import { CourseIcon } from './course-icons';

/** 卡片背景图地址：附件 ID → 公开读取地址（按图片真实 MIME 输出） */
export function coverUrl(attachmentId?: string | null): string | null {
  if (!attachmentId) return null;
  return `/api/attachments/training-image/${attachmentId}`;
}

export default function CourseList() {
  const navigate = useNavigate();
  const [courses, setCourses] = useState<TrainingCourseListItem[] | null>(null);
  const [category, setCategory] = useState<string>('全部');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => {
    trainingApi.listCourses().then(setCourses).catch(() => setCourses([]));
  };

  useEffect(() => { load(); }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    (courses ?? []).forEach((c) => set.add(c.category));
    return ['全部', ...[...set]];
  }, [courses]);

  const filtered = useMemo(
    () => (courses ?? []).filter((c) => category === '全部' || c.category === category),
    [courses, category],
  );

  /** 报名 / 取消报名 */
  const handleEnroll = async (c: TrainingCourseListItem) => {
    setBusyId(c.id);
    try {
      if (c.enrollmentStatus === 'approved' || c.enrollmentStatus === 'pending') {
        await trainingApi.cancelEnrollment(c.id);
        message.success('已取消报名');
      } else {
        const r = await trainingApi.enrollCourse(c.id);
        message.success(r.message || '报名成功');
      }
      load();
    } catch (e) {
      message.error((e as { message?: string })?.message || '操作失败');
    } finally {
      setBusyId(null);
    }
  };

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
          const bg = coverUrl(c.coverAttachmentId);
          // 报名入口：未报名（且开放报名）的 course 一律显示报名按钮；open 即报即过，approval 进入审批
          const needEnroll = c.enrollmentMode !== 'closed' && c.enrollmentStatus !== 'approved';
          const status = c.enrollmentStatus;
          return (
            <Col xs={24} sm={12} lg={8} xl={6} key={c.id}>
              <Card
                hoverable
                onClick={() => navigate(`/training/courses/${c.id}`)}
                style={{ height: '100%' }}
                styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', height: '100%' } }}
              >
                <div style={{
                  height: 96,
                  borderRadius: '8px 8px 0 0',
                  // 上传了背景图就用背景图（等比 cover 铺满 + 管理员裁剪参数），否则回退到主题色渐变
                  background: bg ? 'transparent' : `linear-gradient(135deg, ${c.color || '#1677ff'} 0%, #69b1ff 100%)`,
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0 18px',
                  color: '#fff',
                  position: 'relative',
                  overflow: 'hidden',
                }}>
                  {bg && (
                    <img
                      src={bg}
                      alt=""
                      aria-hidden
                      draggable={false}
                      style={{
                        position: 'absolute',
                        left: '50%',
                        top: '50%',
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        transform: `translate(calc(-50% + ${c.coverCrop?.offsetX ?? 0}px), calc(-50% + ${c.coverCrop?.offsetY ?? 0}px)) scale(${(c.coverCrop?.scale ?? 100) / 100})`,
                        pointerEvents: 'none',
                        userSelect: 'none',
                      }}
                    />
                  )}
                  <span style={{ marginRight: 12, display: 'inline-flex', position: 'relative' }}>
                    <CourseIcon name={c.icon} size={34} style={{ color: '#fff' }} />
                  </span>
                  <div style={{ minWidth: 0, position: 'relative' }}>
                    <Tag color="white" style={{ color: c.color, fontWeight: 600, marginBottom: 4 }}>
                      {LEVEL_NAMES[c.level] ?? `L${c.level}`}
                    </Tag>
                    <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3, color: bg ? '#1f1f1f' : '#fff' }}>{c.title}</div>
                  </div>
                  {/* 报名人数 */}
                  {(c.enrolledCount ?? 0) > 0 && (
                    <Tooltip title={`已报名 ${c.enrolledCount} 人${c.maxEnrollments ? ` / 上限 ${c.maxEnrollments} 人` : ''}`}>
                      <span style={{
                        position: 'absolute', right: 12, top: 10, zIndex: 1,
                        background: 'rgba(255,255,255,0.22)', borderRadius: 10,
                        padding: '1px 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4,
                      }}>
                        <TeamOutlined /> {c.enrolledCount}
                      </span>
                    </Tooltip>
                  )}
                </div>
                <div style={{ padding: '12px 16px 16px', flex: 1, display: 'flex', flexDirection: 'column' }}>
                  {/* 简介固定 3 行高度，保证所有课程卡等高 */}
                  <div style={{
                    color: '#595959',
                    fontSize: 13,
                    lineHeight: '20px',
                    height: 60,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    flex: 1,
                  }}>
                    {c.summary?.length > 75 ? `${c.summary.slice(0, 75)}...` : c.summary}
                  </div>
                  {/* 技能标签固定一行高度，超出隐藏，避免卡片高低不一 */}
                  <div style={{ marginTop: 10, display: 'flex', gap: 4, flexWrap: 'nowrap', overflow: 'hidden', height: 22 }}>
                    {c.skills.map((s) => <Tag key={s} bordered={false} color="blue" style={{ flexShrink: 0 }}>{s}</Tag>)}
                    <Tag bordered={false} style={{ flexShrink: 0 }}>{c.lessonTotal} 课时</Tag>
                  </div>
                  {c.finished ? (
                    <Tag color="success" style={{ marginTop: 10, width: 'fit-content' }}>已学完</Tag>
                  ) : (
                    <div style={{ marginTop: 10 }}>
                      <Progress percent={pct} size="small" strokeColor={c.color} />
                    </div>
                  )}

                  {/* 报名区 */}
                  {needEnroll && (
                    <div style={{ marginTop: 10 }}>
                      <Button
                        type="primary"
                        size="small"
                        block
                        loading={busyId === c.id}
                        icon={c.enrollmentStatus === 'pending' ? <ClockCircleOutlined /> : <CheckCircleOutlined />}
                        onClick={(e) => { e.stopPropagation(); handleEnroll(c); }}
                      >
                        {c.enrollmentStatus === 'pending' ? '审核中（点击取消）'
                          : c.enrollmentStatus === 'rejected' ? '重新报名'
                            : c.requireApproval ? '报名学习（需审核）' : '报名学习'}
                      </Button>
                    </div>
                  )}
                  {status === 'approved' && (
                    <Tag color="success" style={{ marginTop: 10, width: 'fit-content' }}>
                      <CheckCircleOutlined /> 已报名
                    </Tag>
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
