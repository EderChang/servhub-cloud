import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BiIngestService } from './bi-ingest.service';
import { IngestDatasetDto } from './dto/ingest.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

/**
 * 采集器（shop-insight）专用的数据接入口。
 *
 * 走「API 用户」令牌（请求头 X-API-Token），权限实体沿用 BiDataset。
 * 店铺汇总 → operation（运营面板），客服汇总 → service（客服面板），
 * 两条链路分开，互不影响。
 */
@ApiTags('BI 数据接入')
@ApiBearerAuth('access-token')
@Controller('bi/ingest')
export class BiIngestController {
  constructor(private readonly biIngestService: BiIngestService) {}

  @Get('ping')
  @ApiOperation({ summary: '连通性自检（采集器配置页的「测试」按钮用）' })
  @RequirePermissions({ entity: 'BiDataset', action: 'create' })
  ping() {
    return { ok: true, service: 'bi-ingest', at: new Date().toISOString() };
  }

  @Post('operation')
  @ApiOperation({ summary: '回传店铺汇总（运营面板数据）' })
  @RequirePermissions({ entity: 'BiDataset', action: 'create' })
  ingestOperation(@Body() dto: IngestDatasetDto) {
    return this.biIngestService.ingestOperation(dto);
  }

  @Post('service')
  @ApiOperation({ summary: '回传客服汇总（客服面板数据）' })
  @RequirePermissions({ entity: 'BiDataset', action: 'create' })
  ingestService(@Body() dto: IngestDatasetDto) {
    return this.biIngestService.ingestService(dto);
  }
}
