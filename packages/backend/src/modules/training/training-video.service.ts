import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import type { Response as ExpressResponse } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString } from '../../common/utils';

// ───────────────────────────── 类型 ─────────────────────────────

/** 视频来源：上传附件 / 直链 / HLS(m3u8) / 接口取址 */
export type VideoSource = 'upload' | 'url' | 'hls' | 'api' | 'bilibili';

export const VIDEO_SOURCES: VideoSource[] = ['upload', 'url', 'hls', 'api', 'bilibili'];

/**
 * 课时视频配置（存 TrainingLesson.videoConfig 的 JSON）
 * - url / hls：proxy 是否走服务端代理（跨域、鉴权、防盗链时打开），headers 为拉流附加请求头
 * - api：endpoint + urlPath 从接口响应里取播放地址，cacheSec 控制解析结果缓存
 */
export interface VideoConfig {
  /** 是否经服务端代理转发（默认：hls=true，其它=false） */
  proxy?: boolean;
  /** 拉流附加请求头，如 Referer / User-Agent / Authorization */
  headers?: Record<string, string>;
  /** 允许访问内网地址（自建媒体服务器时需要，公网接口不要开） */
  allowPrivate?: boolean;
  poster?: string;

  // 接口取址（source=api）
  endpoint?: string;
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: string;
  /** 播放地址在响应 JSON 中的路径，如 data.playInfo[0].playURL；留空则把响应体当成地址 */
  urlPath?: string;
  /** 视频类型在响应中的路径（值为 hls/mp4 时用于判断播放方式） */
  typePath?: string;
  posterPath?: string;
  expiresPath?: string;
  cacheSec?: number;
}

export interface LessonPlayInfo {
  lessonId: string;
  source: VideoSource;
  /** file=本站附件流；hls=m3u8；mp4=普通视频文件 */
  playType: 'file' | 'hls' | 'mp4' | 'iframe';
  url: string;
  poster: string | null;
  /** 上游播放地址的过期时间（接口返回时透出） */
  expiresAt: string | null;
  proxied: boolean;
  cached: boolean;
  warning?: string;
  /** 仅管理端试解析时返回：真实上游地址（便于核对接口返回值） */
  upstreamUrl?: string;
}

export interface VideoTestResult extends LessonPlayInfo {
  ok: boolean;
  elapsedMs: number;
  upstreamUrl: string;
  httpStatus?: number;
  snippet?: string;
}

interface StreamContext {
  headers: Record<string, string>;
  allowPrivate: boolean;
}

const SIGN_TTL_SEC = 4 * 3600;
const DEFAULT_API_CACHE_SEC = 300;
const MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 10_000;
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 ServHubPlayer/1.0';

@Injectable()
export class TrainingVideoService {
  private readonly logger = new Logger(TrainingVideoService.name);
  private readonly secret =
    process.env.TRAINING_VIDEO_SECRET
    || process.env.JWT_ACCESS_SECRET
    || 'servhub-training-video-default-secret';

  /** 接口解析结果缓存：lessonId -> { at, info } */
  private readonly resolved = new Map<string, { at: number; info: LessonPlayInfo }>();
  /** 同课时并发解析合并 */
  private readonly inflight = new Map<string, Promise<LessonPlayInfo>>();
  /** 流代理用的课时上下文（请求头、内网开关） */
  private readonly streamCtx = new Map<string, { at: number; ctx: StreamContext }>();
  /** 域名 -> 是否解析到内网，缓存 5 分钟，避免每个分片都查 DNS */
  private readonly hostGuard = new Map<string, { at: number; private: boolean }>();

  constructor(private readonly prisma: PrismaService) {}

  // ───────────────────────── 解析入口 ─────────────────────────

  /** 学员端：解析某课时的可播放地址 */
  async playInfo(lessonId: string): Promise<LessonPlayInfo> {
    const lesson = await this.prisma.trainingLesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        status: true,
        kind: true,
        videoSource: true,
        videoUrl: true,
        videoConfig: true,
        videoPoster: true,
      },
    });
    if (!lesson) throw new NotFoundException('课时不存在');
    if (lesson.status !== 'published') throw new NotFoundException('课时未发布');
    return this.resolve(lesson);
  }

  /** 管理端：编辑弹窗里即时试解析（不落库） */
  async testDraft(draft: {
    lessonId?: string;
    videoSource?: string;
    videoUrl?: string | null;
    videoConfig?: unknown;
    videoPoster?: string | null;
  }): Promise<VideoTestResult> {
    const started = Date.now();
    let lessonId = draft.lessonId ?? '';
    if (lessonId && draft.videoSource === undefined) {
      // 只传 lessonId：按已保存配置试解析（绕过 published 限制，草稿课时也能测）
      const saved = await this.prisma.trainingLesson.findUnique({
        where: { id: lessonId },
        select: { id: true, videoSource: true, videoUrl: true, videoConfig: true, videoPoster: true },
      });
      if (!saved) throw new NotFoundException('课时不存在');
      draft = { ...saved, lessonId };
    } else {
      if (!lessonId) lessonId = `draft-${Date.now().toString(36)}`;
      // 未 Save 时 videoUrl 可能是空串，按 null 处理
      draft = { ...draft, videoUrl: draft.videoUrl || null };
    }

    const info = await this.resolve(
      {
        id: lessonId,
        status: 'published',
        kind: 'video',
        videoSource: draft.videoSource ?? 'upload',
        videoUrl: draft.videoUrl ?? null,
        videoConfig: typeof draft.videoConfig === 'string'
          ? draft.videoConfig
          : JSON.stringify(draft.videoConfig ?? {}),
        videoPoster: draft.videoPoster ?? null,
      },
      { bypassCache: true, forTest: true },
    );

    return {
      ...info,
      ok: true,
      elapsedMs: Date.now() - started,
      upstreamUrl: info.upstreamUrl ?? info.url,
    };
  }

  private async resolve(
    lesson: {
      id: string;
      status: string;
      kind: string;
      videoSource: string;
      videoUrl: string | null;
      videoConfig: string;
      videoPoster: string | null;
    },
    opts: { bypassCache?: boolean; forTest?: boolean } = {},
  ): Promise<LessonPlayInfo> {
    const source = this.normalizeSource(lesson.videoSource);
    const config = fromJsonString<VideoConfig>(lesson.videoConfig, {});

    // 接口取址：结果缓存 + 并发合并（同一个课时短时间内只打一次上游）
    if (source === 'api') {
      const cacheSec = Math.max(0, Number(config.cacheSec ?? DEFAULT_API_CACHE_SEC));
      if (!opts.bypassCache) {
        const hit = this.resolved.get(lesson.id);
        if (hit && Date.now() - hit.at < cacheSec * 1000) {
          // 接口返回的地址可能很快过期：剩余有效期不足 60 秒就重新取一次
          const expireAt = hit.info.expiresAt ? Date.parse(hit.info.expiresAt) : Number.NaN;
          const stillValid = Number.isNaN(expireAt) || expireAt - Date.now() > 60_000;
          if (stillValid) return { ...hit.info, cached: true };
        }
        const pending = this.inflight.get(lesson.id);
        if (pending) return pending;
      }
      const task = this.resolveApi(lesson, config, opts)
        .then((info) => {
          this.resolved.set(lesson.id, { at: Date.now(), info });
          return info;
        })
        .finally(() => this.inflight.delete(lesson.id));
      this.inflight.set(lesson.id, task);
      return task;
    }

    if (source === 'upload') {
      const attachmentId = (lesson.videoUrl ?? '').trim();
      if (!attachmentId) throw new BadRequestException('该课时还没有上传视频文件');
      if (!/^[A-Za-z0-9_-]{6,}$/.test(attachmentId)) {
        throw new BadRequestException('上传视频的附件 ID 不合法');
      }
      return {
        lessonId: lesson.id,
        source,
        playType: 'file',
        url: `/api/attachments/training-video/${attachmentId}`,
        poster: lesson.videoPoster || config.poster || null,
        expiresAt: null,
        proxied: false,
        cached: false,
      };
    }

    // 哔哩哔哩：解析 BV 号（支持完整链接 / 分P），走 B 站官方 iframe 播放器
    if (source === 'bilibili') {
      const { bvid, page } = this.parseBilibiliRef(lesson.videoUrl);
      return {
        lessonId: lesson.id,
        source,
        playType: 'iframe',
        url:
          `https://player.bilibili.com/player.html?bvid=${bvid}&page=${page}` +
          `&autoplay=0&danmaku=0&high_quality=1`,
        poster: lesson.videoPoster || config.poster || null,
        expiresAt: null,
        proxied: false,
        cached: false,
        upstreamUrl: opts.forTest
          ? `https://www.bilibili.com/video/${bvid}${page > 1 ? `?p=${page}` : ''}`
          : undefined,
      };
    }

    // url / hls：直接用配置里的地址
    const target = (lesson.videoUrl ?? '').trim();
    if (!target) throw new BadRequestException('请先填写视频地址');
    this.assertHttpUrl(target, config.allowPrivate === true);
    const isHls = source === 'hls' || /\.m3u8(\?|#|$)/i.test(target);
    const proxied = config.proxy ?? isHls; // HLS 默认走代理：浏览器侧 hls.js 需要 CORS 与鉴权头
    return {
      lessonId: lesson.id,
      source,
      playType: isHls ? 'hls' : 'mp4',
      url: proxied ? this.proxyUrl('hls', lesson.id, target) : target,
      poster: lesson.videoPoster || config.poster || null,
      expiresAt: null,
      proxied,
      cached: false,
      upstreamUrl: opts.forTest ? target : undefined,
    };
  }

  /** source=api：请求上游接口，按 JSON 路径取播放地址 */
  private async resolveApi(
    lesson: {
      id: string;
      videoUrl: string | null;
      videoConfig: string;
      videoPoster: string | null;
    },
    config: VideoConfig,
    opts: { forTest?: boolean } = {},
  ): Promise<LessonPlayInfo> {
    const endpoint = (config.endpoint ?? '').trim();
    if (!endpoint) throw new BadRequestException('接口取址需要填写接口地址（endpoint）');
    this.assertHttpUrl(endpoint, config.allowPrivate === true);

    const url = this.buildUrl(endpoint, config.query);
    const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*', ...(config.headers ?? {}) };
    const method = (config.method ?? 'GET').toUpperCase();
    let body: string | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      body = config.body ?? '';
      if (body && !headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
    }

    let res: Response;
    try {
      await this.assertResolvesToPublic(url, config.allowPrivate === true);
      res = await this.fetchWithTimeout(url, { method, headers, body });

    } catch (err) {
      const fallback = await this.apiFallback(lesson, config, `视频接口请求失败：${(err as Error).message}`);
      if (fallback) return fallback;
      throw new BadGatewayException(`视频接口请求失败：${(err as Error).message}`);
    }

    const text = await res.text();
    if (!res.ok) {
      const fallback = await this.apiFallback(
        lesson,
        config,
        `视频接口返回 ${res.status}：${text.slice(0, 120)}`,
      );
      if (fallback) return fallback;
      throw new BadGatewayException(`视频接口返回 ${res.status}：${text.slice(0, 120)}`);
    }

    let playUrl = '';
    let declaredType = '';
    let poster = '';
    let expiresAt: string | null = null;
    const trimmed = text.trim();

    if (!config.urlPath) {
      // 没有配置路径：响应体本身就是地址（纯文本接口）
      playUrl = trimmed;
    } else {
      let json: unknown;
      try {
        json = JSON.parse(trimmed);
      } catch {
        throw new BadGatewayException('视频接口没有返回 JSON，无法按配置路径取值');
      }
      playUrl = String(this.pickByPath(json, config.urlPath) ?? '').trim();
      if (config.typePath) declaredType = String(this.pickByPath(json, config.typePath) ?? '').toLowerCase();
      if (config.posterPath) poster = String(this.pickByPath(json, config.posterPath) ?? '').trim();
      if (config.expiresPath) {
        const raw = this.pickByPath(json, config.expiresPath);
        if (typeof raw === 'string' && raw) expiresAt = raw;
        else if (typeof raw === 'number' && raw > 0) {
          expiresAt = new Date(raw > 1e12 ? raw : raw * 1000).toISOString();
        }
      }
    }

    if (!playUrl) {
      const fallback = await this.apiFallback(
        lesson,
        config,
        `视频接口未返回播放地址（路径 ${config.urlPath || '<root>'} 取值为空）`,
      );
      if (fallback) return fallback;
      throw new BadGatewayException(`视频接口未返回播放地址（路径 ${config.urlPath || '<root>'} 取值为空）`);
    }
    this.assertHttpUrl(playUrl, config.allowPrivate === true);

    const isHls = declaredType === 'hls'
      || /\.m3u8(\?|#|$)/i.test(playUrl)
      || (!declaredType && /m3u8/i.test(playUrl));
    const proxied = config.proxy ?? isHls;
    return {
      lessonId: lesson.id,
      source: 'api',
      playType: isHls ? 'hls' : 'mp4',
      url: proxied ? this.proxyUrl('hls', lesson.id, playUrl) : playUrl,
      poster: lesson.videoPoster || config.poster || poster || null,
      expiresAt,
      proxied,
      cached: false,
      upstreamUrl: opts.forTest ? playUrl : undefined,
    };
  }

  /** 接口失败时的兜底地址（配置了 videoUrl 才不会让整个课时打不开） */
  private async apiFallback(
    lesson: { id: string; videoUrl: string | null; videoPoster: string | null },
    config: VideoConfig,
    warning: string,
  ): Promise<LessonPlayInfo | null> {
    const target = (lesson.videoUrl ?? '').trim();
    if (!target) return null;
    this.logger.warn(`课时 ${lesson.id} 接口取址失败，改用兜底地址：${warning}`);
    const isHls = /\.m3u8(\?|#|$)/i.test(target);
    const proxied = config.proxy ?? isHls;
    return {
      lessonId: lesson.id,
      source: 'api',
      playType: isHls ? 'hls' : 'mp4',
      url: proxied ? this.proxyUrl('hls', lesson.id, target) : target,
      poster: lesson.videoPoster || config.poster || null,
      expiresAt: null,
      proxied,
      cached: false,
      warning,
    };
  }

  // ───────────────────────── 代理与签名 ─────────────────────────

  /** 生成带签名的代理地址（前端直接播放，无需再带 Authorization 头） */
  proxyUrl(kind: 'hls' | 'stream', lessonId: string, target: string): string {
    const exp = Math.floor(Date.now() / 1000) + SIGN_TTL_SEC;
    const u = Buffer.from(target, 'utf8').toString('base64url');
    const sig = this.sign(kind, lessonId, target, exp);
    return `/api/training/video/${kind}?l=${encodeURIComponent(lessonId)}&e=${exp}&s=${sig}&u=${u}`;
  }

  /** 校验代理签名并取出真实地址 */
  verifyProxy(kind: 'hls' | 'stream', lessonId: string, encodedUrl: string, exp: string, sig: string): string {
    if (!lessonId || !encodedUrl || !exp || !sig) throw new ForbiddenException('播放地址参数不完整');
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum * 1000 < Date.now()) {
      throw new ForbiddenException('播放地址已过期，请刷新页面重试');
    }
    let target: string;
    try {
      target = Buffer.from(encodedUrl, 'base64url').toString('utf8');
    } catch {
      throw new ForbiddenException('播放地址参数不合法');
    }
    const expected = this.sign(kind, lessonId, target, expNum);
    if (!this.safeEqual(expected, sig)) throw new ForbiddenException('播放地址签名校验失败');
    this.assertHttpUrl(target, true); // 具体内网限制在流上下文里判断
    return target;
  }

  private sign(kind: string, lessonId: string, target: string, exp: number): string {
    return createHmac('sha256', this.secret)
      .update(`${kind}|${lessonId}|${target}|${exp}`)
      .digest('base64url')
      .slice(0, 32);
  }

  private safeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  }

  /** 拉流时用的课时上下文（请求头 / 内网开关），按课时缓存 60 秒 */
  async streamContext(lessonId: string): Promise<StreamContext> {
    const hit = this.streamCtx.get(lessonId);
    if (hit && Date.now() - hit.at < 60_000) return hit.ctx;
    const lesson = await this.prisma.trainingLesson.findUnique({
      where: { id: lessonId },
      select: { videoConfig: true },
    });
    if (!lesson) throw new NotFoundException('课时不存在');
    const config = fromJsonString<VideoConfig>(lesson.videoConfig, {});
    const ctx: StreamContext = {
      headers: config.headers ?? {},
      allowPrivate: config.allowPrivate === true,
    };
    this.streamCtx.set(lessonId, { at: Date.now(), ctx });
    return ctx;
  }

  // ───────────────────────── 代理响应 ─────────────────────────

  /**
   * 统一处理 m3u8 / 媒体分片 / MP4 的代理响应：
   * - 播放列表：把内部 URI 改写成代理地址后返回文本
   * - 媒体：透传 Range 与状态码，直接管道给客户端（支持拖动进度）
   */
  async serveProxy(
    res: ExpressResponse,
    params: { kind: 'hls' | 'stream'; lessonId: string; encodedUrl: string; exp: string; sig: string; range?: string },
  ): Promise<void> {
    const target = this.verifyProxy(params.kind, params.lessonId, params.encodedUrl, params.exp, params.sig);
    const ctx = await this.streamContext(params.lessonId);
    res.setHeader('Accept-Ranges', 'bytes');

    const up = await this.fetchUpstream(target, ctx, { range: params.range });
    const contentType = (up.headers.get('content-type') ?? '').toLowerCase();
    const maybePlaylist = params.kind === 'hls'
      && (/mpegurl/i.test(contentType) || /\.m3u8(\?|#|$)/i.test(target) || !contentType);

    if (maybePlaylist && up.body) {
      const text = await this.readBody(up.body, MAX_PLAYLIST_BYTES);
      if (text && text.includes('#EXTM3U')) {
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'private, max-age=30');
        res.send(this.rewritePlaylistText(text, up.url || target, params.lessonId));
        return;
      }
      // 内容不是 m3u8：把已读出来的文本原样回吐，避免二次请求
      if (text !== null) {
        res.status(up.status);
        res.setHeader('Content-Type', contentType || 'application/octet-stream');
        res.send(text);
        return;
      }
    }

    if (!up.body) {
      res.status(up.status === 204 ? 200 : up.status).end();
      return;
    }

    res.status(up.status);
    res.setHeader('Content-Type', contentType || 'application/octet-stream');
    const length = up.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);
    const contentRange = up.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Cache-Control', 'public, max-age=3600');

    up.body.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.destroy();
    });
    res.on('close', () => up.body?.destroy());
    up.body.pipe(res);
  }

  /** 读出小文本（超过上限返回 null，避免把大文件塞进内存） */
  private async readBody(stream: Readable, limit: number): Promise<string | null> {
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
        size += buf.length;
        if (size > limit) {
          stream.destroy();
          return null;
        }
        chunks.push(buf);
      }
    } catch {
      return null;
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  /** 把播放列表文本里的地址改写成签名代理地址 */
  rewritePlaylistText(text: string, baseUrl: string, lessonId: string): string {
    return text.split(/\r?\n/).map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${this.toProxyAbs(uri, baseUrl, lessonId)}"`);
      }
      return this.toProxyAbs(trimmed, baseUrl, lessonId);
    }).join('\n');
  }

  private toProxyAbs(uri: string, base: string, lessonId: string): string {
    if (/^(data|blob):/i.test(uri)) return uri;
    let abs: string;
    try {
      abs = new URL(uri, base).toString();
    } catch {
      return uri;
    }
    if (!/^https?:/i.test(abs)) return uri;
    const kind: 'hls' | 'stream' = /\.m3u8(\?|#|$)/i.test(abs) ? 'hls' : 'stream';
    return this.proxyUrl(kind, lessonId, abs);
  }

  // ───────────────────────── 上游请求 ─────────────────────────

  upstreamHeaders(ctx: StreamContext, extra?: Record<string, string>): Record<string, string> {
    return {
      'User-Agent': UA,
      ...ctx.headers,
      ...(extra ?? {}),
    };
  }

  /** 拉取上游（支持 Range 透传），返回值可直接接到响应流 */
  async fetchUpstream(
    target: string,
    ctx: StreamContext,
    opts: { range?: string; method?: string } = {},
  ): Promise<{ status: number; headers: Headers; body: Readable | null; url: string }> {
    this.assertHttpUrl(target, ctx.allowPrivate);
    await this.assertResolvesToPublic(target, ctx.allowPrivate);
    const headers = this.upstreamHeaders(ctx);
    if (opts.range) headers.Range = opts.range;
    const method = opts.method === 'HEAD' ? 'HEAD' : 'GET';
    let res: Response;
    try {
      res = await this.fetchWithTimeout(target, { method, headers });
    } catch (err) {
      throw new BadGatewayException(`媒体拉取失败：${(err as Error).message}`);
    }
    const body = res.body ? (Readable.fromWeb(res.body as unknown as Parameters<typeof Readable.fromWeb>[0]) as Readable) : null;
    return { status: res.status, headers: res.headers, body, url: res.url || target };
  }

  private async fetchWithTimeout(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      return await fetch(url, {
        method: init.method ?? 'GET',
        headers: init.headers,
        body: init.body,
        redirect: 'follow',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  // ───────────────────────── 工具 ─────────────────────────

  normalizeSource(value: string | null | undefined): VideoSource {
    const v = (value ?? '').trim().toLowerCase();
    if (v === 'url' || v === 'hls' || v === 'api' || v === 'upload' || v === 'bilibili' || v === 'bili') return v === 'bili' ? 'bilibili' : v;
    // 历史数据：老课时只有 videoUrl（附件 ID），按上传处理
    if (v === 'file' || v === 'attachment' || v === '') return 'upload';
    throw new BadRequestException(`不支持的视频来源：${value}`);
  }

  assertHttpUrl(raw: string, allowPrivate: boolean): void {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new BadRequestException(`视频地址不合法：${raw.slice(0, 80)}`);
    }
    if (!/^https?:$/.test(url.protocol)) {
      throw new BadRequestException('视频地址仅支持 http/https');
    }
    if (allowPrivate) return;
    const host = url.hostname.replace(/(?:^\[)|(?:\]$)/g, '').toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host === '0.0.0.0') {
      throw new BadRequestException('出于安全限制，禁止访问内网地址（如确需请开启「允许内网地址」）');
    }
    if (isIP(host) && this.isPrivateIp(host)) {
      throw new BadRequestException('出于安全限制，禁止访问内网地址（如确需请开启「允许内网地址」）');
    }
  }

  /**
   * 域名解析到内网时同样要拦住（防 DNS Rebinding）。
   * 解析失败的域名放行给 fetch 去报错，避免误伤 IPv6-only 等场景。
   */
  async assertResolvesToPublic(raw: string, allowPrivate: boolean): Promise<void> {
    if (allowPrivate) return;
    let host: string;
    try {
      host = new URL(raw).hostname.replace(/(?:^\[)|(?:\]$)/g, '');
    } catch {
      return;
    }
    if (isIP(host)) return;
    const cached = this.hostGuard.get(host);
    if (cached && Date.now() - cached.at < 300_000) {
      if (cached.private) throw new BadRequestException(`域名 ${host} 解析到内网地址，已拒绝访问`);
      return;
    }
    try {
      const addrs = await dns.lookup(host, { all: true });
      const isPrivate = addrs.some((a) => this.isPrivateIp(a.address));
      this.hostGuard.set(host, { at: Date.now(), private: isPrivate });
      if (isPrivate) throw new BadRequestException(`域名 ${host} 解析到内网地址，已拒绝访问`);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      // DNS 失败交给后续 fetch 处理
    }
  }

  private isPrivateIp(ip: string): boolean {
    if (isIP(ip) === 4) {
      const [a, b] = ip.split('.').map(Number);
      if (a === 10 || a === 127 || a === 0) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
      if (a >= 224) return true; // 组播 / 保留
      return false;
    }
    const v6 = ip.toLowerCase();
    if (v6 === '::1' || v6 === '::') return true;
    if (v6.startsWith('fe80') || v6.startsWith('fc') || v6.startsWith('fd')) return true;
    if (v6.startsWith('::ffff:')) return this.isPrivateIp(v6.slice(7));
    return false;
  }

  /** 拼接查询参数，支持 {{vars}} 之类的占位（未提供的保留原样） */
  private buildUrl(endpoint: string, query?: Record<string, string>): string {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new BadRequestException('接口地址不合法，请填写完整的 http(s) 地址');
    }
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined || v === null || v === '') continue;
      url.searchParams.set(k, String(v));
    }
    return url.toString();
  }

  /** 按 a.b[0].c / $.data.url 形式的路径取值 */
  private pickByPath(root: unknown, path: string): unknown {
    const segs: string[] = [];
    const clean = path.trim().replace(/^\$\.?/, '');
    const re = /([^.[\]]+)|\[(\d+)\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean)) !== null) {
      segs.push(m[1] !== undefined ? m[1] : `#${m[2]}`);
    }
    let cur: unknown = root;
    for (const seg of segs) {
      if (cur === null || cur === undefined) return undefined;
      if (seg.startsWith('#')) {
        const idx = Number(seg.slice(1));
        if (!Array.isArray(cur)) return undefined;
        cur = cur[idx];
      } else {
        if (typeof cur !== 'object') return undefined;
        cur = (cur as Record<string, unknown>)[seg];
      }
    }
    return cur;
  }

  /**
   * 从 BV 号或 B 站视频页链接中解析 bvid 与分P页码。
   * 接受：BV1xx411c7mD / https://www.bilibili.com/video/BV1xx411c7mD?p=2 / 带 av 号链接不支持。
   */
  private parseBilibiliRef(raw: string | null | undefined): { bvid: string; page: number } {
    const text = (raw ?? '').trim();
    const bvMatch = text.match(/BV[0-9A-Za-z]{10}/);
    if (!bvMatch) {
      throw new BadRequestException('请填写哔哩哔哩的 BV 号或视频页链接（形如 BV1xx411c7mD）');
    }
    const pMatch = text.match(/[?&]p=(\d+)/);
    const page = pMatch ? Math.max(1, Math.min(Number(pMatch[1]), 999)) : 1;
    return { bvid: bvMatch[0], page };
  }

  /** 配置校验（保存课时时调用，尽早把错误暴露给管理员） */
  validate(source: VideoSource, videoUrl: string | null | undefined, config: VideoConfig): void {
    const url = (videoUrl ?? '').trim();
    if (source === 'upload') return; // 允许先建课时后上传
    if (source === 'api') {
      if (!(config.endpoint ?? '').trim()) throw new BadRequestException('接口取址需要填写接口地址');
      this.assertHttpUrl(config.endpoint as string, config.allowPrivate === true);
      if (config.body && (config.method ?? 'GET').toUpperCase() !== 'POST') {
        throw new BadRequestException('只有 POST 请求才能填写请求体');
      }
      return;
    }
    if (source === 'bilibili') {
      this.parseBilibiliRef(url);
      return;
    }
    if (!url) throw new BadRequestException('请填写视频地址');
    this.assertHttpUrl(url, config.allowPrivate === true);
    if (source === 'hls' && !/\.m3u8(\?|#|$)/i.test(url) && !/m3u8/i.test(url)) {
      // 不强制拦截：部分点播接口返回的地址不带扩展名
      this.logger.warn(`HLS 地址不带 .m3u8 后缀，将按 HLS 处理：${url.slice(0, 80)}`);
    }
  }

  /** 清掉某课时的解析缓存（保存配置后调用） */
  invalidate(lessonId: string): void {
    this.resolved.delete(lessonId);
    this.streamCtx.delete(lessonId);
  }
}
