import { useEffect, useRef, useState } from 'react';
import { Avatar } from 'antd';
import {
  AudioMutedOutlined,
  AudioOutlined,
  PauseCircleOutlined,
  PhoneOutlined,
  PlayCircleOutlined,
} from '@ant-design/icons';
import { useCallStore } from '../../stores/call';
import { useAuthStore } from '../../stores/auth';
import { getAvatarColor, getAvatarText } from '../../utils';
import './call.css';

/**
 * 通话话条（设计稿 §3.3）：右下角 fixed，呼出/呼入/通话/保持四态。
 * 挂断后所有 MediaStream track 由 store 统一释放。
 * 信令连接随登录态在此建立/断开（MainLayout 只挂载本组件，不改其他布局代码）。
 */
export default function CallBar() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const phase = useCallStore((s) => s.phase);
  const remote = useCallStore((s) => s.remote);
  const startedAt = useCallStore((s) => s.startedAt);
  const muted = useCallStore((s) => s.muted);
  const remoteHolding = useCallStore((s) => s.remoteHolding);
  const remoteStream = useCallStore((s) => s.remoteStream);
  const endedHint = useCallStore((s) => s.endedHint);
  const mediaError = useCallStore((s) => s.mediaError);

  const acceptCall = useCallStore((s) => s.acceptCall);
  const rejectCall = useCallStore((s) => s.rejectCall);
  const cancelCall = useCallStore((s) => s.cancelCall);
  const hangup = useCallStore((s) => s.hangup);
  const toggleMute = useCallStore((s) => s.toggleMute);
  const hold = useCallStore((s) => s.hold);
  const resume = useCallStore((s) => s.resume);
  const clearEndedHint = useCallStore((s) => s.clearEndedHint);
  const clearMediaError = useCallStore((s) => s.clearMediaError);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [elapsed, setElapsed] = useState(0);

  // 登录后建立信令连接；登出时断开并清理
  const connectSignaling = useCallStore((s) => s.connectSignaling);
  const disconnectSignaling = useCallStore((s) => s.disconnectSignaling);
  useEffect(() => {
    if (!isAuthenticated) return;
    const token = sessionStorage.getItem('accessToken');
    if (token) connectSignaling(token);
    return () => {
      disconnectSignaling();
    };
  }, [isAuthenticated, connectSignaling, disconnectSignaling]);

  // 对端音频播放
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.srcObject = remoteStream;
      if (remoteStream) {
        void audioRef.current.play().catch(() => undefined);
      }
    }
  }, [remoteStream]);

  // 通话时长
  useEffect(() => {
    if (phase !== 'in-call' && phase !== 'holding' && phase !== 'reconnecting') {
      setElapsed(0);
      return;
    }
    const base = startedAt ?? Date.now();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [phase, startedAt]);

  // 呼出等待时长
  const [waitSeconds, setWaitSeconds] = useState(0);
  useEffect(() => {
    if (phase !== 'calling') {
      setWaitSeconds(0);
      return;
    }
    const timer = window.setInterval(() => setWaitSeconds((v) => v + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // 提示自动消失
  useEffect(() => {
    if (!endedHint) return;
    const timer = window.setTimeout(clearEndedHint, 3500);
    return () => window.clearTimeout(timer);
  }, [endedHint, clearEndedHint]);

  useEffect(() => {
    if (!mediaError) return;
    const timer = window.setTimeout(clearMediaError, 6000);
    return () => window.clearTimeout(timer);
  }, [mediaError, clearMediaError]);

  if (phase === 'idle') {
    if (mediaError) {
      return <div className="call-toast call-toast--error">{mediaError.message}</div>;
    }
    if (endedHint) {
      return <div className="call-toast">{endedHint}</div>;
    }
    return null;
  }

  const format = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const meta =
    phase === 'calling'
      ? `正在呼叫… ${format(waitSeconds)}`
      : phase === 'ringing'
        ? '邀请你进行语音通话'
        : phase === 'negotiating'
          ? '正在建立连接…'
          : phase === 'reconnecting'
            ? '网络波动，正在重连…'
            : phase === 'holding' || remoteHolding
              ? '已保持'
              : format(elapsed);
  const metaWarning = phase === 'reconnecting' || phase === 'holding' || remoteHolding;

  return (
    <div className="call-bar" role="region" aria-label="通话">
      <audio ref={audioRef} autoPlay playsInline style={{ display: 'none' }} />
      <div className="call-bar__avatar-wrap">
        <Avatar
          size={32}
          style={{ background: remote ? getAvatarColor(remote.userId) : undefined }}
        >
          {remote ? getAvatarText(remote.name) : '?'}
        </Avatar>
        <span
          className={`call-bar__avatar-dot${phase === 'calling' || phase === 'ringing' ? ' call-bar__avatar-dot--pulse' : ''}`}
        />
      </div>
      <div className="call-bar__info">
        <div className="call-bar__name">{remote?.name ?? '未知同事'}</div>
        <div className={`call-bar__meta${metaWarning ? ' call-bar__meta--warning' : ''}`}>{meta}</div>
      </div>
      <div className="call-bar__actions">
        {phase === 'ringing' && (
          <>
            <button
              type="button"
              className="call-bar__btn call-bar__btn--primary"
              onClick={() => void acceptCall()}
            >
              <PhoneOutlined /> 接听
            </button>
            <button type="button" className="call-bar__btn" onClick={rejectCall}>
              拒绝
            </button>
          </>
        )}
        {(phase === 'calling' || phase === 'negotiating') && (
          <button type="button" className="call-bar__btn" onClick={cancelCall}>
            取消
          </button>
        )}
        {(phase === 'in-call' || phase === 'holding') && (
          <>
            <button
              type="button"
              className="call-bar__btn call-bar__btn--icon"
              title={muted ? '取消静音' : '静音'}
              aria-label={muted ? '取消静音' : '静音'}
              onClick={toggleMute}
            >
              {muted ? <AudioMutedOutlined /> : <AudioOutlined />}
            </button>
            <button
              type="button"
              className="call-bar__btn call-bar__btn--icon"
              title={phase === 'holding' ? '恢复通话' : '保持'}
              aria-label={phase === 'holding' ? '恢复通话' : '保持'}
              onClick={phase === 'holding' ? resume : hold}
            >
              {phase === 'holding' ? <PlayCircleOutlined /> : <PauseCircleOutlined />}
            </button>
          </>
        )}
        {phase !== 'ringing' && (
          <button
            type="button"
            className="call-bar__btn call-bar__btn--danger"
            onClick={hangup}
          >
            <PhoneOutlined style={{ transform: 'rotate(135deg)' }} />
          </button>
        )}
      </div>
    </div>
  );
}
