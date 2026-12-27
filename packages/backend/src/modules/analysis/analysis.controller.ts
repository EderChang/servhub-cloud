import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AnalysisService } from './analysis.service';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import {
  AnalysisQueryDto,
  SliceQueryDto,
  TimeSeriesQueryDto,
  CreateCustomFieldDto,
  UpdateCustomFieldDto,
  WorkHoursSettingDto,
  SaveKpiSettingsDto,
  CreateSlaPolicyDto,
  UpdateSlaPolicyDto,
} from './dto';

@ApiTags('项目效能分析')
@ApiBearerAuth('access-token')
@Controller('analysis')
export class AnalysisController {
  constructor(private readonly analysisService: AnalysisService) {}

  @Get('sla')
  @ApiOperation({ summary: 'SLA 达标分析' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getSlaAnalysis(@Query() query: AnalysisQueryDto) {
    return this.analysisService.getSlaAnalysis(query);
  }

  @Get('duration')
  @ApiOperation({ summary: '全链路时长指标' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getDurationAnalysis(@Query() query: AnalysisQueryDto) {
    return this.analysisService.getDurationAnalysis(query);
  }

  @Get('slice')
  @ApiOperation({ summary: '工单分层切片' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getSliceAnalysis(@Query() query: SliceQueryDto) {
    return this.analysisService.getSliceAnalysis(query);
  }

  @Get('flow')
  @ApiOperation({ summary: '组织与流转效率' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getFlowAnalysis(@Query() query: AnalysisQueryDto) {
    return this.analysisService.getFlowAnalysis(query);
  }

  @Get('timeseries')
  @ApiOperation({ summary: '时序与负载分析' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getTimeSeriesAnalysis(@Query() query: TimeSeriesQueryDto) {
    return this.analysisService.getTimeSeriesAnalysis(query);
  }

  @Get('custom-fields')
  @ApiOperation({ summary: '自定义计算字段列表' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  listCustomFields() {
    return this.analysisService.listCustomFields();
  }

  @Post('custom-fields')
  @ApiOperation({ summary: '创建自定义计算字段' })
  @RequirePermissions({ entity: 'Analysis', action: 'create' })
  createCustomField(@Body() body: CreateCustomFieldDto) {
    return this.analysisService.createCustomField(body);
  }

  @Put('custom-fields/:id')
  @ApiOperation({ summary: '更新自定义计算字段' })
  @RequirePermissions({ entity: 'Analysis', action: 'update' })
  updateCustomField(
    @Param('id') id: string,
    @Body() body: UpdateCustomFieldDto,
  ) {
    return this.analysisService.updateCustomField(id, body);
  }

  @Delete('custom-fields/:id')
  @ApiOperation({ summary: '删除自定义计算字段' })
  @RequirePermissions({ entity: 'Analysis', action: 'delete' })
  deleteCustomField(@Param('id') id: string) {
    return this.analysisService.deleteCustomField(id);
  }

  @Get('dashboard/:viewKey')
  @ApiOperation({ summary: '获取看板布局' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getDashboardLayout(
    @Param('viewKey') viewKey: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.getDashboardLayout(user.id, viewKey);
  }

  @Put('dashboard/:viewKey')
  @ApiOperation({ summary: '保存看板布局' })
  @RequirePermissions({ entity: 'Analysis', action: 'update' })
  saveDashboardLayout(
    @Param('viewKey') viewKey: string,
    @Body() body: { widgets: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.saveDashboardLayout(
      user.id,
      viewKey,
      body.widgets,
    );
  }

  @Get('work-hours')
  @ApiOperation({ summary: '获取工作时间设置' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getWorkHoursSetting() {
    return this.analysisService.getWorkHoursSetting();
  }

  @Put('work-hours')
  @ApiOperation({ summary: '保存工作时间设置' })
  @RequirePermissions({ entity: 'Analysis', action: 'update' })
  saveWorkHoursSetting(@Body() body: WorkHoursSettingDto) {
    return this.analysisService.saveWorkHoursSetting(body);
  }

  @Get('kpi-settings/:viewKey')
  @ApiOperation({ summary: '获取效能分析关键指标自定义设置' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getKpiSettings(
    @Param('viewKey') viewKey: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.getKpiSettings(user.id, viewKey);
  }

  @Put('kpi-settings')
  @ApiOperation({ summary: '保存效能分析关键指标设置' })
  @RequirePermissions({ entity: 'Analysis', action: 'update' })
  saveKpiSettings(
    @Body() body: SaveKpiSettingsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.saveKpiSettings(user.id, body);
  }

  @Get('sla-policies')
  @ApiOperation({ summary: 'SLA 策略列表' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  listSlaPolicies() {
    return this.analysisService.listSlaPolicies();
  }

  @Get('sla-enum-options')
  @ApiOperation({ summary: '获取 Ticket 实体 type/priority 枚举选项（用于 SLA 策略配置）' })
  @RequirePermissions({ entity: 'Analysis', action: 'read' })
  getSlaEnumOptions() {
    return this.analysisService.getSlaEnumOptions();
  }

  @Post('sla-policies')
  @ApiOperation({ summary: '创建 SLA 策略' })
  @RequirePermissions({ entity: 'Analysis', action: 'create' })
  createSlaPolicy(@Body() body: CreateSlaPolicyDto) {
    return this.analysisService.createSlaPolicy(body);
  }

  @Put('sla-policies/:id')
  @ApiOperation({ summary: '更新 SLA 策略' })
  @RequirePermissions({ entity: 'Analysis', action: 'update' })
  updateSlaPolicy(
    @Param('id') id: string,
    @Body() body: UpdateSlaPolicyDto,
  ) {
    return this.analysisService.updateSlaPolicy(id, body);
  }

  @Delete('sla-policies/:id')
  @ApiOperation({ summary: '删除 SLA 策略' })
  @RequirePermissions({ entity: 'Analysis', action: 'delete' })
  deleteSlaPolicy(@Param('id') id: string) {
    return this.analysisService.deleteSlaPolicy(id);
  }
}
