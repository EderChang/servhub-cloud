import { Module } from '@nestjs/common';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeOpenController } from './knowledge-open.controller';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeFeishuService } from './knowledge-feishu.service';
import { KnowledgeAiService } from './knowledge-ai.service';
import { KnowledgeSyncScheduler } from './knowledge-sync.scheduler';
import { TrainingModule } from '../training/training.module';

@Module({
  imports: [TrainingModule],
  controllers: [KnowledgeController, KnowledgeOpenController],
  providers: [
    KnowledgeService,
    KnowledgeFeishuService,
    KnowledgeAiService,
    KnowledgeSyncScheduler,
  ],
  exports: [KnowledgeService, KnowledgeFeishuService, KnowledgeAiService],
})
export class KnowledgeModule {}
