import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { PrismaModule } from '../../prisma/prisma.module';
import { SettingsModule } from '../settings/settings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LivechatService } from './livechat.service';
import { LivechatController } from './livechat.controller';
import { LivechatNotifyGateway } from './livechat-notify.gateway';
import {
  LivechatFileController,
  LivechatPublicController,
} from './livechat-public.controller';

/**
 * 在线咨询：客户咨询窗口（访客端，免登录）+ 客服接待窗口（坐席端，工作台）。
 * 消息实时性由访客端/坐席端的短轮询保证（2-4 秒），不新增 WS 依赖与端口。
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    SettingsModule,
    NotificationsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_ACCESS_SECRET', 'default_secret'),
      }),
    }),
  ],
  controllers: [LivechatController, LivechatPublicController, LivechatFileController],
  providers: [LivechatService, LivechatNotifyGateway],
  exports: [LivechatService],
})
export class LivechatModule {}
