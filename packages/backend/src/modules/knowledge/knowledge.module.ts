import { Module } from '@nestjs/common';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeFeishuService } from './knowledge-feishu.service';

@Module({
  controllers: [KnowledgeController],
  providers: [KnowledgeService, KnowledgeFeishuService],
  exports: [KnowledgeService, KnowledgeFeishuService],
})
export class KnowledgeModule {}
