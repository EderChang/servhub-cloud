import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { AttachmentsModule } from '../attachments/attachments.module';

@Module({
  imports: [AttachmentsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  // 导出 NotificationsService 供其他模块调用 (如发送通知)
  exports: [NotificationsService],
})
export class NotificationsModule {}
