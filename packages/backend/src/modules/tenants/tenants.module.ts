import { Module } from '@nestjs/common';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { PlatformModule } from '../platform/platform.module';
import { SeatModule } from '../seats/seat.module';

/**
 * 平台租户管理模块。
 *
 * 接口只对「归属 _default 租户的平台管理员」开放；single 模式下可读列表，
 * 但开通租户会被拒绝并提示先切换运行模式。
 * TenantsService 对外导出，供用户创建时校验租户席位上限。
 */
@Module({
  imports: [PlatformModule, SeatModule],
  controllers: [TenantsController],
  providers: [TenantsService, PlatformAdminGuard],
  exports: [TenantsService],
})
export class TenantsModule {}
