import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { BiOverviewQuery, BiOverviewService } from './bi-overview.service';

@ApiTags('BI 数据纵览')
@ApiBearerAuth('access-token')
@Controller('bi/overview')
export class BiOverviewController {
  constructor(private readonly service: BiOverviewService) {}

  @Get('summary')
  @ApiOperation({ summary: '跨看板数据汇总' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getSummary(@Query() query: BiOverviewQuery) {
    return this.service.getSummary(query);
  }

  @Get('datasets')
  @ApiOperation({ summary: '跨看板数据集列表' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getDatasets(
    @Query() query: BiOverviewQuery,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.getDatasets(query, Number(page || 1), Number(pageSize || 10));
  }

  @Get('records')
  @ApiOperation({ summary: '跨看板数据明细' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getRecords(
    @Query() query: BiOverviewQuery,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.getRecords(query, Number(page || 1), Number(pageSize || 20));
  }
}
