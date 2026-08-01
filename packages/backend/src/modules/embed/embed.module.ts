import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { EmbedController } from './embed.controller';
import { EmbedService } from './embed.service';

@Module({
  imports: [SettingsModule],
  controllers: [EmbedController],
  providers: [EmbedService],
})
export class EmbedModule {}
