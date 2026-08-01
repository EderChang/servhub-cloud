import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { AttachmentsModule } from '../attachments/attachments.module';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [AttachmentsModule, SettingsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
