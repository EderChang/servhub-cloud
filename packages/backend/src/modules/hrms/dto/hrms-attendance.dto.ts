import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

  @ApiPropertyOptional({ enum: EMPLOYMENT_TYPES, default: 'outsourced' })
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

export class AttendanceAuditQueryDto extends AttendanceRangeQueryDto {
  @IsOptional()
  @IsIn(AUDIT_ACTIONS)
  actionType?: (typeof AUDIT_ACTIONS)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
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
