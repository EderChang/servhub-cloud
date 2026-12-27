import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GLOBAL_AUDIT_ACTIONS } from '../../audit/operation-audit.constants';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const SCHEDULE_STATUSES = ['scheduled', 'completed', 'cancelled'] as const;
const EMPLOYMENT_TYPES = ['internal', 'outsourced'] as const;
export const ATTENDANCE_STATUSES = ['online', 'away', 'break', 'lunch', 'meeting', 'coaching', 'training', 'offline'] as const;

export class UpdateAttendanceStatusDto {
  @IsIn(ATTENDANCE_STATUSES)
  status!: (typeof ATTENDANCE_STATUSES)[number];
}

export class CreateHrmsEmployeeDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  employeeNo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ enum: EMPLOYMENT_TYPES, default: 'internal' })
  @IsOptional()
  @IsIn(EMPLOYMENT_TYPES)
  employmentType?: (typeof EMPLOYMENT_TYPES)[number];
}

export class UpdateHrmsEmployeeDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  employeeNo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string | null;

  @IsOptional()
  @IsIn(EMPLOYMENT_TYPES)
  employmentType?: (typeof EMPLOYMENT_TYPES)[number];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateShiftTemplateDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @ApiProperty({ example: '09:00' })
  @Matches(TIME_PATTERN)
  startTime!: string;

  @ApiProperty({ example: '18:00' })
  @Matches(TIME_PATTERN)
  endTime!: string;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(480)
  breakMinutes?: number;

  @ApiPropertyOptional({ default: '#1677ff' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: '所属项目；留空表示公共班次，可用于任意项目' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ description: '休息班次不参与覆盖计算' })
  @IsOptional()
  @IsBoolean()
  isRest?: boolean;
}

export class UpdateShiftTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @Matches(TIME_PATTERN)
  startTime?: string;

  @IsOptional()
  @Matches(TIME_PATTERN)
  endTime?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(480)
  breakMinutes?: number;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  projectId?: string | null;

  @IsOptional()
  @IsBoolean()
  isRest?: boolean;
}

export class CreateScheduleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ description: '兼容旧版账号员工参数' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty()
  @IsString()
  shiftTemplateId!: string;

  @ApiProperty({ example: '2026-07-27' })
  @IsDateString()
  workDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  expectedMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class UpdateScheduleDto {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsString()
  shiftTemplateId?: string;

  @IsOptional()
  @IsDateString()
  workDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  expectedMinutes?: number;

  @IsOptional()
  @IsIn(SCHEDULE_STATUSES)
  status?: (typeof SCHEDULE_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class AttendanceRangeQueryDto {
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsString()
  month?: string;

  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsString()
  teamId?: string;
}

const AUDIT_ACTIONS = [
  'page_view',
  'interaction',
  'check_in',
  'recheck_in',
  'check_out',
  'inactivity_checkout',
] as const;

/** 员工操作日志查询范围：attendance=页面访问与考勤行为，global=全局操作审计（后端自动记录） */
export const AUDIT_SCOPES = ['all', 'attendance', 'global'] as const;
export type AuditScope = (typeof AUDIT_SCOPES)[number];

/** 查询接口 actionType 同时接受考勤行为与全局操作审计两类动作 */
const ALL_AUDIT_ACTIONS = [...AUDIT_ACTIONS, ...GLOBAL_AUDIT_ACTIONS] as const;

export class ReportAttendanceActivityDto {
  @ApiProperty({ enum: AUDIT_ACTIONS })
  @IsIn(AUDIT_ACTIONS)
  actionType!: (typeof AUDIT_ACTIONS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  route?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  target?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  metadata?: string;
}

export const AUDIT_RESULTS = ['success', 'failed'] as const;
export type AuditResult = (typeof AUDIT_RESULTS)[number];

export class AttendanceAuditQueryDto extends AttendanceRangeQueryDto {
  @IsOptional()
  @IsIn(ALL_AUDIT_ACTIONS)
  actionType?: (typeof ALL_AUDIT_ACTIONS)[number];

  @ApiPropertyOptional({ enum: AUDIT_SCOPES, description: '记录范围：all=全部，attendance=页面与考勤，global=全局操作审计' })
  @IsOptional()
  @IsIn(AUDIT_SCOPES)
  scope?: AuditScope;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({ description: '页码，从 1 开始（与 pageSize 配合做服务端分页）' })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: '每页条数（1-200），未传时沿用 limit 或默认 30' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;

  @ApiPropertyOptional({ description: '关键字：员工姓名 / 账号 / 请求路径 / 操作对象 / IP / 详情内容' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({ enum: AUDIT_RESULTS, description: '操作结果：success=成功，failed=失败' })
  @IsOptional()
  @IsIn(AUDIT_RESULTS)
  result?: AuditResult;

  @ApiPropertyOptional({ description: '业务模块中文名（如：运营管理 / HRMS 人力 / 系统设置）' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  module?: string;
}

export class UpdateAttendanceSettingDto {
  @ApiProperty({ minimum: 1, maximum: 480, default: 15 })
  @IsInt()
  @Min(1)
  @Max(480)
  inactivityMinutes!: number;
}

export const WORK_HOURS_CALCULATION_MODES = ['session_based', 'first_last_check'] as const;
export type WorkHoursCalculationMode = (typeof WORK_HOURS_CALCULATION_MODES)[number];

export class UpdateWorkHoursCalculationModeDto {
  @ApiProperty({ enum: WORK_HOURS_CALCULATION_MODES, description: '工时计算模式：session_based=会话累计模式，first_last_check=首末次签入签出模式' })
  @IsIn(WORK_HOURS_CALCULATION_MODES)
  mode!: WorkHoursCalculationMode;
}
