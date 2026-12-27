import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors, Injectable, CanActivate, ExecutionContext, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PERMISSIONS_KEY, RequiredPermission, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { HrmsManagementService } from './hrms-management.service';
import { HrmsAttendanceService } from './hrms-attendance.service';

@Injectable()
export class HrmsManagementScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const user: AuthenticatedUser = context.switchToHttp().getRequest().user;
    const requirements = this.reflector.getAllAndOverride<RequiredPermission[]>(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);
    const action = requirements?.[0]?.action ?? 'read';
    // 管理后台支持全局（all）与团队（team）两级数据范围；team 级由服务层按「我所在团队成员的员工档案」过滤。
    // 不再按 user.type 排除 API 用户：API 客户的权限完全由 ApiUserScope 决定，
    // 全平台接入（entity='*' / action='*' / scope='all'）同样应能访问这里，否则它就成了通配授权覆盖不到的死角。
    const granted = user.roles.includes('admin') || user.permissions.some(p => (p.entity === 'HrmsManagement' || p.entity === '*') && (p.action === action || p.action === '*') && (p.scope === 'all' || p.scope === 'team'));
    if (!granted) throw new ForbiddenException('人事管理后台需要「团队」或「全部」数据范围：请管理员在「角色权限」编辑页中，为 HrmsManagement 权限项（或角色默认数据范围）把数据范围设为「团队」或「全部」后保存');
    return true;
  }
}

@Controller('hrms/management')
@UseGuards(HrmsManagementScopeGuard)
@RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
export class HrmsManagementController {
  constructor(
    private readonly service: HrmsManagementService,
    private readonly attendanceService: HrmsAttendanceService,
  ) {}
  @Get('snapshot') snapshot(@Query() query: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.snapshot(query, user); }
  @Patch('settings') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  settings(@Body() body: unknown) { return this.service.saveSettings(body); }
  @Post('schedules/generate') @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  generateSchedule(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.generateSchedule(body, user); }
  @Patch('schedules/batch') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  schedules(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.updateSchedules(body, user); }
  @Post('employees/:id/password') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  password(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.resetPassword(id, body, user); }
  @Post('leaves') @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  leave(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.saveLeave(body, undefined, user); }
  @Patch('leaves/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  approveLeave(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.approveLeave(id, body, user.id, user); }
  @Delete('leaves/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'delete' })
  deleteLeave(@Param('id') id: string) { return this.service.deleteLeave(id); }
  @Post('payrolls/generate') @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  generatePayroll(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.generatePayroll(body, user); }
  // 批量清空当月工资草稿（已确认的不动），用于「批量生成草稿」后重新生成
  @Post('payrolls/drafts/clear') @RequirePermissions({ entity: 'HrmsManagement', action: 'delete' })
  clearPayrollDrafts(@Body() body: unknown) { return this.service.clearPayrollDrafts(body); }
  // 全部启用班次：项目/班次左右布局跨项目取数
  @Get('shifts') shifts() { return this.service.allShifts(); }
  // 左侧项目列表的人数/班次数统计
  @Get('projects/summary') projectStats() { return this.service.projectStats(); }
  // 人员-项目绑定：批量改派
  // 人员-账号同步：给历史员工补开账号 / 校正姓名与状态
  @Post('employees/sync-accounts') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  syncAccounts() { return this.service.syncEmployeeAccounts(); }
  // 反向：把系统用户补成人员档案
  @Post('employees/sync-users') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  syncUsers() { return this.service.syncEmployeesFromUsers(); }
  @Post('employees/projects') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  assignProject(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.assignEmployeesProject(body, user); }
  @Patch('payrolls/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  payroll(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.savePayroll(id, body, user); }
  @Post('payrolls/:id/confirm') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  confirm(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) { return this.service.confirmPayroll(id, user); }
  @Post('rules') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  rule(@Body() body: unknown) { return this.service.saveRule(body); }
  // 编辑/删除必须走专用路由：通用 :kind/:id 只处理组织与员工，rules 会落到「未知管理类型」
  @Patch('rules/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  updateRule(@Param('id') id: string, @Body() body: unknown) { return this.service.updateRule(id, body); }
  @Delete('rules/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  removeRule(@Param('id') id: string) { return this.service.deleteRule(id); }
  @Post('performances') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  performance(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.savePerformance(body, user); }
  // 批量录入绩效评分：逐条保存，失败原因汇总返回
  @Post('performances/batch') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  performances(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.savePerformances(body, user); }
  @Post('performances/settle') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  settle(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.settlePerformance(body, user); }
  @Get('attendance/:id/image/:action')
  screenshot(@Param('id') id: string, @Param('action') action: string, @CurrentUser() user: AuthenticatedUser) { return this.service.screenshot(id, action, user); }
  @Get('csv/:kind') @RequirePermissions({ entity: 'HrmsManagement', action: 'export' })
  async csv(@Param('kind') kind: string, @Query() query: Record<string, string>, @Res() response: Response, @CurrentUser() user: AuthenticatedUser) {
    if (query.template === 'true') {
      const csv = await this.service.csv(kind, query, true, user);
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', `attachment; filename="${kind}-template.csv"`);
      response.send(csv);
      return;
    }
    const report = await this.service.exportReport(kind, query, user);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(report.fileName)}"; filename*=UTF-8''${encodeURIComponent(report.fileName)}`);
    response.send(report.buffer);
  }
  @Post('csv/:kind') @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2000000 } }))
  importCsv(@Param('kind') kind: string, @Query() query: unknown, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: AuthenticatedUser) {
    if (!file || !file.originalname.toLowerCase().endsWith('.csv')) throw new BadRequestException('请选择 CSV 文件');
    return this.service.importCsv(kind, file.buffer, query, user);
  }
  // 排班 Excel 导入（竖版「日期+姓名+班次」/ 横版「姓名+日期列」），复用原考勤排班页的导入内核
  @Post('schedules/import') @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  importSchedules(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('请选择排班 Excel 文件');
    return this.attendanceService.importSchedules(file);
  }
  @Get('schedules/import-template') @RequirePermissions({ entity: 'HrmsManagement', action: 'export' })
  async scheduleImportTemplate(@Res() response: Response) {
    const result = await this.attendanceService.createScheduleImportTemplate();
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName)}`);
    response.send(result.buffer);
  }
  @Post(':kind') @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  create(@Param('kind') kind: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.saveOrganization(kind, body, undefined, user); }
  @Patch(':kind/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  update(@Param('kind') kind: string, @Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) { return this.service.saveOrganization(kind, body, id, user); }
  @Delete(':kind/:id') @RequirePermissions({ entity: 'HrmsManagement', action: 'delete' })
  remove(@Param('kind') kind: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) { return this.service.deleteOrganization(kind, id, user); }
}

@Controller('hrms/portal')
export class HrmsPortalController {
  constructor(private readonly service: HrmsManagementService) {}
  @Get() portal(@CurrentUser() user: AuthenticatedUser, @Query('month') month: string) { return this.service.portal(user.id, month); }
  @Post('clock') clock(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) { return this.service.clock(user.id, body); }
  @Post('leaves') async leave(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    const employee = await this.service.employeeForUser(user.id);
    return this.service.saveLeave(body, employee.id, user);
  }
}
