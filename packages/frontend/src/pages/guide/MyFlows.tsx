import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Empty, Progress, Spin, Space, Tag, Typography, message } from 'antd';
import { CompassOutlined, PlayCircleOutlined, SettingOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { guideApi, type GuideFlowItem } from '../../api';
import { openGuideAssistant } from '../../components/GuideLauncher';
import { useAuthStore } from '../../stores/auth';

const { Text, Title } = Typography;

/**
 * 我的流程：客服查看管理端下发给自己的流程清单与执行进度。
 * 真正"跟着点"的入口在流程助手抽屉（页眉按钮 / 右下角浮标），这里负责总览与继续。
 */
export default function MyFlows({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate();
  const [flows, setFlows] = useState<GuideFlowItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setFlows(await guideApi.available());
    } catch (error: any) {
      message.error(error?.message ?? '流程加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canManage = hasPermission('GuideFlow', 'update');

  const grouped = useMemo(() => {
    const map = new Map<string, GuideFlowItem[]>();
    for (const flow of flows) {
      const key = flow.category?.trim() || '通用流程';
      map.set(key, [...(map.get(key) ?? []), flow]);
    }
    return [...map.entries()];
  }, [flows]);

  const startFlow = (flow: GuideFlowItem) => {
    // 播放交给流程助手，避免这里维护第二套引导逻辑
    openGuideAssistant(flow.id);
    message.info('已开始流程，按高亮提示往下走即可');
    window.setTimeout(() => void load(), 1200);
  };

  return (
    <div style={{ padding: embedded ? '4px 0 20px' : 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <Title level={4} style={{ margin: 0 }}>
          <CompassOutlined style={{ marginRight: 8, color: '#1677ff' }} />
          我的流程
        </Title>
        <Text type="secondary" style={{ marginLeft: 12, fontSize: 12 }}>
          管理端下发给你的标准动作，卡住时照着走
        </Text>
        {canManage && !embedded && (
          <Button
            style={{ marginLeft: 'auto' }}
            icon={<SettingOutlined />}
            onClick={() => navigate('/guide/admin')}
          >
            流程编排
          </Button>
        )}
      </div>

      {loading ? (
        <div style={{ padding: 60, textAlign: 'center' }}>
          <Spin />
        </div>
      ) : flows.length === 0 ? (
        <Empty
          description={
            <span>
              还没有下发给你流程
              <br />
              管理员在「流程编排」发布后，会自动出现在这里和页眉的流程助手里
            </span>
          }
        />
      ) : (
        <Space direction="vertical" size={20} style={{ width: '100%' }}>
          {grouped.map(([category, items]) => (
            <div key={category}>
              <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 10 }}>{category}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', gap: 12 }}>
                {items.map((flow) => {
                  const progress = flow.progress;
                  const done = progress?.status === 'completed';
                  const running = progress?.status === 'active';
                  const percent = done
                    ? 100
                    : running
                      ? Math.round(((progress.currentIndex + 1) / Math.max(flow.steps.length, 1)) * 100)
                      : 0;
                  return (
                    <Card key={flow.id} size="small" styles={{ body: { padding: 14 } }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{ fontWeight: 500, flex: 1, cursor: 'pointer' }}
                          onClick={() => navigate(`/guide/flow/${flow.id}`)}
                        >
                          {flow.name}
                        </span>
                        {done && <Tag color="green" bordered={false}>已完成</Tag>}
                        {running && <Tag color="blue" bordered={false}>进行中</Tag>}
                        {!progress && <Tag bordered={false}>未开始</Tag>}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--servhub-muted-foreground)',
                          margin: '6px 0 10px',
                          minHeight: 34,
                          lineHeight: 1.6,
                        }}
                      >
                        {flow.description || '—'}
                      </div>
                      <Progress percent={percent} size="small" showInfo={false} />
                      <div style={{ display: 'flex', alignItems: 'center', marginTop: 10 }}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {flow.steps.length} 步
                          {running ? ` · 第 ${progress.currentIndex + 1} 步` : ''}
                        </Text>
                        <Button
                          size="small"
                          type="text"
                          style={{ marginLeft: 'auto' }}
                          onClick={() => navigate(`/guide/flow/${flow.id}`)}
                        >
                          看链路
                        </Button>
                        <Button
                          size="small"
                          type="primary"
                          icon={<PlayCircleOutlined />}
                          onClick={() => void startFlow(flow)}
                        >
                          {done ? '再走一遍' : running ? '继续' : '开始'}
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          ))}
        </Space>
      )}
    </div>
  );
}
