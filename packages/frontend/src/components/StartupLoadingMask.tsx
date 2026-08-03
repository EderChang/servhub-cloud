import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';

interface StartupLoadingMaskProps {
  visible: boolean;
  brandTitle?: string;
  status?: string;
  detail?: string;
  progress?: number;
}

const EXIT_DURATION_MS = 460;

export default function StartupLoadingMask({
  visible,
  brandTitle = '客策 ServHub',
  status = '正在启动企业服务工作台',
  detail = '正在加载安全组件与页面资源',
  progress = 18,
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
    () => Math.max(6, Math.min(100, Math.round(progress))),
    [progress],
  );

  if (!rendered) return null;

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    element.style.setProperty('--loader-pointer-x', `${x * 100}%`);
    element.style.setProperty('--loader-pointer-y', `${y * 100}%`);
    element.style.setProperty('--loader-tilt-x', `${(0.5 - y) * 4}deg`);
    element.style.setProperty('--loader-tilt-y', `${(x - 0.5) * 5}deg`);
  };

  const resetPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    element.style.setProperty('--loader-pointer-x', '50%');
    element.style.setProperty('--loader-pointer-y', '45%');
    element.style.setProperty('--loader-tilt-x', '0deg');
    element.style.setProperty('--loader-tilt-y', '0deg');
  };

  return (
    <div
      className={`saas-startup-mask ${visible ? 'is-visible' : 'is-leaving'}`}
      style={{ '--loader-progress': `${safeProgress}%` } as CSSProperties}
      role="status"
      aria-live="polite"
      aria-busy={visible}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetPointer}
    >
      <div className="saas-loader-grid" />
      <div className="saas-loader-glow saas-loader-glow-one" />
      <div className="saas-loader-glow saas-loader-glow-two" />

      <div className="saas-loader-card">
        <div className="saas-loader-card-shine" />
        <header className="saas-loader-brand">
          <span className="saas-loader-brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="saas-loader-brand-copy">
            <small>ENTERPRISE SERVICE CLOUD</small>
            <strong>{brandTitle}</strong>
          </span>
          <span className="saas-loader-live"><i /> 安全连接</span>
        </header>

        <div className="saas-loader-engine" aria-hidden="true">
          <span className="saas-loader-orbit orbit-one"><i /><i /><i /></span>
          <span className="saas-loader-orbit orbit-two"><i /><i /></span>
          <span className="saas-loader-core">
            <b>SH</b>
            <i />
          </span>
          <span className="saas-loader-chip chip-one">SECURE</span>
          <span className="saas-loader-chip chip-two">SYNC</span>
          <span className="saas-loader-chip chip-three">MEDIA</span>
        </div>

        <div className="saas-loader-copy" key={status}>
          <h1>{status}</h1>
          <p>{detail}</p>
        </div>

        <div className="saas-loader-progress" aria-hidden="true">
          <span><i /></span>
        </div>
        <div className="saas-loader-progress-meta">
          <span><i /> 企业级安全通道已建立</span>
          <strong>{safeProgress}%</strong>
        </div>
      </div>

      <div className="saas-loader-footnote">
        <span /> 智能加载 · 指针移动可交互
      </div>
    </div>
  );
}
