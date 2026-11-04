import { Module } from '@nestjs/common';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { PlatformAdminGuard } from './platform-admin.guard';

/**
 * 平台租户管理模块。
 *
 * 仅在 DEPLOY_MODE=multi 下提供功能（守卫会拒绝 single 模式的请求），
 * single 模式下路由仍注册但返回 403，前端也不渲染入口。
 */
@Module({
  controllers: [TenantsController],
  providers: [TenantsService, PlatformAdminGuard],
})
export class TenantsModule {}
