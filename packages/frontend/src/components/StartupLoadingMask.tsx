import { useEffect, useMemo, useState, type CSSProperties } from 'react';

/** 启动阶段：身份校验 → 权限加载 → 组件预热 */
export type StartupStage = 'identity' | 'permission' | 'warmup' | 'done';

type StepState = 'done' | 'active' | 'pending';

interface StartupLoadingMaskProps {
  visible: boolean;
  brandTitle?: string;
  status?: string;
  detail?: string;
  progress?: number;
  stage?: StartupStage;
}

const EXIT_DURATION_MS = 420;

const STEPS = ['身份校验', '权限加载', '组件预热'] as const;
const STAGE_INDEX: Record<StartupStage, number> = {
  identity: 0,
  permission: 1,
  warmup: 2,
  done: STEPS.length,
};
const STATE_TEXT: Record<StepState, string> = {
  done: '已完成',
  active: '进行中',
  pending: '待处理',
};

export default function StartupLoadingMask({
  visible,
  brandTitle = '客策 ServHub',
  status = '正在启动企业服务工作台',
  detail = '正在加载安全组件与页面资源',
  progress = 18,
  stage = 'identity',
}: StartupLoadingMaskProps) {
  const [rendered, setRendered] = useState(visible);

  useEffect(() => {
    if (visible) {
      setRendered(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setRendered(false), EXIT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [visible]);

  const safeProgress = useMemo(
    () => Math.max(4, Math.min(100, Math.round(progress))),
    [progress],
  );

  const doneCount = Math.min(STAGE_INDEX[stage] ?? 0, STEPS.length);

  if (!rendered) return null;

  return (
    <div
      className={`saas-startup-mask ${visible ? 'is-visible' : 'is-leaving'}`}
      style={{ '--loader-progress': `${safeProgress}%` } as CSSProperties}
      role="status"
      aria-live="polite"
      aria-busy={visible}
    >
      <div className="saas-loader-card">
        <div className="saas-loader-head">
          <span className="saas-loader-mark" aria-hidden="true">SH</span>
          <span className="saas-loader-brand">{brandTitle}</span>
          <span className="saas-loader-count">
            {doneCount}/{STEPS.length}
          </span>
        </div>

        <div className="saas-loader-rule" />

        <ul className="saas-loader-steps">
          {STEPS.map((label, index) => {
            const state: StepState =
              index < doneCount ? 'done' : index === doneCount && doneCount < STEPS.length ? 'active' : 'pending';
            return (
              <li key={label} className={`saas-loader-step is-${state}`}>
                <span className="saas-loader-step-icon" aria-hidden="true" />
                <span className="saas-loader-step-label">{label}</span>
                <span className="saas-loader-step-state">{STATE_TEXT[state]}</span>
              </li>
            );
          })}
        </ul>

        <div className="saas-loader-foot">
          <div className="saas-loader-status">
            <span>{status}</span>
            <strong>{safeProgress}%</strong>
          </div>
          <div className="saas-loader-progress" aria-hidden="true">
            <span />
          </div>
          <div className="saas-loader-detail">{detail}</div>
        </div>
      </div>
    </div>
  );
}
