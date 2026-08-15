import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AnalysisQueryDto {
  @ApiPropertyOptional({ description: '开始日期 (YYYY-MM-DD 或 ISO8601)' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: '结束日期 (YYYY-MM-DD 或 ISO8601)' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: '团队 ID' })
  @IsOptional()
  @IsString()
  teamId?: string;
}

export class SliceQueryDto extends AnalysisQueryDto {
  @ApiPropertyOptional({
    description: '分组字段: status / priority / type / assignedTeamId / assignedToId',
  })
  @IsOptional()
  @IsString()
  groupBy?: string;

  @ApiPropertyOptional({
    description: '指标字段: count / responseMins / resolveMins 或自定义字段名',
  })
  @IsOptional()
  @IsString()
  metricField?: string;

  @ApiPropertyOptional({
    description: '聚合方式: sum / count / avg / max / min',
    enum: ['sum', 'count', 'avg', 'max', 'min'],
  })
  @IsOptional()
  @IsEnum(['sum', 'count', 'avg', 'max', 'min'])
  metricCalcType?: 'sum' | 'count' | 'avg' | 'max' | 'min';

  @ApiPropertyOptional({ description: '自定义计算字段 ID' })
  @IsOptional()
  @IsString()
  customFieldId?: string;
}

export class TimeSeriesQueryDto extends AnalysisQueryDto {
  @ApiProperty({
    description: '时间粒度: hourly / daily / weekly / monthly',
    enum: ['hourly', 'daily', 'weekly', 'monthly'],
  })
  @IsEnum(['hourly', 'daily', 'weekly', 'monthly'])
  granularity!: 'hourly' | 'daily' | 'weekly' | 'monthly';
}

export class CreateCustomFieldDto {
  @ApiProperty({ description: '字段名 (唯一标识)' })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: '显示标签' })
  @IsString()
  @MaxLength(200)
  label!: string;

  @ApiProperty({ description: '表达式公式，如 [responseMins] + [resolveMins]' })
  @IsString()
  @MaxLength(2000)
  expression!: string;

  @ApiPropertyOptional({
    description: '返回类型: number / string / boolean',
    enum: ['number', 'string', 'boolean'],
  })
  @IsOptional()
  @IsEnum(['number', 'string', 'boolean'])
  returnType?: string;
}

export class UpdateCustomFieldDto {
  @ApiPropertyOptional({ description: '字段名' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: '显示标签' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string;

  @ApiPropertyOptional({ description: '表达式公式' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  expression?: string;

  @ApiPropertyOptional({
    description: '返回类型: number / string / boolean',
    enum: ['number', 'string', 'boolean'],
  })
  @IsOptional()
  @IsEnum(['number', 'string', 'boolean'])
  returnType?: string;

  @ApiPropertyOptional({ description: '是否启用' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class WorkHoursSettingDto {
  @ApiPropertyOptional({ description: '工作日 (0=周日..6=周六)', type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  workdays?: number[];

  @ApiPropertyOptional({ description: '每日上班时间 HH:mm' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: '时间格式必须为 HH:mm' })
  dailyStartTime?: string;

  @ApiPropertyOptional({ description: '每日下班时间 HH:mm' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: '时间格式必须为 HH:mm' })
  dailyEndTime?: string;

  @ApiPropertyOptional({ description: '每日扣减休息时长（分钟）' })
  @IsOptional()
  @IsInt()
  @Min(0)
  breakMinutes?: number;

  @ApiPropertyOptional({ description: '法定假日 (YYYY-MM-DD)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  holidays?: string[];

  @ApiPropertyOptional({ description: '调休工作日 (YYYY-MM-DD)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  extraWorkdays?: string[];

  @ApiPropertyOptional({ description: '时区' })
  @IsOptional()
  @IsString()
  timezone?: string;
}

export class SaveKpiSettingsDto {
  @ApiProperty({ description: '视图标识: overview / sla / duration / employee / flow / timeseries / slice' })
  @IsString()
  @MaxLength(50)
  viewKey!: string;

  @ApiPropertyOptional({ description: '勾选的关键指标 ID 列表', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  selectedKpis?: string[];

  @ApiPropertyOptional({ description: '指标展示顺序 (ID 列表)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  kpiOrder?: string[];

  @ApiPropertyOptional({
    description:
      '每个指标的阈值与颜色：{ [kpiId]: { good: number, warn: number, goodColor?: string, warnColor?: string, badColor?: string } }',
  })
  @IsOptional()
  thresholds?: Record<string, unknown>;
}

const SLA_TICKET_TYPES = ['question', 'incident', 'problem', 'change', 'complaint'] as const;
const SLA_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

export class CreateSlaPolicyDto {
  @ApiProperty({ description: '策略名称' })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: '工单类型: question/incident/problem/change/complaint，留空=全部', enum: SLA_TICKET_TYPES })
  @IsOptional()
  @IsEnum(SLA_TICKET_TYPES)
  ticketType?: string;

  @ApiPropertyOptional({ description: '优先级: low/medium/high/urgent，留空=全部', enum: SLA_PRIORITIES })
  @IsOptional()
  @IsEnum(SLA_PRIORITIES)
  priority?: string;

  @ApiPropertyOptional({ description: '团队 ID，留空=全局' })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiProperty({ description: '响应时限（分钟）' })
  @IsInt()
  @Min(1)
  responseTargetMins!: number;

  @ApiProperty({ description: '解决时限（分钟）' })
  @IsInt()
  @Min(1)
  resolveTargetMins!: number;

  @ApiPropertyOptional({ description: '是否按工作时间计时', default: true })
  @IsOptional()
  @IsBoolean()
  useWorkHours?: boolean;

  @ApiPropertyOptional({ description: '是否启用', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateSlaPolicyDto {
  @ApiPropertyOptional({ description: '策略名称' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: '工单类型', enum: SLA_TICKET_TYPES })
  @IsOptional()
  @IsEnum(SLA_TICKET_TYPES)
  ticketType?: string;

  @ApiPropertyOptional({ description: '优先级', enum: SLA_PRIORITIES })
  @IsOptional()
  @IsEnum(SLA_PRIORITIES)
  priority?: string;

  @ApiPropertyOptional({ description: '团队 ID' })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional({ description: '响应时限（分钟）' })
  @IsOptional()
  @IsInt()
  @Min(1)
  responseTargetMins?: number;

  @ApiPropertyOptional({ description: '解决时限（分钟）' })
  @IsOptional()
  @IsInt()
  @Min(1)
  resolveTargetMins?: number;

  @ApiPropertyOptional({ description: '是否按工作时间计时' })
  @IsOptional()
  @IsBoolean()
  useWorkHours?: boolean;

  @ApiPropertyOptional({ description: '是否启用' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
