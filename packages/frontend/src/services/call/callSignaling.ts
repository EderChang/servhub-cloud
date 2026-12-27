/**
 * 通话信令 WS 客户端（设计稿 §3.2 / §6.4）
 *
 * 职责：连接管理、JWT 鉴权（?token=）、25s 心跳、指数退避重连、帧编解码。
 * 与后端 /ws/call 网关的帧格式一一对应，见 call.dto.ts。
 */

import { withBase } from '../../utils/basePath';

export type CallSignalType =
  | 'call:invite'
  | 'call:accept'
  | 'call:reject'
  | 'call:busy'
  | 'call:cancel'
  | 'call:noanswer'
  | 'call:hangup'
  | 'call:hold'
  | 'call:resume'
  | 'call:ice'
  | 'call:state'
  | 'call:incoming'
  | 'call:ping'
  | 'call:pong';

export interface SignalFrame {
  type: CallSignalType;
  callId?: string;
  from?: string;
  to?: string;
  payload?: unknown;
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const HEARTBEAT_INTERVAL_MS = 25_000;
const RECONNECT_STEPS_MS = [1_000, 2_000, 5_000, 10_000];
const RECONNECT_MAX_MS = 30_000;
/** 连接稳定存活超过该时长，才把重连退避归零（防止快速开关循环 1Hz 重连风暴） */
const STABLE_OPEN_MS = 10_000;

type FrameListener = (frame: SignalFrame) => void;
type StatusListener = (connected: boolean) => void;

export class CallSignaling {
  private ws: WebSocket | null = null;
  private token = '';
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private manuallyClosed = false;
  private openedAt = 0;
  /** 被 openSocket 替换/主动关闭的旧 socket：其迟到 onclose 不参与重连判定 */
  private staleSockets = new WeakSet<WebSocket>();
  private frameListeners = new Set<FrameListener>();
  private statusListeners = new Set<StatusListener>();

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  onFrame(listener: FrameListener): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** 建立连接（已连接则复用）；token 变化时重建 */
  connect(token: string): void {
    if (!token) return;
    if (this.ws && this.token === token) {
      if (this.connected || this.ws.readyState === WebSocket.CONNECTING) return;
    }
    this.token = token;
    this.manuallyClosed = false;
    this.openSocket();
  }

  /** 主动断开（登出等场景），不再自动重连 */
  close(): void {
    this.manuallyClosed = true;
    this.stopTimers();
    this.reconnectAttempt = 0;
    try {
      this.ws?.close(1000);
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  send(frame: SignalFrame): boolean {
    if (!this.connected) return false;
    try {
      this.ws!.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  private openSocket(): void {
    this.stopTimers();
    // 被替换的旧 socket 打上陈旧标记：它的迟到 onclose 不参与重连判定。
    // 否则「StrictMode 双挂载 / 快速开关」场景下，旧 socket 的 close 事件会在
    // manuallyClosed 被新 connect 重置之后才到达，被误判为网络掉线并调度重连，
    // 而重连又会关掉当前健康的 socket —— 形成 1Hz 自我维持的断连循环。
    if (this.ws) this.staleSockets.add(this.ws);
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    // ws/wss 自适应页面协议（HTTP 部署下也能用 ws，HTTPS 下自动 wss）
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}${withBase('/ws/call')}?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.openedAt = Date.now();
      this.startHeartbeat();
      this.statusListeners.forEach((cb) => cb(true));
    };
    ws.onmessage = (event) => {
      let frame: SignalFrame | null = null;
      try {
        frame = JSON.parse(event.data as string) as SignalFrame;
      } catch {
        return;
      }
      if (!frame?.type) return;
      if (frame.type === 'call:pong') return; // 心跳回包不给业务层
      this.frameListeners.forEach((cb) => cb(frame!));
    };
    ws.onclose = () => {
      if (this.staleSockets.has(ws)) {
        // 被新连接替换的旧 socket：其 close 不代表网络掉线，忽略。
        this.staleSockets.delete(ws);
        return;
      }
      this.stopHeartbeat();
      this.statusListeners.forEach((cb) => cb(false));
      // 只有连接稳定存活过一段时间才清零退避；短命连接按指数退避拉长间隔
      if (this.openedAt && Date.now() - this.openedAt >= STABLE_OPEN_MS) {
        this.reconnectAttempt = 0;
      }
      if (!this.manuallyClosed) this.scheduleReconnect();
    };
    ws.onerror = () => {
      // 错误后浏览器会自行断开并触发 onclose；此处不要主动 close，
      // 否则与重连逻辑叠加会放大断连循环。
    };
  }

  /** 指数退避重连：1s/2s/5s/10s，封顶 30s（设计稿 §6.4） */
  private scheduleReconnect(): void {
    if (this.reconnectTimer != null) return;
    const delay =
      this.reconnectAttempt < RECONNECT_STEPS_MS.length
        ? RECONNECT_STEPS_MS[this.reconnectAttempt]
        : RECONNECT_MAX_MS;
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.send({ type: 'call:ping' });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer != null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private stopTimers(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer != null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

/** 页面级单例：CallService 全局共享一条信令连接 */
export const callSignaling = new CallSignaling();
