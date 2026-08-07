import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { DASHBOARD_KEY_PATTERN } from './dashboard-definition.dto';

const SOURCE_TYPES = [
  'feishu_base',
  'feishu_cn',
  'lark_global',
  'tencent_docs',
  'dingtalk_docs',
  'http_api',
  'internal_entity',
] as const;
type SourceType = (typeof SOURCE_TYPES)[number];

export class CreateApiSourceDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiProperty({ description: '数据源类型', enum: SOURCE_TYPES })
  @IsString()
  @IsIn(SOURCE_TYPES)
  sourceType!: SourceType;

  @ApiProperty({ description: '数据源名称' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: '数据源配置' })
  @IsObject()
  config!: Record<string, unknown>;

  @ApiPropertyOptional({ description: '同步字段 JSON' })
  @IsOptional()
  @IsString()
  syncField?: string;

  @ApiPropertyOptional({ description: '是否启用', default: true })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class UpdateApiSourceDto {
  @ApiPropertyOptional({ description: '数据源名称' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: '数据源类型', enum: SOURCE_TYPES })
  @IsOptional()
  @IsString()
  @IsIn(SOURCE_TYPES)
  sourceType?: SourceType;

  @ApiPropertyOptional({ description: '数据源配置' })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ description: '同步字段' })
  @IsOptional()
  @IsString()
  syncField?: string;

  @ApiPropertyOptional({ description: '是否启用' })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}
