// 培训学院学习端扩展页：我的任务 / 我的证书 / 问卷
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Empty,
  Form,
  Input,
  Modal,
  Radio,
  Result,
  Row,
  Skeleton,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  AuditOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  FileDoneOutlined,
  PlayCircleOutlined,
  SafetyCertificateOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  trainingApi,
  type TrainingCertificateItem,
  type TrainingMyTask,
  type TrainingSurveyDetail,
} from '../../api';

// ════════════════════ 我的培训任务 ════════════════════

export function MyTasksPage() {
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<TrainingMyTask[] | null>(null);
  const [filter, setFilter] = useState<'todo' | 'done' | 'all'>('todo');

  const load = useCallback(() => {
    trainingApi.myTasks().then(setTasks).catch(() => setTasks([]));
  }, []);

  useEffect(() => { load(); }, [load]);

  const goTarget = (t: TrainingMyTask) => {
    if (t.kind === 'course') navigate(`/training/courses/${t.targetId}`);
    else if (t.kind === 'exam') navigate(`/training/exams/${t.targetId}`);
    else navigate(`/training/scenarios/${t.targetId}`);
  };

  const filtered = (tasks ?? []).filter((t) =>
    filter === 'all' ? true : filter === 'done' ? t.done : !t.done,
  );

  const pending = (tasks ?? []).filter((t) => !t.done);

  return (
    <div style={{ maxWidth: 880, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h2 style={{ margin: 0 }}><AuditOutlined /> 我的培训任务</h2>
        <Radio.Group
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          optionType="button"
          buttonStyle="solid"
          options={[
            { value: 'todo', label: `进行中 ${pending.length}` },
            { value: 'done', label: '已完成' },
            { value: 'all', label: '全部' },
          ]}
        />
      </div>

      {!tasks ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : filtered.length === 0 ? (
        <Empty description={filter === 'todo' ? '太棒了，没有待完成的任务' : '暂无记录'} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtered.map((t) => (
            <Card key={t.id} size="small" styles={{ body: { padding: '14px 16px' } }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600 }}>{t.title}</span>
                    <Tag bordered={false} color="geekblue">{t.kindLabel}</Tag>
                    {t.required ? <Tag color="red" bordered={false}>必修</Tag> : <Tag bordered={false}>选修</Tag>}
                    {t.newbie && <Tag bordered={false} color="gold">新人任务</Tag>}
                    {t.done ? (
                      <Tag color="green" bordered={false}><CheckCircleOutlined /> 已完成</Tag>
                    ) : t.overdue ? (
                      <Tag color="orange" bordered={false}><ClockCircleOutlined /> 已逾期</Tag>
                    ) : (
                      <Tag bordered={false}><ClockCircleOutlined /> 进行中 {t.progress > 0 ? `· ${t.progress}%` : ''}</Tag>
                    )}
                  </div>
                  {t.targetTitle && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      内容：{t.targetTitle}
                      {t.dueDate ? ` · 截止 ${dayjs(t.dueDate).format('YYYY-MM-DD')}` : ''}
                    </Typography.Text>
                  )}
                </div>
                {!t.done && (
                  <Button type="primary" size="small" icon={<PlayCircleOutlined />} onClick={() => goTarget(t)}>
                    {t.kind === 'exam' ? '去考试' : t.kind === 'scenario' ? '去演练' : '去学习'}
                  </Button>
                )}
              </div>
              {t.description && (
                <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0, fontSize: 12 }}>
                  {t.description}
                </Typography.Paragraph>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ════════════════════ 我的证书 ════════════════════

export function MyCertificatesPage() {
  const [certs, setCerts] = useState<TrainingCertificateItem[] | null>(null);

  useEffect(() => {
    trainingApi.myCertificates().then(setCerts).catch(() => setCerts([]));
  }, []);

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }}>
      <h2 style={{ marginBottom: 14 }}><SafetyCertificateOutlined /> 我的证书</h2>
      {!certs ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : certs.length === 0 ? (
        <Empty description="还没有证书 — 通过考试或学完课程即可自动获得" />
      ) : (
        <Row gutter={[16, 16]}>
          {certs.map((c) => (
            <Col xs={24} sm={12} md={8} key={c.id}>
              <div
                className="training-cert-card"
                onClick={() => window.print()}
                title="点击打印证书"
                style={{
                  borderRadius: 12,
                  padding: 24,
                  textAlign: 'center',
                  cursor: 'pointer',
                  border: '2px solid #d4af37',
                  background: 'linear-gradient(160deg, #fffdf5 0%, #fffbe8 100%)',
                }}
              >
                <TrophyOutlined style={{ fontSize: 36, color: '#d4af37' }} />
                <div style={{ fontSize: 13, color: '#8c6b1f', letterSpacing: 4, marginTop: 8 }}>TRAINING CERTIFICATE</div>
                <Typography.Title level={4} style={{ margin: '10px 0 4px' }}>{c.sourceTitle}</Typography.Title>
                <Tag bordered={false} color={c.sourceType === 'exam' ? 'gold' : 'blue'} style={{ marginBottom: 8 }}>
                  {c.sourceType === 'exam' ? `考试通过 · ${c.score ?? '-'} 分` : '课程完成'}
                </Tag>
                <div style={{ fontSize: 12, color: '#8c8c8c' }}>编号：{c.serialNo}</div>
                <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 2 }}>
                  {dayjs(c.issuedAt).format('YYYY 年 MM 月 DD 日')}颁发
                </div>
                <div style={{ marginTop: 10 }}>
                  <FileDoneOutlined style={{ color: '#d4af37' }} />
                  <Typography.Text type="secondary" style={{ fontSize: 12, marginInlineStart: 4 }}>点击打印 / 保存</Typography.Text>
                </div>
              </div>
            </Col>
          ))}
        </Row>
      )}
    </div>
  );
}

// ════════════════════ 培训问卷 ════════════════════

export function SurveysPage() {
  const [surveys, setSurveys] = useState<TrainingSurveyDetail[] | null>(null);
  const [active, setActive] = useState<TrainingSurveyDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const [form] = Form.useForm();

  const load = useCallback(() => {
    trainingApi.listSurveys().then(setSurveys).catch(() => setSurveys([]));
  }, []);

  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    if (!active) return;
    // 必答校验
    for (const q of active.questions) {
      if (!q.required) continue;
      const v = answers[q.id];
      const empty = Array.isArray(v) ? v.length === 0 : !v;
      if (empty) {
        message.warning(`请回答：${q.title}`);
        return;
      }
    }
    setSubmitting(true);
    try {
      await trainingApi.submitSurvey(
        active.id,
        active.questions.map((q) => ({ id: q.id, value: answers[q.id] ?? (q.type === 'multi' ? [] : '') })),
      );
      message.success('感谢参与，问卷已提交');
      setDoneIds((prev) => [...prev, active.id]);
      setActive(null);
      setAnswers({});
    } catch {
      // 拦截器已提示（如重复提交）
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <h2 style={{ marginBottom: 14 }}><FileDoneOutlined /> 培训问卷</h2>
      {!surveys ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : active ? (
        <Card
          title={active.title}
          extra={<Button size="small" onClick={() => setActive(null)}>返回列表</Button>}
        >
          {active.description && <Typography.Paragraph type="secondary">{active.description}</Typography.Paragraph>}
          <Form form={form} layout="vertical">
            {active.questions.map((q, idx) => (
              <Form.Item key={q.id} label={`${idx + 1}. ${q.title}${q.required ? '（必答）' : ''}`}>
                {q.type === 'single' && (
                  <Radio.Group
                    value={answers[q.id]}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  >
                    {(q.options ?? []).map((opt) => (
                      <Radio key={opt} value={opt} style={{ display: 'block', padding: '4px 0' }}>{opt}</Radio>
                    ))}
                  </Radio.Group>
                )}
                {q.type === 'multi' && (
                  <Checkbox.Group
                    value={Array.isArray(answers[q.id]) ? (answers[q.id] as string[]) : []}
                    onChange={(vals) => setAnswers((prev) => ({ ...prev, [q.id]: vals }))}
                    options={(q.options ?? []).map((opt) => ({ value: opt, label: opt }))}
                  />
                )}
                {q.type === 'text' && (
                  <Input.TextArea
                    value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    autoSize={{ minRows: 2, maxRows: 6 }}
                    maxLength={500}
                  />
                )}
              </Form.Item>
            ))}
          </Form>
          <Button type="primary" loading={submitting} onClick={submit}>提交问卷</Button>
        </Card>
      ) : surveys.length === 0 ? (
        <Empty description="暂无进行中的问卷" />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Alert type="info" showIcon message="你的回答仅用于改进培训内容，请放心填写" />
          {surveys.map((s) => {
            const done = doneIds.includes(s.id);
            return (
              <Card key={s.id} size="small">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{s.title}</div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {s.description || `${s.questions.length} 个问题 · 预计 2 分钟`}
                    </Typography.Text>
                  </div>
                  <Button
                    type={done ? 'default' : 'primary'}
                    size="small"
                    disabled={done}
                    icon={done ? <CheckCircleOutlined /> : undefined}
                    onClick={() => { setActive(s); setAnswers({}); }}
                  >
                    {done ? '已提交' : '去填写'}
                  </Button>
                </div>
              </Card>
            );
          })}
          {doneIds.length > 0 && (
            <Result status="success" title="今日问卷已全部提交" style={{ padding: 12 }} />
          )}
        </div>
      )}
    </div>
  );
}
