// 刷题练习：抽题作答 → 提交 → 对错与解析
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Radio,
  Result,
  Select,
  Skeleton,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleFilled,
  CloseCircleFilled,
  EditOutlined,
  RedoOutlined,
} from '@ant-design/icons';
import {
  trainingApi,
  type PracticeResult,
  type TrainingQuestionItem,
} from '../../api';
import { BADGE_NAME_MAP, QUESTION_TYPE_LABELS, celebrateBadges } from './shared';
import { ProjectTag, useTrainingProjects } from './project-scope';
import PageHeader from '../../components/ui/PageHeader';

const LIMIT = 10;

export default function Practice() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const courseId = searchParams.get('courseId') ?? undefined;
  const skillTag = searchParams.get('skillTag') ?? undefined;

  const [questions, setQuestions] = useState<TrainingQuestionItem[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<PracticeResult | null>(null);
  const [loadingFirst, setLoadingFirst] = useState(true);
  // 项目切换：undefined=我的项目范围（通用+所在项目），'shared'=仅通用，其他=指定项目
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const projects = useTrainingProjects();
  // 题目的归属项目：练习接口按项目过滤后返回，这里取首题的项目标识用于展示
  const projectTagId = questions?.[0]?.projectId ?? null;

  const load = () => {
    setLoadingFirst(true);
    setAnswers({});
    setResult(null);
    trainingApi.practiceQuestions({ courseId, skillTag, limit: LIMIT, projectId })
      .then((qs) => {
        setQuestions(qs);
        if (qs.length === 0) message.info('当前范围暂无可用题目');
      })
      .catch(() => {
        setQuestions([]);
        message.error('抽题失败，请重试');
      })
      .finally(() => setLoadingFirst(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, skillTag, projectId]);

  const answeredCount = useMemo(
    () => (questions ?? []).filter((q) => (answers[q.id] ?? '').trim()).length,
    [questions, answers],
  );

  const setAnswer = (qid: string, value: string) =>
    setAnswers((prev) => ({ ...prev, [qid]: value }));

  const handleSubmit = async () => {
    if (!questions) return;
    if (answeredCount < questions.length) {
      message.warning(`还有 ${questions.length - answeredCount} 题未作答`);
      return;
    }
    setSubmitting(true);
    try {
      const res = await trainingApi.submitPractice({
        title: courseId ? '课程练习' : skillTag ? `专项练习 · ${skillTag}` : '随机练习',
        skillTags: skillTag ? [skillTag] : undefined,
        answers: questions.map((q) => ({ questionId: q.id, answer: answers[q.id] ?? '' })),
      });
      setResult(res);
      if (res.correct === res.total && res.total > 0) message.success('全部答对，太棒了！');
      else message.success(`答对 ${res.correct}/${res.total} 题，获得 ${res.xpGained} XP`);
      celebrateBadges(res.newBadges, BADGE_NAME_MAP);
    } catch {
      message.error('提交失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const renderInput = (q: TrainingQuestionItem) => {
    if (result) {
      // 提交后：只读展示
      const detail = result.details.find((d) => d.questionId === q.id);
      return (
        <div style={{ marginTop: 8 }}>
          {q.type === 'single' ? (
            <Radio.Group value={detail?.answer ?? ''} disabled>
              {q.options.map((o) => (
                <Radio key={o.key} value={o.key} style={{ display: 'block', padding: '4px 0' }}>
                  {o.key}. {o.text}
                </Radio>
              ))}
            </Radio.Group>
          ) : q.type === 'judge' ? (
            <Radio.Group value={detail?.answer ?? ''} disabled>
              <Radio value="对" style={{ padding: '4px 12px 4px 0' }}>对</Radio>
              <Radio value="错">错</Radio>
            </Radio.Group>
          ) : (
            <Input value={detail?.answer ?? ''} disabled style={{ maxWidth: 400 }} />
          )}
        </div>
      );
    }
    const value = answers[q.id] ?? '';
    if (q.type === 'single') {
      return (
        <Radio.Group
          value={value}
          onChange={(e) => setAnswer(q.id, e.target.value)}
          style={{ marginTop: 8, display: 'block' }}
        >
          {q.options.map((o) => (
            <Radio key={o.key} value={o.key} style={{ display: 'block', padding: '6px 0' }}>
              {o.key}. {o.text}
            </Radio>
          ))}
        </Radio.Group>
      );
    }
    if (q.type === 'judge') {
      return (
        <Radio.Group value={value} onChange={(e) => setAnswer(q.id, e.target.value)} style={{ marginTop: 8 }}>
          <Radio value="对" style={{ padding: '4px 12px 4px 0' }}>对</Radio>
          <Radio value="错">错</Radio>
        </Radio.Group>
      );
    }
    return (
      <Input
        value={value}
        onChange={(e) => setAnswer(q.id, e.target.value)}
        placeholder="请输入答案"
        style={{ marginTop: 8, maxWidth: 400 }}
        allowClear
      />
    );
  };

  if (loadingFirst) return <Skeleton active paragraph={{ rows: 12 }} />;

  // 结果页
  if (result) {
    const rate = result.total > 0 ? Math.round((result.correct / result.total) * 100) : 0;
    return (
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        <Result
          status={rate >= 80 ? 'success' : rate >= 60 ? 'warning' : 'error'}
          title={`答对 ${result.correct} / ${result.total} 题`}
          subTitle={`正确率 ${rate}% · 获得 ${result.xpGained} XP`}
          extra={[
            <Button key="again" type="primary" icon={<RedoOutlined />} onClick={load}>
              再来一轮
            </Button>,
            <Button key="back" onClick={() => navigate(courseId ? `/training/courses/${courseId}` : '/training')}>
              返回
            </Button>,
          ]}
        />
        <Card title="逐题解析" style={{ marginTop: 8 }}>
          {questions!.map((q, i) => {
            const d = result.details.find((x) => x.questionId === q.id);
            const correct = d?.correct ?? false;
            return (
              <Card
                key={q.id}
                size="small"
                style={{
                  marginBottom: 12,
                  borderColor: correct ? '#b7eb8f' : '#ffa39e',
                  background: correct ? '#f6ffed' : '#fff1f0',
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  {correct
                    ? <CheckCircleFilled style={{ color: '#5e9a22', fontSize: 18, marginTop: 3 }} />
                    : <CloseCircleFilled style={{ color: '#ff4d4f', fontSize: 18, marginTop: 3 }} />}
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>
                      {i + 1}. {q.stem}
                    </div>
                    {renderInput(q)}
                    {!correct && d && (
                      <div style={{ marginTop: 8, color: '#8c8c8c', fontSize: 13 }}>
                        正确答案：
                        <span style={{ color: '#5e9a22', fontWeight: 600 }}>
                          {q.type === 'single'
                            ? `${q.options.find((o) => o.key === d.correctAnswer)?.key ?? d.correctAnswer}. ${q.options.find((o) => o.key === d.correctAnswer)?.text ?? ''}`
                            : d.correctAnswer}
                        </span>
                      </div>
                    )}
                    {d?.explanation && (
                      <div style={{ marginTop: 6, color: '#595959', fontSize: 13 }}>
                        <Tag bordered={false}>解析</Tag>
                        {d.explanation}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </Card>
      </div>
    );
  }

  // 答题页
  if (!questions || questions.length === 0) {
    // 空结果最常见的原因是「题目归属的项目」和「学员所属的项目」对不上，
    // 这里把排查方向直接写清楚，避免只看到一句「暂无题目」就以为系统坏了
    return (
      <div style={{ maxWidth: 720, margin: '0 auto', paddingTop: 24 }}>
        <PageHeader title="刷题练习" hint="每次优先抽你没做过的题；整个题库轮完一轮后，再从最久没做的题重新开始。" />
        <Empty
          description={
            <div style={{ textAlign: 'left', color: '#595959', lineHeight: 1.9, fontSize: 13 }}>
              <div style={{ fontWeight: 600, color: '#1f1f1f', marginBottom: 4, fontSize: 14 }}>
                当前范围没有可用题目
              </div>
              <div>练习题目按「归属项目」发放，常见原因：</div>
              <div>1. 题目还没审核通过（状态需要是「已通过」）；</div>
              <div>2. 题目归属了某个项目，而你的账号还没分配项目；</div>
              <div>3. 当前筛选的项目 / 技能标签下确实没有题。</div>
              <div style={{ marginTop: 4 }}>
                可以先切换下面的练习范围试试；仍然为空请联系培训管理员把题目改为「全体客服通用」。
              </div>
            </div>
          }
        >
          <Space direction="vertical" size={12} style={{ width: 280 }}>
            <Select
              style={{ width: '100%' }}
              value={projectId ?? 'mine'}
              onChange={(v) => setProjectId(v === 'mine' ? undefined : v)}
              options={[
                { value: 'mine', label: '我的项目范围' },
                { value: 'shared', label: '全体客服通用' },
                ...projects.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` })),
              ]}
            />
            <Button type="primary" onClick={load}>
              重新抽题
            </Button>
          </Space>
        </Empty>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <PageHeader
        title={
          <>
            刷题练习
            {skillTag && <Tag bordered={false} style={{ marginLeft: 8 }}>{skillTag}</Tag>}
            <ProjectTag projectId={projectTagId} projects={projects} />
          </>
        }
        hint="每次优先抽你没做过的题；整个题库轮完一轮后，再从最久没做的题重新开始。"
        extra={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ color: 'var(--servhub-muted-foreground)', fontSize: 13 }}>练习范围：</span>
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
            <span style={{ color: 'var(--servhub-muted-foreground)', fontSize: 13 }}>
              已答 {answeredCount} / {questions.length}
            </span>
          </div>
        }
      />

      {courseId && (
        <Alert
          style={{ marginBottom: 16 }}
          type="info"
          showIcon
          message="随堂练习"
          description="本组题目来自当前课程关联的知识点。"
        />
      )}

      {questions.map((q, i) => (
        <Card key={q.id} size="small" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <Tag bordered={false} style={{ marginTop: 3 }}>{QUESTION_TYPE_LABELS[q.type] ?? q.type}</Tag>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{i + 1}. {q.stem}</div>
              {renderInput(q)}
            </div>
          </div>
        </Card>
      ))}

      <div style={{ textAlign: 'center', padding: '12px 0 40px' }}>
        <Button
          type="primary"
          size="large"
          loading={submitting}
          disabled={answeredCount < questions.length}
          onClick={handleSubmit}
        >
          交卷并查看结果
        </Button>
        {answeredCount < questions.length && (
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            还有 {questions.length - answeredCount} 题未作答
          </Typography.Paragraph>
        )}
      </div>
    </div>
  );
}
