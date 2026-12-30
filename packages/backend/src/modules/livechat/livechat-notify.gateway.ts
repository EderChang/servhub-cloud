import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { registerWebSocketRoute, type CallWebSocket } from '../call/call.ws-server';

/**
 * 在线咨询实时提醒推送通道。
 *
 * 轮询在后台标签页会被浏览器节流到分钟级，无法保证秒级提醒，
 * 因此新咨询到达时由服务端主动通过 WebSocket 下发给所有有接待权限的坐席。
 * 路径 /ws/livechat，握手鉴权 ?token=<accessToken>，与 /ws/call 共用 upgrade 分发。
 */
const WS_PATH = '/ws/livechat';
const PING_INTERVAL_MS = 25_000;

export interface LivechatNotice {
  type: string;
  payload: Record<string, unknown>;
}

interface NotifyClient {
  userId: string;
  tenantId: string;
  socket: CallWebSocket;
}

@Injectable()
export class LivechatNotifyGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LivechatNotifyGateway.name);
  private readonly clients = new Map<string, Set<NotifyClient>>();
  private pingTimer?: NodeJS.Timeout;

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  onApplicationBootstrap(): void {
    const httpAdapter = this.httpAdapterHost.httpAdapter;
    if (!httpAdapter) {
      this.logger.error('HttpAdapterHost 不可用，在线咨询推送通道未启动');
      return;
    }
    const server = httpAdapter.getHttpServer();
    registerWebSocketRoute(server, WS_PATH, (ws, req) => {
      void this.handleConnection(ws, req);
    });
    this.pingTimer = setInterval(() => {
      for (const set of this.clients.values()) {
        for (const client of set) {
          try {
            client.socket.ping();
          } catch {
            this.remove(client);
          }
        }
      }
    }, PING_INTERVAL_MS);
    if (typeof this.pingTimer.unref === 'function') this.pingTimer.unref();
    this.logger.log(`在线咨询推送通道已启动 ws(s)://<host>${WS_PATH}`);
  }

  onModuleDestroy(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
  }

  /** 向租户内所有在线坐席推送一条通知 */
  notify(tenantId: string | null | undefined, notice: LivechatNotice): void {
    const key = tenantId || '_default';
    const set = this.clients.get(key);
    if (!set || set.size === 0) return;
    const text = JSON.stringify(notice);
    for (const client of [...set]) {
      try {
        client.socket.send(text);
      } catch {
        this.remove(client);
      }
    }
  }

  /** 在线坐席连接数（供健康检查/排障使用） */
  get connectionCount(): number {
    let total = 0;
    for (const set of this.clients.values()) total += set.size;
    return total;
  }

  private async handleConnection(ws: CallWebSocket, req: import('http').IncomingMessage): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const token = url.searchParams.get('token') ?? '';
    const user = await this.authenticate(token);
    if (!user) {
      try {
        ws.send(JSON.stringify({ type: 'livechat:unauthorized', payload: {} }));
      } catch {
        /* ignore */
      }
      ws.close(1008);
      return;
    }

    const client: NotifyClient = { userId: user.userId, tenantId: user.tenantId, socket: ws };
    let set = this.clients.get(user.tenantId);
    if (!set) {
      set = new Set<NotifyClient>();
      this.clients.set(user.tenantId, set);
    }
    set.add(client);
    try {
      ws.send(JSON.stringify({ type: 'livechat:ready', payload: { userId: user.userId } }));
    } catch {
      this.remove(client);
      return;
    }
    ws.onClose(() => this.remove(client));
    ws.onPong(() => undefined);
  }

  private remove(client: NotifyClient): void {
    const set = this.clients.get(client.tenantId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) this.clients.delete(client.tenantId);
  }

  /** 与 /ws/call 同口径鉴权，并额外要求具备在线客服接待（read）权限 */
  private async authenticate(token: string): Promise<{ userId: string; tenantId: string } | null> {
    if (!token) return null;
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        type?: string;
        sid?: string;
      }>(token);
      if (payload.type && payload.type !== 'user') return null;
      if (!payload.sid) return null;

      const session = await this.prisma.refreshToken.findUnique({ where: { id: payload.sid } });
      if (!session || session.userId !== payload.sub) return null;
      if (session.revokedAt) return null;
      if (session.expiresAt <= new Date()) return null;

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          tenantId: true,
          status: true,
          deletedAt: true,
          roles: {
            select: {
              role: {
                select: {
                  name: true,
                  permissions: { select: { entity: true, action: true } },
                },
              },
            },
          },
        },
      });
      if (!user || user.status !== 'active' || user.deletedAt) return null;

      const isAdmin = user.roles.some((item) => item.role.name === 'admin');
      const canRead = user.roles.some((item) =>
        item.role.permissions.some((p) => p.entity === 'LiveChat' && p.action === 'read'),
      );
      if (!isAdmin && !canRead) return null;

      return { userId: user.id, tenantId: user.tenantId ?? '_default' };
    } catch {
      return null;
    }
  }
}
