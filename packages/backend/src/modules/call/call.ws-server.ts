import * as crypto from 'crypto';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';

/**
 * 极简 WebSocket 服务端实现（RFC 6455）。
 *
 * 项目依赖中没有 ws / @nestjs/websockets，且本期禁止改动 package.json，
 * 因此在 call 模块内自实现信令所需的最小 WS 子集：
 * 文本帧收发、分片拼包、ping/pong 心跳、close 握手。
 * 仅用于 /ws/call 信令通道，不对外暴露为通用组件。
 */

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 512 * 1024; // SDP 最多几十 KB，512KB 足够并防御恶意大帧

const OP_CONT = 0x0;
const OP_TEXT = 0x1;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

export interface CallWebSocket {
  /** 发送文本帧（JSON） */
  send(text: string): void;
  ping(): void;
  /** 发送 Close 帧并断开 */
  close(code?: number): void;
  /** 声称存活（最近收到过 pong / 数据帧） */
  isAlive(): boolean;
  markDead(): void;
  onMessage(cb: (text: string) => void): void;
  onClose(cb: () => void): void;
  onPong(cb: () => void): void;
}

export interface AttachOptions {
  server: Server;
  /** 只处理该路径的 upgrade 请求，其余路径交还原有逻辑（本实现里直接销毁） */
  path: string;
  onConnection(ws: CallWebSocket, req: IncomingMessage): void;
}

type UpgradeHandler = (ws: CallWebSocket, req: IncomingMessage) => void;

/** 每个 HTTP server 一份路径表，保证只挂一个 upgrade 监听器 */
const routeTables = new WeakMap<Server, Map<string, UpgradeHandler>>();
const attachedServers = new WeakSet<Server>();

/**
 * 注册一个 WS 路径。同一 server 上的多个网关共用一个 upgrade 监听器，
 * 按路径分发；未注册的路径直接拒绝升级。
 */
export function registerWebSocketRoute(server: Server, path: string, onConnection: UpgradeHandler): void {
  let routes = routeTables.get(server);
  if (!routes) {
    routes = new Map<string, UpgradeHandler>();
    routeTables.set(server, routes);
  }
  routes.set(path, onConnection);
  if (attachedServers.has(server)) {
    return;
  }
  attachedServers.add(server);
  const table = routes;

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = (req.url ?? '').split('?')[0];
    const onConnection = table.get(url);
    if (!onConnection) {
      // 不是任何已注册网关的路径：拒绝升级
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    const upgrade = req.headers.upgrade?.toLowerCase();
    if (upgrade !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    // RFC 6455 WebSocket 握手规范强制要求 SHA-1 计算 Sec-WebSocket-Accept，仅用于协议握手校验
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64'); // NOSONAR
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n` +
        '\r\n',
    );
    if (head && head.length > 0) {
      // 握手后可能紧跟首帧
      socket.emit('data', head);
    }

    onConnection(createCallWebSocket(socket), req);
  });
}

/** 兼容入口：挂载 /ws/call 信令网关 */
export function attachCallWebSocketServer(options: AttachOptions): void {
  registerWebSocketRoute(options.server, options.path, options.onConnection);
}

interface FrameParserState {
  buffer: Buffer;
  fragments: Buffer[];
  fragmentOpcode: number;
}

function createCallWebSocket(socket: Duplex): CallWebSocket {
  const state: FrameParserState = { buffer: Buffer.alloc(0), fragments: [], fragmentOpcode: 0 };
  let alive = true;
  let closed = false;

  const handlers: {
    message?: (text: string) => void;
    close?: () => void;
    pong?: () => void;
  } = {};

  socket.on('data', (chunk: Buffer) => {
    state.buffer = Buffer.concat([state.buffer, chunk]);
    try {
      consume();
    } catch {
      destroy();
    }
  });
  socket.on('error', () => destroy());
  socket.on('close', () => {
    if (!closed) {
      closed = true;
      handlers.close?.();
    }
  });
  socket.on('end', () => destroy());

  function destroy(): void {
    if (closed) return;
    closed = true;
    try {
      socket.destroy();
    } catch {
      /* ignore */
    }
    handlers.close?.();
  }

  function sendClose(code: number): void {
    if (closed) return;
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code, 0);
    writeFrame(OP_CLOSE, body);
    // 等对方 close 帧或直接断开
    setTimeout(() => destroy(), 500);
  }

  function writeFrame(opcode: number, payload: Buffer): void {
    if (closed) return;
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    socket.write(Buffer.concat([header, payload]));
  }

  /** 服务端 → 客户端帧不加掩码（RFC 6455 §5.1） */
  function consume(): void {
    for (;;) {
      const buf = state.buffer;
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_PAYLOAD)) throw new Error('payload too large');
        len = Number(big);
        offset = 10;
      }
      if (len > MAX_PAYLOAD) throw new Error('payload too large');
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;

      let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      }
      state.buffer = buf.subarray(offset + maskLen + len);

      if (!fin) {
        // 分片：记录首帧 opcode，继续累积
        if (opcode !== OP_CONT) {
          state.fragmentOpcode = opcode;
          state.fragments = [payload];
        } else {
          state.fragments.push(payload);
        }
        if (state.buffer.length > MAX_PAYLOAD) throw new Error('fragmented payload too large');
        continue;
      }

      let fullPayload: Buffer;
      let effectiveOpcode = opcode;
      if (opcode === OP_CONT) {
        state.fragments.push(payload);
        fullPayload = Buffer.concat(state.fragments);
        effectiveOpcode = state.fragmentOpcode;
        state.fragments = [];
        state.fragmentOpcode = 0;
      } else {
        fullPayload = payload;
      }

      alive = true;
      switch (effectiveOpcode) {
        case OP_TEXT:
          handlers.message?.(fullPayload.toString('utf8'));
          break;
        case OP_PING:
          writeFrame(OP_PONG, fullPayload);
          break;
        case OP_PONG:
          handlers.pong?.();
          break;
        case OP_CLOSE:
          sendClose(1000);
          destroy();
          break;
        default:
          break;
      }
    }
  }

  return {
    send: (text: string) => writeFrame(OP_TEXT, Buffer.from(text, 'utf8')),
    ping: () => writeFrame(OP_PING, Buffer.alloc(0)),
    close: (code = 1000) => sendClose(code),
    isAlive: () => alive,
    markDead: () => {
      alive = false;
    },
    onMessage: (cb) => {
      handlers.message = cb;
    },
    onClose: (cb) => {
      handlers.close = cb;
    },
    onPong: (cb) => {
      handlers.pong = cb;
    },
  };
}
