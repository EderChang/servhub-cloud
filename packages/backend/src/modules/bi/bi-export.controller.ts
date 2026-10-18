import {
  Controller,
  Post,
  Body,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Response } from 'express';
import { BiExportService } from './bi-export.service';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ExportDataDto } from './dto';

@ApiTags('BI 数据导出')
@ApiBearerAuth('access-token')
@Controller('bi/export')
export class BiExportController {
  constructor(private readonly biExportService: BiExportService) {}

  @Post('data')
  @ApiOperation({ summary: '导出数据' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'export' })
  async exportData(
    @Body() dto: ExportDataDto,
    @Res() res: Response,
  ) {
    const result = await this.biExportService.exportData(
      String(dto.shopId),
      dto.dashboardType,
      dto.format,
      dto.customHeaders,
      dto.startDate,
      dto.endDate,
      (dto.filters as any)?.filters ?? (dto.filters as any),
      dto.datasetId,
      dto.projectId,
    );

    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(result.filename)}"`,
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    if (typeof result.content === 'string') {
      res.send(result.content);
    } else {
      res.send(result.content);
    }
  }

  @Post('snapshot')
  @ApiOperation({ summary: '导出看板HTML快照' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'export' })
  async exportSnapshot(
    @Body() body: {
      shopId: number | string;
      dashboardType: string;
      layoutId?: string;
      startDate?: string;
      endDate?: string;
      projectId?: string;
    },
    @Res() res: Response,
  ) {
    if (!body.shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!body.dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    const result = await this.biExportService.exportDashboardSnapshot(
      String(body.shopId),
      body.dashboardType,
      body.layoutId,
      body.startDate,
      body.endDate,
      body.projectId,
    );

    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(result.filename)}"`,
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    if (typeof result.content === 'string') {
      res.send(result.content);
    } else {
      res.send(result.content);
    }
  }
}
