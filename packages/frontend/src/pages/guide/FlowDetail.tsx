import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Space, Spin, Tag, Typography, message } from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  CompassOutlined,
  EditOutlined,
  LinkOutlined,
  PlayCircleOutlined,
} from '@ant-design/icons';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { guideApi, type GuideFlowItem } from '../../api';
import { guidePageLabel } from '../../components/guide-pages';
import { openGuideAssistant } from '../../components/GuideLauncher';
import { tabStore } from '../../components/PageTabs';
import { useAuthStore } from '../../stores/auth';

const { Text, Title } = Typography;

/**
 * 流程链路（可视化）：把一条流程的所有节点摊开，
 * 可以在任意节点直接进入引导，比"只能从悬浮窗点"多一个全局视角。
 */
export default function FlowDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canManage = hasPermission('GuideFlow', 'update');

  const [flow, setFlow] = useState<GuideFlowItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [entering, setEntering] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await guideApi.available();
      const hit = list.find((item) => item.id === id);
      // 未下发给自己但仍是管理员 → 用详情接口兜底
      const loaded: GuideFlowItem = hit ?? { ...(await guideApi.detail(id)), progress: null };
      setFlow(loaded);
      // 标签页显示流程名，而不是路由里的 "guide"
      tabStore.setPathLabel(
        location.pathname,
        loaded.name.length > 20 ? `${loaded.name.slice(0, 20)}…` : loaded.name,
      );
    } catch (error: any) {
      message.error(error?.message ?? '流程加载失败');
    } finally {
      setLoading(false);
    }
  }, [id, location.pathname]);

  useEffect(() => {
    void load();
  }, [load]);

  const enterStep = async (index: number) => {
    if (!flow) return;
    setEntering(index);
    try {
      const run = await guideApi.start(flow.id);
      await guideApi.advance(run.id, index);
      // 链路页本身不弹悬浮窗：直接用页面上的引导卡片，避免窗口挡住刚打开的页面
      openGuideAssistant(flow.id, index, { silent: true });
      message.success(`已从第 ${index + 1} 步开始，按页面上的提示操作`);
      void load();
    } catch (error: any) {
      message.error(error?.message ?? '进入流程失败');
    } finally {
      setEntering(null);
    }
  };

  const currentIndex = flow?.progress?.currentIndex ?? -1;
  const done = flow?.progress?.status === 'completed';

  const nodeState = (index: number): 'done' | 'current' | 'todo' => {
    if (!flow?.progress) return 'todo';
    if (done) return 'done';
    if (index < currentIndex) return 'done';
    if (index === currentIndex) return 'current';
    return 'todo';
  };

  const summary = useMemo(() => {
    if (!flow) return null;
    return {
      steps: flow.steps.length,
      clickSteps: flow.steps.filter((step) => step.advanceOn === 'click').length,
      externalSteps: flow.steps.filter((step) => step.externalUrl).length,
    };
  }, [flow]);

  if (loading) {
    return (
      <div style={{ padding: 60, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  if (!flow) {
    return (
      <div style={{ padding: 40 }}>
        <Empty description="流程不存在或没有下发给你" />
      </div>
    );
  }

  return (
    <div
      className="guide-flow-detail"
      style={{ padding: '16px 24px 40px', maxWidth: 960, margin: '0 auto' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <Button type="text" size="small" icon={<ArrowLeftOutlined />} onClick={() => navigate('/guide')}>
          流程中心
        </Button>
        {canManage && (
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            onClick={() => navigate(`/guide/design/${flow.id}`)}
          >
            画布编排
          </Button>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
        <Title level={4} style={{ margin: 0 }}>
          <CompassOutlined style={{ marginRight: 8, color: '#1677ff' }} />
          {flow.name}
        </Title>
        {flow.category && <Tag color="blue" bordered={false}>{flow.category}</Tag>}
        {(flow.tags ?? []).map((tag) => (
          <Tag key={tag} bordered={false}>{tag}</Tag>
        ))}
        {done && <Tag color="green" bordered={false}>已完成</Tag>}
      </div>
      {flow.description && (
        <Text type="secondary" style={{ display: 'block', marginTop: 6 }}>
          {flow.description}
        </Text>
      )}
      <Text type="secondary" style={{ display: 'block', marginTop: 2, fontSize: 12 }}>
        共 {summary?.steps} 步 · 需点控件 {summary?.clickSteps} 步 · 系统外动作 {summary?.externalSteps} 步
        {flow.progress?.status === 'active' ? ` · 上次停在第 ${currentIndex + 1} 步` : ''}
      </Text>

      <Space style={{ marginTop: 12, marginBottom: 18 }}>
        <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => void enterStep(0)}>
          从头开始
        </Button>
        {flow.progress && flow.progress.status !== 'completed' && (
          <Button onClick={() => void enterStep(Math.max(currentIndex, 0))}>继续上次</Button>
        )}
      </Space>

      <div style={{ position: 'relative' }}>
        {flow.steps.map((step, index) => {
          const state = nodeState(index);
          const isLast = index === flow.steps.length - 1;
          return (
            <div key={step.id ?? index} style={{ display: 'flex', gap: 14 }}>
              {/* 左侧节点与连线 */}
              <div style={{ width: 30, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <div
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12,
                    flex: 'none',
                    color: state === 'done' ? '#fff' : state === 'current' ? '#1677ff' : '#8c8c8c',
                    background: state === 'done' ? '#059669' : state === 'current' ? '#e6f0ff' : '#f0f0f0',
                    border: state === 'current' ? '2px solid #1677ff' : state === 'todo' ? '1px solid #e0e0e0' : 'none',
                    fontWeight: 600,
                  }}
                >
                  {state === 'done' ? <CheckCircleFilled style={{ color: '#fff' }} /> : index + 1}
                </div>
                {!isLast && (
                  <div
                    style={{
                      width: 2,
                      flex: 1,
                      minHeight: 26,
                      background: state === 'done' ? '#b7eb8f' : '#e8e8e8',
                    }}
                  />
                )}
              </div>

              {/* 右侧步骤卡：整卡可点，从这一步进入 */}
              <div
                onClick={() => void enterStep(index)}
                style={{
                  flex: 1,
                  marginBottom: 12,
                  border: `1px solid ${state === 'current' ? 'rgba(22, 119, 255,0.5)' : 'var(--servhub-border, #f0f0f0)'}`,
                  background: state === 'current' ? 'rgba(22, 119, 255,0.05)' : 'var(--servhub-card, #fff)',
                  borderRadius: 10,
                  padding: '10px 14px',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 500, flex: 1 }}>{step.title}</span>
                  {step.target && <Tag bordered={false} style={{ margin: 0, fontSize: 11 }}>需点控件</Tag>}
                  {step.externalUrl && <Tag bordered={false} style={{ margin: 0, fontSize: 11 }}>系统外</Tag>}
                  {step.advanceOn === 'next' && !step.target && (
                    <Tag bordered={false} style={{ margin: 0, fontSize: 11 }}>人工确认</Tag>
                  )}
                  <Button
                    size="small"
                    type="link"
                    loading={entering === index}
                    onClick={(event) => {
                      event.stopPropagation();
                      void enterStep(index);
                    }}
                  >
                    从这步开始
                  </Button>
                </div>
                {step.content && (
                  <div
                    style={{
                      fontSize: 12.5,
                      lineHeight: 1.65,
                      color: 'var(--servhub-muted-foreground)',
                      marginTop: 4,
                    }}
                  >
                    {step.content}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 11.5, color: 'var(--servhub-muted-foreground)' }}>
                  <span>页面：{guidePageLabel(step.route)}</span>
                  {step.target && <span>控件：{step.target}</span>}
                  {step.externalUrl && (
                    <a
                      href={step.externalUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <LinkOutlined /> 外部系统
                    </a>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
