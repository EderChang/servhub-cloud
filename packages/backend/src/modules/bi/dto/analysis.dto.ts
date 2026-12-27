import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { DASHBOARD_KEY_PATTERN } from './dashboard-definition.dto';
import type { FieldFilter } from './query.dto';

export const BI_ANALYSIS_AGGREGATIONS = [
  'sum',
  'avg',
  'count',
  'distinct_count',
  'max',
  'min',
] as const;

export type BiAnalysisAggregation = (typeof BI_ANALYSIS_AGGREGATIONS)[number];

export class BiAnalysisMetricDto {
  @ApiProperty({ description: '指标字段，__rows 表示记录数' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  field!: string;

  @ApiProperty({ description: '聚合方式', enum: BI_ANALYSIS_AGGREGATIONS })
  @IsIn(BI_ANALYSIS_AGGREGATIONS)
  aggregation!: BiAnalysisAggregation;

  @ApiPropertyOptional({ description: '结果列别名' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  alias?: string;
}
export class AnalyzeBiDataDto {
  @ApiProperty({ description: '店铺 ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiPropertyOptional({ description: '数据集 ID；不传时分析当前看板全部已完成数据集' })
  @IsOptional()
  @IsString()
  datasetId?: string;

  @ApiPropertyOptional({ description: '项目 ID；项目模式下只统计该项目下店铺的数据' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ description: '通用看板主体维度字段（任意数据列）' })
  @IsOptional()
  @IsString()
  dimensionField?: string;

  @ApiPropertyOptional({ description: '开始日期 YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: '结束日期 YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: '分组维度，最多 3 个', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  dimensions?: string[];

  @ApiProperty({ description: '聚合指标，最多 8 个', type: [BiAnalysisMetricDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => BiAnalysisMetricDto)
  metrics!: BiAnalysisMetricDto[];

  @ApiPropertyOptional({ description: '字段筛选条件' })
  @IsOptional()
  @IsArray()
  filters?: FieldFilter[];

  @ApiPropertyOptional({ description: '日期维度粒度', enum: ['daily', 'weekly', 'monthly'] })
  @IsOptional()
  @IsIn(['daily', 'weekly', 'monthly'])
  dateGranularity?: 'daily' | 'weekly' | 'monthly' = 'daily';

  @ApiPropertyOptional({ description: '排序结果列' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orderBy?: string;

  @ApiPropertyOptional({ description: '排序方向', enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  orderDir?: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({ description: '最多返回行数', default: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number = 200;
}
