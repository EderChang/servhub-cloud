import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { RolesModule } from './modules/roles/roles.module';
import { TeamsModule } from './modules/teams/teams.module';
import { EntitiesModule } from './modules/entities/entities.module';
import { RecordsModule } from './modules/records/records.module';
import { WorkflowsModule } from './modules/workflows/workflows.module';
import { ApiUsersModule } from './modules/api-users/api-users.module';
import { ActivitiesModule } from './modules/activities/activities.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { CommentsModule } from './modules/comments/comments.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { BiModule } from './modules/bi/bi.module';
import { HrmsModule } from './modules/hrms/hrms.module';
import { SettingsModule } from './modules/settings/settings.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { SeedsModule } from './modules/seeds/seeds.module';
import { LicenseModule } from './modules/license/license.module';

import { LicenseGuard } from './modules/license/license.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionGuard } from './common/guards/permission.guard';

@Module({
  imports: [
    // 配置
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),

    // 核心
    PrismaModule,

    // 授权系统
    LicenseModule,

    // 业务模块
    AuthModule,
    UsersModule,
    RolesModule,
    TeamsModule,
    EntitiesModule,
    RecordsModule,
    WorkflowsModule,
    ApiUsersModule,
    ActivitiesModule,
    AttachmentsModule,
    CommentsModule,
    NotificationsModule,
    DashboardModule,
    BiModule,
    HrmsModule,
    TicketsModule,
    SettingsModule,

    // 启动时种子数据 (只在首次运行)
    SeedsModule,
  ],
  providers: [
    // 全局授权守卫 (最先执行，未激活则拦截所有请求)
    {
      provide: APP_GUARD,
      useClass: LicenseGuard,
    },
    // 全局 JWT 认证守卫
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // 全局权限守卫 (后执行)
    {
      provide: APP_GUARD,
      useClass: PermissionGuard,
    },
  ],
})
export class AppModule {}
