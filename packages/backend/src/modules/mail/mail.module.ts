import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { RecordsModule } from '../records/records.module';
import { MailController } from './mail.controller';
import { MailService } from './mail.service';

@Module({
  imports: [SettingsModule, RecordsModule],
  controllers: [MailController],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
