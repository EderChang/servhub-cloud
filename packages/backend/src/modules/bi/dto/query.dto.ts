import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { DASHBOARD_KEY_PATTERN } from './dashboard-definition.dto';

const PERIOD_TYPES = ['daily', 'weekly', 'monthly'] as const;
type PeriodType = (typeof PERIOD_TYPES)[number];

function transformArray(value: unknown): string[] | undefined {
  if (value == null || value === '') return undefined;
  if (Array.isArray(value)) return value as string[];
  if (typeof value === 'string') {
    return value.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return undefined;
}

export interface FieldFilter {
  field: string;
  operator: 'eq' | 'ne' | 'gt' | 'lt' | 'gte' | 'lte' | 'in' | 'contains';
  value: string | number | string[];
}

function transformFilters(value: unknown): FieldFilter[] | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) return value as FieldFilter[];
  return undefined;
}

export class QueryDataDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiPropertyOptional({ description: '周期类型', enum: PERIOD_TYPES, default: 'daily' })
  @IsOptional()
  @IsIn(PERIOD_TYPES)
  periodType?: PeriodType = 'daily';

  @ApiPropertyOptional({ description: '开始日期 (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: '结束日期 (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: '主体key' })
  @IsOptional()
  @IsString()
  subjectKey?: string;

  @ApiPropertyOptional({ description: '分组字段key' })
  @IsOptional()
  @IsString()
  groupKey?: string;

  @ApiPropertyOptional({ description: '指标字段列表 (逗号分隔或重复参数)' })
  @IsOptional()
  @Transform(({ value }) => transformArray(value))
  @IsArray()
  @IsString({ each: true })
  metricFields?: string[];

  @ApiPropertyOptional({
    description: '字段筛选器 (JSON数组: [{field,operator,value}])',
    type: String,
  })
  @IsOptional()
  @Transform(({ value }) => transformFilters(value))
  filters?: FieldFilter[];

  @ApiPropertyOptional({ description: '数据集ID (不传则查当前看板下所有数据集)' })
  @IsOptional()
  @IsString()
  datasetId?: string;

  @ApiPropertyOptional({ description: '项目ID (项目模式；不传则不按项目过滤)' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({
    description: '通用看板的主体维度字段名（任意数据列）；不传时沿用运营=店铺、成员=成员的内置口径',
  })
  @IsOptional()
  @IsString()
  dimensionField?: string;
}
