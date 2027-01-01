// 我的成长：能力雷达 + 学习偏好 + 推荐课程 + 历史记录
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckOutlined, AimOutlined, ClockCircleOutlined } from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import {
  Button,
  Card,
  Col,
  Empty,
  Form,
  InputNumber,
  Row,
  Select,
  Skeleton,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { trainingApi, type TrainingProgress } from '../../api';
import { KIND_LABELS, LevelTag, Stars, formatDateTime } from './shared';

function formatLearningTime(sec: number): string {
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

const GOAL_OPTIONS = [
  { value: 'newbie', label: '新人上手 — 快速掌握项目基础' },
  { value: 'quality', label: '服务质量 — 提升沟通与满意度' },
  { value: 'efficiency', label: '效率达人 — 缩短处理时长' },
  { value: 'expert', label: '资深专家 — 冲击高级认证' },
];

const LEVEL_OPTIONS = [
  { value: 'beginner', label: '零基础' },
  { value: 'intermediate', label: '有一定经验' },
  { value: 'advanced', label: '资深成员' },
];

const WEAK_SKILL_OPTIONS = [
  '沟通表达', '情绪管理', '产品知识', '流程规范', '投诉处理', '应急处置', '销售转化', '工单管理',
];


export default function Progress() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<TrainingProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = () => {
    setLoading(true);
    trainingApi.progress()
      .then((d) => {
        setData(d);
        if (d.pref) {
          form.setFieldsValue({
            goal: d.pref.goal,
            level: d.pref.level,
            weakSkills: d.pref.weakSkills,
            weeklyHours: d.pref.weeklyHours,
          });
        } else {
          const goal = searchParams.get('goal');
          if (goal) form.setFieldsValue({ goal });
        }
      })
      .catch(() => message.error('加载失败'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const radarOption = useMemo(() => {
    if (!data?.radar?.length) return null;
    return {
      radar: {
        indicator: data.radar.map((r) => ({ name: r.skill, max: 100 })),
        radius: '65%',
      },
      series: [{
        type: 'radar',
        data: [{
          value: data.radar.map((r) => r.value),
          name: '能力值',
          areaStyle: { color: 'rgba(22, 119, 255,0.25)' },
          lineStyle: { color: '#0085d0' },
          itemStyle: { color: '#0085d0' },
        }],
      }],
      tooltip: {},
    };
  }, [data]);

  const handleSavePref = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const d = await trainingApi.savePref(values);
      setData(d);
      message.success('学习偏好已保存，推荐已更新');
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Skeleton active paragraph={{ rows: 12 }} />;
  if (!data) return <Empty description="加载失败" />;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
        <Tag icon={<ClockCircleOutlined />} color="processing" style={{ fontSize: 13, padding: '3px 10px' }}>
          累计学习 {formatLearningTime(data.totalLearningSec)}
        </Tag>
        <LevelTag level={data.level} />
      </div>

      <Row gutter={16}>
        <Col xs={24} lg={12}>
          <Card title="能力雷达" style={{ marginBottom: 16 }}>
            {radarOption ? (
              <ReactECharts option={radarOption} style={{ height: 320 }} notMerge />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="完成练习与考试后，这里会展示你的能力分布" />
            )}
          </Card>
          <Card title={<span><AimOutlined /> 学习偏好（影响推荐）</span>} style={{ marginBottom: 16 }}>
            <Form form={form} layout="vertical">
              <Form.Item name="goal" label="学习目标">
                <Select options={GOAL_OPTIONS} placeholder="请选择目标" allowClear />
              </Form.Item>
              <Form.Item name="level" label="当前水平">
                <Select options={LEVEL_OPTIONS} placeholder="请选择水平" allowClear />
              </Form.Item>
              <Form.Item name="weakSkills" label="薄弱环节（可多选）">
                <Select mode="multiple" options={WEAK_SKILL_OPTIONS.map((s) => ({ value: s, label: s }))} placeholder="选择想提升的技能" />
              </Form.Item>
              <Form.Item name="weeklyHours" label="每周可投入学习时长（小时）">
                <InputNumber min={1} max={40} style={{ width: '100%' }} />
              </Form.Item>
              <Button type="primary" loading={saving} onClick={handleSavePref} icon={<CheckOutlined />}>
                保存偏好
              </Button>
            </Form>
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card title="为你推荐" style={{ marginBottom: 16 }}>
            {data.recommended.length === 0 && (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无推荐，保存学习偏好后获取个性化推荐" />
            )}
            {data.recommended.map((c) => (
              <div
                key={c.id}
                onClick={() => navigate(`/training/courses/${c.id}`)}
                style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
                  borderBottom: '1px solid #f5f5f5',
                }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
              >
                <span>
                  <Tag color="blue">{c.level === 1 ? 'L1' : c.level === 2 ? 'L2' : c.level === 3 ? 'L3' : 'L4'}</Tag>
                  {c.title}
                </span>
                <Tag bordered={false}>去学习 →</Tag>
              </div>
            ))}
          </Card>

          <Card title={`学习历史（已学 ${data.lessonDoneCount} 个课时）`}>
            <Table
              rowKey={(r) => `${r.kind}-${r.at}`}
              size="small"
              pagination={{ pageSize: 8, showSizeChanger: false }}
              dataSource={data.history}
              columns={[
                {
                  title: '类型',
                  dataIndex: 'kind',
                  width: 90,
                  render: (k: string) => <Tag>{KIND_LABELS[k] ?? k}</Tag>,
                },
                {
                  title: '内容',
                  dataIndex: 'title',
                  render: (v: string, r) =>
                    r.scenarioId ? (
                      <a onClick={() => navigate(`/training/scenarios/${r.scenarioId}`)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>{v}</a>
                    ) : (
                      v
                    ),
                },
                {
                  title: '结果',
                  dataIndex: 'score',
                  width: 130,
                  render: (v: number, r) => (
                    <span>
                      <span style={{ color: r.passed ? '#5e9a22' : '#d08a0a' }}>{v} 分</span>
                      {typeof r.stars === 'number' && r.stars > 0 && (
                        <span style={{ marginLeft: 6 }}><Stars value={r.stars} /></span>
                      )}
                    </span>
                  ),
                },
                {
                  title: '时间',
                  dataIndex: 'at',
                  width: 150,
                  render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{formatDateTime(v)}</Typography.Text>,
                },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </div>
  );
}
