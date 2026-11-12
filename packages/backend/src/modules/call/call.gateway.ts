import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { attachCallWebSocketServer, type CallWebSocket } from './call.ws-server';
import { parseSignalFrame } from './call.dto';
import { CallService, type CallConnection } from './call.service';

/**
 * 通话信令网关（设计稿 §3.2）
 *
 * NestJS 依赖里没有 @nestjs/websockets / ws，且本期禁止改动 package.json，
 * 因此不复用 @nestjs/websockets 装饰器，而是把自实现的极简 WS 服务端
 * （call.ws-server.ts）挂到 Nest 底层 HTTP server 的 upgrade 事件上，
 * 路径 /ws/call。信令协议、仲裁与设计稿 §4 完全一致。
 *
 * 握手鉴权：?token=<accessToken>（浏览器 WebSocket 无法自定义请求头），
 * 校验逻辑与 JwtAuthGuard.authenticateJwt 同口径：验签 + 会话有效 + 用户 active。
 */

const WS_PATH = '/ws/call';

interface WsUser {
  id: string;
  username: string;
  displayName: string;
  tenantId: string;
}

@Injectable()
export class CallGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CallGateway.name);
  private readonly connections = new WeakMap<CallWebSocket, CallConnection>();

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly callService: CallService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    const httpAdapter = this.httpAdapterHost.httpAdapter;
    if (!httpAdapter) {
      this.logger.error('HttpAdapterHost 不可用，通话信令网关未启动');
      return;
    }
    const server = httpAdapter.getHttpServer();
    attachCallWebSocketServer({
      server,
      path: WS_PATH,
      onConnection: (ws, req) => {
        void this.handleConnection(ws, req);
      },
    });
    this.logger.log(`通话信令网关已启动 ws(s)://<host>${WS_PATH}`);
  }

  onModuleDestroy(): void {
    // 进程退出由 PrismaService / HTTP server 统一收口，这里无需额外清理
  }

  private async handleConnection(ws: CallWebSocket, req: import('http').IncomingMessage): Promise<void> {
    // 鉴权（含数据库查询）完成前先缓冲客户端帧，避免 onMessage 挂载前的竞态丢帧：
    // 浏览器 WebSocket onopen 即发首帧时，服务端可能尚未完成 authenticate。
    const pendingFrames: string[] = [];
    let ready = false;
    ws.onMessage((text) => {
      if (!ready) pendingFrames.push(text);
    });

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const token = url.searchParams.get('token') ?? '';
    const user = await this.authenticate(token);
    if (!user) {
      try {
        ws.send(JSON.stringify({ type: 'call:state', payload: { reason: 'unauthorized' } }));
      } catch {
        /* ignore */
      }
      ws.close(1008);
      return;
    }

    const conn = this.callService.registerConnection({
      socket: ws,
      userId: user.id,
      tenantId: user.tenantId,
      username: user.username,
      displayName: user.displayName,
    });
    this.connections.set(ws, conn);
    ready = true;

    const processFrame = (text: string) => {
      const frame = parseSignalFrame(text);
      if (!frame) {
        this.logger.warn(`收到非法信令帧 conn=${conn.connId} len=${text.length}`);
        return;
      }
      void this.callService.handleFrame(conn, frame).catch((err) => {
        this.logger.error(`处理信令帧失败: ${err instanceof Error ? err.message : String(err)}`);
      });
    };
    ws.onMessage(processFrame);
    // 重放鉴权期间缓冲的帧（保持到达顺序）
    for (const text of pendingFrames.splice(0)) {
      processFrame(text);
    }
    ws.onPong(() => {
      conn.lastSeenAt = Date.now();
    });
    ws.onClose(() => {
      this.callService.unregisterConnection(conn);
    });
  }

  /**
   * 与 JwtAuthGuard.authenticateJwt 同口径的握手鉴权：
   * 验签 → 会话（refreshToken 记录）有效 → 用户 active 未删除。
   * 不做会话闲置检查（WS 长连接语义，避免通话中被闲置策略误杀）。
   */
  private async authenticate(token: string): Promise<WsUser | null> {
    if (!token) return null;
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        username: string;
        firstName?: string;
        lastName?: string;
        type?: string;
        sid?: string;
      }>(token);
      if (payload.type && payload.type !== 'user') return null;
      if (!payload.sid) return null;

      const session = await this.prisma.refreshToken.findUnique({
        where: { id: payload.sid },
      });
      if (!session || session.userId !== payload.sub) return null;
      if (session.revokedAt) return null;
      if (session.expiresAt <= new Date()) return null;

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          username: true,
          firstName: true,
          lastName: true,
          tenantId: true,
          status: true,
          deletedAt: true,
        },
      });
      if (!user || user.status !== 'active' || user.deletedAt) return null;

      return {
        id: user.id,
        username: user.username,
        displayName:
          `${user.firstName ?? ''}${user.lastName ?? ''}`.trim() || user.username,
        tenantId: user.tenantId ?? '_default',
      };
    } catch {
      return null;
    }
  }
}
