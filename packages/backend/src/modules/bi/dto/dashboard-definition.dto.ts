import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsHexColor,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const DASHBOARD_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,39}$/;

export class DashboardMetricDto {
  @ApiProperty({ description: '指标字段' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  field!: string;

  @ApiProperty({ description: '指标显示名称' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title!: string;

  @ApiPropertyOptional({ description: '指标颜色' })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({ description: '字段别名' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  aliases?: string[];

  @ApiPropertyOptional({
    description: '纵览卡片计算方式',
    enum: ['sum', 'avg', 'count', 'max', 'min'],
    default: 'sum',
  })
  @IsOptional()
  @IsIn(['sum', 'avg', 'count', 'max', 'min'])
  aggregation?: 'sum' | 'avg' | 'count' | 'max' | 'min';

  @ApiPropertyOptional({ description: '是否在数据纵览中显示', default: true })
  @IsOptional()
  @IsBoolean()
  showInOverview?: boolean;
}

export class CreateDashboardDefinitionDto {
  @ApiProperty({ description: '看板唯一标识，例如 inventory' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN, {
    message: '看板标识必须以小写字母开头，仅包含小写字母、数字、下划线或短横线',
  })
  key!: string;

  @ApiProperty({ description: '看板名称' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ description: '看板说明' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional({ description: '图标标识', default: 'bar-chart' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: '主题色', default: '#1677ff' })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({ description: '默认主指标字段' })
  @IsOptional()
  @IsString()
  primaryMetric?: string;

  @ApiPropertyOptional({ description: '默认 KPI 指标配置' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DashboardMetricDto)
  metrics?: DashboardMetricDto[];

  @ApiPropertyOptional({ description: '是否启用', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateDashboardDefinitionDto {
  @ApiPropertyOptional({ description: '看板名称' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name?: string;

  @ApiPropertyOptional({ description: '看板说明' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional({ description: '图标标识' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: '主题色' })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({ description: '默认主指标字段' })
  @IsOptional()
  @IsString()
  primaryMetric?: string;

  @ApiPropertyOptional({ description: '默认 KPI 指标配置' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DashboardMetricDto)
  metrics?: DashboardMetricDto[];

  @ApiPropertyOptional({ description: '是否启用' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
