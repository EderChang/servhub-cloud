import { Module } from '@nestjs/common';
import { BiModule } from '../bi/bi.module';
import { BiCenterModule } from '../bi-center/bi-center.module';
import { SettingsModule } from '../settings/settings.module';
import { ApprovalModule } from '../approval/approval.module';
import { SeatModule } from '../seats/seat.module';
import { HrmsController } from './hrms.controller';
import { HrmsService } from './hrms.service';
import { HrmsAttendanceService } from './hrms-attendance.service';
import { HrmsManagementService } from './hrms-management.service';
import { HrmsLeaveService } from './hrms-leave.service';
import { HrmsLeaveController } from './hrms-leave.controller';
import { HrmsExtrasController } from './hrms-extras.controller';
import { HrmsExtrasService } from './hrms-extras.service';
import {
  HrmsManagementController,
  HrmsPortalController,
  HrmsManagementScopeGuard,
} from './hrms-management.controller';

@Module({
  imports: [BiModule, BiCenterModule, SettingsModule, ApprovalModule, SeatModule],
  controllers: [
    HrmsController,
    HrmsManagementController,
    HrmsPortalController,
    HrmsLeaveController,
    HrmsExtrasController,
  ],
  providers: [
    HrmsService,
    HrmsAttendanceService,
    HrmsManagementService,
    HrmsLeaveService,
    HrmsExtrasService,
    HrmsManagementScopeGuard,
  ],
  exports: [HrmsService, HrmsAttendanceService, HrmsManagementService, HrmsLeaveService, HrmsExtrasService],
})
export class HrmsModule {}
