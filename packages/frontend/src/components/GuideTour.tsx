import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag } from 'antd';
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CloseOutlined,
  CompassOutlined,
  CheckCircleFilled,
} from '@ant-design/icons';

export type GuidePlacement = 'right' | 'left' | 'bottom' | 'top';

export interface GuideStep {
  /** 对应元素的 data-tour 值；不填则为居中说明卡片 */
  target?: string;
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
export default function GuideTourRunner({ tour, onClose }: GuideTourRunnerProps) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [visible, setVisible] = useState(false);
  const step = tour?.steps[index];
  const total = tour?.steps.length ?? 0;
  const advanceTimer = useRef<number | undefined>(undefined);

  const measure = useCallback(() => {
    if (!step) return;
    const next = rectOf(step.target);
    setRect(next);
    if (next) {
      const el = document.querySelector(`[data-tour="${step.target}"]`);
      if (el && typeof el.scrollIntoView === 'function') {
        const viewportH = window.innerHeight;
        if (next.top < 60 || next.bottom > viewportH - 60) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    }
  }, [step]);

  // 打开/切步骤时重新测量
  useEffect(() => {
    if (!tour) {
      setVisible(false);
      return undefined;
    }
    setIndex(0);
    setVisible(true);
    return undefined;
  }, [tour]);

  // 目标不存在（例如抽屉没打开、列表页没有详情控件）→ 自动跳过该步
  useEffect(() => {
    if (!tour || !step) return undefined;
    if (!step.target) return undefined;
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    if (el) return undefined;
    const timer = window.setTimeout(() => {
      if (index + 1 < total) {
        setIndex((prev) => prev + 1);
      } else {
        setVisible(false);
        onClose(false);
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [tour, step, index, total, onClose]);

  useEffect(() => {
    if (!tour) return undefined;
    measure();
    const timer = window.setTimeout(measure, 320);
    const onResize = () => measure();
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
  }, [rect, step]);

  if (!tour || !step || !visible) return null;

  const CARD_W = 320;
  const GAP = 14;
  let cardStyle: React.CSSProperties = {
    position: 'fixed',
    width: CARD_W,
    left: `calc(50% - ${CARD_W / 2}px)`,
    top: '30%',
    zIndex: 2101,
  };

  if (rect) {
    if (placement === 'right') {
      cardStyle = { ...cardStyle, left: Math.min(rect.right + GAP, window.innerWidth - CARD_W - 12), top: Math.min(Math.max(12, rect.top), window.innerHeight - 210) };
    } else if (placement === 'left') {
      cardStyle = { ...cardStyle, left: Math.max(12, rect.left - CARD_W - GAP), top: Math.min(Math.max(12, rect.top), window.innerHeight - 210) };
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
        boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(22,119,255,0.9) inset',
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
          <CompassOutlined style={{ color: '#1677ff' }} />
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
          {step.content}
        </div>

        {isClickStep && (
          <div style={{ marginTop: 8, fontSize: 12, color: '#1677ff', display: 'flex', alignItems: 'center', gap: 6 }}>
            <CheckCircleFilled /> 点一下高亮位置继续
          </div>
        )}

        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Button size="small" type="text" onClick={() => finish(false)}>
            跳过
          </Button>
          <span style={{ flex: 1 }} />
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
        </div>
      </div>
    </div>
  );
}
