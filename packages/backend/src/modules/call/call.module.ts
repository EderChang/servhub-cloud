import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { PrismaModule } from '../../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CallGateway } from './call.gateway';
import { CallService } from './call.service';

/**
 * 内部通话（第一期）：WebSocket 信令网关 + 仲裁服务。
 * 不落库、无 HTTP 控制器，仅 WS 通道 /ws/call。
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    NotificationsModule,
    // 与 AuthModule 相同的 JWT 配置，握手鉴权用
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_ACCESS_SECRET', 'default_secret'),
        signOptions: {
          expiresIn: config.get<string>('JWT_ACCESS_EXPIRES_IN', '15m'),
        },
      }),
    }),
  ],
  providers: [CallService, CallGateway],
  exports: [CallService],
})
export class CallModule {}
