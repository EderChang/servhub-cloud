import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag } from 'antd';
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CloseOutlined,
  CompassOutlined,
  CheckCircleFilled,
  LinkOutlined,
} from '@ant-design/icons';
import { viewportHeightCss } from '../utils';
import { withBase } from '../utils/basePath';

export type GuidePlacement = 'right' | 'left' | 'bottom' | 'top';

export interface GuideStep {
  /** 对应元素的 data-tour 值；不填则为居中说明卡片 */
  target?: string;
  /** 该步骤所在页面（管理端配置），与当前路径不同则自动跳转 */
  route?: string;
  /** 外部系统地址：步骤在系统外完成时给出入口 */
  externalUrl?: string;
  title: string;
  content: string;
  placement?: GuidePlacement;
  /** click：必须点中目标才前进（关键操作步骤用这个） */
  advanceOn?: 'click' | 'next';
  /** 点击目标后延迟推进，给抽屉/弹窗留出动画时间 */
  advanceDelayMs?: number;
}

export interface GuideTour {
  key: string;
  name: string;
  /** 路由前缀，例如 /tickets；用于判断当前在哪个页面 */
  route: string;
  description?: string;
  steps: GuideStep[];
}

interface GuideTourRunnerProps {
  tour: GuideTour | null;
  onClose: (finished: boolean) => void;
  /** 进入某一步时回调，用于管理端统计执行进度 */
  onStep?: (index: number) => void;
  /** 从第几步开始（悬浮窗里点任意节点进入） */
  initialIndex?: number;
  /**
   * card：自带气泡卡片（独立使用）
   * spotlight：只在页面上打光+挡板，说明文字交给右下角悬浮窗
   */
  variant?: 'card' | 'spotlight';
}

const PAD = 6;

function rectOf(target: string | undefined): DOMRect | null {
  if (!target) return null;
  const el = document.querySelector(`[data-tour="${target}"]`);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return rect;
}

/**
 * 流程指引「点击器」。
 *
 * 视觉：四周压暗 + 目标区域挖亮（用一层带超大 box-shadow 的定位块实现，
 * 比四个遮罩块简单且不会在缩放/滚动时出现缝隙）。
 * 交互：关键步骤要求真实点中目标才前进；其余可「下一步」。
 * 安全：非目标区域的点击被四个挡板吃掉，避免误触真实业务按钮。
 */
export default function GuideTourRunner({
  tour,
  onClose,
  onStep,
  initialIndex = 0,
  variant = 'card',
}: GuideTourRunnerProps) {
  const [index, setIndex] = useState(initialIndex);
  const [rect, setRect] = useState<DOMRect | null>(null);
  // 目标是否位于右侧抽屉内（抽屉占右半屏，气泡再放右边会压住正文）
  const [inDrawer, setInDrawer] = useState(false);
  // 抽屉左边界：气泡要以抽屉为锚点排布，否则会压住抽屉 10px 左右
  const [drawerLeft, setDrawerLeft] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);
  // 首步目标不在当前页（例如从工作台启动工单流程，先落到列表页）→ 等用户打开具体页面
  const [waiting, setWaiting] = useState(false);
  const step = tour?.steps[index];
  const total = tour?.steps.length ?? 0;
  const advanceTimer = useRef<number | undefined>(undefined);

  // 步骤所属页面与当前不同 → 自动跳转（流程可跨页）
  useEffect(() => {
    if (!step?.route) return;
    const target = step.route;
    const targetPath = withBase(target);
    const current = window.location.pathname;
    if (current === targetPath || current.startsWith(`${targetPath}/`)) return;
    window.history.pushState({}, '', targetPath);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [step]);

  useEffect(() => {
    if (!tour || !visible) return;
    onStep?.(index);
  }, [tour, visible, index, onStep]);

  const measure = useCallback((allowScroll = false) => {
    if (!step) return;
    const next = rectOf(step.target);
    setRect(next);
    const targetEl = step.target
      ? document.querySelector(`[data-tour="${step.target}"]`)
      : null;
    const drawerEl = targetEl?.closest('.ant-drawer-content') as HTMLElement | null;
    setInDrawer(Boolean(drawerEl));
    setDrawerLeft(drawerEl ? drawerEl.getBoundingClientRect().left : null);
    // 只有"切到这一步"时才允许自动滚动。
    // 滚动监听里绝不能调 scrollIntoView：平滑滚动会再触发 scroll 事件，
    // 和用户的手势互相拉扯，表现就是滑到底再往上滑时整页抖。
    if (allowScroll && next && targetEl && typeof targetEl.scrollIntoView === 'function') {
      const viewportH = window.innerHeight;
      if (next.top < 60 || next.bottom > viewportH - 60) {
        targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }, [step]);

  // 打开/切步骤时重新测量
  useEffect(() => {
    if (!tour) {
      setVisible(false);
      return undefined;
    }
    setIndex(initialIndex);
    setVisible(true);
    return undefined;
    // initialIndex 变化由外层换 key 触发重挂载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour]);

  // 目标不存在时的处理：
  //  - 第 1 步：多半是还没进到能操作的页面（列表页没有详情控件），等一下用户，
  //    期间展示「打开一张工单后自动继续」，最多等 60 秒
  //  - 后续步骤：抽屉/弹窗没打开，跳过该步
  useEffect(() => {
    if (!tour || !step) return undefined;
    if (!step.target) {
      setWaiting(false);
      return undefined;
    }
    const exists = () => Boolean(document.querySelector(`[data-tour="${step.target}"]`));
    if (exists()) {
      setWaiting(false);
      return undefined;
    }

    let cancelled = false;
    let timer: number | undefined;
    let tries = 0;

    const tick = () => {
      if (cancelled) return;
      if (exists()) {
        setWaiting(false);
        measure(true);
        return;
      }
      if (index === 0) {
        setWaiting(true);
        tries += 1;
        if (tries > 75) {
          setWaiting(false);
          setVisible(false);
          onClose(false);
          return;
        }
        timer = window.setTimeout(tick, 800);
        return;
      }
      setWaiting(false);
      if (index + 1 < total) {
        setIndex((prev) => prev + 1);
      } else {
        setVisible(false);
        onClose(false);
      }
    };

    // 动画缓冲：抽屉/弹窗展开约 300ms，给足时间再判定
    timer = window.setTimeout(tick, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tour, step, index, total, onClose, measure]);

  useEffect(() => {
    if (!tour) return undefined;
    measure(true);
    const timer = window.setTimeout(() => measure(false), 320);
    const onResize = () => measure(false);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [tour, index, measure]);

  const finish = useCallback(
    (completed: boolean) => {
      setVisible(false);
      onClose(completed);
    },
    [onClose],
  );

  const goNext = useCallback(() => {
    if (index + 1 >= total) {
      finish(true);
      return;
    }
    setIndex((prev) => prev + 1);
  }, [finish, index, total]);

  // 点击推进：监听目标上的点击（捕获阶段，避免业务组件 stopPropagation）
  useEffect(() => {
    if (!tour || !step || step.advanceOn !== 'click' || !step.target) return undefined;
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    if (!el) return undefined;
    const handler = () => {
      window.clearTimeout(advanceTimer.current);
      advanceTimer.current = window.setTimeout(goNext, step.advanceDelayMs ?? 260);
    };
    el.addEventListener('click', handler, true);
    return () => el.removeEventListener('click', handler, true);
  }, [tour, step, goNext]);

  // 键盘：← → Esc
  useEffect(() => {
    if (!tour) return undefined;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
      if (event.key === 'ArrowRight' && step?.advanceOn !== 'click') {
        event.preventDefault();
        goNext();
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setIndex((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [tour, step, finish, goNext]);

  useEffect(
    () => () => {
      window.clearTimeout(advanceTimer.current);
    },
    [],
  );

  const placement = useMemo<GuidePlacement>(() => {
    if (!rect) return 'bottom';
    // 抽屉内的目标优先放左侧，避免气泡盖住刚打开的正文
    if (inDrawer && rect.left > 340) return 'left';
    const prefer = step?.placement ?? 'right';
    const spaceRight = window.innerWidth - rect.right;
    const spaceLeft = rect.left;
    const spaceBottom = window.innerHeight - rect.bottom;
    if (prefer === 'right' && spaceRight > 360) return 'right';
    if (prefer === 'left' && spaceLeft > 360) return 'left';
    if (prefer === 'bottom' && spaceBottom > 220) return 'bottom';
    if (prefer === 'top' && rect.top > 220) return 'top';
    if (spaceRight > 360) return 'right';
    if (spaceBottom > 220) return 'bottom';
    if (spaceLeft > 360) return 'left';
    return 'top';
  }, [rect, step, inDrawer]);

  if (!tour || !step || !visible) return null;
  // 聚光模式找不到目标 = 这一步的页面还没打开，交给悬浮窗提示，别铺挡板锁死页面
  if (variant === 'spotlight' && !rect) return null;

  // 手机窄屏时卡片不能超出屏幕（统一按可用宽度夹一下）
  const CARD_W = Math.min(320, Math.max(240, window.innerWidth - 24));
  const GAP = 14;
  let cardStyle: React.CSSProperties = {
    position: 'fixed',
    width: CARD_W,
    left: `calc(50% - ${CARD_W / 2}px)`,
    top: '30%',
    zIndex: 2101,
    maxHeight: viewportHeightCss('24px'),
    overflowY: 'auto',
  };

  if (rect) {
    if (placement === 'right') {
      cardStyle = { ...cardStyle, left: Math.min(rect.right + GAP, window.innerWidth - CARD_W - 12), top: Math.min(Math.max(12, rect.top), window.innerHeight - 210) };
    } else if (placement === 'left') {
      const anchor = inDrawer && drawerLeft ? drawerLeft : rect.left;
      cardStyle = {
        ...cardStyle,
        left: Math.max(12, anchor - CARD_W - GAP),
        top: Math.min(Math.max(12, rect.top), window.innerHeight - 210),
      };
    } else if (placement === 'bottom') {
      cardStyle = { ...cardStyle, left: Math.min(Math.max(12, rect.left), window.innerWidth - CARD_W - 12), top: Math.min(rect.bottom + GAP, window.innerHeight - 210) };
    } else {
      cardStyle = { ...cardStyle, left: Math.min(Math.max(12, rect.left), window.innerWidth - CARD_W - 12), top: Math.max(12, rect.top - 190) };
    }
  }

  const holeStyle: React.CSSProperties | null = rect
    ? {
        position: 'fixed',
        left: rect.left - PAD,
        top: rect.top - PAD,
        width: rect.width + PAD * 2,
        height: rect.height + PAD * 2,
        borderRadius: 10,
        boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(22, 119, 255,0.9) inset',
        zIndex: 2100,
        pointerEvents: 'none',
        transition: 'all .18s ease',
      }
    : null;

  // 非目标区域挡住点击：上、下、左、右四块（没有目标时整屏挡板）
  const blockers: React.CSSProperties[] = rect
    ? [
        { position: 'fixed', left: 0, top: 0, right: 0, height: Math.max(0, rect.top - PAD), zIndex: 2100 },
        { position: 'fixed', left: 0, top: rect.bottom + PAD, right: 0, bottom: 0, zIndex: 2100 },
        { position: 'fixed', left: 0, top: rect.top - PAD, width: Math.max(0, rect.left - PAD), height: rect.height + PAD * 2, zIndex: 2100 },
        { position: 'fixed', left: rect.right + PAD, top: rect.top - PAD, right: 0, height: rect.height + PAD * 2, zIndex: 2100 },
      ]
    : [{ position: 'fixed', inset: 0, zIndex: 2100 }];

  const isClickStep = step.advanceOn === 'click';
  const isLast = index + 1 >= total;

  return (
    <div
      aria-live="polite"
      style={{ position: 'fixed', inset: 0, zIndex: 2100, pointerEvents: 'none' }}
    >
      {holeStyle && <div style={holeStyle} />}
      {blockers.map((style, i) => (
        <div key={i} style={{ ...style, background: 'transparent' }} />
      ))}

      {variant === 'card' && (
      <div
        style={{
          ...cardStyle,
          pointerEvents: 'auto',
          background: 'var(--servhub-card, #fff)',
          color: 'var(--servhub-foreground, #1f1f1f)',
          borderRadius: 12,
          boxShadow: '0 12px 32px rgba(0,0,0,0.24)',
          border: '1px solid rgba(0,0,0,0.06)',
          padding: '14px 16px 12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <CompassOutlined style={{ color: '#0085d0' }} />
          <span style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {step.title}
          </span>
          <Tag bordered={false} style={{ margin: 0, fontSize: 11 }}>
            {index + 1}/{total}
          </Tag>
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            aria-label="关闭指引"
            onClick={() => finish(false)}
          />
        </div>

        <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--servhub-muted-foreground, #595959)', whiteSpace: 'pre-wrap' }}>
          {waiting
            ? `${step.title}\n\n先打开一张工单（或进入对应页面），我会自动接着往下指引。`
            : step.content}
        </div>

        {isClickStep && !waiting && (
          <div style={{ marginTop: 8, fontSize: 12, color: '#0085d0', display: 'flex', alignItems: 'center', gap: 6 }}>
            <CheckCircleFilled /> 点一下高亮位置继续
          </div>
        )}

        {step.externalUrl && (
          <Button
            size="small"
            type="link"
            style={{ paddingLeft: 0 }}
            icon={<LinkOutlined />}
            href={step.externalUrl}
            target="_blank"
            rel="noreferrer"
          >
            打开外部系统
          </Button>
        )}

        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Button size="small" type="text" onClick={() => finish(false)}>
            跳过
          </Button>
          <span style={{ flex: 1 }} />
          {waiting ? (
            <Button size="small" type="primary" onClick={() => finish(false)}>
              知道了
            </Button>
          ) : (
          <>
          <Button
            size="small"
            icon={<ArrowLeftOutlined />}
            disabled={index === 0}
            onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
          >
            上一步
          </Button>
          <Button size="small" type="primary" onClick={goNext}>
            {isLast ? '完成' : isClickStep ? '我已点击，下一步' : '下一步'}
            {!isLast && <ArrowRightOutlined />}
          </Button>
          </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
