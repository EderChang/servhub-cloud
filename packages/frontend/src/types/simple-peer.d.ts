// @thaunknown/simple-peer 无官方类型定义，按实际 API 手写声明
// （node_modules/@thaunknown/simple-peer/{index,lite}.js）
declare module '@thaunknown/simple-peer' {
  export interface PeerOptions {
    initiator?: boolean;
    stream?: MediaStream;
    streams?: MediaStream[];
    config?: RTCConfiguration;
    trickle?: boolean;
    channelName?: string;
    [key: string]: unknown;
  }

  export interface PeerSignalData {
    type?: string;
    sdp?: string;
    candidate?: unknown;
    transceiverRequest?: unknown;
    renegotiate?: boolean;
    [key: string]: unknown;
  }

  export interface PeerEvents {
    signal: (data: PeerSignalData) => void;
    connect: () => void;
    close: () => void;
    error: (err: Error & { code?: string }) => void;
    data: (data: Uint8Array) => void;
    stream: (stream: MediaStream, name?: string) => void;
    track: (track: MediaStreamTrack, stream: MediaStream) => void;
    iceStateChange: (iceConnectionState: string, iceGatheringState: string) => void;
  }

  export default class Peer {
    constructor(opts?: PeerOptions);
    readonly connected: boolean;
    readonly destroyed: boolean;
    readonly destroying: boolean;
    readonly iceConnectionState?: string;
    readonly connectionState?: string;
    signal(data: PeerSignalData): void;
    addTrack(track: MediaStreamTrack, stream: MediaStream): void;
    removeTrack(sender: RTCRtpSender): void;
    addStream(stream: MediaStream): void;
    removeStream(stream: MediaStream): void;
    destroy(err?: Error): void;
    send(data: Uint8Array | string): void;
    on<K extends keyof PeerEvents>(event: K, cb: PeerEvents[K]): this;
    once<K extends keyof PeerEvents>(event: K, cb: PeerEvents[K]): this;
    off<K extends keyof PeerEvents>(event: K, cb: PeerEvents[K]): this;
    _pc?: RTCPeerConnection;
  }
}
