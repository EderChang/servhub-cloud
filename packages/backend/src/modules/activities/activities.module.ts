import { Module } from '@nestjs/common';
import { ActivitiesController } from './activities.controller';
import { ActivitiesService } from './activities.service';

@Module({
  controllers: [ActivitiesController],
  providers: [ActivitiesService],
  // 导出 ActivityService, 供 records / auth / workflows 等模块注入并调用 log()
  exports: [ActivitiesService],
})
export class ActivitiesModule {}
