import { useEffect, useMemo, useState, type CSSProperties } from 'react';

interface StartupLoadingMaskProps {
  visible: boolean;
  status?: string;
  progress?: number;
}

const EXIT_DURATION_MS = 320;

/**
 * 启动加载遮罩：只保留进度条与加载状态，不放品牌 Logo、步骤说明等装饰信息。
 */
export default function StartupLoadingMask({
  visible,
  status = '正在加载…',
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
    () => Math.max(4, Math.min(100, Math.round(progress))),
    [progress],
  );

  if (!rendered) return null;

  return (
    <div
      className={`saas-startup-mask ${visible ? 'is-visible' : 'is-leaving'}`}
      style={{ '--loader-progress': `${safeProgress}%` } as CSSProperties}
      role="status"
      aria-live="polite"
      aria-busy={visible}
    >
      <div className="saas-loader">
        <div className="saas-loader-progress" aria-hidden="true">
          <span />
        </div>
        <div className="saas-loader-status">
          <span>{status}</span>
          <strong>{safeProgress}%</strong>
        </div>
      </div>
    </div>
  );
}
