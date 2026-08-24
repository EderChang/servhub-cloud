import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CustomerOperationsService } from './customer-operations.service';
import {
  CreatePerformanceRuleDto,
  CreateQualityInspectionDto,
  CreateQualityTemplateDto,
  CreateRiskRuleDto,
  CreateServiceContractDto,
  CreateServiceProjectDto,
  GeneratePerformanceSettlementsDto,
  OperationsOverviewQueryDto,
  QualityInspectionQueryDto,
  UpdatePerformanceRuleDto,
  UpdatePerformanceSettlementDto,
  UpdateQualityInspectionDto,
  UpdateQualityTemplateDto,
  UpdateRiskEventDto,
  UpdateRiskRuleDto,
  UpdateServiceContractDto,
  UpdateServiceProjectDto,
} from './dto';

@ApiTags('客服运营管理')
@Controller('customer-operations')
export class CustomerOperationsController {
  constructor(private readonly service: CustomerOperationsService) {}

  @Get('overview/shops')
  @ApiOperation({ summary: '运营总览可选 BI 店铺' })
  @RequirePermissions({ entity: 'CustomerOperationsDashboard', action: 'read' })
  overviewShops() {
    return this.service.listOverviewShops();
  }

  @Get('overview')
  @ApiOperation({ summary: '客服运营总览：质检、响应、工单、满意度、风险、人力与工时' })
  @RequirePermissions({ entity: 'CustomerOperationsDashboard', action: 'read' })
  overview(@Query() query: OperationsOverviewQueryDto) {
    return this.service.getOverview(query);
  }

  @Get('overview/mappings')
  @ApiOperation({ summary: '获取店铺客服响应与满意度字段映射' })
  @RequirePermissions({ entity: 'CustomerOperationsDashboard', action: 'read' })
  overviewMappings(@Query('shopId') shopId: string) {
    return this.service.getOverviewMetricMappings(shopId);
  }

  @Patch('overview/mappings/:shopId')
  @ApiOperation({ summary: '保存店铺客服响应与满意度字段映射' })
  @RequirePermissions({ entity: 'CustomerOperationsDashboard', action: 'update' })
  updateOverviewMappings(@Param('shopId') shopId: string, @Body() body: Record<string, unknown>) {
    return this.service.updateOverviewMetricMappings(shopId, body);
  }

  @Get('quality/templates')
  @RequirePermissions({ entity: 'QualityInspection', action: 'read' })
  qualityTemplates() {
    return this.service.listQualityTemplates();
  }

  @Post('quality/templates')
  @RequirePermissions({ entity: 'QualityInspection', action: 'create' })
  createQualityTemplate(
    @Body() dto: CreateQualityTemplateDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.createQualityTemplate(dto, user);
  }

  @Patch('quality/templates/:id')
  @RequirePermissions({ entity: 'QualityInspection', action: 'update' })
  updateQualityTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateQualityTemplateDto,
  ) {
    return this.service.updateQualityTemplate(id, dto);
  }

  @Delete('quality/templates/:id')
  @RequirePermissions({ entity: 'QualityInspection', action: 'delete' })
  deleteQualityTemplate(@Param('id') id: string) {
    return this.service.deleteQualityTemplate(id);
  }

  @Get('quality/inspections')
  @RequirePermissions({ entity: 'QualityInspection', action: 'read' })
  qualityInspections(@Query() query: QualityInspectionQueryDto) {
    return this.service.listQualityInspections(query);
  }

  @Post('quality/inspections')
  @RequirePermissions({ entity: 'QualityInspection', action: 'create' })
  createQualityInspection(
    @Body() dto: CreateQualityInspectionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.createQualityInspection(dto, user);
  }

  @Patch('quality/inspections/:id')
  @RequirePermissions({ entity: 'QualityInspection', action: 'update' })
  updateQualityInspection(
    @Param('id') id: string,
    @Body() dto: UpdateQualityInspectionDto,
  ) {
    return this.service.updateQualityInspection(id, dto);
  }

  @Delete('quality/inspections/:id')
  @RequirePermissions({ entity: 'QualityInspection', action: 'delete' })
  deleteQualityInspection(@Param('id') id: string) {
    return this.service.deleteQualityInspection(id);
  }

  @Get('projects')
  @RequirePermissions({ entity: 'ProjectContract', action: 'read' })
  projects() {
    return this.service.listProjects();
  }

  @Post('projects')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createProject(
    @Body() dto: CreateServiceProjectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.createProject(dto, user);
  }

  @Patch('projects/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateProject(@Param('id') id: string, @Body() dto: UpdateServiceProjectDto) {
    return this.service.updateProject(id, dto);
  }

  @Delete('projects/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteProject(@Param('id') id: string) {
    return this.service.deleteProject(id);
  }

  @Get('contracts')
  @RequirePermissions({ entity: 'ProjectContract', action: 'read' })
  contracts() {
    return this.service.listContracts();
  }

  @Post('contracts')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createContract(
    @Body() dto: CreateServiceContractDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.createContract(dto, user);
  }

  @Patch('contracts/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateContract(@Param('id') id: string, @Body() dto: UpdateServiceContractDto) {
    return this.service.updateContract(id, dto);
  }

  @Delete('contracts/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteContract(@Param('id') id: string) {
    return this.service.deleteContract(id);
  }

  @Get('performance/rules')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'read' })
  performanceRules() {
    return this.service.listPerformanceRules();
  }

  @Post('performance/rules')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'create' })
  createPerformanceRule(@Body() dto: CreatePerformanceRuleDto) {
    return this.service.createPerformanceRule(dto);
  }

  @Patch('performance/rules/:id')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'update' })
  updatePerformanceRule(@Param('id') id: string, @Body() dto: UpdatePerformanceRuleDto) {
    return this.service.updatePerformanceRule(id, dto);
  }

  @Delete('performance/rules/:id')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'delete' })
  deletePerformanceRule(@Param('id') id: string) {
    return this.service.deletePerformanceRule(id);
  }

  @Get('performance/settlements')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'read' })
  settlements(@Query('period') period?: string) {
    return this.service.listSettlements(period);
  }

  @Post('performance/settlements/generate')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'create' })
  generateSettlements(
    @Body() dto: GeneratePerformanceSettlementsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.generateSettlements(dto, user);
  }

  @Patch('performance/settlements/:id')
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'update' })
  updateSettlement(
    @Param('id') id: string,
    @Body() dto: UpdatePerformanceSettlementDto,
  ) {
    return this.service.updateSettlement(id, dto);
  }

  @Get('risk/rules')
  @RequirePermissions({ entity: 'RiskControl', action: 'read' })
  riskRules() {
    return this.service.listRiskRules();
  }

  @Post('risk/rules')
  @RequirePermissions({ entity: 'RiskControl', action: 'create' })
  createRiskRule(
    @Body() dto: CreateRiskRuleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.createRiskRule(dto, user);
  }

  @Patch('risk/rules/:id')
  @RequirePermissions({ entity: 'RiskControl', action: 'update' })
  updateRiskRule(@Param('id') id: string, @Body() dto: UpdateRiskRuleDto) {
    return this.service.updateRiskRule(id, dto);
  }

  @Delete('risk/rules/:id')
  @RequirePermissions({ entity: 'RiskControl', action: 'delete' })
  deleteRiskRule(@Param('id') id: string) {
    return this.service.deleteRiskRule(id);
  }

  @Get('risk/events')
  @RequirePermissions({ entity: 'RiskControl', action: 'read' })
  riskEvents(@Query('status') status?: string) {
    return this.service.listRiskEvents(status);
  }

  @Post('risk/evaluate')
  @RequirePermissions({ entity: 'RiskControl', action: 'update' })
  evaluateRisks(@Query() query: OperationsOverviewQueryDto) {
    return this.service.evaluateRisks(query);
  }

  @Patch('risk/events/:id')
  @RequirePermissions({ entity: 'RiskControl', action: 'update' })
  updateRiskEvent(@Param('id') id: string, @Body() dto: UpdateRiskEventDto) {
    return this.service.updateRiskEvent(id, dto);
  }
}
