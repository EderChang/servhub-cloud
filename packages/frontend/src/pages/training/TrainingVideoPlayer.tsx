// 培训课时内置播放器：HLS(m3u8) + 普通视频文件，自定义控制条 / 倍速 / 清晰度 / 续播记忆
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dropdown, Spin, Tooltip, message } from 'antd';
import { useAuthStore } from '../../stores/auth';
import {
  CompressOutlined,
  ExpandOutlined,
  MutedOutlined,
  PauseCircleFilled,
  PlayCircleFilled,
  ReloadOutlined,
  SoundOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { trainingApi, type TrainingLessonPlayInfo } from '../../api';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** 把后端返回的相对路径（/api/...）补成前端实际可访问的地址 */
export function mediaUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  if (/^(https?:|blob:|data:)/i.test(raw)) return raw;
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/$/, '')}/${raw.replace(/^\//, '')}`;
}

function fmt(total: number): string {
  if (!Number.isFinite(total) || total < 0) return '00:00';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const POS_KEY = (lessonId: string) => `training.video.pos.${lessonId}`;

function readPos(lessonId: string): number {
  try {
    const v = Number(window.localStorage.getItem(POS_KEY(lessonId)));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

function writePos(lessonId: string, pos: number) {
  try {
    window.localStorage.setItem(POS_KEY(lessonId), String(Math.floor(pos)));
  } catch {
    /* 隐私模式下忽略 */
  }
}

export interface TrainingVideoPlayerProps {
  lessonId: string;
  /** 直接给定播放信息（管理端预览用），给了就不再请求接口 */
  info?: TrainingLessonPlayInfo | null;
  onEnded?: () => void;
  height?: number;
}

export default function TrainingVideoPlayer({ lessonId, info: preset, onEnded, height }: TrainingVideoPlayerProps) {
  const user = useAuthStore((state) => state.user);
  const watermarkText = `${user?.lastName ?? ''}${user?.firstName ?? ''}` || user?.username || '';
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // hls.js 是动态引入的，用 any 存实例，避免把类型依赖带进主包
  const hlsRef = useRef<any>(null);

  const [info, setInfo] = useState<TrainingLessonPlayInfo | null>(preset ?? null);
  const [loading, setLoading] = useState(!preset);
  const [resolveError, setResolveError] = useState<string>('');
  const [mediaError, setMediaError] = useState<string>('');
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [levels, setLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [level, setLevel] = useState<number>(-1);
  const [fullscreen, setFullscreen] = useState(false);
  const [resumeTip, setResumeTip] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  // ── 1. 解析播放地址 ──
  const loadInfo = useCallback(() => {
    if (preset) {
      setInfo(preset);
      setLoading(false);
      setResolveError('');
      return;
    }
    setLoading(true);
    setResolveError('');
    setMediaError('');
    trainingApi.lessonVideo(lessonId)
      .then((res) => {
        setInfo(res);
        if (res.warning) message.warning(res.warning);
      })
      .catch((err) => {
        const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
          ?? (err as Error)?.message
          ?? '视频加载失败';
        setResolveError(msg);
      })
      .finally(() => setLoading(false));
  }, [lessonId, preset]);

  useEffect(() => {
    setInfo(preset ?? null);
    setCurrent(0);
    setDuration(0);
    setLevels([]);
    setLevel(-1);
    setResumeTip('');
    loadInfo();
  }, [loadInfo, preset]);

  // ── 2. 挂载媒体源（HLS 走 hls.js，Safari 用原生） ──
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !info?.url) return;

    // 换源前清掉上一个 hls 实例
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setMediaError('');
    setLevels([]);

    const src = mediaUrl(info.url);
    if (info.playType !== 'hls') {
      video.src = src;
      video.load();
      return;
    }

    const canNative = video.canPlayType('application/vnd.apple.mpegurl');
    // Safari / iOS 原生支持 HLS，直接用原生播放；Chrome / Edge 走 hls.js
    if (canNative) {
      video.src = src;
      video.load();
      return;
    }

    let disposed = false;
    import('hls.js')
      .then((mod) => {
        const Hls = mod.default;
        if (disposed) return;
        if (!Hls.isSupported()) {
          if (canNative) {
            video.src = src;
            video.load();
            return;
          }
          setMediaError('当前浏览器不支持 HLS 播放，请更换 Chrome / Edge / Safari 新版');
          return;
        }
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: 30,
          manifestLoadingTimeOut: 15000,
          fragLoadingTimeOut: 30000,
        });
        hlsRef.current = hls;
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          const list = (hls.levels as Array<{ height?: number }>)
            .map((l, i) => ({ index: i, label: l.height ? `${l.height}P` : `线路${i + 1}` }))
            .filter((l) => Boolean(l.label));
          setLevels(list);
          setLevel(-1);
        });
        hls.on(Hls.Events.ERROR, (_evt: unknown, data: { fatal?: boolean; type?: string; details?: string }) => {
          if (!data.fatal) return;
          if (data.type === 'networkError') {
            hls.startLoad();
          } else if (data.type === 'mediaError') {
            hls.recoverMediaError();
          } else {
            setMediaError(`视频流加载失败（${data.details ?? '未知原因'}）`);
            hls.destroy();
            hlsRef.current = null;
          }
        });
      })
      .catch(() => setMediaError('播放器组件加载失败，请刷新页面重试'));

    return () => {
      disposed = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [info, reloadKey]);

  // ── 3. 媒体事件 ──
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onMeta = () => {
      setDuration(video.duration || 0);
      const saved = readPos(lessonId);
      if (saved > 10 && video.duration && saved < video.duration - 15) {
        video.currentTime = saved;
        setResumeTip(`已为你续播到 ${fmt(saved)}`);
        window.setTimeout(() => setResumeTip(''), 4000);
      }
    };
    const onTime = () => {
      setCurrent(video.currentTime);
      if (video.buffered.length) {
        setBuffered(video.buffered.end(video.buffered.length - 1));
      }
      if (Math.floor(video.currentTime) % 5 === 0) writePos(lessonId, video.currentTime);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      writePos(lessonId, video.currentTime);
    };
    const onWaiting = () => setWaiting(true);
    const onPlaying = () => setWaiting(false);
    const onVolume = () => {
      setVolume(video.volume);
      setMuted(video.muted);
    };
    // 局部处理器不可与 props 的 onEnded 同名：同名会遮蔽 props，
    // onEnded?.() 变成调用自身，视频播完会无限递归直到栈溢出。
    const handleEnded = () => {
      setPlaying(false);
      writePos(lessonId, 0);
      onEnded?.();
    };
    const onError = () => {
      if (!video.src) return;
      setMediaError('视频无法播放：地址失效或格式不支持');
    };

    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('volumechange', onVolume);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', onError);
    return () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('volumechange', onVolume);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', onError);
    };
  }, [lessonId, onEnded]);

  // 全屏状态跟随
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // ── 4. 操作 ──
  const toggle = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => setMediaError('浏览器阻止了自动播放，请手动点击播放'));
    else video.pause();
  }, []);

  const seekTo = useCallback((pos: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.min(Math.max(pos, 0), video.duration);
    setCurrent(video.currentTime);
  }, []);

  const skip = useCallback((delta: number) => {
    const video = videoRef.current;
    if (video) seekTo(video.currentTime + delta);
  }, [seekTo]);

  const changeVolume = useCallback((v: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = Math.min(Math.max(v, 0), 1);
    video.muted = video.volume === 0;
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else el.requestFullscreen?.().catch(() => undefined);
  }, []);

  const togglePip = useCallback(() => {
    const video = videoRef.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null;
    if (!video?.requestPictureInPicture) {
      message.info('当前浏览器不支持画中画');
      return;
    }
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => undefined);
    else video.requestPictureInPicture().catch(() => message.info('当前浏览器不支持画中画'));
  }, []);

  const changeSpeed = useCallback((rate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setSpeed(rate);
  }, []);

  const changeLevel = useCallback((index: number) => {
    if (hlsRef.current) hlsRef.current.currentLevel = index;
    setLevel(index);
  }, []);

  // 键盘快捷键（容器获得焦点时生效）
  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    switch (e.key) {
      case ' ':
      case 'k':
        e.preventDefault();
        toggle();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        skip(-5);
        break;
      case 'ArrowRight':
        e.preventDefault();
        skip(5);
        break;
      case 'ArrowUp':
        e.preventDefault();
        changeVolume(volume + 0.1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        changeVolume(volume - 0.1);
        break;
      case 'm':
        toggleMute();
        break;
      case 'f':
        toggleFullscreen();
        break;
      default:
        break;
    }
  };

  // ── 5. 进度条拖动 ──
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const posFromEvent = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    const pct = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    return pct * (duration || 0);
  };

  const onTrackDown = (e: React.PointerEvent) => {
    if (!duration) return;
    draggingRef.current = true;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    seekTo(posFromEvent(e.clientX));
  };
  const onTrackMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    seekTo(posFromEvent(e.clientX));
  };
  const onTrackUp = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
  };

  const playedPct = duration ? (current / duration) * 100 : 0;
  const bufferedPct = duration ? Math.min((buffered / duration) * 100, 100) : 0;

  const qualityItems = useMemo(
    () => [
      { key: '-1', label: '自动' },
      ...levels.map((l) => ({ key: String(l.index), label: l.label })),
    ],
    [levels],
  );

  if (loading) {
    return (
      <div style={{ ...boxStyle, height: height ?? undefined, display: 'grid', placeItems: 'center' }}>
        <div style={{ textAlign: 'center', color: 'rgba(255,255,255,0.85)' }}>
          <Spin />
          <div style={{ marginTop: 10, fontSize: 13 }}>正在解析视频地址…</div>
        </div>
      </div>
    );
  }

  if (resolveError) {
    return (
      <div style={{ ...boxStyle, height: height ?? undefined, display: 'grid', placeItems: 'center', padding: 24 }}>
        <div style={{ textAlign: 'center', color: '#fff' }}>
          <WarningOutlined style={{ fontSize: 34, color: '#d08a0a' }} />
          <div style={{ margin: '12px 0 16px', fontSize: 15 }}>{resolveError}</div>
          <Button icon={<ReloadOutlined />} onClick={loadInfo}>重新加载</Button>
        </div>
      </div>
    );
  }

  // 第三方嵌入播放器（哔哩哔哩等）：官方 iframe 播放 + 平台水印
  if (info?.playType === 'iframe') {
    return (
      <div ref={wrapRef} style={{ ...boxStyle, height: height ?? undefined, outline: 'none' }}>
        <iframe
          src={info.url}
          title="课程视频"
          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="no-referrer-when-downgrade"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, display: 'block' }}
        />
        {/* 防拷贝水印：学习人 + 日期（不可交互，浮在 iframe 上层边缘区域） */}
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none', zIndex: 6 }}>
          <div
            style={{
              margin: '8px 10px',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              color: 'rgba(255,255,255,0.55)',
              textShadow: '0 1px 2px rgba(0,0,0,0.6)',
            }}
          >
            <span>{watermarkText}</span>
            <span>{new Date().toLocaleDateString('zh-CN')}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      style={{ ...boxStyle, height: height ?? undefined, outline: 'none' }}
    >
      <video
        ref={videoRef}
        poster={mediaUrl(info?.poster)}
        playsInline
        preload="metadata"
        onClick={toggle}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', background: '#000', objectFit: 'contain' }}
      />

      {/* 防拷贝水印：学习人 + 时间（不可交互） */}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 6, overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute', inset: -80, display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)', gap: 56,
            alignContent: 'space-around', justifyItems: 'center',
            transform: 'rotate(-20deg)', opacity: 0.3,
          }}
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <span key={i} style={{ color: '#fff', fontSize: 13, whiteSpace: 'nowrap' }}>
              {watermarkText} · {new Date().toLocaleDateString('zh-CN')}
            </span>
          ))}
        </div>
      </div>

      {/* 暂停态的大播放按钮 */}
      {!playing && !mediaError && (
        <div
          onClick={toggle}
          style={{
            position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
            background: 'rgba(0,0,0,0.28)', cursor: 'pointer',
          }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
        >
          {waiting
            ? <Spin />
            : <PlayCircleFilled style={{ fontSize: 64, color: 'rgba(255,255,255,0.92)', filter: 'drop-shadow(0 2px 12px rgba(0,0,0,0.45))' }} />}
        </div>
      )}

      {resumeTip && (
        <div style={{
          position: 'absolute', left: 16, top: 16, padding: '6px 12px', borderRadius: 6,
          background: 'rgba(0,0,0,0.62)', color: '#fff', fontSize: 12,
        }}>
          {resumeTip}
        </div>
      )}

      {mediaError && (
        <div style={{
          position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
          background: 'rgba(0,0,0,0.82)', color: '#fff', padding: 24, textAlign: 'center',
        }}>
          <div>
            <WarningOutlined style={{ fontSize: 32, color: '#d08a0a' }} />
            <div style={{ margin: '10px 0 16px' }}>{mediaError}</div>
            <Button
              icon={<ReloadOutlined />}
              onClick={() => {
                setMediaError('');
                setReloadKey((k) => k + 1);
                loadInfo();
              }}
            >
              重新加载
            </Button>
          </div>
        </div>
      )}

      {/* 控制条 */}
      <div style={{
        position: 'absolute', left: 0, right: 0, bottom: 0, padding: '26px 12px 8px',
        background: 'linear-gradient(to top, rgba(0,0,0,0.78), rgba(0,0,0,0))',
        color: '#fff', fontSize: 12,
      }}>
        {/* 进度条 */}
        <div
          ref={trackRef}
          onPointerDown={onTrackDown}
          onPointerMove={onTrackMove}
          onPointerUp={onTrackUp}
          onPointerCancel={onTrackUp}
          style={{ position: 'relative', height: 14, cursor: 'pointer', display: 'flex', alignItems: 'center' }}
        >
          <div style={{ position: 'absolute', left: 0, right: 0, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.28)' }} />
          <div style={{ position: 'absolute', left: 0, width: `${bufferedPct}%`, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.45)' }} />
          <div style={{ position: 'absolute', left: 0, width: `${playedPct}%`, height: 4, borderRadius: 2, background: '#0085d0' }} />
          <div style={{
            position: 'absolute', left: `calc(${playedPct}% - 6px)`, width: 12, height: 12,
            borderRadius: '50%', background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
          }} />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
          <Tooltip title={playing ? '暂停（空格）' : '播放（空格）'}>
            <button type="button" onClick={toggle} style={iconBtn}>
              {playing ? <PauseCircleFilled /> : <PlayCircleFilled />}
            </button>
          </Tooltip>
          <Tooltip title="后退 5 秒">
            <button type="button" onClick={() => skip(-5)} style={iconBtn}><StepBackwardOutlined /></button>
          </Tooltip>
          <Tooltip title="前进 5 秒">
            <button type="button" onClick={() => skip(5)} style={iconBtn}><StepForwardOutlined /></button>
          </Tooltip>
          <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 96 }}>
            {fmt(current)} / {fmt(duration)}
          </span>

          <span style={{ flex: 1 }} />

          {levels.length > 1 && (
            <Dropdown
              menu={{
                items: qualityItems,
                selectedKeys: [String(level)],
                onClick: ({ key }) => changeLevel(Number(key)),
              }}
              trigger={['click']}
            >
              <button type="button" style={pillBtn}>
                {level === -1 ? '自动' : (levels.find((l) => l.index === level)?.label ?? '清晰度')}
              </button>
            </Dropdown>
          )}

          <Dropdown
            menu={{
              items: SPEEDS.map((s) => ({ key: String(s), label: `${s}x` })),
              selectedKeys: [String(speed)],
              onClick: ({ key }) => changeSpeed(Number(key)),
            }}
            trigger={['click']}
          >
            <button type="button" style={pillBtn}>{speed}x</button>
          </Dropdown>

          <Tooltip title={muted ? '取消静音' : '静音'}>
            <button type="button" onClick={toggleMute} style={iconBtn}>
              {muted || volume === 0 ? <MutedOutlined /> : <SoundOutlined />}
            </button>
          </Tooltip>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => changeVolume(Number(e.target.value))}
            style={{ width: 64, accentColor: '#0085d0', cursor: 'pointer' }}
          />
          <Tooltip title="画中画">
            <button type="button" onClick={togglePip} style={iconBtn}><CompressOutlined /></button>
          </Tooltip>
          <Tooltip title={fullscreen ? '退出全屏' : '全屏（f）'}>
            <button type="button" onClick={toggleFullscreen} style={iconBtn}>
              {fullscreen ? <CompressOutlined /> : <ExpandOutlined />}
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}

const boxStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  aspectRatio: '16 / 9',
  maxHeight: 520,
  background: '#000',
  borderRadius: 8,
  overflow: 'hidden',
  marginBottom: 16,
  lineHeight: 0,
};

const iconBtn: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: '#fff',
  fontSize: 18,
  cursor: 'pointer',
  padding: 0,
  display: 'inline-flex',
  alignItems: 'center',
};

const pillBtn: React.CSSProperties = {
  background: 'rgba(255,255,255,0.16)',
  border: 'none',
  borderRadius: 10,
  color: '#fff',
  fontSize: 12,
  padding: '2px 8px',
  cursor: 'pointer',
};
