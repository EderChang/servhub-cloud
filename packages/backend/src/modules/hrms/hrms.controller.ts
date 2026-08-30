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
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  CreateHrmsBindingDto,
  CreateHrmsEmployeeDto,
  CreateScheduleDto,
  CreateShiftTemplateDto,
  AttendanceRangeQueryDto,
  AttendanceAuditQueryDto,
  HrmsHistoryQueryDto,
  HrmsPredictDto,
  HrmsSourceFieldsQueryDto,
  ReportAttendanceActivityDto,
  UpdateAttendanceStatusDto,
  UpdateAttendanceSettingDto,
  UpdateHrmsBindingDto,
  UpdateHrmsEmployeeDto,
  UpdateHrmsSettingsDto,
  UpdateScheduleDto,
  UpdateShiftTemplateDto,
  UpdateWorkHoursCalculationModeDto,
} from './dto';
import { HrmsService } from './hrms.service';
import { HrmsAttendanceService } from './hrms-attendance.service';

@ApiTags('HRMS')
@Controller('hrms')
export class HrmsController {
  constructor(
    private readonly hrmsService: HrmsService,
    private readonly attendanceService: HrmsAttendanceService,
  ) {}

  @Get('bindings')
  @ApiOperation({ summary: '人力测算数据接入列表' })
  @RequirePermissions(
    { entity: 'HrmsPrediction', action: 'read' },
    { entity: 'HrmsDataSource', action: 'read' },
  )
  listBindings() {
    return this.hrmsService.listBindings();
  }

  @Post('bindings')
  @ApiOperation({ summary: '创建人力测算数据接入项' })
  @RequirePermissions({ entity: 'HrmsDataSource', action: 'create' })
  createBinding(
    @Body() dto: CreateHrmsBindingDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hrmsService.createBinding(dto, user);
  }

  @Patch('bindings/:id')
  @ApiOperation({ summary: '更新人力测算数据接入项' })
  @RequirePermissions({ entity: 'HrmsDataSource', action: 'update' })
  updateBinding(
    @Param('id') id: string,
    @Body() dto: UpdateHrmsBindingDto,
  ) {
    return this.hrmsService.updateBinding(id, dto);
  }

  @Delete('bindings/:id')
  @ApiOperation({ summary: '删除人力测算数据接入项' })
  @RequirePermissions({ entity: 'HrmsDataSource', action: 'delete' })
  deleteBinding(@Param('id') id: string) {
    return this.hrmsService.deleteBinding(id);
  }

  @Post('bindings/:id/sync')
  @ApiOperation({ summary: '同步数据接入项使用的第三方 API' })
  @RequirePermissions({ entity: 'HrmsDataSource', action: 'update' })
  syncBinding(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hrmsService.syncBinding(id, user);
  }

  @Get('source-fields')
  @ApiOperation({ summary: '预览数据来源字段' })
  @RequirePermissions(
    { entity: 'HrmsPrediction', action: 'read' },
    { entity: 'HrmsDataSource', action: 'read' },
  )
  sourceFields(@Query() query: HrmsSourceFieldsQueryDto) {
    return this.hrmsService.getSourceFields(query);
  }

  @Get('history')
  @ApiOperation({ summary: '人力测算历史数据概览' })
  @RequirePermissions({ entity: 'HrmsPrediction', action: 'read' })
  history(@Query() query: HrmsHistoryQueryDto) {
    return this.hrmsService.getHistorySummary(query.dimension ?? 'daily');
  }

  @Post('predict')
  @ApiOperation({ summary: '执行人力测算' })
  @RequirePermissions({ entity: 'HrmsPrediction', action: 'create' })
  predict(
    @Body() dto: HrmsPredictDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hrmsService.predict(dto, user);
  }

  @Get('prediction-runs')
  @ApiOperation({ summary: '最近人力测算记录' })
  @RequirePermissions({ entity: 'HrmsPrediction', action: 'read' })
  predictionRuns() {
    return this.hrmsService.listPredictionRuns();
  }

  @Get('settings')
  @ApiOperation({ summary: '人力测算参数' })
  @RequirePermissions({ entity: 'HrmsPrediction', action: 'read' })
  settings() {
    return this.hrmsService.getSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: '更新人力测算参数' })
  @RequirePermissions({ entity: 'HrmsPrediction', action: 'update' })
  updateSettings(@Body() dto: UpdateHrmsSettingsDto) {
    return this.hrmsService.updateSettings(dto);
  }

  @Get('attendance/me')
  @ApiOperation({ summary: '当前员工签到状态与今日累计工时' })
  attendanceMe(@CurrentUser() user: AuthenticatedUser) {
    return this.attendanceService.getCurrent(user.id);
  }

  @Post('attendance/check-in')
  @ApiOperation({ summary: '员工签到' })
  checkIn(
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.attendanceService.checkIn(user.id, {
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    });
  }

  @Post('attendance/heartbeat')
  @ApiOperation({ summary: '员工在线心跳' })
  heartbeat(@CurrentUser() user: AuthenticatedUser) {
    return this.attendanceService.heartbeat(user.id);
  }

  @Post('attendance/check-out')
  @ApiOperation({ summary: '员工签退' })
  checkOut(
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.attendanceService.checkOut(user.id, 'manual', {
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    });
  }

  @Post('attendance/activity')
  @ApiOperation({ summary: '上报员工页面操作并刷新无操作计时' })
  reportActivity(
    @Body() dto: ReportAttendanceActivityDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.attendanceService.reportActivity(user.id, dto, {
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    });
  }

  @Patch('attendance/status')
  @ApiOperation({ summary: '更新当前考勤状态（小休、饭点、会议、辅导等）' })
  updateAttendanceStatus(
    @Body() dto: UpdateAttendanceStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.attendanceService.updateStatus(user.id, dto.status);
  }

  @Get('attendance/audits')
  @ApiOperation({ summary: '员工操作审计记录' })
  @RequirePermissions({ entity: 'HrmsAudit', action: 'read' })
  operationAudits(@Query() query: AttendanceAuditQueryDto) {
    return this.attendanceService.listOperationAudits(query);
  }

  @Get('attendance/inactivity-settings')
  @ApiOperation({ summary: '无操作自动签退设置' })
  inactivitySettings() {
    return this.attendanceService.getAttendanceSetting();
  }

  @Patch('attendance/inactivity-settings')
  @ApiOperation({ summary: '更新无操作自动签退设置' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'update' })
  updateInactivitySettings(@Body() dto: UpdateAttendanceSettingDto) {
    return this.attendanceService.updateAttendanceSetting(dto);
  }

  @Get('attendance/work-hours-mode')
  @ApiOperation({ summary: '获取工时计算模式' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'read' })
  getWorkHoursMode() {
    return this.attendanceService.getWorkHoursCalculationMode();
  }

  @Put('attendance/work-hours-mode')
  @ApiOperation({ summary: '更新工时计算模式' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'update' })
  updateWorkHoursMode(@Body() dto: UpdateWorkHoursCalculationModeDto) {
    return this.attendanceService.updateWorkHoursCalculationMode(dto);
  }

  @Get('attendance/online')
  @ApiOperation({ summary: '员工在线状态看板' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'read' })
  onlineBoard(@Query('teamId') teamId?: string) {
    return this.attendanceService.getOnlineBoard(teamId);
  }

  @Get('attendance/employees')
  @ApiOperation({ summary: '排班可选员工' })
  @RequirePermissions(
    { entity: 'HrmsAttendance', action: 'read' },
    { entity: 'HrmsAudit', action: 'read' },
  )
  employees() {
    return this.attendanceService.listEmployees();
  }

  @Post('attendance/employees')
  @ApiOperation({ summary: '新增独立排班员工档案' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'create' })
  createEmployee(@Body() dto: CreateHrmsEmployeeDto) {
    return this.attendanceService.createEmployee(dto);
  }

  @Patch('attendance/employees/:id')
  @ApiOperation({ summary: '编辑排班员工档案' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'update' })
  updateEmployee(
    @Param('id') id: string,
    @Body() dto: UpdateHrmsEmployeeDto,
  ) {
    return this.attendanceService.updateEmployee(id, dto);
  }

  @Delete('attendance/employees/:id')
  @ApiOperation({ summary: '停用排班员工档案' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'delete' })
  deleteEmployee(@Param('id') id: string) {
    return this.attendanceService.deleteEmployee(id);
  }

  @Get('attendance/monthly-stats')
  @ApiOperation({ summary: '月度工时统计' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'read' })
  monthlyStats(@Query() query: AttendanceRangeQueryDto) {
    return this.attendanceService.getMonthlyStats(query);
  }

  @Get('attendance/logs')
  @ApiOperation({ summary: '上下线明细' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'read' })
  attendanceLogs(@Query() query: AttendanceRangeQueryDto) {
    return this.attendanceService.listAttendanceLogs(query);
  }

  @Get('attendance/export')
  @ApiOperation({ summary: '导出上下线明细 Excel' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'export' })
  async exportAttendance(
    @Query() query: AttendanceRangeQueryDto,
    @Res() response: Response,
  ) {
    const result = await this.attendanceService.exportAttendanceLogs(query);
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

  @Get('shift-templates')
  @ApiOperation({ summary: '班次模板列表' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'read' })
  shiftTemplates() {
    return this.attendanceService.listShiftTemplates();
  }

  @Post('shift-templates')
  @ApiOperation({ summary: '新增班次模板' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'create' })
  createShiftTemplate(@Body() dto: CreateShiftTemplateDto) {
    return this.attendanceService.createShiftTemplate(dto);
  }

  @Patch('shift-templates/:id')
  @ApiOperation({ summary: '编辑班次模板' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'update' })
  updateShiftTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateShiftTemplateDto,
  ) {
    return this.attendanceService.updateShiftTemplate(id, dto);
  }

  @Delete('shift-templates/:id')
  @ApiOperation({ summary: '删除或停用班次模板' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'delete' })
  deleteShiftTemplate(@Param('id') id: string) {
    return this.attendanceService.deleteShiftTemplate(id);
  }

  @Get('schedules')
  @ApiOperation({ summary: '员工排班列表' })
  @RequirePermissions({ entity: 'HrmsAttendance', action: 'read' })
  schedules(@Query() query: AttendanceRangeQueryDto) {
    return this.attendanceService.listSchedules(query);
  }

  @Post('schedules')
  @ApiOperation({ summary: '新增员工排班' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'create' })
  createSchedule(@Body() dto: CreateScheduleDto) {
    return this.attendanceService.createSchedule(dto);
  }

  @Post('schedules/import')
  @ApiOperation({ summary: '按日期与员工姓名导入排班 Excel' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'create' })
  importSchedules(@UploadedFile() file: Express.Multer.File) {
    return this.attendanceService.importSchedules(file);
  }

  @Get('schedules/import-template')
  @ApiOperation({ summary: '下载排班导入模板' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'export' })
  async scheduleImportTemplate(@Res() response: Response) {
    const result = await this.attendanceService.createScheduleImportTemplate();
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

  @Patch('schedules/:id')
  @ApiOperation({ summary: '编辑员工排班' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'update' })
  updateSchedule(
    @Param('id') id: string,
    @Body() dto: UpdateScheduleDto,
  ) {
    return this.attendanceService.updateSchedule(id, dto);
  }

  @Delete('schedules/:id')
  @ApiOperation({ summary: '删除员工排班' })
  @RequirePermissions({ entity: 'HrmsSchedule', action: 'delete' })
  deleteSchedule(@Param('id') id: string) {
    return this.attendanceService.deleteSchedule(id);
  }
}
