import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CallWebSocket } from './call.ws-server';
import {
  isValidIcePayload,
  parseInvitePayload,
  type SignalFrame,
} from './call.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * 通话信令仲裁服务（设计稿 §4.1 / §4.2）
 *
 * 职责：连接表（tenantId → userId → 连接集合）、busy 仲裁、45s 响铃计时、
 * 指令路由转发、iceServers 配置下发、未接来电通知。
 * 不碰媒体、不解析 SDP；通话本身不落库（第一期）。
 */

export interface CallConnection {
  socket: CallWebSocket;
  userId: string;
  tenantId: string;
  username: string;
  displayName: string;
  /** 服务端生成，便于清理 */
  connId: string;
  lastSeenAt: number;
}

export type CallState = 'ringing' | 'negotiating' | 'active';

export interface ActiveCall {
  callId: string;
  tenantId: string;
  callerId: string;
  calleeId: string;
  callerName: string;
  calleeName: string;
  state: CallState;
  ringTimer: NodeJS.Timeout | null;
  createdAt: number;
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const DEFAULT_STUN_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

@Injectable()
export class CallService {
  private readonly logger = new Logger(CallService.name);
  /** tenantId → userId → connections（同用户多标签页多连接） */
  private readonly connections = new Map<string, Map<string, Set<CallConnection>>>();
  private readonly activeCalls = new Map<string, ActiveCall>();
  /** userId → 正在参与的 callId（一用户同时仅 1 路通话） */
  private readonly userToCall = new Map<string, string>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private connSeq = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  /** 响铃超时：默认 45s，可用 CALL_RING_TIMEOUT_MS 缩短（联调/测试用） */
  get ringTimeoutMs(): number {
    const raw = Number(this.config.get<string>('CALL_RING_TIMEOUT_MS'));
    return Number.isFinite(raw) && raw >= 1000 ? raw : 45_000;
  }

  // ────────────────────── 连接表 ──────────────────────

  registerConnection(params: {
    socket: CallWebSocket;
    userId: string;
    tenantId: string;
    username: string;
    displayName: string;
  }): CallConnection {
    const conn: CallConnection = {
      socket: params.socket,
      userId: params.userId,
      tenantId: params.tenantId,
      username: params.username,
      displayName: params.displayName,
      connId: `c${++this.connSeq}`,
      lastSeenAt: Date.now(),
    };
    let byUser = this.connections.get(conn.tenantId);
    if (!byUser) {
      byUser = new Map();
      this.connections.set(conn.tenantId, byUser);
    }
    let set = byUser.get(conn.userId);
    if (!set) {
      set = new Set();
      byUser.set(conn.userId, set);
    }
    set.add(conn);

    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => this.sweepConnections(), 30_000);
      // 不阻塞进程退出
      this.heartbeatTimer.unref?.();
    }
    this.logger.log(`WS 连接接入 user=${conn.username} tenant=${conn.tenantId} conn=${conn.connId}`);
    return conn;
  }

  unregisterConnection(conn: CallConnection): void {
    const byUser = this.connections.get(conn.tenantId);
    if (!byUser) return;
    const set = byUser.get(conn.userId);
    if (set) {
      set.delete(conn);
      if (set.size === 0) byUser.delete(conn.userId);
    }
    if (byUser.size === 0) this.connections.delete(conn.tenantId);
    this.handleConnectionDrop(conn);
    this.logger.log(`WS 连接断开 user=${conn.username} conn=${conn.connId}`);
  }

  /** 心跳：ping 全部连接，连续 2 轮（60s）无 pong 的直接断开 */
  private sweepConnections(): void {
    const now = Date.now();
    for (const byUser of this.connections.values()) {
      for (const set of byUser.values()) {
        for (const conn of set) {
          if (!conn.socket.isAlive() && now - conn.lastSeenAt > 60_000) {
            conn.socket.close(1001);
            continue;
          }
          conn.socket.markDead();
          conn.socket.ping();
        }
      }
    }
  }

  private connsOf(tenantId: string, userId: string): CallConnection[] {
    return Array.from(this.connections.get(tenantId)?.get(userId) ?? []);
  }

  private sendTo(conn: CallConnection, frame: SignalFrame): void {
    try {
      conn.socket.send(JSON.stringify(frame));
    } catch (err) {
      this.logger.warn(`发送信令帧失败 conn=${conn.connId}: ${err instanceof Error ? err.message : err}`);
    }
  }

  private broadcastToUser(tenantId: string, userId: string, frame: SignalFrame): void {
    for (const conn of this.connsOf(tenantId, userId)) {
      this.sendTo(conn, frame);
    }
  }

  // ────────────────────── iceServers 配置（设计稿 §6.1） ──────────────────────

  getIceServers(): IceServerConfig[] {
    const turnUrl = this.config.get<string>('CALL_TURN_URL');
    const turnUsername = this.config.get<string>('CALL_TURN_USERNAME');
    const turnCredential = this.config.get<string>('CALL_TURN_CREDENTIAL');
    if (turnUrl) {
      return [
        ...DEFAULT_STUN_SERVERS,
        {
          urls: turnUrl,
          ...(turnUsername ? { username: turnUsername } : {}),
          ...(turnCredential ? { credential: turnCredential } : {}),
        },
      ];
    }
    // 第一期只下发免费 STUN；TURN 由环境变量注入，便于以后加自建 coturn
    return DEFAULT_STUN_SERVERS;
  }

  // ────────────────────── 指令处理 ──────────────────────

  async handleFrame(conn: CallConnection, frame: SignalFrame): Promise<void> {
    conn.lastSeenAt = Date.now();
    switch (frame.type) {
      case 'call:ping':
        this.sendTo(conn, { type: 'call:pong' });
        return;
      case 'call:invite':
        await this.handleInvite(conn, frame);
        return;
      case 'call:accept':
        this.handleAccept(conn, frame);
        return;
      case 'call:reject':
        this.handleReject(conn, frame);
        return;
      case 'call:cancel':
        this.handleCancel(conn, frame);
        return;
      case 'call:hangup':
        this.handleHangup(conn, frame);
        return;
      case 'call:hold':
      case 'call:resume':
        this.forwardCallCommand(conn, frame);
        return;
      case 'call:ice':
        this.forwardIce(conn, frame);
        return;
      default:
        return;
    }
  }

  private async handleInvite(conn: CallConnection, frame: SignalFrame): Promise<void> {
    const { callId, to } = frame;
    if (!callId || !to) return;
    // 幂等：同一 callId 的重复 invite 直接忽略
    if (this.activeCalls.has(callId)) return;
    // 主叫忙：同一用户同时只允许 1 路通话（设计稿 §4.2）
    if (this.userToCall.has(conn.userId)) {
      this.sendTo(conn, { type: 'call:state', callId, payload: { reason: 'caller_busy' } });
      return;
    }
    if (to === conn.userId) {
      this.sendTo(conn, { type: 'call:state', callId, payload: { reason: 'invalid_target' } });
      return;
    }

    // 呼叫对象校验：active 且未删除（复用 sendHelpRequest 同样的口径），同租户强制
    const target = await this.prisma.user.findFirst({
      where: {
        id: to,
        status: 'active',
        deletedAt: null,
        OR: [
          { tenantId: conn.tenantId },
          ...(conn.tenantId === '_default' ? [{ tenantId: null }] : []),
        ],
      },
      select: { id: true, username: true, firstName: true, lastName: true },
    });
    const targetOnline = this.connsOf(conn.tenantId, to).length > 0;
    if (!target) {
      this.sendTo(conn, { type: 'call:state', callId, payload: { reason: 'invalid_target' } });
      return;
    }
    if (!targetOnline) {
      // 离线：直接判未接来电
      this.sendTo(conn, { type: 'call:state', callId, payload: { reason: 'offline' } });
      await this.writeMissedCallNotification(conn, callId, target.id);
      return;
    }
    // 被叫忙：服务器仲裁，直接回 busy，不转发给被叫（设计稿 §4.1）
    if (this.userToCall.has(to)) {
      this.sendTo(conn, { type: 'call:busy', callId });
      return;
    }

    const invite = parseInvitePayload(frame.payload);
    const call: ActiveCall = {
      callId,
      tenantId: conn.tenantId,
      callerId: conn.userId,
      calleeId: to,
      callerName: conn.displayName,
      calleeName: target.username,
      state: 'ringing',
      ringTimer: setTimeout(() => {
        call.ringTimer = null;
        this.handleRingTimeout(call);
      }, this.ringTimeoutMs),
      createdAt: Date.now(),
    };
    this.activeCalls.set(callId, call);
    this.userToCall.set(conn.userId, callId);
    this.userToCall.set(to, callId);

    this.broadcastToUser(conn.tenantId, to, {
      type: 'call:incoming',
      callId,
      from: conn.userId,
      payload: {
        mediaType: invite.mediaType ?? 'audio',
        callerName: invite.callerName || conn.displayName,
        callerAvatar: invite.callerAvatar ?? null,
        iceServers: this.getIceServers(),
      },
    });
    this.logger.log(`call invite callId=${callId} from=${conn.username} to=${target.username}`);
  }

  private handleAccept(conn: CallConnection, frame: SignalFrame): void {
    const { callId } = frame;
    if (!callId) return;
    const call = this.activeCalls.get(callId);
    if (!call) return; // 重复/过期的 accept：幂等忽略
    if (conn.userId !== call.calleeId) return;
    if (call.state !== 'ringing') {
      // 第一个 accept 生效，其余连接（其他标签页）收到提示后话条消失（设计稿 §6.4）
      this.sendTo(conn, { type: 'call:state', callId, payload: { reason: 'accepted_elsewhere' } });
      return;
    }
    if (call.ringTimer) {
      clearTimeout(call.ringTimer);
      call.ringTimer = null;
    }
    call.state = 'negotiating';
    this.broadcastToUser(call.tenantId, call.callerId, { type: 'call:accept', callId, from: conn.userId });
    this.logger.log(`call accept callId=${callId}`);
  }

  private handleReject(conn: CallConnection, frame: SignalFrame): void {
    const { callId } = frame;
    if (!callId) return;
    const call = this.activeCalls.get(callId);
    if (!call || conn.userId !== call.calleeId) return;
    this.broadcastToUser(call.tenantId, call.callerId, { type: 'call:reject', callId, from: conn.userId });
    this.cleanupCall(call, 'rejected');
  }

  private handleCancel(conn: CallConnection, frame: SignalFrame): void {
    const { callId } = frame;
    if (!callId) return;
    const call = this.activeCalls.get(callId);
    if (!call || conn.userId !== call.callerId) return;
    this.broadcastToUser(call.tenantId, call.calleeId, { type: 'call:cancel', callId, from: conn.userId });
    this.cleanupCall(call, 'cancelled');
  }

  private handleHangup(conn: CallConnection, frame: SignalFrame): void {
    const { callId } = frame;
    if (!callId) return;
    const call = this.activeCalls.get(callId);
    if (!call) return; // hangup 幂等：callId 已作废则忽略
    if (conn.userId !== call.callerId && conn.userId !== call.calleeId) return;
    const peerId = conn.userId === call.callerId ? call.calleeId : call.callerId;
    this.broadcastToUser(call.tenantId, peerId, { type: 'call:hangup', callId, from: conn.userId });
    this.cleanupCall(call, 'hungup');
  }

  /** hold / resume：仅转发给对端，用于对端 UI 提示 */
  private forwardCallCommand(conn: CallConnection, frame: SignalFrame): void {
    const { callId } = frame;
    if (!callId) return;
    const call = this.activeCalls.get(callId);
    if (!call || (conn.userId !== call.callerId && conn.userId !== call.calleeId)) return;
    if (call.state !== 'active' && call.state !== 'negotiating') return;
    const peerId = conn.userId === call.callerId ? call.calleeId : call.callerId;
    this.broadcastToUser(call.tenantId, peerId, {
      type: frame.type,
      callId,
      from: conn.userId,
    });
  }

  /** call:ice：转发 simple-peer 的 signal 数据（offer/answer/candidate），不解析内容 */
  private forwardIce(conn: CallConnection, frame: SignalFrame): void {
    const { callId } = frame;
    if (!callId || !isValidIcePayload(frame.payload)) return;
    const call = this.activeCalls.get(callId);
    if (!call || (conn.userId !== call.callerId && conn.userId !== call.calleeId)) return;
    const peerId = conn.userId === call.callerId ? call.calleeId : call.callerId;
    this.broadcastToUser(call.tenantId, peerId, {
      type: 'call:ice',
      callId,
      from: conn.userId,
      payload: frame.payload,
    });
  }

  /** 响铃 45s 超时：向主叫回 noanswer（服务器计时），并写未接来电通知 */
  private handleRingTimeout(call: ActiveCall): void {
    if (this.activeCalls.get(call.callId) !== call) return;
    this.broadcastToUser(call.tenantId, call.callerId, {
      type: 'call:noanswer',
      callId: call.callId,
    });
    void this.writeMissedCallNotificationByIds(call);
    this.cleanupCall(call, 'noanswer');
    this.logger.log(`call noanswer callId=${call.callId}`);
  }

  /**
   * 被叫断线时的兜底：响铃中被叫全部连接掉线 → 视为未接。
   * negotiating/active 阶段媒体独立于信令（设计稿 §6.4），由对端通话超时自行挂断。
   */
  private handleConnectionDrop(conn: CallConnection): void {
    const callId = this.userToCall.get(conn.userId);
    if (!callId) return;
    const call = this.activeCalls.get(callId);
    if (!call) return;
    if (call.state === 'ringing' && conn.userId === call.calleeId) {
      if (this.connsOf(call.tenantId, call.calleeId).length === 0) {
        this.broadcastToUser(call.tenantId, call.callerId, {
          type: 'call:noanswer',
          callId,
        });
        void this.writeMissedCallNotificationByIds(call);
        this.cleanupCall(call, 'noanswer');
      }
      return;
    }
    if (call.state === 'ringing' && conn.userId === call.callerId) {
      if (this.connsOf(call.tenantId, call.callerId).length === 0) {
        this.broadcastToUser(call.tenantId, call.calleeId, { type: 'call:cancel', callId });
        this.cleanupCall(call, 'cancelled');
      }
    }
  }

  private cleanupCall(call: ActiveCall, _reason: string): void {
    if (call.ringTimer) {
      clearTimeout(call.ringTimer);
      call.ringTimer = null;
    }
    this.activeCalls.delete(call.callId);
    if (this.userToCall.get(call.callerId) === call.callId) this.userToCall.delete(call.callerId);
    if (this.userToCall.get(call.calleeId) === call.callId) this.userToCall.delete(call.calleeId);
  }

  // ────────────────────── 未接来电通知（通知中心） ──────────────────────

  private async writeMissedCallNotificationByIds(call: ActiveCall): Promise<void> {
    await this.writeMissedCallNotification(
      { userId: call.callerId, displayName: call.callerName },
      call.callId,
      call.calleeId,
    );
  }

  private async writeMissedCallNotification(
    caller: { userId: string; displayName: string },
    callId: string,
    calleeId: string,
  ): Promise<void> {
    try {
      await this.notifications.create({
        userId: calleeId,
        type: 'call_missed',
        title: `${caller.displayName} 的未接来电`,
        message: '对方呼叫过你，可回拨或发送在线求助。',
        data: {
          callId,
          callerId: caller.userId,
          callerName: caller.displayName,
          event: 'call_missed',
        },
      });
    } catch (err) {
      this.logger.warn(`未接来电通知写入失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
