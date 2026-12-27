import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { HrmsExtrasService } from './hrms-extras.service';

/**
 * HRMS 扩展能力：员工档案/合同/异动、考勤申请与申诉、假期余额、节假日、月结、
 * 合规薪酬配置与工资条确认、绩效过程评估。权限统一挂在 HrmsManagement 上，
 * 员工自助接口只允许操作当前登录账号绑定员工的数据。
 */
@ApiTags('HRMS 扩展')
@ApiBearerAuth('access-token')
@Controller('hrms')
export class HrmsExtrasController {
  constructor(private readonly service: HrmsExtrasService) {}

  // ─────────────────────────── 员工自助 ───────────────────────────
  @Get('self/summary')
  @ApiOperation({ summary: '员工自助汇总：假期余额、考勤申请/申诉、工资条、合同、节假日' })
  selfSummary(@CurrentUser() user: AuthenticatedUser, @Query('month') month?: string) {
    return this.service.selfSummary(user, month);
  }

  @Post('self/attendance-requests')
  @ApiOperation({ summary: '提交考勤申请（加班/补卡/出差/外勤）' })
  selfCreateRequest(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.service.selfCreateRequest(user, body);
  }

  @Post('self/attendance-requests/:id/cancel')
  @ApiOperation({ summary: '撤回答疑中的考勤申请' })
  selfCancelRequest(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.cancelAttendanceRequest(id, user);
  }

  @Post('self/attendance-appeals')
  @ApiOperation({ summary: '提交考勤异常申诉' })
  selfCreateAppeal(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.service.selfCreateAppeal(user, body);
  }

  @Post('self/payslips/:id/acknowledge')
  @ApiOperation({ summary: '确认已发布的工资条' })
  selfAcknowledgePayslip(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.selfAcknowledgePayslip(user, id);
  }

  // ─────────────────────────── 员工档案 / 合同 / 异动 ───────────────────────────
  @Get('extras/profile/:employeeId')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  getProfile(@Param('employeeId') employeeId: string) {
    return this.service.getProfile(employeeId);
  }

  @Patch('extras/profile/:employeeId')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  updateProfile(@Param('employeeId') employeeId: string, @Body() body: unknown) {
    return this.service.updateProfile(employeeId, body);
  }

  @Post('extras/employees/:employeeId/contracts')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  createContract(@Param('employeeId') employeeId: string, @Body() body: unknown) {
    return this.service.saveContract(employeeId, body);
  }

  @Patch('extras/employees/:employeeId/contracts/:id')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  updateContract(@Param('employeeId') employeeId: string, @Param('id') id: string, @Body() body: unknown) {
    return this.service.saveContract(employeeId, body, id);
  }

  @Delete('extras/employees/:employeeId/contracts/:id')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'delete' })
  deleteContract(@Param('employeeId') employeeId: string, @Param('id') id: string) {
    return this.service.deleteContract(employeeId, id);
  }

  @Post('extras/employees/:employeeId/changes')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  addChange(@Param('employeeId') employeeId: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) {
    return this.service.addChange(employeeId, body, user?.id);
  }

  @Post('extras/employees/:employeeId/regularize')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  regularize(@Param('employeeId') employeeId: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) {
    return this.service.regularize(employeeId, body, user?.id);
  }

  @Post('extras/employees/:employeeId/terminate')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  terminate(@Param('employeeId') employeeId: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) {
    return this.service.terminate(employeeId, body, user?.id);
  }

  // ─────────────────────────── 考勤申请与申诉 ───────────────────────────
  @Get('extras/attendance-requests')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  listRequests(@Query('month') month?: string, @Query('status') status?: string, @Query('employeeId') employeeId?: string) {
    return this.service.listAttendanceRequests({ month, status, employeeId });
  }

  @Post('extras/attendance-requests')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  createRequest(@Body() body: unknown & { employeeId?: string }) {
    const employeeId = String(body?.employeeId ?? '');
    if (!employeeId) throw new BadRequestException('请选择员工');
    return this.service.createAttendanceRequest(employeeId, body);
  }

  @Patch('extras/attendance-requests/:id/decide')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  decideRequest(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) {
    return this.service.decideAttendanceRequest(id, body, user);
  }

  @Get('extras/attendance-appeals')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  listAppeals(@Query('status') status?: string, @Query('employeeId') employeeId?: string) {
    return this.service.listAppeals({ status, employeeId });
  }

  @Patch('extras/attendance-appeals/:id/decide')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  decideAppeal(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthenticatedUser) {
    return this.service.decideAppeal(id, body, user);
  }

  // ─────────────────────────── 假期余额 / 节假日 / 月结 ───────────────────────────
  @Get('extras/leave-balances')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  leaveBalances(@Query('year') year?: string) {
    return this.service.listLeaveBalances(year ? Number(year) : new Date().getFullYear());
  }

  @Put('extras/leave-balances')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  setLeaveBalance(@Body() body: unknown) {
    return this.service.setLeaveBalance(body);
  }

  @Post('extras/leave-balances/generate')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  generateLeaveBalances(@Body() body: unknown) {
    return this.service.generateLeaveBalances(body);
  }

  @Get('extras/holidays')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  holidays(@Query('year') year?: string) {
    return this.service.listHolidays(year ? Number(year) : new Date().getFullYear());
  }

  @Post('extras/holidays')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  createHoliday(@Body() body: unknown) {
    return this.service.createHoliday(body);
  }

  @Delete('extras/holidays/:id')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'delete' })
  deleteHoliday(@Param('id') id: string) {
    return this.service.deleteHoliday(id);
  }

  @Get('extras/month-locks')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  monthLocks() {
    return this.service.listMonthLocks();
  }

  @Post('extras/month-locks/:month/lock')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  lockMonth(@Param('month') month: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.lockMonth(month, user);
  }

  @Delete('extras/month-locks/:month')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  unlockMonth(@Param('month') month: string) {
    return this.service.unlockMonth(month);
  }

  // ─────────────────────────── 薪酬配置 / 发放 / 绩效过程 ───────────────────────────
  @Get('extras/payroll-config')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'read' })
  payrollConfig() {
    return this.service.getPayrollConfig();
  }

  @Put('extras/payroll-config')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  updatePayrollConfig(@Body() body: unknown) {
    return this.service.updatePayrollConfig(body);
  }

  @Post('extras/payrolls/:id/pay')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  payPayroll(@Param('id') id: string) {
    return this.service.markPayrollPaid(id);
  }

  @Post('extras/performance-reviews')
  @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  performanceReview(@Body() body: unknown) {
    return this.service.savePerformanceReview(body);
  }
}
