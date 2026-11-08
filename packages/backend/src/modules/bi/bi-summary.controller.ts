import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { BiSummaryService } from './bi-summary.service';

@ApiTags('BI 数据总结')
@ApiBearerAuth('access-token')
@Controller('bi/data')
export class BiSummaryController {
  constructor(private readonly biSummaryService: BiSummaryService) {}

  @Post('summary')
  @ApiOperation({ summary: '对当前筛选后的聚合数据生成 AI 解读（未配置模型时返回 available=false）' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  generate(@Body() body: { facts: Record<string, unknown>; focus?: string }) {
    return this.biSummaryService.generate(body ?? { facts: {} });
  }
}
