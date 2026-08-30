import { Module } from '@nestjs/common';
import { BiModule } from '../bi/bi.module';
import { SettingsModule } from '../settings/settings.module';
import { HrmsController } from './hrms.controller';
import { HrmsService } from './hrms.service';
import { HrmsAttendanceService } from './hrms-attendance.service';

@Module({
  imports: [BiModule, SettingsModule],
  controllers: [HrmsController],
  providers: [HrmsService, HrmsAttendanceService],
  exports: [HrmsService, HrmsAttendanceService],
})
export class HrmsModule {}
