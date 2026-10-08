import { Module } from '@nestjs/common';
import { BiModule } from '../bi/bi.module';
import { SettingsModule } from '../settings/settings.module';
import { HrmsController } from './hrms.controller';
import { HrmsService } from './hrms.service';
import { HrmsAttendanceService } from './hrms-attendance.service';
import { HrmsManagementService } from './hrms-management.service';
import { HrmsManagementController, HrmsPortalController, HrmsManagementScopeGuard } from './hrms-management.controller';

@Module({
  imports: [BiModule, SettingsModule],
  controllers: [HrmsController, HrmsManagementController, HrmsPortalController],
  providers: [HrmsService, HrmsAttendanceService, HrmsManagementService, HrmsManagementScopeGuard],
  exports: [HrmsService, HrmsAttendanceService],
})
export class HrmsModule {}
