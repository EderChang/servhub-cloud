import { Module } from '@nestjs/common';
import { BiShopController } from './bi-shop.controller';
import { BiShopService } from './bi-shop.service';
import { BiUploadService } from './bi-upload.service';
import { BiDataService } from './bi-data.service';
import { BiExportService } from './bi-export.service';
import { BiLayoutService } from './bi-layout.service';
import { BiApiSourceController } from './bi-api-source.controller';
import { BiApiSourceService } from './bi-api-source.service';
import { BiDashboardDefinitionController } from './bi-dashboard-definition.controller';
import { BiDashboardDefinitionService } from './bi-dashboard-definition.service';

/**
 * 旧版 BI 中心的页面与专用接口已下线；
 * 这里仅保留仍被 HRMS 数据接入、客服运营、看板定义与单测复用的数据基础能力：
 * - 店铺 / 第三方数据源 / 看板实体（/bi/shops、/bi/api-sources、/bi/dashboard-definitions）
 * - BiDataService（客服运营指标概览）、BiUploadService（数据源同步写入）
 * - BiExportService / BiLayoutService（既有单测覆盖的数据导出与看板布局逻辑）
 */
@Module({
  controllers: [
    BiShopController,
    BiApiSourceController,
    BiDashboardDefinitionController,
  ],
  providers: [
    BiShopService,
    BiUploadService,
    BiDataService,
    BiExportService,
    BiLayoutService,
    BiApiSourceService,
    BiDashboardDefinitionService,
  ],
  exports: [
    BiShopService,
    BiUploadService,
    BiDataService,
    BiApiSourceService,
  ],
})
export class BiModule {}
