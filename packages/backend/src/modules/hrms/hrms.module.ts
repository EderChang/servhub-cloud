import { Module } from '@nestjs/common';
import { BiModule } from '../bi/bi.module';
import { HrmsController } from './hrms.controller';
import { HrmsService } from './hrms.service';
import { HrmsAttendanceService } from './hrms-attendance.service';

@Module({
  imports: [BiModule],
  controllers: [HrmsController],
  providers: [HrmsService, HrmsAttendanceService],
  exports: [HrmsService, HrmsAttendanceService],
})
export class HrmsModule {}
