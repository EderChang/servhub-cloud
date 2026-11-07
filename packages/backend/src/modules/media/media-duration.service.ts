import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** 媒体时长探测结果（秒） */
export interface MediaDuration {
  /** 时长（秒，浮点）；探测失败为 null */
  seconds: number | null;
  /** 媒体类型：video / audio / null */
  kind: 'video' | 'audio' | null;
}

/**
 * 用 ffprobe 读取音视频时长。
 *
 * 用途：新建/上传视频或音频课时时自动回填 durationMin，
 * 免去管理员手工估时。ffprobe 不存在或文件损坏时返回 null，不影响上传流程。
 */
@Injectable()
export class MediaDurationService {
  private readonly logger = new Logger(MediaDurationService.name);

  /** ffprobe 探测超时（毫秒）——大文件最多等 20 秒 */
  private readonly timeoutMs = 20_000;

  /**
   * 探测本地媒体文件的时长。
   * @param absolutePath 文件绝对路径
   */
  async probe(absolutePath: string): Promise<MediaDuration> {
    const empty: MediaDuration = { seconds: null, kind: null };
    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v', 'error',
          '-show_entries', 'format=duration',
          '-show_entries', 'stream=codec_type',
          '-of', 'json',
          absolutePath,
        ],
        { timeout: this.timeoutMs, maxBuffer: 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout) as {
        format?: { duration?: string };
        streams?: Array<{ codec_type?: string }>;
      };
      const raw = parsed.format?.duration;
      const seconds = raw != null ? Number(raw) : NaN;
      if (!Number.isFinite(seconds) || seconds <= 0) return empty;
      const streams = parsed.streams ?? [];
      const kind: 'video' | 'audio' | null = streams.some((s) => s.codec_type === 'video')
        ? 'video'
        : streams.some((s) => s.codec_type === 'audio')
          ? 'audio'
          : null;
      return { seconds, kind };
    } catch (error) {
      // 探测失败不影响主流程：记一条日志，返回空结果
      this.logger.warn(
        `ffprobe 探测时长失败 ${absolutePath}: ${(error as Error).message?.slice(0, 200)}`,
      );
      return empty;
    }
  }

  /**
   * 探测时长并换算成分钟（向上取整，最少 1 分钟）。
   * 探测失败返回 null，调用方应保留原值。
   */
  async probeMinutes(absolutePath: string): Promise<{ minutes: number | null; kind: 'video' | 'audio' | null }> {
    const { seconds, kind } = await this.probe(absolutePath);
    if (seconds == null) return { minutes: null, kind };
    return { minutes: Math.max(1, Math.ceil(seconds / 60)), kind };
  }
}
