import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('仪表盘')
@ApiBearerAuth('access-token')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('stats')
  @ApiOperation({ summary: '总览统计 (工单总数、按状态分布、今日新增、待处理、我分配的)' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getStats(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getStats(user);
  }

  @Get('tickets-by-status')
  @ApiOperation({ summary: '按状态分组统计' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getTicketsByStatus() {
    return this.dashboardService.getTicketsByStatus();
  }

  @Get('tickets-by-priority')
  @ApiOperation({ summary: '按优先级分组统计' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getTicketsByPriority() {
    return this.dashboardService.getTicketsByPriority();
  }

  @Get('tickets-trend')
  @ApiOperation({ summary: '近 30 天创建趋势' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getTicketsTrend() {
    return this.dashboardService.getTicketsTrend();
  }

  @Get('recent-activities')
  @ApiOperation({ summary: '最近活动' })
  @ApiQuery({ name: 'limit', required: false, description: '返回条数 (默认 20)', type: Number })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getRecentActivities(@Query('limit') limit?: number) {
    return this.dashboardService.getRecentActivities(limit ? Number(limit) : 20);
  }

  @Get('my-tasks')
  @ApiOperation({ summary: '我的待办 (assignedToId = 当前用户)' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getMyTasks(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getMyTasks(user);
  }

  @Get('team-stats')
  @ApiOperation({ summary: '团队统计 (如果用户在团队中)' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getTeamStats(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getTeamStats(user);
  }

  @Get('layout')
  @ApiOperation({ summary: '获取当前用户的首页仪表盘布局' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  getLayout(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getLayout(user.id);
  }

  @Put('layout')
  @ApiOperation({ summary: '保存当前用户的首页仪表盘布局' })
  @RequirePermissions({ entity: 'Dashboard', action: 'read' })
  saveLayout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { widgets?: Array<Record<string, unknown>> },
  ) {
    return this.dashboardService.saveLayout(user.id, body.widgets ?? []);
  }
}
