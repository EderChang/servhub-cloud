import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Grid, Tag, Typography, message } from 'antd';
const { CheckableTag } = Tag;
import {
  CheckCircleFilled,
  CloseOutlined,
  CompassOutlined,
  DownOutlined,
  LinkOutlined,
  ReloadOutlined,
  RightOutlined,
  UpOutlined,
} from '@ant-design/icons';
import GuideTourRunner, { type GuideTour, type GuideStep } from './GuideTour';
import { guideApi, type GuideFlowItem } from '../api';
import { useAuthStore } from '../stores/auth';
import { useLocation, useNavigate } from 'react-router-dom';
import { guidePageLabel } from './guide-pages';
import { viewportHeightCss } from '../utils';

const { Text } = Typography;

/** 任一入口唤起流程助手用的全局事件 */
export const GUIDE_OPEN_EVENT = 'servhub:guide:open';

export interface GuideOpenOptions {
  /**
   * 静默模式：不打开右下角悬浮窗，改用页面上的引导卡片。
   * 链路页（/guide/flow/:id）用它，避免刚点开始就被窗口挡住目标页面。
   */
  silent?: boolean;
}

export function openGuideAssistant(
  flowId?: string,
  stepIndex?: number,
  options?: GuideOpenOptions,
) {
  window.dispatchEvent(
    new CustomEvent(GUIDE_OPEN_EVENT, {
      detail: { flowId, stepIndex, silent: Boolean(options?.silent) },
    }),
  );
}

/** 服务端流程 → 引导引擎能跑的剧本 */
function toTour(flow: GuideFlowItem): GuideTour {
  return {
    key: flow.id,
    name: flow.name,
    route: '',
    description: flow.description,
    steps: flow.steps.map((step) => ({
      title: step.title,
      content: step.content ?? '',
      target: step.target || undefined,
      route: step.route || undefined,
      externalUrl: step.externalUrl || undefined,
      advanceOn: step.advanceOn === 'click' ? 'click' : 'next',
      placement: (step.placement || undefined) as GuideStep['placement'],
    })),
  };
}

/**
 * 流程助手：右下角常驻悬浮窗。
 *
 * - 窗内是可视图（流程节点），点任意节点就从那一步开始，不必从头
 * - 走到需要点控件的步骤时，页面上打光高亮，说明留在窗里
 * - 执行进度写服务端，管理端能看到完成率与卡点
 */
export default function GuideLauncher() {
  const location = useLocation();
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canManage = hasPermission('GuideFlow', 'update');
  const screens = Grid.useBreakpoint();
  // <768px 视为手机：悬浮窗铺满可用宽度，按钮避开底部安全区
  const isMobile = !screens.md;
  const [flows, setFlows] = useState<GuideFlowItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  /** hover / 键盘聚焦浮标时显示轻量提示；打开悬浮窗后不再显示 */
  const [hintVisible, setHintVisible] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [jumpKey, setJumpKey] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  /** spotlight：打光 + 说明留在悬浮窗；card：页面上直接显示引导卡片（链路页用） */
  const [tourMode, setTourMode] = useState<'spotlight' | 'card'>('spotlight');
  const listRef = useRef<HTMLDivElement | null>(null);
  const currentStepRef = useRef<HTMLDivElement | null>(null);

  const activeFlow = useMemo(
    () => flows.find((flow) => flow.id === activeId) ?? null,
    [flows, activeId],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await guideApi.available();
      setFlows(list);
      // 有进行中的流程 → 接着上次那一步
      const running = list.find((flow) => flow.progress?.status === 'active');
      if (running) {
        setActiveId((prev) => prev ?? running.id);
        setRunId((prev) => prev ?? running.progress!.runId);
        setIndex((prev) => (prev === 0 ? running.progress!.currentIndex : prev));
      }
    } catch {
      setFlows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);


  /** 从某一步开始（或跳到某一步） */
  const enterStep = useCallback(
    async (flow: GuideFlowItem, stepIndex: number) => {
      try {
        let id = runId;
        if (!id || activeId !== flow.id) {
          const run = await guideApi.start(flow.id);
          id = run.id;
          setRunId(run.id);
        }
        const safe = Math.max(0, Math.min(stepIndex, flow.steps.length - 1));
        setActiveId(flow.id);
        setIndex(safe);
        setJumpKey((value) => value + 1);
        void guideApi.advance(id, safe);
      } catch (error: any) {
        message.error(error?.message ?? '流程启动失败');
      }
    },
    [activeId, runId],
  );

  const exitFlow = useCallback(() => {
    if (runId) void guideApi.finish(runId, 'abandoned');
    setActiveId(null);
    setRunId(null);
    setIndex(0);
    setTourMode('spotlight');
    void load();
  }, [load, runId]);

  const handleStep = useCallback(
    (next: number) => {
      setIndex(next);
      if (runId) void guideApi.advance(runId, next);
    },
    [runId],
  );

  // 页面上按 Esc：只收起聚光，流程仍留在窗里
  const handleClose = useCallback(() => {
    setJumpKey((value) => value + 1);
  }, []);

  /** 引导卡片关闭：走完则结束流程，中途跳过则保留进度，可随时从浮标继续 */
  const handleTourClose = useCallback(
    (finished: boolean) => {
      if (tourMode === 'card') {
        if (finished) {
          if (runId) void guideApi.finish(runId, 'completed');
          message.success('流程已走完');
          setActiveId(null);
          setRunId(null);
          setIndex(0);
        }
        setTourMode('spotlight');
        setJumpKey((value) => value + 1);
        void load();
        return;
      }
      // 聚光模式：Esc/点遮罩只收起聚光，说明仍在悬浮窗里
      setJumpKey((value) => value + 1);
    },
    [tourMode, runId, load],
  );

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{
        flowId?: string;
        stepIndex?: number;
        silent?: boolean;
      }>).detail;
      const silent = Boolean(detail?.silent);
      // 静默模式（链路页点开始）不弹悬浮窗，改用页面上的引导卡片
      setTourMode(silent ? 'card' : 'spotlight');
      setOpen(!silent);
      const flowId = detail?.flowId;
      if (!flowId) return;
      // 从链路页/我的流程点进来：展开该流程，并停在下发来的那一步
      setExpanded(flowId);
      const target = flows.find((flow) => flow.id === flowId);
      if (target) {
        const at = typeof detail?.stepIndex === 'number'
          ? detail.stepIndex
          : target.progress?.currentIndex ?? 0;
        window.setTimeout(() => void enterStep(target, at), 120);
      }
    };
    window.addEventListener(GUIDE_OPEN_EVENT, handler);
    return () => window.removeEventListener(GUIDE_OPEN_EVENT, handler);
  }, [flows, enterStep]);

  const activeTour = activeFlow ? toTour(activeFlow) : null;
  const currentStep = activeFlow?.steps[index];
  const spotlight = Boolean(activeFlow && currentStep?.target);
  const stepRouteBase = currentStep?.route ? currentStep.route.replace(/\/:.*$/, '') : '';
  const onStepPage = stepRouteBase
    ? location.pathname === stepRouteBase || location.pathname.startsWith(`${stepRouteBase}/`)
    : true;

  // 打开悬浮窗/切步骤时，把当前步骤自动滚到可视区中间，
  // 免得从「我的流程」点开始后还要自己上下滑半天找走到哪了。
  useEffect(() => {
    if (!open || !activeId) return undefined;
    const container = listRef.current;
    const stepEl = currentStepRef.current;
    if (!container || !stepEl) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const box = container.getBoundingClientRect();
      const rect = stepEl.getBoundingClientRect();
      const outOfView = rect.top < box.top + 8 || rect.bottom > box.bottom - 8;
      if (!outOfView) return;
      container.scrollTo({
        top: container.scrollTop + (rect.top - box.top) - box.height / 2 + rect.height / 2,
        behavior: 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, activeId, index, expanded, flows]);

  const allTags = useMemo(
    () => [...new Set(flows.flatMap((flow) => flow.tags ?? []))].slice(0, 12),
    [flows],
  );

  const visibleFlows = useMemo(
    () => (tagFilter ? flows.filter((flow) => (flow.tags ?? []).includes(tagFilter)) : flows),
    [flows, tagFilter],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, GuideFlowItem[]>();
    for (const flow of visibleFlows) {
      const key = flow.category?.trim() || '未分类';
      map.set(key, [...(map.get(key) ?? []), flow]);
    }
    return [...map.entries()];
  }, [visibleFlows]);

  const unfinished = flows.filter(
    (flow) => flow.progress?.status !== 'completed' && flow.steps.length > 0,
  ).length;

  const stepState = (flow: GuideFlowItem, i: number): 'done' | 'current' | 'todo' => {
    if (flow.id === activeId && i === index) return 'current';
    const progress = flow.progress;
    if (!progress) return 'todo';
    if (progress.status === 'completed') return 'done';
    if (i < progress.currentIndex) return 'done';
    if (i === progress.currentIndex) return 'current';
    return 'todo';
  };

  const renderFlowCard = (flow: GuideFlowItem) => {
    const isActive = flow.id === activeId;
    const progress = flow.progress;
    const done = progress?.status === 'completed';
    const isExpanded = expanded === flow.id;

    return (
      <div
        key={flow.id}
        style={{
          border: `1px solid ${isActive ? 'rgba(22, 119, 255,0.45)' : 'var(--servhub-border, #f0f0f0)'}`,
          borderRadius: 10,
          background: isActive ? 'rgba(22, 119, 255,0.04)' : 'var(--servhub-card, #fff)',
          overflow: 'hidden',
        }}
      >
        <div
          onClick={() => setExpanded(isExpanded ? null : flow.id)}
          style={{ padding: '11px 13px', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 600, flex: 1, minWidth: 0, fontSize: 15 }}>{flow.name}</span>
            {done && <Tag bordered={false} color="green" style={{ margin: 0, fontSize: 12 }}>已完成</Tag>}
            {isActive && <Tag bordered={false} color="blue" style={{ margin: 0, fontSize: 12 }}>进行中</Tag>}
            <Text type="secondary" style={{ fontSize: 12 }}>
              {flow.steps.length} 步
            </Text>
            {isExpanded ? (
              <UpOutlined style={{ fontSize: 10 }} />
            ) : (
              <DownOutlined style={{ fontSize: 10 }} />
            )}
          </div>
          {flow.description && (
            <div
              style={{
                fontSize: 13,
                color: 'var(--servhub-muted-foreground)',
                marginTop: 4,
                lineHeight: 1.65,
              }}
            >
              {flow.description}
            </div>
          )}
          {(flow.tags ?? []).length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 }}>
              {(flow.tags ?? []).map((tag) => (
                <Tag key={tag} bordered={false} style={{ margin: 0, fontSize: 12 }}>
                  {tag}
                </Tag>
              ))}
            </div>
          )}
        </div>

        {isExpanded && (
          <div style={{ padding: '2px 11px 10px' }}>
            {flow.steps.map((step, i) => {
              const state = stepState(flow, i);
              return (
                <div
                  key={step.id ?? i}
                  ref={
                    flow.id === activeId && i === index
                      ? (node) => {
                          currentStepRef.current = node;
                        }
                      : undefined
                  }
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  onClick={() => {
                    // 从窗里点步骤 → 回到「打光 + 窗内说明」模式
                    setTourMode('spotlight');
                    enterStep(flow, i);
                  }}
                  style={{
                    display: 'flex',
                    gap: 8,
                    alignItems: 'flex-start',
                    padding: '7px 6px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    background: state === 'current' ? 'rgba(22, 119, 255,0.08)' : undefined,
                  }}
                >
                  <span
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      flex: 'none',
                      marginTop: 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      color: state === 'done' ? '#fff' : state === 'current' ? '#0085d0' : '#8c8c8c',
                      background: state === 'done' ? '#5e9a22' : state === 'current' ? '#e6f0ff' : '#f2f2f2',
                      border: state === 'current' ? '1px solid #0085d0' : '1px solid transparent',
                    }}
                  >
                    {state === 'done' ? (
                      <CheckCircleFilled style={{ fontSize: 12, color: '#fff' }} />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span
                    style={{
                      fontSize: 14,
                      lineHeight: 1.65,
                      flex: 1,
                      minWidth: 0,
                      color: state === 'todo' ? 'var(--servhub-muted-foreground)' : 'inherit',
                      // 流程是可反复使用的指引，走完不做删除线，避免看起来像作废
                    }}
                  >
                    {step.title}
                    {step.target && (
                      <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>
                        需点击
                      </Text>
                    )}
                    {step.externalUrl && (
                      <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>
                        系统外
                      </Text>
                    )}
                  </span>
                  <RightOutlined style={{ fontSize: 10, color: '#bfbfbf', marginTop: 4 }} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/*
        右下角浮标 + hover 提示。
        整体放进一个 position:fixed 容器：提示用 absolute 相对这个 fixed 容器定位，
        containing block 不再是 documentElement，因此不会撑大文档滚动区域（消除第二根滚动条）；
        再靠「向上展开 + 右对齐 + maxWidth」把浮层始终约束在视口内。
      */}
      <div
        style={{
          position: 'fixed',
          right: isMobile ? 16 : 24,
          bottom: isMobile
            ? 'calc(16px + env(safe-area-inset-bottom, 0px))'
            : 24,
          zIndex: 2210,
          display: 'flex',
        }}
        onMouseEnter={() => setHintVisible(true)}
        onMouseLeave={() => setHintVisible(false)}
        onFocus={() => setHintVisible(true)}
        onBlur={() => setHintVisible(false)}
      >
        {hintVisible && !open && (
          <div
            role="tooltip"
            style={{
              position: 'absolute',
              bottom: 'calc(100% + 8px)',
              right: 0,
              maxWidth: 'min(260px, calc(100vw - 32px))',
              padding: '6px 10px',
              borderRadius: 6,
              background: 'var(--servhub-card, #fff)',
              color: 'var(--servhub-foreground, #1f1f1f)',
              border: '1px solid var(--servhub-border, #f0f0f0)',
              fontSize: 12,
              lineHeight: 1.6,
              whiteSpace: 'normal',
            }}
          >
            流程助手（随时看下一步做什么）
          </div>
        )}
        <Badge count={unfinished} size="small" offset={[-4, 4]}>
          <Button
            type="primary"
            shape="circle"
            size="large"
            aria-label="流程助手"
            icon={<CompassOutlined />}
            onClick={() => setOpen((value) => !value)}
          />
        </Badge>
      </div>

      {open && (
        <div
          style={{
            position: 'fixed',
            right: isMobile ? 8 : 24,
            bottom: isMobile
              ? 'calc(72px + env(safe-area-inset-bottom, 0px))'
              : 84,
            width: isMobile ? 'calc(100vw - 16px)' : 460,
            maxHeight: isMobile
              ? viewportHeightCss('96px + env(safe-area-inset-bottom, 0px)')
              : 'calc(100vh - 120px)',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--servhub-card, #fff)',
            color: 'var(--servhub-foreground, #1f1f1f)',
            borderRadius: 14,
            boxShadow: '0 12px 40px rgba(0,0,0,0.22)',
            border: '1px solid var(--servhub-border, #f0f0f0)',
            // 高于引导蒙层：聚光时窗内仍可操作
            zIndex: 2220,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '12px 14px',
              borderBottom: '1px solid var(--servhub-border, #f0f0f0)',
            }}
          >
            <CompassOutlined style={{ color: '#0085d0' }} />
            <span style={{ fontWeight: 600, flex: 1, fontSize: 16 }}>
              {activeFlow ? activeFlow.name : '流程助手'}
            </span>
            {activeFlow && (
              <Text type="secondary" style={{ fontSize: 14 }}>
                {index + 1}/{activeFlow.steps.length}
              </Text>
            )}
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => void load()}
              aria-label="刷新流程"
            />
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              onClick={() => setOpen(false)}
              aria-label="收起"
            />
          </div>

          <div
            ref={listRef}
            style={{
              padding: 12,
              overflow: 'auto',
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {loading && flows.length === 0 ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                加载中…
              </Text>
            ) : flows.length === 0 ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                还没有下发给你流程。管理员在「流程编排」发布后，这里就会出现。
              </Text>
            ) : (
              <>
                {allTags.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingBottom: 2 }}>
                    <CheckableTag checked={!tagFilter} onChange={() => setTagFilter(null)}>
                      全部
                    </CheckableTag>
                    {allTags.map((tag) => (
                      <CheckableTag
                        key={tag}
                        checked={tagFilter === tag}
                        onChange={() => setTagFilter(tagFilter === tag ? null : tag)}
                      >
                        {tag}
                      </CheckableTag>
                    ))}
                  </div>
                )}
                {grouped.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    这个标签下还没有流程
                  </Text>
                ) : (
                  grouped.map(([category, items]) => (
                    <div
                      key={category}
                      style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 2 }}
                    >
                      <div style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--servhub-muted-foreground)' }}>
                        {category} · {items.length}
                      </div>
                      {items.map(renderFlowCard)}
                    </div>
                  ))
                )}
              </>
            )}
          </div>

          <div
            style={{
              borderTop: '1px solid var(--servhub-border, #f0f0f0)',
              padding: '7px 12px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Text
              style={{ fontSize: 13, color: 'var(--servhub-primary, #0085d0)', cursor: 'pointer' }}
              onClick={() => {
                setOpen(false);
                navigate('/guide');
              }}
            >
              流程中心
            </Text>
            {canManage && (
              <Text
                style={{ fontSize: 12, color: 'var(--servhub-primary, #0085d0)', cursor: 'pointer' }}
                onClick={() => {
                  setOpen(false);
                  navigate('/guide/admin');
                }}
              >
                流程编排
              </Text>
            )}
            <span style={{ flex: 1 }} />
            <Text type="secondary" style={{ fontSize: 11 }}>
              共 {flows.length} 条
            </Text>
          </div>

          {activeFlow && currentStep && (
            <div
              style={{
                borderTop: '1px solid var(--servhub-border, #f0f0f0)',
                padding: '12px 14px 14px',
                background: 'var(--servhub-muted, #fafafa)',
              }}
            >
              <div style={{ fontSize: 15.5, fontWeight: 600, marginBottom: 6 }}>
                第 {index + 1} 步 · {currentStep.title}
              </div>
              {currentStep.content && (
                <div
                  style={{
                    fontSize: 14,
                    lineHeight: 1.7,
                    color: 'var(--servhub-muted-foreground)',
                    whiteSpace: 'pre-wrap',
                    maxHeight: 140,
                    overflow: 'auto',
                  }}
                >
                  {currentStep.content}
                </div>
              )}
              {currentStep.externalUrl && (
                <Button
                  size="small"
                  type="link"
                  style={{ paddingLeft: 0 }}
                  icon={<LinkOutlined />}
                  href={currentStep.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  打开外部系统
                </Button>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <Button size="small" type="text" onClick={exitFlow}>
                  退出流程
                </Button>
                <span style={{ flex: 1 }} />
                {!onStepPage && stepRouteBase ? (
                  <Button
                    size="small"
                    onClick={() => navigate(stepRouteBase)}
                  >
                    先去{guidePageLabel(currentStep.route)}
                  </Button>
                ) : (
                  currentStep.target && (
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      请在页面上点高亮处
                    </Text>
                  )
                )}
                <Button
                  size="small"
                  type="primary"
                  onClick={() => {
                    // 在窗里推进 → 回到聚光模式
                    setTourMode('spotlight');
                    if (index + 1 >= activeFlow.steps.length) {
                      if (runId) void guideApi.finish(runId, 'completed');
                      message.success('流程已走完');
                      setActiveId(null);
                      setRunId(null);
                      void load();
                      return;
                    }
                    const next = index + 1;
                    setIndex(next);
                    setJumpKey((value) => value + 1);
                    if (runId) void guideApi.advance(runId, next);
                  }}
                >
                  {index + 1 >= activeFlow.steps.length ? '完成' : '已完成，下一步'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/*
        引导层：
        - spotlight：只在有目标时打光，说明留在悬浮窗（默认）
        - card：页面上的独立卡片，带「下一步」；链路页进入时用它，不弹悬浮窗
      */}
      <GuideTourRunner
        key={`${activeId ?? 'none'}-${jumpKey}-${tourMode}`}
        tour={tourMode === 'card' ? activeTour : spotlight ? activeTour : null}
        variant={tourMode}
        initialIndex={index}
        onStep={handleStep}
        onClose={handleTourClose}
      />
    </>
  );
}
