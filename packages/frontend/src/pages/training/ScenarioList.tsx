// 实战演练列表
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Col, Empty, Row, Select, Skeleton, Tag } from 'antd';
import { CommentOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { trainingApi, type TrainingScenarioListItem } from '../../api';
import { Stars } from './shared';
import { ProjectTag, useTrainingProjects } from './project-scope';

const DIFF_LABELS: Record<number, { text: string; color: string }> = {
  1: { text: '新手', color: 'green' },
  2: { text: '进阶', color: 'blue' },
  3: { text: '困难', color: 'orange' },
  4: { text: '地狱', color: 'red' },
};

export default function ScenarioList() {
  const navigate = useNavigate();
  const [list, setList] = useState<TrainingScenarioListItem[] | null>(null);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const projects = useTrainingProjects();

  useEffect(() => {
    trainingApi.listScenarios({ projectId }).then(setList).catch(() => setList([]));
  }, [projectId]);

  if (!list) return <Skeleton active paragraph={{ rows: 8 }} />;

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>
            <ThunderboltOutlined /> 实战演练
          </h2>
          <p style={{ color: '#8c8c8c', margin: '8px 0 0' }}>
            扮演客服，与模拟客户进行多轮对话。每个阶段选择你的应对话术，系统会即时给出反馈与评分。
          </p>
        </div>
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
      {list.length === 0 && <Empty description="暂无实战训练场景" />}
      <Row gutter={[16, 16]}>
        {list.map((s) => {
          const diff = DIFF_LABELS[s.difficulty] ?? { text: `难度${s.difficulty}`, color: 'blue' };
          return (
            <Col xs={24} md={12} key={s.id}>
              <Card
                hoverable
                onClick={() => navigate(`/training/scenarios/${s.id}`)}
                styles={{ body: { padding: 20 } }}
              >
                <div style={{ display: 'flex', gap: 14 }}>
                  <div style={{
                    width: 46, height: 46, borderRadius: 12, flexShrink: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 22, color: '#fff', background: 'linear-gradient(135deg, #ea580c, #ffc53d)',
                  }}>
                    <CommentOutlined />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 15 }}>{s.title}</span>
                      <ProjectTag projectId={s.projectId} projects={projects} />
                      <Tag color={diff.color} style={{ marginInlineEnd: 0 }}>{diff.text}</Tag>
                    </div>
                    <div style={{ color: '#8c8c8c', fontSize: 13, margin: '6px 0', minHeight: 36 }}>
                      {s.intro?.length > 70 ? `${s.intro.slice(0, 70)}...` : s.intro}
                    </div>
                    <div style={{ fontSize: 13, color: '#595959' }}>
                      模拟客户：<b>{s.customerName}</b>（{s.customerRole} · {s.customerMood}）
                    </div>
                    <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <Tag bordered={false} color="blue">{s.stageCount} 阶段</Tag>
                      {s.skillFocus.map((k) => <Tag key={k} bordered={false} color="cyan">{k}</Tag>)}
                    </div>
                  </div>
                </div>
                <div style={{
                  marginTop: 14, display: 'flex',
                  justifyContent: 'space-between', alignItems: 'center',
                }}>
                  <span style={{ fontSize: 13, color: '#8c8c8c' }}>
                    已练 {s.attemptCount} 次 · 最佳
                    {s.bestStars > 0 ? <span style={{ marginLeft: 6 }}><Stars value={s.bestStars} /></span> : ' 未挑战'}
                  </span>
                  <Button
                    type="primary"
                    size="small"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      navigate(`/training/scenarios/${s.id}`);
                    }}
                  >
                    {s.bestStars > 0 ? '再练一次' : '开始演练'}
                  </Button>
                </div>
              </Card>
            </Col>
          );
        })}
      </Row>
    </div>
  );
}
