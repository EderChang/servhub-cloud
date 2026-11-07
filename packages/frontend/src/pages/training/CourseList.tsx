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

/** 卡片背景图地址：附件 ID → 公开读取地址 */
export function coverUrl(attachmentId?: string | null): string | null {
  if (!attachmentId) return null;
  return `/api/attachments/training-doc/${attachmentId}`;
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
          const needEnroll = c.requireApproval && c.enrollmentStatus !== 'approved';
          const status = c.enrollmentStatus;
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
                  // 上传了背景图就用背景图（应用管理员设定的裁剪），否则回退到主题色渐变
                  backgroundImage: bg
                    ? `url(${bg})`
                    : `linear-gradient(135deg, ${c.color || '#1677ff'} 0%, #69b1ff 100%)`,
                  backgroundSize: bg ? `${100 * ((c.coverCrop?.scale ?? 100) / 100)}% auto` : undefined,
                  backgroundPosition: bg
                    ? `calc(50% + ${c.coverCrop?.offsetX ?? 0}px) calc(50% + ${c.coverCrop?.offsetY ?? 0}px)`
                    : undefined,
                  backgroundRepeat: bg ? 'no-repeat' : undefined,
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0 18px',
                  color: '#fff',
                  position: 'relative',
                }}>
                  <span style={{ marginRight: 12, display: 'inline-flex' }}>
                    <CourseIcon name={c.icon} size={34} style={{ color: '#fff' }} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <Tag color="white" style={{ color: c.color, fontWeight: 600, marginBottom: 4 }}>
                      {LEVEL_NAMES[c.level] ?? `L${c.level}`}
                    </Tag>
                    <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3 }}>{c.title}</div>
                  </div>
                  {/* 报名人数 */}
                  {(c.enrolledCount ?? 0) > 0 && (
                    <Tooltip title={`已报名 ${c.enrolledCount} 人${c.maxEnrollments ? ` / 上限 ${c.maxEnrollments} 人` : ''}`}>
                      <span style={{
                        position: 'absolute', right: 12, top: 10,
                        background: 'rgba(255,255,255,0.22)', borderRadius: 10,
                        padding: '1px 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4,
                      }}>
                        <TeamOutlined /> {c.enrolledCount}
                      </span>
                    </Tooltip>
                  )}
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

                  {/* 报名区 */}
                  {needEnroll && (
                    <div style={{ marginTop: 10 }}>
                      <Button
                        type="primary"
                        size="small"
                        block
                        loading={busyId === c.id}
                        icon={status === 'pending' ? <ClockCircleOutlined /> : <CheckCircleOutlined />}
                        onClick={(e) => { e.stopPropagation(); handleEnroll(c); }}
                      >
                        {status === 'pending' ? '审核中（点击取消）'
                          : status === 'rejected' ? '重新报名'
                            : '报名学习'}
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
