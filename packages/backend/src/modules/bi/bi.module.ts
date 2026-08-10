import { Module } from '@nestjs/common';
import { BiShopController } from './bi-shop.controller';
import { BiShopService } from './bi-shop.service';
import { BiUploadController } from './bi-upload.controller';
import { BiUploadService } from './bi-upload.service';
import { BiDataController } from './bi-data.controller';
import { BiDataService } from './bi-data.service';
import { BiExportController } from './bi-export.controller';
import { BiExportService } from './bi-export.service';
import { BiLayoutController } from './bi-layout.controller';
import { BiLayoutService } from './bi-layout.service';
import { BiConfigController } from './bi-config.controller';
import { BiConfigService } from './bi-config.service';
import { BiApiSourceController } from './bi-api-source.controller';
import { BiApiSourceService } from './bi-api-source.service';
import { BiDashboardDefinitionController } from './bi-dashboard-definition.controller';
import { BiDashboardDefinitionService } from './bi-dashboard-definition.service';

@Module({
  controllers: [
    BiShopController,
    BiUploadController,
    BiDataController,
    BiExportController,
    BiLayoutController,
    BiConfigController,
    BiApiSourceController,
    BiDashboardDefinitionController,
  ],
  providers: [
    BiShopService,
    BiUploadService,
    BiDataService,
    BiExportService,
    BiLayoutService,
    BiConfigService,
    BiApiSourceService,
    BiDashboardDefinitionService,
  ],
  exports: [
    BiShopService,
    BiUploadService,
    BiDataService,
    BiExportService,
    BiLayoutService,
    BiConfigService,
    BiApiSourceService,
    BiDashboardDefinitionService,
  ],
})
export class BiModule {}
