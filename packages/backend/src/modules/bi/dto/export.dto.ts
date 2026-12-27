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

const FORMATS = ['xlsx', 'csv', 'json', 'html'] as const;
type ExportFormat = (typeof FORMATS)[number];

function transformArray(value: unknown): string[] | undefined {
  if (value == null || value === '') return undefined;
  if (Array.isArray(value)) return value as string[];
  if (typeof value === 'string') {
    return value.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return undefined;
}

export class ExportDataDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiPropertyOptional({ description: '导出格式', enum: FORMATS, default: 'xlsx' })
  @IsOptional()
  @IsIn(FORMATS)
  format?: ExportFormat = 'xlsx';

  @ApiPropertyOptional({ description: '自定义表头 (逗号分隔或重复参数)' })
  @IsOptional()
  @Transform(({ value }) => transformArray(value))
  @IsArray()
  @IsString({ each: true })
  customHeaders?: string[];

  @ApiPropertyOptional({ description: '开始日期 (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: '结束日期 (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: '筛选条件' })
  @IsOptional()
  @IsArray()
  filters?: import('./query.dto').FieldFilter[];

  @IsOptional()
  @IsString()
  datasetId?: string;

  @ApiPropertyOptional({ description: '项目ID (项目模式；不传则不按项目过滤)' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ description: '通用看板主体维度字段' })
  @IsOptional()
  @IsString()
  dimensionField?: string;
}
