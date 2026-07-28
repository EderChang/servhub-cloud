import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DASHBOARD_KEY_PATTERN } from './dashboard-definition.dto';

export class LayoutWidgetDto {
  @ApiProperty({ description: '组件ID' })
  @IsString()
  id!: string;

  @ApiPropertyOptional({ description: '组件标题' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: '组件类型' })
  @IsOptional()
  @IsString()
  widgetType?: string;

  @ApiPropertyOptional({ description: '组件配置' })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ description: '位置和大小 {x, y, w, h}' })
  @IsOptional()
  @IsObject()
  position?: Record<string, unknown>;

  @ApiPropertyOptional({ description: '排序', default: 0 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class CreateLayoutDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiProperty({ description: '布局名称' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: '布局配置' })
  @IsOptional()
  @IsObject()
  layout?: Record<string, unknown>;

  @ApiPropertyOptional({ description: '组件列表', type: [LayoutWidgetDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LayoutWidgetDto)
  widgets?: LayoutWidgetDto[];

  @ApiPropertyOptional({ description: '是否默认布局', default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateLayoutDto {
  @ApiPropertyOptional({ description: '布局名称' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: '布局配置' })
  @IsOptional()
  @IsObject()
  layout?: Record<string, unknown>;

  @ApiPropertyOptional({ description: '组件列表', type: [LayoutWidgetDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LayoutWidgetDto)
  widgets?: LayoutWidgetDto[];

  @ApiPropertyOptional({ description: '是否默认布局' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
