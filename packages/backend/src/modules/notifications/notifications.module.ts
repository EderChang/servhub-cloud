import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { AttachmentsModule } from '../attachments/attachments.module';
import { SettingsModule } from '../settings/settings.module';
import { WebPushService } from './web-push.service';

@Module({
  imports: [AttachmentsModule, SettingsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, WebPushService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
