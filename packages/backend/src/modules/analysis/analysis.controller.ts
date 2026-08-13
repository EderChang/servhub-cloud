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
}
