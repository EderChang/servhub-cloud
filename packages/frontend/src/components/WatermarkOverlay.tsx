import { useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../stores/auth';
import { settingsApi } from '../api';
import { fullName } from '../utils';

function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 低对比度斜向平铺水印：操作人姓名 + 账号，覆盖全部业务页面与弹层，不影响交互 */
function buildTile(text: string): string {
  const safe = escapeXml(text);
  const font = 'PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="220" viewBox="0 0 420 220">
    <g transform="rotate(-24 210 110)" fill="#0f172a" fill-opacity="0.055" font-family="${font}" font-size="13" font-weight="500">
      <text x="10" y="72">${safe}</text>
      <text x="220" y="170">${safe}</text>
    </g>
  </svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}

export default function WatermarkOverlay() {
  const user = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let alive = true;
    const load = () => {
      settingsApi
        .getWatermark()
        .then((res) => {
          if (alive) setEnabled(res?.enabled !== false);
        })
        .catch(() => {
          // 设置读取失败保持上次状态，不阻塞页面
        });
    };
    load();
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') setEnabled(detail.enabled);
      else load();
    };
    window.addEventListener('servhub:watermark-changed', onChange);
    return () => {
      alive = false;
      window.removeEventListener('servhub:watermark-changed', onChange);
    };
  }, [isAuthenticated, user?.id]);

  const tile = useMemo(() => {
    if (!user) return '';
    const name = fullName(user) || user.username;
    return buildTile(`${name} · ${user.username}`);
  }, [user?.username, user?.firstName, user?.lastName]);

  if (!isAuthenticated || !enabled || !user || !tile) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="page-watermark"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1900,
        pointerEvents: 'none',
        userSelect: 'none',
        backgroundImage: tile,
        backgroundRepeat: 'repeat',
      }}
    />
  );
}
