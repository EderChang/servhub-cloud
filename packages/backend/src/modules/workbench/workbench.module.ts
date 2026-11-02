import { Module } from '@nestjs/common';
import { WorkbenchController } from './workbench.controller';
import { WorkbenchService } from './workbench.service';
import { ApprovalModule } from '../approval/approval.module';
import { HrmsModule } from '../hrms/hrms.module';

@Module({
  imports: [ApprovalModule, HrmsModule],
  controllers: [WorkbenchController],
  providers: [WorkbenchService],
  exports: [WorkbenchService],
})
export class WorkbenchModule {}
