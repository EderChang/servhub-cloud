// 实战演练：六阶段逐步对话，选项后立即反馈，结束后总结
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  Col,
  Empty,
  Result,
  Row,
  Skeleton,
  Steps,
  Tag,
  Typography,
  message,
} from 'antd';
import { ArrowLeftOutlined, RedoOutlined, UserOutlined } from '@ant-design/icons';
import {
  trainingApi,
  type ScenarioResult,
  type TrainingScenarioDetail,
} from '../../api';
import { BADGE_NAME_MAP, Stars, celebrateBadges } from './shared';

interface PickedAnswer {
  stageIndex: number;
  optionIndex: number;
}

export default function ScenarioPlay() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [scenario, setScenario] = useState<TrainingScenarioDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [stageIdx, setStageIdx] = useState(0);
  const [picked, setPicked] = useState<PickedAnswer | null>(null);
  const [answers, setAnswers] = useState<PickedAnswer[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ScenarioResult | null>(null);

  const load = () => {
    if (!id) return;
    setLoading(true);
    trainingApi.scenarioDetail(id)
      .then((s) => setScenario(s))
      .catch(() => message.error('场景加载失败'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [id]);

  const restart = () => {
    setStageIdx(0);
    setPicked(null);
    setAnswers([]);
    setResult(null);
    load();
  };

  const stage = scenario?.stages[stageIdx];

  const pick = (optionIndex: number) => {
    if (!stage || picked) return;
    setPicked({ stageIndex: stageIdx, optionIndex });
  };

  const rollbackSubmit = (currentAnswers: PickedAnswer[]) => {
    setPicked(currentAnswers[currentAnswers.length - 1] ?? null);
    setAnswers(currentAnswers.slice(0, -1));
  };

  const nextStage = () => {
    if (!scenario || !picked) return;
    const nextAnswers = [...answers, picked];
    setAnswers(nextAnswers);
    setPicked(null);
    if (stageIdx + 1 >= scenario.stages.length) {
      // 全部阶段完成，提交
      setSubmitting(true);
      trainingApi.submitScenario(id!, { answers: nextAnswers })
        .then((res) => {
          setResult(res);
          message.success(`演练完成，获得 ${res.stars} 星 · +${res.xpGained} XP`);
          celebrateBadges(res.newBadges, BADGE_NAME_MAP);
        })
        .catch(() => {
          message.error('提交失败，请重试');
          rollbackSubmit(nextAnswers);
        })
        .finally(() => setSubmitting(false));
    } else {
      setStageIdx(stageIdx + 1);
    }
  };

  const bestFeedback = useMemo(() => {
    if (!stage || !picked) return null;
    return stage.options[picked.optionIndex];
  }, [stage, picked]);

  if (loading && !scenario) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (!scenario) return <Empty description="场景不存在" />;

  // 总结页
  if (result) {
    return (
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        <Result
          status={result.stars >= 3 ? 'success' : result.stars >= 2 ? 'warning' : 'info'}
          title={
            <span>
              综合评价 <Stars value={result.stars} size={20} />
            </span>
          }
          subTitle={`得分 ${result.totalScore} / ${result.maxScore} · 获得 ${result.xpGained} XP`}
          extra={[
            <Button key="again" type="primary" icon={<RedoOutlined />} onClick={restart}>
              再练一次
            </Button>,
            <Button key="list" onClick={() => navigate('/training/scenarios')}>返回列表</Button>,
          ]}
        />
        <Card title="逐阶段复盘">
          {result.details.map((d, i) => (
            <Card
              key={i}
              size="small"
              style={{ marginBottom: 12, background: '#fafafa' }}
              title={`${i + 1}. ${d.stageName}`}
              extra={
                <span>
                  {d.score}/{d.maxScore} 分
                </span>
              }
            >
              <div><Tag color="blue">你的应对</Tag>{d.text}</div>
              <div style={{ marginTop: 8, color: '#595959' }}>
                <Tag color="orange">反馈</Tag>{d.feedback}
              </div>
            </Card>
          ))}
        </Card>
      </div>
    );
  }

  // 对话进行中
  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/training/scenarios')} />
        <div style={{ flex: 1 }}>
          <Typography.Title level={3} style={{ margin: 0 }}>{scenario.title}</Typography.Title>
          <Typography.Text type="secondary">{scenario.intro}</Typography.Text>
        </div>
      </div>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Steps
          size="small"
          current={stageIdx}
          items={scenario.stages.map((s, i) => ({
            title: s.name,
            status: i < stageIdx ? 'finish' : i === stageIdx ? 'process' : 'wait',
          }))}
        />
      </Card>

      <Row gutter={16}>
        {/* 客户信息 */}
        <Col xs={24} md={7}>
          <Card size="small">
            <div style={{ textAlign: 'center', padding: '8px 0' }}>
              <div style={{
                width: 56, height: 56, borderRadius: '50%', margin: '0 auto',
                background: '#fff1f0', color: '#ff4d4f', fontSize: 26,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <UserOutlined />
              </div>
              <div style={{ fontWeight: 700, marginTop: 8, fontSize: 15 }}>{scenario.customer.name}</div>
              <div style={{ color: '#8c8c8c', fontSize: 12 }}>{scenario.customer.role}</div>
              <Tag color="red" style={{ marginTop: 8 }}>情绪：{scenario.customer.mood}</Tag>
            </div>
            <div style={{ borderTop: '1px solid #f0f0f0', marginTop: 12, paddingTop: 12 }}>
              <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 6 }}>能力考察</div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {scenario.skillFocus.map((k) => <Tag key={k} color="cyan" bordered={false}>{k}</Tag>)}
              </div>
            </div>
          </Card>
        </Col>

        {/* 对话区 */}
        <Col xs={24} md={17}>
          <Card styles={{ body: { padding: 20, minHeight: 320 } }}>
            {stage ? (
              <>
                <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 4 }}>
                  第 {stageIdx + 1} 阶段 · 目标：{stage.goal}
                </div>
                {/* 客户台词气泡 */}
                <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 16 }}>
                  <div style={{
                    maxWidth: '85%', background: '#f5f5f5', borderRadius: '4px 12px 12px 12px',
                    padding: '10px 14px', lineHeight: 1.7, color: '#333',
                  }}>
                    {stage.customer}
                  </div>
                </div>
                {/* 我的应对（已选择） */}
                {picked && bestFeedback && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                      <div style={{
                        maxWidth: '85%', background: '#e6f4ff', borderRadius: '12px 4px 12px 12px',
                        padding: '10px 14px', lineHeight: 1.7,
                      }}>
                        {bestFeedback.text}
                      </div>
                    </div>
                    {/* 即时反馈 */}
                    <div style={{
                      background: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 8,
                      padding: '10px 14px', marginBottom: 16,
                    }}>
                      <b style={{ color: '#d48806' }}>
                        评分：{bestFeedback.score > 0 ? '+' : ''}{bestFeedback.score} 分
                      </b>
                      <div style={{ color: '#614700', marginTop: 4 }}>{bestFeedback.feedback}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <Button
                        type="primary"
                        loading={submitting}
                        onClick={nextStage}
                      >
                        {stageIdx + 1 >= scenario.stages.length ? '完成演练，查看总结' : '下一阶段 →'}
                      </Button>
                    </div>
                  </>
                )}
                {/* 选项列表 */}
                {!picked && (
                  <div>
                    <div style={{ fontSize: 13, color: '#8c8c8c', marginBottom: 8 }}>请选择你的应对：</div>
                    {stage.options.map((o, i) => (
                      <div
                        key={i}
                        onClick={() => pick(i)}
                        style={{
                          border: '1px solid #d9d9d9', borderRadius: 8, padding: '10px 14px',
                          marginBottom: 8, cursor: 'pointer', transition: 'all .2s', lineHeight: 1.6,
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.borderColor = '#0085d0';
                          e.currentTarget.style.background = '#f0f5ff';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.borderColor = '#d9d9d9';
                          e.currentTarget.style.background = 'transparent';
                        }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                      >
                        <b style={{ color: '#0085d0', marginRight: 8 }}>{String.fromCharCode(65 + i)}</b>
                        {o.text}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <Empty description="阶段数据异常" />
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
