import {
  Controller,
  Body,
  Get,
  Post,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { BiDataService } from './bi-data.service';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AnalyzeBiDataDto, QueryDataDto } from './dto';

@ApiTags('BI 数据查询')
@ApiBearerAuth('access-token')
@Controller('bi/data')
export class BiDataController {
  constructor(private readonly biDataService: BiDataService) {}

  @Get('filter-options')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getFilterOptions(@Query() query: QueryDataDto, @Query('field') field: string, @Query('search') search?: string) {
    if (!field || field.length > 200) throw new BadRequestException('请选择有效的筛选字段');
    return this.biDataService.getFilterOptions(query.shopId, query.dashboardType, field, search, query.datasetId, query.projectId);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'KPI汇总' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  @ApiQuery({ name: 'metricFields', type: [String], required: false, description: '指标字段列表 (逗号分隔)' })
  @ApiQuery({ name: 'filters', type: String, required: false, description: '字段筛选器 (JSON)' })
  getKpiSummary(@Query() query: QueryDataDto) {
    return this.biDataService.getKpiSummary(
      String(query.shopId),
      query.dashboardType,
      query.metricFields ?? [],
      query.periodType,
      query.startDate,
      query.endDate,
      query.filters,
      query.datasetId,
      query.projectId,
    );
  }

  @Get('trend')
  @ApiOperation({ summary: '趋势数据' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  @ApiQuery({ name: 'metricField', type: String, required: true, description: '指标字段' })
  @ApiQuery({ name: 'groupField', type: String, required: false, description: '分组字段' })
  @ApiQuery({ name: 'filters', type: String, required: false, description: '字段筛选器 (JSON)' })
  getTrendData(
    @Query() query: QueryDataDto,
    @Query('metricField') metricField: string,
    @Query('groupField') groupField?: string,
  ) {
    if (!metricField) {
      throw new BadRequestException('缺少 metricField 参数');
    }
    return this.biDataService.getTrendData(
      String(query.shopId),
      query.dashboardType,
      metricField,
      groupField ?? null,
      query.periodType,
      query.startDate,
      query.endDate,
      query.filters,
      query.datasetId,
      query.projectId,
    );
  }

  @Get('subject-list')
  @ApiOperation({ summary: '主体排行' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  @ApiQuery({ name: 'sortBy', type: String, required: false, description: '排序字段', default: 'totalCount' })
  @ApiQuery({ name: 'sortOrder', type: String, required: false, enum: ['asc', 'desc'], default: 'desc' })
  @ApiQuery({ name: 'limit', type: Number, required: false, description: '每页数量', default: 20 })
  @ApiQuery({ name: 'offset', type: Number, required: false, description: '偏移量', default: 0 })
  @ApiQuery({ name: 'filters', type: String, required: false, description: '字段筛选器 (JSON)' })
  getSubjectList(
    @Query() query: QueryDataDto,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: 'asc' | 'desc',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.biDataService.getSubjectList(
      String(query.shopId),
      query.dashboardType,
      sortBy ?? 'totalCount',
      sortOrder ?? 'desc',
      limit ? Number(limit) : 20,
      offset ? Number(offset) : 0,
      query.startDate,
      query.endDate,
      query.filters,
      query.datasetId,
      query.projectId,
      // 前端切换指标时显式指定要聚合的字段，避免字段没被采样推断到时主体指标全为 0
      query.metricFields,
    );
  }

  @Get('anomalies')
  @ApiOperation({ summary: '异常检测' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  @ApiQuery({ name: 'threshold', type: Number, required: false, description: '异常阈值（百分比）', default: 25 })
  @ApiQuery({ name: 'filters', type: String, required: false, description: '字段筛选器 (JSON)' })
  getAnomalies(
    @Query() query: QueryDataDto,
    @Query('threshold') threshold?: string,
  ) {
    return this.biDataService.getAnomalies(
      String(query.shopId),
      query.dashboardType,
      threshold ? Number(threshold) : 25,
      query.startDate,
      query.endDate,
      query.filters,
      query.datasetId,
      query.projectId,
    );
  }

  @Get('detail-records')
  @ApiOperation({ summary: '明细数据记录' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  @ApiQuery({ name: 'sortBy', type: String, required: false, description: '排序字段', default: 'recordDate' })
  @ApiQuery({ name: 'sortOrder', type: String, required: false, enum: ['asc', 'desc'], default: 'desc' })
  @ApiQuery({ name: 'limit', type: Number, required: false, description: '每页数量', default: 50 })
  @ApiQuery({ name: 'offset', type: Number, required: false, description: '偏移量', default: 0 })
  @ApiQuery({ name: 'filters', type: String, required: false, description: '字段筛选器 (JSON)' })
  getDetailRecords(
    @Query() query: QueryDataDto,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: 'asc' | 'desc',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.biDataService.getDetailRecords(
      String(query.shopId),
      query.dashboardType,
      limit ? Number(limit) : 50,
      offset ? Number(offset) : 0,
      query.startDate,
      query.endDate,
      sortBy ?? 'recordDate',
      sortOrder ?? 'desc',
      query.filters,
      query.periodType ?? 'daily',
      query.datasetId,
      query.projectId,
    );
  }

  @Get('meta')
  @ApiOperation({ summary: '看板元数据' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getDashboardMeta(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @Query('datasetId') datasetId?: string,
    @Query('projectId') projectId?: string,
  ) {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    return this.biDataService.getDashboardMeta(shopId, dashboardType, datasetId, projectId);
  }

  @Get('schema')
  @ApiOperation({ summary: '数据模型字段与质量画像' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getAnalysisSchema(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @Query('datasetId') datasetId?: string,
    @Query('projectId') projectId?: string,
  ) {
    if (!shopId) throw new BadRequestException('缺少 shopId 参数');
    if (!dashboardType) throw new BadRequestException('缺少 dashboardType 参数');
    return this.biDataService.getAnalysisSchema(shopId, dashboardType, datasetId, projectId);
  }

  @Post('analyze')
  @ApiOperation({ summary: '自助多维聚合分析' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  analyze(@Body() dto: AnalyzeBiDataDto) {
    return this.biDataService.analyze(dto);
  }
}
