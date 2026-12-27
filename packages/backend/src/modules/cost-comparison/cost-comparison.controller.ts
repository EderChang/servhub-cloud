import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CostComparisonService } from './cost-comparison.service';
import {
  CompareRunsQueryDto,
  CostComparisonCalcDto,
  CreateCostComparisonRunDto,
  ListCostComparisonRunsQueryDto,
  UpdateCostComparisonSettingDto,
} from './dto';

@ApiTags('成本测算中心')
@Controller('cost-comparison')
export class CostComparisonController {
  constructor(private readonly service: CostComparisonService) {}

  @Get('settings')
  @ApiOperation({ summary: '获取成本测算中心设置' })
  @RequirePermissions({ entity: 'CostComparison', action: 'read' })
  getSettings() {
    return this.service.getSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: '更新成本测算中心设置' })
  @RequirePermissions({ entity: 'CostComparison', action: 'update' })
  updateSettings(@Body() dto: UpdateCostComparisonSettingDto) {
    return this.service.updateSettings(dto);
  }

  @Post('calc')
  @ApiOperation({ summary: '实时执行成本测算（不保存）' })
  @RequirePermissions({ entity: 'CostComparison', action: 'read' })
  calc(@Body() dto: CostComparisonCalcDto) {
    return this.service.calc(dto);
  }

  @Post('export')
  @ApiOperation({ summary: '导出当前成本测算 Excel' })
  @RequirePermissions({ entity: 'CostComparison', action: 'export' })
  async exportCalculation(@Body() dto: CostComparisonCalcDto, @Res() response: Response) {
    const result = await this.service.exportCalculation(dto);
    this.sendWorkbook(response, result);
  }

  @Post('runs')
  @ApiOperation({ summary: '保存月份成本测算' })
  @RequirePermissions({ entity: 'CostComparison', action: 'create' })
  createRun(
    @Body() dto: CreateCostComparisonRunDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.runCalc(dto, user);
  }

  @Get('runs')
  @ApiOperation({ summary: '成本测算历史列表' })
  @RequirePermissions({ entity: 'CostComparison', action: 'read' })
  listRuns(@Query() query: ListCostComparisonRunsQueryDto) {
    return this.service.listRuns(query);
  }

  @Get('runs/months')
  @ApiOperation({ summary: '获取已归档月份列表' })
  @RequirePermissions({ entity: 'CostComparison', action: 'read' })
  listAvailableMonths() {
    return this.service.listAvailableMonths();
  }

  @Get('runs/:id')
  @ApiOperation({ summary: '获取成本测算详情' })
  @RequirePermissions({ entity: 'CostComparison', action: 'read' })
  getRun(@Param('id') id: string) {
    return this.service.getRun(id);
  }

  @Delete('runs/:id')
  @ApiOperation({ summary: '删除成本测算历史记录' })
  @RequirePermissions({ entity: 'CostComparison', action: 'update' })
  deleteRun(@Param('id') id: string) {
    return this.service.deleteRun(id);
  }

  @Get('compare/export')
  @ApiOperation({ summary: '导出多月份人员成本对比 Excel' })
  @RequirePermissions({ entity: 'CostComparison', action: 'export' })
  async exportCompare(@Query() query: CompareRunsQueryDto, @Res() response: Response) {
    const result = await this.service.exportCompare(query.months);
    this.sendWorkbook(response, result);
  }

  @Get('compare')
  @ApiOperation({ summary: '多月份成本对比' })
  @RequirePermissions({ entity: 'CostComparison', action: 'read' })
  compare(@Query() query: CompareRunsQueryDto) {
    return this.service.compare(query.months);
  }

  private sendWorkbook(
    response: Response,
    result: { buffer: Buffer; fileName: string },
  ) {
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
    );
    response.send(result.buffer);
  }
}
