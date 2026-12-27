import { Module } from '@nestjs/common';
import {
  BiCenterAiController,
  BiCenterBoardsController,
  BiCenterChartsController,
  BiCenterConnectorsController,
  BiCenterPublicController,
  BiCenterQueryController,
  BiCenterSharesController,
  BiCenterTablesController,
  BiCenterWorkbenchController,
} from './bi-center.controller';
import { BiCenterConnectorsService } from './bi-center-connectors.service';
import { BiCenterTablesService } from './bi-center-tables.service';
import { BiCenterQueryService } from './bi-center-query.service';
import { BiCenterChartsService } from './bi-center-charts.service';
import { BiCenterBoardsService } from './bi-center-boards.service';
import { BiCenterSharesService } from './bi-center-shares.service';
import { BiCenterWorkbenchService } from './bi-center-workbench.service';
import { BiCenterAiService } from './bi-center-ai.service';
import { TrainingModule } from '../training/training.module';

/**
 * BI 中心（DataEase 风格）：
 * 数据源 → 数据集（字段/计算字段/行数据）→ 查询引擎 → 图表 → 仪表板/大屏（草稿 + 发布快照）→ 分享。
 * 与旧版「看板布局」模块（BiModule / bi/*）互不依赖，可并行存在。
 */
@Module({
  imports: [TrainingModule],
  controllers: [
    BiCenterConnectorsController,
    BiCenterTablesController,
    BiCenterQueryController,
    BiCenterChartsController,
    BiCenterBoardsController,
    BiCenterSharesController,
    BiCenterPublicController,
    BiCenterWorkbenchController,
    BiCenterAiController,
  ],
  providers: [
    BiCenterConnectorsService,
    BiCenterTablesService,
    BiCenterQueryService,
    BiCenterChartsService,
    BiCenterBoardsService,
    BiCenterSharesService,
    BiCenterWorkbenchService,
    BiCenterAiService,
  ],
  exports: [BiCenterQueryService],
})
export class BiCenterModule {}
