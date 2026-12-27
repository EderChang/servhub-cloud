/**
 * 通话状态机 store（设计稿 §4.2）
 *
 * idle ──invite──▶ calling ──accept──▶ negotiating ──connect──▶ in-call
 * idle ──incoming──▶ ringing ──accept──▶ negotiating ──▶ in-call
 * in-call ──hold──▶ holding ──resume──▶ in-call
 * in-call ──ICE 抖动──▶ reconnecting(≤15s) ──▶ in-call / idle
 *
 * 所有终态都会向对端发送一次终结指令；重复 hangup 幂等忽略。
 */
import { create } from 'zustand';
import { createUuid } from '../utils';
import { callSignaling, type IceServerConfig, type SignalFrame } from '../services/call/callSignaling';
import {
  playHoldTone,
  prefetchCallSounds,
  startRingtone,
  stopRingtone,
} from '../services/call/callSounds';
import {
  createPeer,
  requestLocalAudioStream,
  type CreatedPeer,
  type MediaRequestError,
} from '../services/call/webrtcClient';
import type { PeerSignalData } from '@thaunknown/simple-peer';

export type CallPhase =
  | 'idle'
  | 'calling' // 呼出等待
  | 'ringing' // 呼入响铃
  | 'negotiating' // WebRTC 协商
  | 'in-call'
  | 'holding'
  | 'reconnecting';

export interface RemotePeerInfo {
  userId: string;
  name: string;
  avatar: string | null;
}

export interface MediaFailure {
  reason: MediaRequestError;
  message: string;
}

const NEGOTIATION_TIMEOUT_MS = 15_000;
const RECONNECT_WINDOW_MS = 15_000;
// 本地兜底：服务器 45s 计时（CALL_RING_TIMEOUT_MS 可调）之外再加 2s 余量
const RING_FALLBACK_MS = 47_000;

interface CallState {
  phase: CallPhase;
  callId: string | null;
  /** 我方角色：caller（呼出方）/ callee（接听方） */
  role: 'caller' | 'callee' | null;
  remote: RemotePeerInfo | null;
  startedAt: number | null; // in-call 开始时间
  muted: boolean;
  /** 对端是否已保持（仅 UI 提示） */
  remoteHolding: boolean;
  connected: boolean; // 信令 WS 连接状态
  iceServers: IceServerConfig[];
  mediaError: MediaFailure | null;
  remoteStream: MediaStream | null;
  /** 结束提示（idle 短暂显示后清除） */
  endedHint: string | null;

  connectSignaling: (token: string) => void;
  disconnectSignaling: () => void;
  startCall: (target: RemotePeerInfo) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  cancelCall: () => void;
  hangup: () => void;
  toggleMute: () => void;
  hold: () => void;
  resume: () => void;
  clearEndedHint: () => void;
  clearMediaError: () => void;
}

let activePeer: CreatedPeer | null = null;
let negotiationTimer: number | null = null;
let reconnectTimer: number | null = null;
let ringFallbackTimer: number | null = null;
let localStream: MediaStream | null = null;
let unsubscribeFrame: (() => void) | null = null;
let unsubscribeStatus: (() => void) | null = null;

function destroyPeerSafe(local: boolean): void {
  if (negotiationTimer != null) {
    window.clearTimeout(negotiationTimer);
    negotiationTimer = null;
  }
  if (reconnectTimer != null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ringFallbackTimer != null) {
    window.clearTimeout(ringFallbackTimer);
    ringFallbackTimer = null;
  }
  if (activePeer) {
    activePeer.destroy();
    activePeer = null;
  }
  if (local && localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }
}

export const useCallStore = create<CallState>((set, get) => {
  /** 统一清理：释放媒体 + 复位状态 */
  const finishCall = (hint: string | null, keepLocalMedia = false): void => {
    destroyPeerSafe(!keepLocalMedia);
    // 通话结束统一停铃（覆盖 accept/reject/noanswer/cancel/hangup 等所有离开路径）
    stopRingtone('finishCall');
    set({
      phase: 'idle',
      callId: null,
      role: null,
      remote: null,
      startedAt: null,
      muted: false,
      remoteHolding: false,
      remoteStream: null,
      endedHint: hint,
    });
  };

  /** 保证向对端发送一次终结指令（幂等，服务器会忽略已作废 callId） */
  const sendFinal = (type: SignalFrame['type'], callId: string | null): void => {
    if (callId) callSignaling.send({ type, callId });
  };

  const clearNegotiationTimer = () => {
    if (negotiationTimer != null) {
      window.clearTimeout(negotiationTimer);
      negotiationTimer = null;
    }
  };

  const scheduleReconnectDeadline = () => {
    if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      const { callId, phase } = get();
      if (phase === 'reconnecting') {
        sendFinal('call:hangup', callId);
        finishCall('网络不稳定，通话已结束');
      }
    }, RECONNECT_WINDOW_MS);
  };

  /** 双方取到本地媒体后建立 Peer */
  const buildPeer = async (initiator: boolean, iceServers: IceServerConfig[]): Promise<void> => {
    const { callId, role, remote } = get();
    if (!callId || !remote) return;
    let result;
    try {
      result = await requestLocalAudioStream();
    } catch (err) {
      const reason = (err instanceof Error ? err.message : 'unknown') as MediaRequestError;
      sendFinal('call:hangup', callId);
      destroyPeerSafe(false);
      set({ phase: 'idle', callId: null, role: null, remote: null, remoteStream: null, mediaError: { reason, message: mediaErrorMessage(reason) } });
      return;
    }
    localStream = result.stream;
    // 建立期间用户可能已挂断
    if (get().phase !== 'negotiating') {
      localStream.getTracks().forEach((track) => track.stop());
      localStream = null;
      return;
    }

    activePeer = createPeer({
      initiator,
      stream: localStream,
      iceServers,
      handlers: {
        onSignal: (data: PeerSignalData) => {
          callSignaling.send({ type: 'call:ice', callId: get().callId ?? callId, payload: data as unknown as Record<string, unknown> });
        },
        onConnect: () => {
          clearNegotiationTimer();
          set((state) => ({
            phase: 'in-call',
            startedAt: state.startedAt ?? Date.now(),
          }));
        },
        onClose: () => {
          const { phase, callId: currentCallId } = get();
          if (phase !== 'idle') {
            sendFinal('call:hangup', currentCallId);
            finishCall('通话已结束');
          }
        },
        onError: () => {
          // failed ICE 会让内核 destroy → onClose 兜底；这里只清理协商超时
          clearNegotiationTimer();
        },
        onIceStateChange: (state) => {
          const currentPhase = get().phase;
          if (state === 'disconnected' && (currentPhase === 'in-call' || currentPhase === 'holding')) {
            set({ phase: 'reconnecting' });
            activePeer?.restartIce();
            scheduleReconnectDeadline();
          } else if ((state === 'connected' || state === 'completed') && get().phase === 'reconnecting') {
            if (reconnectTimer != null) {
              window.clearTimeout(reconnectTimer);
              reconnectTimer = null;
            }
            set({ phase: 'in-call' });
          }
        },
        onRemoteStream: (stream) => set({ remoteStream: stream }),
      },
    });
    void role;
  };

  const handleFrame = (frame: SignalFrame): void => {
    const state = get();
    switch (frame.type) {
      case 'call:incoming': {
        if (state.phase !== 'idle') return; // 正在通话中，服务器也会仲裁 busy
        const payload = (frame.payload ?? {}) as {
          callerName?: string;
          callerAvatar?: string | null;
          iceServers?: IceServerConfig[];
        };
        set({
          phase: 'ringing',
          callId: frame.callId ?? null,
          role: 'callee',
          remote: {
            userId: frame.from ?? '',
            name: payload.callerName ?? '未知同事',
            avatar: payload.callerAvatar ?? null,
          },
          iceServers: payload.iceServers ?? [],
          endedHint: null,
        });
        // 呼入振铃：进入 ringing 后开始循环播放铃声
        startRingtone('incoming');
        // 本地兜底：服务器 45s 未回 noanswer 时自动拒绝
        if (ringFallbackTimer != null) window.clearTimeout(ringFallbackTimer);
        ringFallbackTimer = window.setTimeout(() => {
          if (get().phase === 'ringing') {
            get().rejectCall();
          }
        }, RING_FALLBACK_MS);
        return;
      }
      case 'call:accept': {
        // 主叫：对方接听 → 双方进入协商
        if (state.phase === 'calling' && frame.callId === state.callId) {
          set({ phase: 'negotiating' });
          stopRingtone('accepted'); // 离开 calling：停回铃音
          negotiationTimer = window.setTimeout(() => {
            if (get().phase === 'negotiating') {
              sendFinal('call:hangup', state.callId);
              finishCall('连接超时，请稍后再试');
            }
          }, NEGOTIATION_TIMEOUT_MS);
          void buildPeer(true, state.iceServers);
        }
        return;
      }
      case 'call:reject': {
        if (frame.callId === state.callId && (state.phase === 'calling' || state.phase === 'negotiating')) {
          finishCall('对方已拒绝');
        }
        return;
      }
      case 'call:busy': {
        if (frame.callId === state.callId && state.phase === 'calling') {
          finishCall('对方正在通话中');
        }
        return;
      }
      case 'call:noanswer': {
        if (frame.callId === state.callId && (state.phase === 'calling' || state.phase === 'negotiating')) {
          finishCall('对方未接听，已发送未接来电通知');
        }
        return;
      }
      case 'call:cancel': {
        if (frame.callId === state.callId && (state.phase === 'ringing' || state.phase === 'negotiating')) {
          finishCall('对方已取消');
        }
        return;
      }
      case 'call:hangup': {
        if (frame.callId === state.callId && state.phase !== 'idle') {
          finishCall('通话已结束');
        }
        return;
      }
      case 'call:ice': {
        if (frame.callId === state.callId && (state.phase === 'negotiating' || state.phase === 'in-call' || state.phase === 'holding' || state.phase === 'reconnecting')) {
          try {
            activePeer?.peer.signal((frame.payload ?? {}) as PeerSignalData);
          } catch {
            /* 非法 signal 忽略 */
          }
        }
        return;
      }
      case 'call:hold': {
        if (frame.callId === state.callId && (state.phase === 'in-call' || state.phase === 'holding')) {
          set({ remoteHolding: true });
          playHoldTone(); // 对端按下保持：播放一次保持提示音
        }
        return;
      }
      case 'call:resume': {
        if (frame.callId === state.callId) {
          set({ remoteHolding: false });
        }
        return;
      }
      case 'call:state': {
        const reason = (frame.payload as { reason?: string } | undefined)?.reason;
        if (reason === 'accepted_elsewhere' && frame.callId === state.callId && state.phase === 'ringing') {
          finishCall('已在其他窗口接听');
        } else if (reason === 'invalid_target' && state.phase === 'calling' && frame.callId === state.callId) {
          finishCall('对方不存在或已停用');
        } else if (reason === 'offline' && state.phase === 'calling' && frame.callId === state.callId) {
          finishCall('对方不在线');
        } else if (reason === 'caller_busy' && state.phase === 'calling' && frame.callId === state.callId) {
          finishCall('你已在通话中');
        }
        return;
      }
      default:
        return;
    }
  };

  return {
    phase: 'idle',
    callId: null,
    role: null,
    remote: null,
    startedAt: null,
    muted: false,
    remoteHolding: false,
    connected: false,
    iceServers: [],
    mediaError: null,
    remoteStream: null,
    endedHint: null,

    connectSignaling: (token) => {
      if (!token) return;
      void prefetchCallSounds(); // 登录后惰性拉取通话铃声配置并预下载
      if (!unsubscribeFrame) {
        unsubscribeFrame = callSignaling.onFrame(handleFrame);
      }
      if (!unsubscribeStatus) {
        unsubscribeStatus = callSignaling.onStatus((connected) => set({ connected }));
      }
      callSignaling.connect(token);
    },

    disconnectSignaling: () => {
      if (get().phase !== 'idle') {
        sendFinal('call:hangup', get().callId);
      }
      destroyPeerSafe(true);
      stopRingtone('disconnect');
      callSignaling.close();
      unsubscribeFrame?.();
      unsubscribeFrame = null;
      unsubscribeStatus?.();
      unsubscribeStatus = null;
      set({ phase: 'idle', callId: null, role: null, remote: null, connected: false, remoteStream: null });
    },

    startCall: async (target) => {
      const state = get();
      if (state.phase !== 'idle' || !state.connected) return;
      if (target.userId === useAuthUserId()) return; // 不能打给自己
      const callId = createUuid();
      set({
        phase: 'calling',
        callId,
        role: 'caller',
        remote: target,
        iceServers: state.iceServers.length ? state.iceServers : defaultStunServers(),
        endedHint: null,
        mediaError: null,
      });
      // 呼出等待：进入 calling 后循环播放铃声（作为回铃音）
      startRingtone('calling');
      callSignaling.send({
        type: 'call:invite',
        callId,
        to: target.userId,
        payload: {
          mediaType: 'audio',
          callerName: useAuthDisplayName(),
          callerAvatar: useAuthAvatar(),
        },
      });
      // 本地兜底：服务器 noanswer 之外再多等 2s
      if (ringFallbackTimer != null) window.clearTimeout(ringFallbackTimer);
      ringFallbackTimer = window.setTimeout(() => {
        if (get().phase === 'calling') {
          sendFinal('call:cancel', callId);
          finishCall('对方未接听');
        }
      }, RING_FALLBACK_MS);
    },

    acceptCall: async () => {
      const state = get();
      if (state.phase !== 'ringing' || !state.callId) return;
      if (ringFallbackTimer != null) {
        window.clearTimeout(ringFallbackTimer);
        ringFallbackTimer = null;
      }
      set({ phase: 'negotiating' });
      stopRingtone('accepting'); // 接听方离开 ringing：停振铃
      callSignaling.send({ type: 'call:accept', callId: state.callId });
      negotiationTimer = window.setTimeout(() => {
        if (get().phase === 'negotiating') {
          sendFinal('call:hangup', state.callId);
          finishCall('连接超时，请稍后再试');
        }
      }, NEGOTIATION_TIMEOUT_MS);
      await buildPeer(false, state.iceServers);
    },

    rejectCall: () => {
      const state = get();
      if (state.phase !== 'ringing') return;
      if (ringFallbackTimer != null) {
        window.clearTimeout(ringFallbackTimer);
        ringFallbackTimer = null;
      }
      callSignaling.send({ type: 'call:reject', callId: state.callId ?? '' });
      finishCall(null);
    },

    cancelCall: () => {
      const state = get();
      if (state.phase !== 'calling' && state.phase !== 'negotiating') return;
      sendFinal('call:cancel', state.callId);
      finishCall(null);
    },

    hangup: () => {
      const state = get();
      if (state.phase === 'idle') return;
      if (state.phase === 'ringing') {
        get().rejectCall();
        return;
      }
      sendFinal('call:hangup', state.callId);
      finishCall(null);
    },

    toggleMute: () => {
      const state = get();
      if (!activePeer || (state.phase !== 'in-call' && state.phase !== 'holding')) return;
      const nextMuted = !state.muted;
      activePeer.localStream?.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
      set({ muted: nextMuted });
    },

    hold: () => {
      const state = get();
      if (!activePeer || state.phase !== 'in-call') return;
      activePeer.hold();
      callSignaling.send({ type: 'call:hold', callId: state.callId ?? '' });
      set({ phase: 'holding' });
      playHoldTone(); // 本端按下保持：播放一次保持提示音
    },

    resume: () => {
      const state = get();
      if (!activePeer || state.phase !== 'holding') return;
      if (state.muted) {
        // 保持恢复后如之前处于静音，保持静音语义
        activePeer.localStream?.getAudioTracks().forEach((track) => {
          track.enabled = false;
        });
      } else {
        activePeer.resume();
      }
      callSignaling.send({ type: 'call:resume', callId: state.callId ?? '' });
      set({ phase: 'in-call' });
    },

    clearEndedHint: () => set({ endedHint: null }),
    clearMediaError: () => set({ mediaError: null }),
  };
});

// ────────────────────── 辅助 ──────────────────────

function defaultStunServers(): IceServerConfig[] {
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
}

/** 从会话缓存读取当前用户（避免依赖 auth store 造成循环引用） */
function readSessionUser(): { id: string; username: string; firstName: string; lastName: string; avatar: string | null } | null {
  try {
    const raw = sessionStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function useAuthUserId(): string | null {
  return readSessionUser()?.id ?? null;
}

function useAuthDisplayName(): string {
  const user = readSessionUser();
  if (!user) return '未知用户';
  return `${user.firstName ?? ''}${user.lastName ?? ''}`.trim() || user.username;
}

function useAuthAvatar(): string | null {
  return readSessionUser()?.avatar ?? null;
}

function mediaErrorMessage(reason: MediaRequestError): string {
  switch (reason) {
    case 'insecure_context':
      return '当前环境不支持语音通话（需要 HTTPS 或 localhost），可改用文字求助';
    case 'permission_denied':
      return '麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试';
    case 'no_device':
      return '未检测到可用麦克风设备';
    case 'not_readable':
      return '麦克风被其他应用占用，请关闭后重试';
    default:
      return '麦克风启动失败，请重试或改用文字求助';
  }
}
