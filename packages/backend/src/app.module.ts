import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';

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
import { BiCenterModule } from './modules/bi-center/bi-center.module';
import { HrmsModule } from './modules/hrms/hrms.module';
import { SettingsModule } from './modules/settings/settings.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { SeedsModule } from './modules/seeds/seeds.module';
import { CleanupModule } from './modules/cleanup/cleanup.module';
import { LicenseModule } from './modules/license/license.module';
import { ApprovalModule } from './modules/approval/approval.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { GuideModule } from './modules/guide/guide.module';
import { TrainingModule } from './modules/training/training.module';
import { MailModule } from './modules/mail/mail.module';
import { EmbedModule } from './modules/embed/embed.module';
import { HealthModule } from './modules/health/health.module';
import { CostComparisonModule } from './modules/cost-comparison/cost-comparison.module';
import { AnalysisModule } from './modules/analysis/analysis.module';
import { CustomerOperationsModule } from './modules/customer-operations/customer-operations.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { WorkbenchModule } from './modules/workbench/workbench.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { PlatformModule } from './modules/platform/platform.module';
import { StorageModule } from './modules/system/storage.module';
import { TodoModule } from './modules/todos/todo.module';
import { CallModule } from './modules/call/call.module';
import { LivechatModule } from './modules/livechat/livechat.module';

import { LicenseGuard } from './modules/license/license.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionGuard } from './common/guards/permission.guard';
import { OperationAuditInterceptor } from './common/interceptors/operation-audit.interceptor';
import { TenantSubscriptionGuard } from './common/guards/tenant-subscription.guard';
import { TenantMiddleware } from './common/tenant';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    PrismaModule,
    LicenseModule,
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
    BiCenterModule,
    HrmsModule,
    CostComparisonModule,
    AnalysisModule,
    CustomerOperationsModule,
    AnnouncementsModule,
    WorkbenchModule,
    TenantsModule,
    PlatformModule,
    StorageModule,
    TodoModule,
    CallModule,
    LivechatModule,
    TicketsModule,
    SettingsModule,
    SeedsModule,
    CleanupModule,
    ApprovalModule,
    KnowledgeModule,
    GuideModule,
    TrainingModule,
    MailModule,
    EmbedModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: LicenseGuard,
    },
    {
      provide: APP_GUARD,
      useClass: TenantSubscriptionGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionGuard,
    },
    {
      // 全局操作审计：记录业务写操作、登录登出与导出下载，写入员工操作日志
      provide: APP_INTERCEPTOR,
      useClass: OperationAuditInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // 必须在所有 Guard 之前建立 AsyncLocalStorage 上下文
    consumer.apply(TenantMiddleware).forRoutes('*');
  }
}
