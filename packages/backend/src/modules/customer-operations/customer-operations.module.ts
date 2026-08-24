import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module';
import { BiModule } from '../bi/bi.module';
import { HrmsModule } from '../hrms/hrms.module';
import { CustomerOperationsController } from './customer-operations.controller';
import { CustomerOperationsService } from './customer-operations.service';

@Module({
  imports: [AnalysisModule, BiModule, HrmsModule],
  controllers: [CustomerOperationsController],
  providers: [CustomerOperationsService],
  exports: [CustomerOperationsService],
})
export class CustomerOperationsModule {}
