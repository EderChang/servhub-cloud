import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { DASHBOARD_KEY_PATTERN } from './dashboard-definition.dto';

export class FieldMappingItemDto {
  @ApiProperty({ description: '源字段名' })
  @IsString()
  sourceField!: string;

  @ApiProperty({ description: '目标字段名' })
  @IsString()
  targetField!: string;
}

export class UploadPreviewDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;
}

export class UploadConfirmDto {
  @ApiProperty({ description: '店铺ID' })
  @IsString()
  shopId!: string;

  @ApiProperty({ description: '看板类型标识' })
  @IsString()
  @Matches(DASHBOARD_KEY_PATTERN)
  dashboardType!: string;

  @ApiProperty({ description: '数据集名称' })
  @IsString()
  datasetName!: string;

  @ApiPropertyOptional({ description: '字段映射配置', type: [FieldMappingItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FieldMappingItemDto)
  fieldMappings?: FieldMappingItemDto[];
}

export class UpdateDataRecordDto {
  @ApiPropertyOptional({ description: '记录日期' })
  @IsOptional()
  @IsDateString()
  recordDate?: string;

  @ApiPropertyOptional({ description: '主体标识' })
  @IsOptional()
  @IsString()
  subjectKey?: string;

  @ApiPropertyOptional({ description: '主体名称' })
  @IsOptional()
  @IsString()
  subjectName?: string;

  @ApiPropertyOptional({ description: '分组维度' })
  @IsOptional()
  @IsString()
  groupKey?: string;

  @ApiPropertyOptional({ description: '动态业务数据', type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}
