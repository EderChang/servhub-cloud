import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { DASHBOARD_KEY_PATTERN } from './dashboard-definition.dto';

// 字段类型支持常见的数据语义，统计与筛选按语义大类归一（见 normalizeFieldType）
const FIELD_TYPES = [
  'string',
  'text',
  'number',
  'integer',
  'decimal',
  'percent',
  'currency',
  'date',
  'datetime',
  'time',
  'month',
  'boolean',
  'enum',
  'id',
  'url',
  'email',
  'phone',
] as const;
type FieldType = (typeof FIELD_TYPES)[number];

const CONDITION_TYPES = ['change_percent', 'absolute', 'threshold'] as const;
type ConditionType = (typeof CONDITION_TYPES)[number];

const DIRECTIONS = ['up', 'down', 'both'] as const;
type Direction = (typeof DIRECTIONS)[number];

export class FieldMappingDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiProperty({ description: '源字段名' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  sourceField!: string;

  @ApiProperty({ description: '目标字段名' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  targetField!: string;

  @ApiProperty({ description: '字段类型', enum: FIELD_TYPES })
  @IsString()
  @IsIn(FIELD_TYPES)
  fieldType!: FieldType;

  @ApiPropertyOptional({ description: '格式提示 (如日期格式、数字精度等)' })
  @IsOptional()
  @IsString()
  formatHint?: string;

  @ApiPropertyOptional({ description: '是否必填', default: false })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: '排序', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

export class AnomalyRuleDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiProperty({ description: '字段key' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  fieldKey!: string;

  @ApiProperty({ description: '规则名称' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  ruleName!: string;

  @ApiPropertyOptional({ description: '条件类型', enum: CONDITION_TYPES, default: 'change_percent' })
  @IsOptional()
  @IsIn(CONDITION_TYPES)
  conditionType?: ConditionType = 'change_percent';

  @ApiPropertyOptional({ description: '阈值' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  threshold?: number;

  @ApiPropertyOptional({ description: '异常方向', enum: DIRECTIONS, default: 'both' })
  @IsOptional()
  @IsIn(DIRECTIONS)
  direction?: Direction = 'both';

  @ApiPropertyOptional({ description: '最小值' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  minValue?: number;

  @ApiPropertyOptional({ description: '是否启用', default: true })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional({ description: '排序', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}
