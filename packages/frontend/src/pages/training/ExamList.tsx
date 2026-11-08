// 认证考试列表
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Col, Empty, Row, Select, Skeleton, Tag } from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  FileTextOutlined,
  HistoryOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingExamListItem } from '../../api';
import { formatDateTime } from './shared';
import { ProjectTag, useTrainingProjects } from './project-scope';

export default function ExamList() {
  const navigate = useNavigate();
  const [exams, setExams] = useState<TrainingExamListItem[] | null>(null);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const projects = useTrainingProjects();

  useEffect(() => {
    trainingApi.listExams({ projectId }).then(setExams).catch(() => setExams([]));
  }, [projectId]);

  if (!exams) return <Skeleton active paragraph={{ rows: 8 }} />;

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <h2 style={{ margin: 0 }}>
          <SafetyCertificateOutlined /> 认证考试
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: '#8c8c8c', fontSize: 13 }}>项目：</span>
          <Select
            style={{ width: 200 }}
            value={projectId ?? 'mine'}
            onChange={(v) => setProjectId(v === 'mine' ? undefined : v)}
            options={[
              { value: 'mine', label: '我的项目范围' },
              { value: 'shared', label: '全体客服通用' },
              ...projects.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` })),
            ]}
          />
        </div>
      </div>
      {exams.length === 0 && <Empty description="暂无可参加的考试" />}
      <Row gutter={[16, 16]}>
        {exams.map((e) => (
          <Col xs={24} md={12} key={e.id}>
            <Card
              hoverable
              onClick={() => navigate(`/training/exams/${e.id}`)}
              styles={{ body: { padding: 20 } }}
            >
              <div style={{ display: 'flex', gap: 14 }}>
                <div style={{
                  width: 46, height: 46, borderRadius: 12, flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 22, color: '#fff', background: 'linear-gradient(135deg, #7c3aed, #9254de)',
                }}>
                  <FileTextOutlined />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 15 }}>{e.title}</span>
                    {e.passed && <Tag color="success" style={{ marginInlineEnd: 0 }}>已通过</Tag>}
                    {e.bestScore > 0 && !e.passed && <Tag color="gold" style={{ marginInlineEnd: 0 }}>最高 {e.bestScore} 分</Tag>}
                    <ProjectTag projectId={e.projectId} projects={projects} />
                  </div>
                  <div style={{ color: '#8c8c8c', fontSize: 13, margin: '6px 0', minHeight: 36 }}>
                    {e.description?.length > 70 ? `${e.description.slice(0, 70)}...` : e.description}
                  </div>
                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', color: '#595959', fontSize: 12 }}>
                    <span><CheckCircleOutlined /> 及格 {e.passScore} 分</span>
                    <span><ClockCircleOutlined /> 限时 {e.durationMin} 分钟</span>
                    <span><FileTextOutlined /> {e.questionCount} 题</span>
                    <span>难度 L{e.level}</span>
                  </div>
                  <div style={{ marginTop: 8, color: '#8c8c8c', fontSize: 12 }}>
                    已考 {e.attemptCount} 次
                    {e.lastAttemptAt && (
                      <span> · 最近 <HistoryOutlined /> {formatDateTime(e.lastAttemptAt)}</span>
                    )}
                  </div>
                </div>
              </div>
              <Button
                type={e.passed ? 'default' : 'primary'}
                block
                style={{ marginTop: 14 }}
                onClick={(ev) => {
                  ev.stopPropagation();
                  navigate(`/training/exams/${e.id}`);
                }}
              >
                {e.passed ? '再考一次' : e.attemptCount > 0 ? '继续挑战' : '开始考试'}
              </Button>
            </Card>
          </Col>
        ))}
      </Row>
    </div>
  );
}
