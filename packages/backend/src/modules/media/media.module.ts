import { Module } from '@nestjs/common';
import { MediaDurationService } from './media-duration.service';

/**
 * 媒体工具模块：音视频时长探测（ffprobe）。
 * 独立于 attachments / training，避免模块间循环依赖。
 */
@Module({
  providers: [MediaDurationService],
  exports: [MediaDurationService],
})
export class MediaModule {}
