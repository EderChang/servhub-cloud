import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { PlatformAdminGuard } from '../tenants/platform-admin.guard';

/** 文件存储设置：实例级配置，仅平台管理员可改 */
@Module({
  imports: [PrismaModule],
  controllers: [StorageController],
  providers: [StorageService, PlatformAdminGuard],
  exports: [StorageService],
})
export class StorageModule {}
