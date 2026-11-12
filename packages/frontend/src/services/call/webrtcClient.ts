/**
 * WebRTC 封装层（设计稿 §3.1 / §6.3 / §6.5）
 *
 * 隔离 @thaunknown/simple-peer 内核：业务只依赖这里的
 * createPeer / destroyPeer / hold / resume / restartIce / 能力检测。
 * 将来换内核（甚至原生 RTCPeerConnection）不动业务代码。
 */
import Peer from '@thaunknown/simple-peer';
import type { PeerSignalData } from '@thaunknown/simple-peer';
import type { IceServerConfig } from './callSignaling';

export interface PeerHandlers {
  onSignal?: (data: PeerSignalData) => void;
  onConnect?: () => void;
  onClose?: () => void;
  onError?: (err: Error) => void;
  /** iceConnectionState: checking/connected/completed/disconnected/failed/closed */
  onIceStateChange?: (state: string) => void;
  onRemoteStream?: (stream: MediaStream) => void;
}

export interface CreatedPeer {
  peer: Peer;
  destroy(): void;
  /** 保持：本地静音发送（媒体连接不断） */
  hold(): void;
  /** 恢复 */
  resume(): void;
  isHeld(): boolean;
  /** ICE 重启（长时间保持/网络切换后） */
  restartIce(): void;
  localStream: MediaStream | null;
}

/** 浏览器能力检测（设计稿 §6.5：不支持时隐藏「通话」按钮，只留文字求助） */
export function hasWebRTCSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.RTCPeerConnection !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

export interface MediaRequestResult {
  stream: MediaStream;
}

export type MediaRequestError =
  | 'insecure_context' // 非 HTTPS/localhost，getUserMedia 不可用
  | 'permission_denied' // 用户拒绝授权
  | 'no_device' // 没有麦克风
  | 'not_readable' // 设备被占用/系统级故障
  | 'unknown';

export async function requestLocalAudioStream(): Promise<MediaRequestResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('insecure_context');
  }
  if (!window.isSecureContext) {
    throw new Error('insecure_context');
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    return { stream };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('permission_denied');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new Error('no_device');
    if (name === 'NotReadableError' || name === 'AbortError') throw new Error('not_readable');
    throw new Error('unknown');
  }
}

/**
 * 创建 Peer。initiator=true（主叫）先建本地媒体再加 track；
 * 被叫在 accept 后同样先取本地媒体再建 Peer。
 */
export function createPeer(params: {
  initiator: boolean;
  stream: MediaStream;
  iceServers: IceServerConfig[];
  handlers: PeerHandlers;
}): CreatedPeer {
  const { initiator, stream, iceServers, handlers } = params;

  const peer = new Peer({
    initiator,
    stream,
    trickle: true,
    config: {
      iceServers: iceServers.length
        ? iceServers
        : [{ urls: 'stun:stun.l.google.com:19302' }],
    },
  });

  peer.on('signal', (data) => handlers.onSignal?.(data));
  peer.on('connect', () => handlers.onConnect?.());
  peer.on('close', () => handlers.onClose?.());
  peer.on('error', (err) => handlers.onError?.(err));
  peer.on('iceStateChange', (state) => handlers.onIceStateChange?.(state));
  peer.on('track', (track, remote) => {
    // 对端音频到达：组装成可播放的 MediaStream
    handlers.onRemoteStream?.(new MediaStream([track]));
    void remote;
  });

  return {
    peer,
    localStream: stream,
    destroy: () => {
      stream.getTracks().forEach((track) => track.stop());
      try {
        peer.destroy();
      } catch {
        /* ignore */
      }
    },
    hold: () => {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });
    },
    resume: () => {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });
    },
    isHeld: () => stream.getAudioTracks().every((track) => !track.enabled),
    restartIce: () => {
      const pc = peer._pc as RTCPeerConnection | undefined;
      if (!pc || peer.destroyed) return;
      // simple-peer 未监听 onnegotiationneeded（lite.js 明确标注 unused），
      // 所以 restartIce 后需手动触发内部重协商
      pc.restartIce?.();
      (peer as unknown as { _needsNegotiation?: () => void })._needsNegotiation?.();
    },
  };
}
