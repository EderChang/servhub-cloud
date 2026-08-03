import { useEffect, useRef, useState } from 'react';

type BackgroundMediaKind = 'image' | 'video' | 'unknown';

function detectBackgroundMediaKind(source?: string): BackgroundMediaKind {
  if (!source) return 'unknown';
  if (source.startsWith('data:video/')) return 'video';
  if (source.startsWith('data:image/')) return 'image';
  if (/\.(mp4|webm|ogg)(?:[?#].*)?$/i.test(source)) return 'video';
  if (/\.(png|jpe?g|webp|bmp|gif|svg)(?:[?#].*)?$/i.test(source)) return 'image';
  return 'unknown';
}

export function isVideoBackground(source?: string): boolean {
  return detectBackgroundMediaKind(source) === 'video';
}

interface BackgroundMediaProps {
  source?: string;
  onReady?: () => void;
}

export default function BackgroundMedia({ source, onReady }: BackgroundMediaProps) {
  const onReadyRef = useRef(onReady);
  const [mediaKind, setMediaKind] = useState<BackgroundMediaKind>(() =>
    detectBackgroundMediaKind(source),
  );

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    const detected = detectBackgroundMediaKind(source);
    setMediaKind(detected);

    if (!source) {
      onReadyRef.current?.();
      return undefined;
    }
    if (detected !== 'unknown') return undefined;

    const controller = new AbortController();
    void fetch(source, {
      method: 'HEAD',
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then((response) => {
        const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
        if (contentType.startsWith('video/')) {
          setMediaKind('video');
        } else {
          setMediaKind('image');
        }
      })
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== 'AbortError') {
          // 跨域地址可能不允许 HEAD，请求失败时先按图片尝试；
          // 图片加载失败后还会自动切换为视频。
          setMediaKind('image');
        }
      });

    return () => controller.abort();
  }, [source]);

  if (!source) return null;

  const style: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    zIndex: 0,
  };

  if (mediaKind === 'unknown') return null;

  if (mediaKind === 'video') {
    return (
      <video
        src={source}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        // 只有浏览器判断可以连续播放到结束时才解除页面遮罩，避免视频刚出首帧就露出登录表单。
        onCanPlayThrough={() => onReadyRef.current?.()}
        onError={() => onReadyRef.current?.()}
        style={style}
      />
    );
  }

  return (
    <img
      src={source}
      alt=""
      onLoad={() => onReadyRef.current?.()}
      onError={() => {
        if (detectBackgroundMediaKind(source) === 'unknown') {
          setMediaKind('video');
          return;
        }
        onReadyRef.current?.();
      }}
      style={style}
    />
  );
}
