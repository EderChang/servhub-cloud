import { Module } from '@nestjs/common';
import { ApprovalController } from './approval.controller';
import { ApprovalService } from './approval.service';
import { ApprovalEffectsService } from './approval-effects.service';

@Module({
  controllers: [ApprovalController],
  providers: [ApprovalService, ApprovalEffectsService],
  exports: [ApprovalService, ApprovalEffectsService],
})
export class ApprovalModule {}
