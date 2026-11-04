import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { LicenseModule } from '../license/license.module';
import { SeatPolicyService } from './seat-policy.service';

/** 席位策略：被用户、HRMS、租户管理等模块共同复用 */
@Module({
  imports: [PrismaModule, LicenseModule],
  providers: [SeatPolicyService],
  exports: [SeatPolicyService],
})
export class SeatModule {}
