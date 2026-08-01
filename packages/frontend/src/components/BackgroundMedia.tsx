import { useEffect } from 'react';

export function isVideoBackground(source?: string): boolean {
  if (!source) return false;
  return source.startsWith('data:video/') || /\.(mp4|webm|ogg)(?:[?#].*)?$/i.test(source);
}

interface BackgroundMediaProps {
  source?: string;
  onReady?: () => void;
}

export default function BackgroundMedia({ source, onReady }: BackgroundMediaProps) {
  useEffect(() => {
    if (!source) onReady?.();
  }, [source, onReady]);

  if (!source) return null;

  const style: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    zIndex: 0,
  };

  if (isVideoBackground(source)) {
    return (
      <video
        src={source}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        onCanPlay={onReady}
        onError={onReady}
        style={style}
      />
    );
  }

  return <img src={source} alt="" onLoad={onReady} onError={onReady} style={style} />;
}
