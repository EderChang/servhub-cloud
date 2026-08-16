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

@ApiTags('客服效能分析')
@ApiBearerAuth('access-token')
@Controller('analysis')
export class AnalysisController {
  constructor(private readonly analysisService: AnalysisService) {}

  @Get('sla')
  @ApiOperation({ summary: 'SLA 达标分析' })
  getSlaAnalysis(@Query() query: AnalysisQueryDto) {
    return this.analysisService.getSlaAnalysis(query);
  }

  @Get('duration')
  @ApiOperation({ summary: '全链路时长指标' })
  getDurationAnalysis(@Query() query: AnalysisQueryDto) {
    return this.analysisService.getDurationAnalysis(query);
  }

  @Get('slice')
  @ApiOperation({ summary: '工单分层切片' })
  getSliceAnalysis(@Query() query: SliceQueryDto) {
    return this.analysisService.getSliceAnalysis(query);
  }

  @Get('flow')
  @ApiOperation({ summary: '组织与流转效率' })
  getFlowAnalysis(@Query() query: AnalysisQueryDto) {
    return this.analysisService.getFlowAnalysis(query);
  }

  @Get('timeseries')
  @ApiOperation({ summary: '时序与负载分析' })
  getTimeSeriesAnalysis(@Query() query: TimeSeriesQueryDto) {
    return this.analysisService.getTimeSeriesAnalysis(query);
  }

  @Get('custom-fields')
  @ApiOperation({ summary: '自定义计算字段列表' })
  listCustomFields() {
    return this.analysisService.listCustomFields();
  }

  @Post('custom-fields')
  @ApiOperation({ summary: '创建自定义计算字段' })
  createCustomField(@Body() body: CreateCustomFieldDto) {
    return this.analysisService.createCustomField(body);
  }

  @Put('custom-fields/:id')
  @ApiOperation({ summary: '更新自定义计算字段' })
  updateCustomField(
    @Param('id') id: string,
    @Body() body: UpdateCustomFieldDto,
  ) {
    return this.analysisService.updateCustomField(id, body);
  }

  @Delete('custom-fields/:id')
  @ApiOperation({ summary: '删除自定义计算字段' })
  deleteCustomField(@Param('id') id: string) {
    return this.analysisService.deleteCustomField(id);
  }

  @Get('dashboard/:viewKey')
  @ApiOperation({ summary: '获取看板布局' })
  getDashboardLayout(
    @Param('viewKey') viewKey: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.getDashboardLayout(user.id, viewKey);
  }

  @Put('dashboard/:viewKey')
  @ApiOperation({ summary: '保存看板布局' })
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
  getWorkHoursSetting() {
    return this.analysisService.getWorkHoursSetting();
  }

  @Put('work-hours')
  @ApiOperation({ summary: '保存工作时间设置' })
  saveWorkHoursSetting(@Body() body: WorkHoursSettingDto) {
    return this.analysisService.saveWorkHoursSetting(body);
  }

  @Get('kpi-settings/:viewKey')
  @ApiOperation({ summary: '获取效能分析关键指标自定义设置' })
  getKpiSettings(
    @Param('viewKey') viewKey: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.getKpiSettings(user.id, viewKey);
  }

  @Put('kpi-settings')
  @ApiOperation({ summary: '保存效能分析关键指标设置' })
  saveKpiSettings(
    @Body() body: SaveKpiSettingsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analysisService.saveKpiSettings(user.id, body);
  }

  @Get('sla-policies')
  @ApiOperation({ summary: 'SLA 策略列表' })
  listSlaPolicies() {
    return this.analysisService.listSlaPolicies();
  }

  @Get('sla-enum-options')
  @ApiOperation({ summary: '获取 Ticket 实体 type/priority 枚举选项（用于 SLA 策略配置）' })
  getSlaEnumOptions() {
    return this.analysisService.getSlaEnumOptions();
  }

  @Post('sla-policies')
  @ApiOperation({ summary: '创建 SLA 策略' })
  createSlaPolicy(@Body() body: CreateSlaPolicyDto) {
    return this.analysisService.createSlaPolicy(body);
  }

  @Put('sla-policies/:id')
  @ApiOperation({ summary: '更新 SLA 策略' })
  updateSlaPolicy(
    @Param('id') id: string,
    @Body() body: UpdateSlaPolicyDto,
  ) {
    return this.analysisService.updateSlaPolicy(id, body);
  }

  @Delete('sla-policies/:id')
  @ApiOperation({ summary: '删除 SLA 策略' })
  deleteSlaPolicy(@Param('id') id: string) {
    return this.analysisService.deleteSlaPolicy(id);
  }
}
