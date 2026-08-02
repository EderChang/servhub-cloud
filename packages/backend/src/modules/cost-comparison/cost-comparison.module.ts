import { Module } from '@nestjs/common';
import { CostComparisonController } from './cost-comparison.controller';
import { CostComparisonService } from './cost-comparison.service';

@Module({
  controllers: [CostComparisonController],
  providers: [CostComparisonService],
  exports: [CostComparisonService],
})
export class CostComparisonModule {}
