// 考试作答：倒计时自动交卷 + 交卷后成绩与逐题解析
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Radio,
  Result,
  Skeleton,
  Statistic,
  Tag,
  Typography,
  Watermark,
  message,
} from 'antd';
import { useAuthStore } from '../../stores/auth';
import {
  CheckCircleFilled,
  CloseCircleFilled,
  RedoOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import {
  trainingApi,
  type ExamResult,
  type TrainingExamDetail,
  type TrainingQuestionItem,
} from '../../api';
import { BADGE_NAME_MAP, QUESTION_TYPE_LABELS, celebrateBadges } from './shared';

function QuestionCard({
  q,
  index,
  value,
  disabled,
  onChange,
  footer,
  status,
}: {
  q: TrainingQuestionItem;
  index: number;
  value: string;
  disabled?: boolean;
  onChange: (v: string) => void;
  footer?: React.ReactNode;
  status?: 'correct' | 'wrong';
}) {
  return (
    <Card
      size="small"
      style={{
        marginBottom: 12,
        borderColor: status === 'correct' ? '#b7eb8f' : status === 'wrong' ? '#ffa39e' : undefined,
        background: status === 'correct' ? '#f6ffed' : status === 'wrong' ? '#fff1f0' : undefined,
      }}
    >
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <Tag color="geekblue" style={{ marginTop: 3 }}>{QUESTION_TYPE_LABELS[q.type] ?? q.type}</Tag>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600 }}>
            {index + 1}. {q.stem}{' '}
            {status === 'correct' && <CheckCircleFilled style={{ color: '#5e9a22' }} />}
            {status === 'wrong' && <CloseCircleFilled style={{ color: '#ff4d4f' }} />}
          </div>
          <div style={{ marginTop: 8 }}>
            {q.type === 'single' ? (
              <Radio.Group value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                {q.options.map((o) => (
                  <Radio key={o.key} value={o.key} style={{ display: 'block', padding: '5px 0' }}>
                    {o.key}. {o.text}
                  </Radio>
                ))}
              </Radio.Group>
            ) : q.type === 'judge' ? (
              <Radio.Group value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                <Radio value="对" style={{ padding: '4px 12px 4px 0' }}>对</Radio>
                <Radio value="错">错</Radio>
              </Radio.Group>
            ) : (
              <Input
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
                placeholder="请输入答案"
                style={{ maxWidth: 400 }}
              />
            )}
          </div>
          {footer}
        </div>
      </div>
    </Card>
  );
}

export default function ExamTake() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const watermarkName = `${user?.lastName ?? ''}${user?.firstName ?? ''}` || user?.username || '';
  const [exam, setExam] = useState<TrainingExamDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ExamResult | null>(null);
  const [remainSec, setRemainSec] = useState(0);
  const submittedRef = useRef(false);

  useEffect(() => {
    if (!id) return;
    trainingApi.examDetail(id)
      .then((e) => {
        setExam(e);
        setRemainSec(e.durationMin * 60);
      })
      .catch(() => message.error('试卷加载失败'))
      .finally(() => setLoading(false));
  }, [id]);

  const doSubmit = async () => {
    if (!exam || !id || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    try {
      const usedSec = exam.durationMin * 60 - remainSec;
      const res = await trainingApi.submitExam(id, {
        answers: exam.questions.map((q) => ({ questionId: q.id, answer: answers[q.id] ?? '' })),
        durationSec: Math.max(0, usedSec),
      });
      setResult(res);
      if (res.passed) message.success(`恭喜通过！得分 ${res.score}`);
      else message.warning(`得分 ${res.score} 分，未达到及格线 ${res.passScore} 分`);
      celebrateBadges(res.newBadges, BADGE_NAME_MAP);
    } catch {
      submittedRef.current = false;
      message.error('交卷失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  // 倒计时
  useEffect(() => {
    if (!exam || result) return;
    const timer = setInterval(() => {
      setRemainSec((s) => {
        if (s <= 1) {
          clearInterval(timer);
          void doSubmit();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam, result]);

  const answeredCount = useMemo(
    () => (exam?.questions ?? []).filter((q) => (answers[q.id] ?? '').trim()).length,
    [exam, answers],
  );

  if (loading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (!exam) return <Empty description="考试不存在或已下架" />;

  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  // 成绩页
  if (result) {
    return (
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        <Result
          status={result.passed ? 'success' : 'error'}
          title={result.passed ? '考试通过！' : '未通过'}
          subTitle={`得分 ${result.score} 分（及格线 ${result.passScore} 分）· 答对 ${result.correct}/${result.total} 题 · 获得 ${result.xpGained} XP`}
          extra={
            <Button type="primary" onClick={() => navigate('/training/exams')}>
              返回考试列表
            </Button>
          }
        />
        <Card title="逐题解析">
          {exam.questions.map((q, i) => {
            const d = result.details.find((x) => x.questionId === q.id);
            const correct = d?.correct ?? false;
            return (
              <QuestionCard
                key={q.id}
                q={q}
                index={i}
                value={d?.answer ?? ''}
                disabled
                onChange={() => undefined}
                status={correct ? 'correct' : 'wrong'}
                footer={
                  <>
                    {!correct && d && (
                      <div style={{ marginTop: 8, color: '#8c8c8c', fontSize: 13 }}>
                        正确答案：
                        <span style={{ color: '#5e9a22', fontWeight: 600 }}>
                          {q.type === 'single'
                            ? `${d.correctAnswer}. ${q.options.find((o) => o.key === d.correctAnswer)?.text ?? ''}`
                            : d.correctAnswer}
                        </span>
                      </div>
                    )}
                    {d?.explanation && (
                      <div style={{ marginTop: 6, color: '#595959', fontSize: 13 }}>
                        <Tag color="blue" bordered={false}>解析</Tag>
                        {d.explanation}
                      </div>
                    )}
                  </>
                }
              />
            );
          })}
          <div style={{ textAlign: 'center' }}>
            <Button icon={<RedoOutlined />} onClick={() => window.location.reload()}>
              再考一次
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // 题库被清空 / 考试未配题时给提示，避免渲染出一张空白卷子
  if (exam.questions.length === 0) {
    return (
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        <Empty description="该考试还没有配置题目，请先在题库中选题并保存考试" />
      </div>
    );
  }

  // 答题页（带用户信息水印，防截屏外传）
  return (
    <Watermark
      content={[watermarkName, new Date().toLocaleString('zh-CN')]}
      style={{ minHeight: '100%' }}
      font={{ fontSize: 13, color: 'rgba(0,0,0,0.06)' }}
    >
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
      {typeof exam.retakesLeft === 'number' && (
        <Alert
          style={{ marginBottom: 12 }}
          type={exam.retakesLeft === 0 ? 'error' : 'info'}
          showIcon
          message={exam.retakesLeft === 0 ? '本场考试次数已用完，本次成绩将无法再次考试' : `本场考试最多可考 ${exam.retakesLeft} 次，请认真作答`}
        />
      )}
      <Card style={{ marginBottom: 16, position: 'sticky', top: 0, zIndex: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <Typography.Title level={4} style={{ margin: 0 }}>
              <SafetyCertificateOutlined /> {exam.title}
            </Typography.Title>
            <Typography.Text type="secondary">{exam.description}</Typography.Text>
          </div>
          <div style={{ display: 'flex', gap: 24, alignItems: 'center' }}>
            <Statistic
              title="剩余时间"
              value={fmt(remainSec)}
              valueStyle={{ color: remainSec < 300 ? '#ff4d4f' : '#0085d0', fontVariantNumeric: 'tabular-nums' }}
            />
            <Statistic title="答题进度" value={answeredCount} suffix={`/ ${exam.questions.length}`} />
          </div>
        </div>
        {remainSec < 300 && (
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message="时间不足 5 分钟，请尽快完成作答，到时将自动交卷。"
          />
        )}
      </Card>

      {exam.questions.map((q, i) => (
        <QuestionCard
          key={q.id}
          q={q}
          index={i}
          value={answers[q.id] ?? ''}
          onChange={(v) => setAnswers((prev) => ({ ...prev, [q.id]: v }))}
        />
      ))}

      <div style={{ textAlign: 'center', padding: '12px 0 40px' }}>
        <Button
          type="primary"
          size="large"
          danger
          loading={submitting}
          onClick={() => {
            if (answeredCount < exam.questions.length) {
              Modal.confirm({
                title: `还有 ${exam.questions.length - answeredCount} 题未作答`,
                content: '未作答的题目按错误计分，确认要交卷吗？',
                okText: '确认交卷',
                cancelText: '继续答题',
                onOk: doSubmit,
              });
              return;
            }
            Modal.confirm({
              title: '确认交卷？',
              content: '交卷后将立即批改并公布成绩。',
              okText: '确认交卷',
              cancelText: '再检查一下',
              onOk: doSubmit,
            });
          }}
        >
          交卷
        </Button>
      </div>
      </div>
    </Watermark>
  );
}
