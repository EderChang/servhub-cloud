import { z } from 'zod';

/**
 * 内部通话信令协议（设计稿 §4.1）
 *
 * 统一 JSON 帧：{ type, callId?, from?, to?, payload? }
 * callId 由主叫生成（crypto.randomUUID()），服务器只转发 + 仲裁，不解析 SDP。
 */

export const CALL_SIGNAL_TYPES = [
  'call:invite',
  'call:accept',
  'call:reject',
  'call:busy',
  'call:cancel',
  'call:noanswer',
  'call:hangup',
  'call:hold',
  'call:resume',
  'call:ice',
  'call:state',
  'call:incoming',
  'call:ping',
  'call:pong',
] as const;

export type CallSignalType = (typeof CALL_SIGNAL_TYPES)[number];

/** 客户端 → 服务端 的指令类型 */
export const CLIENT_SIGNAL_TYPES: readonly CallSignalType[] = [
  'call:invite',
  'call:accept',
  'call:reject',
  'call:cancel',
  'call:hangup',
  'call:hold',
  'call:resume',
  'call:ice',
  'call:ping',
];

/** call:ice 转发的 simple-peer signal 数据（offer/answer/candidate），不校验内部结构 */
const icePayloadSchema = z.record(z.unknown());

export const signalFrameSchema = z.object({
  type: z.enum(CLIENT_SIGNAL_TYPES as unknown as [string, ...string[]]),
  callId: z.string().min(1).max(64).optional(),
  to: z.string().min(1).max(64).optional(),
  payload: z.unknown().optional(),
});

export type SignalFrame = {
  type: CallSignalType;
  callId?: string;
  from?: string;
  to?: string;
  payload?: unknown;
};

export function parseSignalFrame(raw: string): SignalFrame | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = signalFrameSchema.safeParse(data);
  if (!result.success) return null;
  return result.data as SignalFrame;
}

/** ice 载荷必须是对象（含 type/candidate 等字段），其余帧的 payload 不强校验 */
export function isValidIcePayload(payload: unknown): payload is Record<string, unknown> {
  return icePayloadSchema.safeParse(payload).success;
}

/** invite 的业务载荷 */
export interface InvitePayload {
  mediaType?: 'audio';
  callerName?: string;
  callerAvatar?: string | null;
}

export function parseInvitePayload(payload: unknown): InvitePayload {
  const result = z
    .object({
      mediaType: z.literal('audio').optional(),
      callerName: z.string().max(120).optional(),
      callerAvatar: z.string().max(2048).nullable().optional(),
    })
    .safeParse(payload);
  return result.success ? result.data : {};
}
