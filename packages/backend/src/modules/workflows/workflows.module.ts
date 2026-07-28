import { Module } from '@nestjs/common';
import { WorkflowsController } from './workflows.controller';
import { WorkflowsService } from './workflows.service';

@Module({
  controllers: [WorkflowsController],
  providers: [WorkflowsService],
  // 导出 WorkflowsService, 供 records 等模块调用 trigger
  exports: [WorkflowsService],
})
export class WorkflowsModule {}
