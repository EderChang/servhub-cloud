import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TwoFactorService } from './two-factor.service';
import { DomainLdapService } from './domain-ldap.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { SettingsModule } from '../settings/settings.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    SettingsModule,
    MailModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = String(config.get<string>('JWT_ACCESS_SECRET') ?? '').trim();
        // 等保二级：禁止弱默认密钥回退；缺失或过短直接拒绝启动
        if (secret.length < 32) {
          throw new Error(
            'JWT_ACCESS_SECRET 未配置或长度不足 32 位，请在环境变量中配置高强度随机密钥后再启动服务',
          );
        }
        return {
          secret,
          signOptions: {
            expiresIn: config.get<string>('JWT_ACCESS_EXPIRES_IN', '15m'),
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, TwoFactorService, DomainLdapService],
  exports: [AuthService, TwoFactorService, JwtModule],
})
export class AuthModule {}
