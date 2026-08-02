import { Module } from '@nestjs/common';
import { LicenseController } from './license.controller';
import { LicenseService } from './license.service';
import { LicenseGuard } from './license.guard';
import { PrismaModule } from '../../prisma/prisma.module';
import { LicenseConfigLockService } from './license-config-lock.service';
import { LicenseSdkService } from './license-sdk.service';

@Module({
  imports: [PrismaModule],
  controllers: [LicenseController],
  providers: [LicenseConfigLockService, LicenseSdkService, LicenseService, LicenseGuard],
  exports: [LicenseService, LicenseGuard],
})
export class LicenseModule {}
