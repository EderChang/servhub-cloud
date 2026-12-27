import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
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
import { CustomerOperationsService } from './customer-operations.service';
import {
  CreateAcceptanceDto,
  CreateMilestoneDto,
  CreatePerformancePlanDto,
  CreatePerformanceRuleDto,
  CreateProjectMemberDto,
  CreateQualityInspectionDto,
  CreateQualityTemplateDto,
  CreateRiskRuleDto,
  CreateServiceContractDto,
  CreateServiceProjectDto,
  CreateTaskDto,
  CreateTimesheetDto,
  GeneratePerformanceSettlementsDto,
  OperationsOverviewQueryDto,
  QualityAnalysisQueryDto,
  QualityExportQueryDto,
  QualityInspectionQueryDto,
  UpdateAcceptanceDto,
  UpdateMilestoneDto,
  UpdatePerformancePlanDto,
  UpdatePerformanceRuleDto,
  UpdatePerformanceSettlementDto,
  UpdateProjectMemberDto,
  UpdateQualityInspectionDto,
  UpdateQualityTemplateDto,
  UpdateRiskEventDto,
  UpdateRiskRuleDto,
  UpdateServiceContractDto,
  UpdateServiceProjectDto,
  UpdateTaskDto,
  UpdateTimesheetDto,
  WorkspaceQueryDto,
} from './dto';

const OPS_READ = [
  { entity: 'QualityInspection', action: 'read' },
  { entity: 'ProjectContract', action: 'read' },
  { entity: 'PerformanceSettlement', action: 'read' },
  { entity: 'RiskControl', action: 'read' },
];
const OPS_UPDATE = [
  { entity: 'QualityInspection', action: 'update' },
  { entity: 'ProjectContract', action: 'update' },
  { entity: 'PerformanceSettlement', action: 'update' },
  { entity: 'RiskControl', action: 'update' },
];

@ApiTags('项目运营管理')
@Controller('customer-operations')
export class CustomerOperationsController {
  constructor(private readonly service: CustomerOperationsService) {}

  // ───────────────────────────────────────────────────────────
  // 项目工作台 / 内嵌 BI 看板绑定
  // ───────────────────────────────────────────────────────────
  @Get('workspace/overview')
  @ApiOperation({ summary: '项目工作台总览：项目/里程碑/任务/验收/工时/质检/风险指标 + 我的任务 + 近期里程碑' })
  @RequirePermissions(...OPS_READ)
  workspaceOverview(@Query() query: WorkspaceQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.getWorkspaceOverview(query, user);
  }

  @Get('workspace/boards')
  @ApiOperation({ summary: '读取各板块内嵌的新 BI 中心看板绑定' })
  @RequirePermissions(...OPS_READ)
  workspaceBoards() {
    return this.service.getWorkspaceBoards();
  }

  @Put('workspace/boards')
  @ApiOperation({ summary: '保存板块内嵌的新 BI 中心看板绑定' })
  @RequirePermissions(...OPS_UPDATE)
  updateWorkspaceBoards(@Body() body: Record<string, unknown>) {
    return this.service.updateWorkspaceBoards(body ?? {});
  }

  // ───────────────────────────────────────────────────────────
  // 质检考核
  // ───────────────────────────────────────────────────────────
  @Get('quality/analysis')
  @ApiOperation({ summary: '质检考核分析：趋势、成员排名、评分维度、环比' })
  @RequirePermissions({ entity: 'QualityInspection', action: 'read' })
  qualityAnalysis(@Query() query: QualityAnalysisQueryDto) {
    return this.service.getQualityAnalysis(query);
  }

  @Get('quality/export')
  @ApiOperation({ summary: '导出质检考核 Excel（明细/汇总/成员排名/维度分析）' })
  @RequirePermissions({ entity: 'QualityInspection', action: 'export' })
  async exportQualityInspections(@Query() query: QualityExportQueryDto, @Res() res: Response) {
    const result = await this.service.exportQualityInspections(query);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(result.content);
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

  // ───────────────────────────────────────────────────────────
  // 项目台账 / 合同台账
  // ───────────────────────────────────────────────────────────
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

  @Get('projects/:id')
  @ApiOperation({ summary: '项目详情：里程碑、任务、成员、工时、验收、质检与统计' })
  @RequirePermissions({ entity: 'ProjectContract', action: 'read' })
  projectDetail(@Param('id') id: string) {
    return this.service.getProjectDetail(id);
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

  // 里程碑
  @Post('projects/:projectId/milestones')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createMilestone(@Param('projectId') projectId: string, @Body() dto: CreateMilestoneDto) {
    return this.service.createMilestone(projectId, dto);
  }

  @Patch('milestones/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateMilestone(@Param('id') id: string, @Body() dto: UpdateMilestoneDto) {
    return this.service.updateMilestone(id, dto);
  }

  @Delete('milestones/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteMilestone(@Param('id') id: string) {
    return this.service.deleteMilestone(id);
  }

  // 任务
  @Post('projects/:projectId/tasks')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createTask(@Param('projectId') projectId: string, @Body() dto: CreateTaskDto) {
    return this.service.createTask(projectId, dto);
  }

  @Patch('tasks/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateTask(@Param('id') id: string, @Body() dto: UpdateTaskDto) {
    return this.service.updateTask(id, dto);
  }

  @Delete('tasks/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteTask(@Param('id') id: string) {
    return this.service.deleteTask(id);
  }

  // 项目成员
  @Post('projects/:projectId/members')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createMember(@Param('projectId') projectId: string, @Body() dto: CreateProjectMemberDto) {
    return this.service.createProjectMember(projectId, dto);
  }

  @Patch('members/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateMember(@Param('id') id: string, @Body() dto: UpdateProjectMemberDto) {
    return this.service.updateProjectMember(id, dto);
  }

  @Delete('members/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteMember(@Param('id') id: string) {
    return this.service.deleteProjectMember(id);
  }

  // 工时
  @Post('projects/:projectId/timesheets')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createTimesheet(@Param('projectId') projectId: string, @Body() dto: CreateTimesheetDto) {
    return this.service.createTimesheet(projectId, dto);
  }

  @Patch('timesheets/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateTimesheet(@Param('id') id: string, @Body() dto: UpdateTimesheetDto) {
    return this.service.updateTimesheet(id, dto);
  }

  @Delete('timesheets/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteTimesheet(@Param('id') id: string) {
    return this.service.deleteTimesheet(id);
  }

  // 交付验收
  @Post('projects/:projectId/acceptances')
  @RequirePermissions({ entity: 'ProjectContract', action: 'create' })
  createAcceptance(@Param('projectId') projectId: string, @Body() dto: CreateAcceptanceDto) {
    return this.service.createAcceptance(projectId, dto);
  }

  @Patch('acceptances/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'update' })
  updateAcceptance(@Param('id') id: string, @Body() dto: UpdateAcceptanceDto) {
    return this.service.updateAcceptance(id, dto);
  }

  @Delete('acceptances/:id')
  @RequirePermissions({ entity: 'ProjectContract', action: 'delete' })
  deleteAcceptance(@Param('id') id: string) {
    return this.service.deleteAcceptance(id);
  }

  // 合同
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

  // ───────────────────────────────────────────────────────────
  // 绩效与结算
  // ───────────────────────────────────────────────────────────
  @Get('performance/plans')
  @ApiOperation({ summary: '绩效方案列表（按团队配置金额与规则组）' })
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'read' })
  performancePlans() {
    return this.service.listPerformancePlans();
  }

  @Post('performance/plans')
  @ApiOperation({ summary: '新增绩效方案' })
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'create' })
  createPerformancePlan(@Body() dto: CreatePerformancePlanDto) {
    return this.service.createPerformancePlan(dto);
  }

  @Patch('performance/plans/:id')
  @ApiOperation({ summary: '编辑绩效方案' })
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'update' })
  updatePerformancePlan(@Param('id') id: string, @Body() dto: UpdatePerformancePlanDto) {
    return this.service.updatePerformancePlan(id, dto);
  }

  @Delete('performance/plans/:id')
  @ApiOperation({ summary: '删除绩效方案' })
  @RequirePermissions({ entity: 'PerformanceSettlement', action: 'delete' })
  deletePerformancePlan(@Param('id') id: string) {
    return this.service.deletePerformancePlan(id);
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

  // ───────────────────────────────────────────────────────────
  // 数据风控
  // ───────────────────────────────────────────────────────────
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
