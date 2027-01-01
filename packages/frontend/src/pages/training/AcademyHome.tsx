// 培训学院首页（学习工作台）
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Card,
  Col,
  Empty,
  Progress,
  Row,
  Skeleton,
  Statistic,
  Tag,
  Typography,
} from 'antd';
import {
  AuditOutlined,
  BookOutlined,
  CheckCircleOutlined,
  EditOutlined,
  FieldTimeOutlined,
  FireOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingOverview } from '../../api';
import { LevelTag } from './shared';
import { BANNER_ASPECT, type CoverCropParams } from './cover-crop';
import CoverImage from './CoverImage';
import { withBase } from '../../utils/basePath';

export default function AcademyHome() {
  const navigate = useNavigate();
  const [data, setData] = useState<TrainingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  // 顶部横幅背景（管理员可上传并裁剪）
  const [banner, setBanner] = useState<{
    attachmentId: string | null;
    crop: CoverCropParams | null;
  }>({ attachmentId: null, crop: null });

  useEffect(() => {
    trainingApi.overview()
      .then(setData)
      .catch(() => undefined)
      .finally(() => setLoading(false));
    trainingApi.homeBanner()
      .then(setBanner)
      .catch(() => undefined);
  }, []);

  if (loading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (!data) return <Empty description="加载失败，请刷新重试" />;

  const lessonPct = data.stats.lessonTotal > 0
    ? Math.round((data.stats.lessonDone / data.stats.lessonTotal) * 100)
    : 0;
  const xpPct = data.level.nextLevel
    ? Math.min(100, Math.round(((data.level.xp) / data.level.nextLevel.min) * 100))
    : 100;

  return (
    <div>
      {/* 顶部：等级与经验（横幅固定 6:1，与管理端裁剪框完全一致，所见即所得） */}
      <Card
        className="training-banner-card"
        style={{
          position: 'relative',
          overflow: 'hidden',
          // 宽高比与 CoverUploader 共用 BANNER_ASPECT：裁剪框看到的比例 = 这里的实际比例
          aspectRatio: `${BANNER_ASPECT} / 1`,
          minHeight: 176,
          background: banner.attachmentId ? 'transparent' : 'linear-gradient(135deg, #0085d0 0%, #1a9be4 60%, #67e8f9 100%)',
          borderColor: 'transparent',
        }}
        styles={{
          body: {
            // 绝对定位铺满卡片：卡片高度只由 6:1 宽高比决定，
            // 内容多少不会把横幅撑高，背景图的裁剪比例才稳定
            position: 'absolute',
            inset: 0,
            padding: '24px 32px',
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            zIndex: 1,
          },
        }}
      >
        {banner.attachmentId && (
          <CoverImage
            src={withBase(`/api/attachments/training-image/${banner.attachmentId}`)}
            crop={banner.crop}
            aspectRatio={BANNER_ASPECT}
            style={{ zIndex: 0 }}
          />
        )}
        <Row align="middle" gutter={24} style={{ width: '100%' }}>
          <Col flex="auto">
            <Typography.Title level={3} style={{ color: banner.attachmentId ? '#1f1f1f' : '#fff', margin: 0 }}>
              你好，欢迎来到培训学院
            </Typography.Title>
            <div style={{ color: banner.attachmentId ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.96)', fontSize: 15, fontWeight: 500, marginTop: 8 }}>
              学课程 · 刷练习 · 考认证 · 练实战，一步步成为金牌项目经理
            </div>
            <div style={{ marginTop: 16, maxWidth: 480 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: banner.attachmentId ? 'rgba(0,0,0,0.75)' : '#fff', fontSize: 13, marginBottom: 4 }}>
                <span>当前 {data.level.name} · {data.level.xp} XP</span>
                {data.level.nextLevel && (
                  <span>下一级 {data.level.nextLevel.name} 还差 {Math.max(0, data.level.nextLevel.min - data.level.xp)} XP</span>
                )}
              </div>
              <Progress percent={xpPct} showInfo={false} strokeColor="#8fc31e" trailColor={banner.attachmentId ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.25)'} size="small" />
            </div>
          </Col>
          <Col>
            <div style={{ textAlign: 'center', color: banner.attachmentId ? '#1f1f1f' : '#fff' }}>
              <TrophyOutlined style={{ fontSize: 42 }} />
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>Lv.{data.level.level}</div>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{data.level.name}</div>
            </div>
          </Col>
        </Row>
      </Card>

      {/* 快捷入口 */}
      <Row gutter={16} style={{ marginTop: 16 }}>
        {[
          { key: 'tasks', title: '我的任务', desc: '必修任务在这里', icon: <AuditOutlined />, path: '/training/tasks', color: '#0085d0' },
          { key: 'courses', title: '课程学习', desc: `${data.stats.courseTotal} 门课程`, icon: <BookOutlined />, path: '/training/courses', color: '#0098ad' },
          { key: 'practice', title: '刷题练习', desc: `正确率 ${data.stats.practiceCorrectRate}%`, icon: <EditOutlined />, path: '/training/practice', color: '#8fc31e' },
          { key: 'exams', title: '认证考试', desc: `最高 ${data.stats.bestExamScore} 分`, icon: <CheckCircleOutlined />, path: '/training/exams', color: '#ffd000' },
          { key: 'scenarios', title: '实战演练', desc: `场均 ${data.stats.avgStars} 星`, icon: <FieldTimeOutlined />, path: '/training/scenarios', color: '#a6165f' },
          { key: 'certificates', title: '我的证书', desc: '通过的认证与完成的课程', icon: <SafetyCertificateOutlined />, path: '/training/certificates', color: '#7f4f21' },
        ].map((item) => (
          <Col xs={12} md={8} lg={4} key={item.key}>
            <Card hoverable onClick={() => navigate(item.path)} styles={{ body: { padding: 20 } }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{
                  width: 46, height: 46, borderRadius: 12, display: 'flex', alignItems: 'center',
                  justifyContent: 'center', fontSize: 22, color: '#fff', background: item.color,
                }}>
                  {item.icon}
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{item.title}</div>
                  <div style={{ color: '#8c8c8c', fontSize: 12 }}>{item.desc}</div>
                </div>
              </div>
            </Card>
          </Col>
        ))}
      </Row>

      <Row gutter={16} style={{ marginTop: 16 }}>
        {/* 学习数据 */}
        <Col xs={24} lg={14}>
          <Card title="我的学习数据" extra={<Button type="link" size="small" onClick={() => navigate('/training/progress')}>查看详情</Button>}>
            <Row gutter={16}>
              <Col span={6}><Statistic title="已完成课时" value={data.stats.lessonDone} suffix={`/ ${data.stats.lessonTotal}`} /></Col>
              <Col span={6}><Statistic title="练习次数" value={data.stats.practiceCount} /></Col>
              <Col span={6}><Statistic title="考试通过" value={data.stats.examPassed} suffix={`/ ${data.stats.examCount}`} /></Col>
              <Col span={6}><Statistic title="获得徽章" value={data.badgeCount} suffix={`/ ${data.badgeTotal}`} /></Col>
            </Row>
            <div style={{ marginTop: 16 }}>
              <div style={{ marginBottom: 4, color: '#8c8c8c', fontSize: 13 }}>课程完成进度</div>
              <Progress percent={lessonPct} status={lessonPct >= 100 ? 'success' : 'active'} />
            </div>
            <div style={{ marginTop: 12 }}>
              <div style={{ marginBottom: 8, color: '#8c8c8c', fontSize: 13 }}>最近学习记录</div>
              {data.recentAttempts.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有学习记录，去开启第一课吧" />}
              {data.recentAttempts.map((a) => (
                <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f5f5f5', fontSize: 13 }}>
                  <span>
                    <Tag style={{ marginInlineEnd: 6 }}>
                      {a.kind === 'practice' ? '练习' : a.kind === 'exam' ? '考试' : '训练'}
                    </Tag>
                    {a.title}
                  </span>
                  <span style={{ color: a.passed ? '#5e9a22' : '#d08a0a' }}>{a.score} 分 {a.passed ? '通过' : ''}</span>
                </div>
              ))}
            </div>
          </Card>
        </Col>

        {/* 学习路径 + 排行入口 */}
        <Col xs={24} lg={10}>
          <Card title={<span><RocketOutlined /> 选择学习路径</span>} style={{ marginBottom: 16 }}>
            {data.pathGoals.map((g) => (
              <div
                key={g.id}
                onClick={() => navigate(`/training/progress?goal=${g.id}`)}
                style={{ display: 'flex', gap: 12, padding: '10px 12px', borderRadius: 8, cursor: 'pointer', transition: 'background .2s' }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#f0f5ff'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
              >
                <span style={{ fontSize: 22, color: '#0085d0' }}>{g.name?.charAt(0) ?? '·'}</span>
                <div>
                  <div style={{ fontWeight: 600 }}>{g.name}</div>
                  <div style={{ color: '#8c8c8c', fontSize: 12 }}>{g.desc}</div>
                </div>
              </div>
            ))}
          </Card>
          <Card title={<span><FireOutlined /> 冲榜赚经验</span>}>
            <p style={{ color: '#595959' }}>
              每完成一个课时、答对一道题、通过一场考试都能获得经验值，升级到
              <LevelTag level={{ level: 5, name: '培训导师' }} size="small" />
              想不想试试？
            </p>
            <Button type="primary" ghost onClick={() => navigate('/training/leaderboard')}>
              查看经验排行榜
            </Button>
          </Card>
        </Col>
      </Row>
    </div>
  );
}
