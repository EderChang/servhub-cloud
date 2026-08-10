import { Body, Controller, Get, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';

import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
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

  @Get('layout')
  @ApiOperation({ summary: '获取当前用户按店铺和看板区分的数据纵览布局' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getLayout(
    @CurrentUser() user: AuthenticatedUser,
    @Query('shopId') shopId?: string,
    @Query('dashboardType') dashboardType?: string,
  ) {
    return this.service.getLayout(user.id, shopId, dashboardType);
  }

  @Put('layout')
  @ApiOperation({ summary: '保存当前用户的数据纵览布局' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  saveLayout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: {
      shopId?: string;
      dashboardType?: string;
      widgets?: Array<Record<string, unknown>>;
    },
  ) {
    return this.service.saveLayout(
      user.id,
      body.shopId,
      body.dashboardType,
      body.widgets ?? [],
    );
  }

  @Post('export')
  @ApiOperation({ summary: '导出数据纵览完整明细' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'export' })
  async exportData(@Body() query: BiOverviewQuery, @Res() res: Response) {
    const result = await this.service.exportRecords(query);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(result.content);
  }
}
