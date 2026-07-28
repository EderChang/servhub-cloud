import { Module } from '@nestjs/common';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  controllers: [SettingsController],
  providers: [SettingsService],
  // 导出 SettingsService 供其他模块调用 (如读取配置)
  exports: [SettingsService],
})
export class SettingsModule {}
