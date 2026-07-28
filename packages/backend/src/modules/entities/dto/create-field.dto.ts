import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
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

// 支持的字段类型
export const FIELD_TYPES = [
  'varchar',
  'text',
  'int',
  'float',
  'bool',
  'date',
  'datetime',
  'enum',
  'multiEnum',
  'email',
  'phone',
  'url',
  'json',
  'link',
  'currency',
  'autoNumber',
  'formula',
] as const;

// enum/multiEnum 选项
export class EnumOptionDto {
  @ApiProperty({ description: '选项值', example: 'open' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  value!: string;

  @ApiProperty({ description: '选项标签', example: '待处理' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  label!: string;

  @ApiPropertyOptional({ description: '颜色', example: '#52c41a' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;
}

export class CreateFieldDto {
  @ApiProperty({ description: '字段名 (小驼峰)', example: 'subject' })
  @IsString()
  @MinLength(2, { message: '字段名至少 2 位' })
  @MaxLength(50, { message: '字段名最多 50 位' })
  @Matches(/^[a-z][a-zA-Z0-9]*$/, {
    message: '字段名必须以小写字母开头, 仅包含字母和数字',
  })
  name!: string;

  @ApiProperty({ description: '字段标签', example: '主题' })
  @IsString()
  @MinLength(1, { message: '字段标签不能为空' })
  @MaxLength(50)
  label!: string;

  @ApiProperty({ description: '字段类型', enum: FIELD_TYPES, example: 'varchar' })
  @IsString()
  type!: string;

  @ApiPropertyOptional({ description: '是否必填', default: false })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: '是否唯一', default: false })
  @IsOptional()
  @IsBoolean()
  isUnique?: boolean;

  @ApiPropertyOptional({ description: '是否可搜索', default: false })
  @IsOptional()
  @IsBoolean()
  isSearchable?: boolean;

  @ApiPropertyOptional({ description: '是否审计', default: false })
  @IsOptional()
  @IsBoolean()
  isAudited?: boolean;

  @ApiPropertyOptional({
    description: '默认值 (JSON)',
    example: '',
  })
  @IsOptional()
  defaultValue?: unknown;

  @ApiPropertyOptional({
    description: '字段选项 (enumOptions / linkEntity / autoNumberPrefix 等)',
    example: { enumOptions: [{ value: 'open', label: '待处理' }] },
  })
  @IsOptional()
  options?: unknown;

  @ApiPropertyOptional({ description: '最大长度' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  maxLength?: number;

  @ApiPropertyOptional({ description: '最小长度' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  minLength?: number;

  @ApiPropertyOptional({ description: '校验正则表达式', example: '^[A-Z]{2}-\\d+$' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  validationPattern?: string;

  @ApiPropertyOptional({ description: '描述' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: '排序序号', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;
}

// 字段重排单项
export class ReorderFieldItemDto {
  @ApiProperty({ description: '字段 ID' })
  @IsString()
  id!: string;

  @ApiProperty({ description: '排序序号' })
  @IsInt()
  @Min(0)
  order!: number;
}

// 字段重排请求体 (支持两种格式: fieldIds 或 items)
export class ReorderFieldsDto {
  @ApiPropertyOptional({ description: '字段 ID 列表 (按顺序排列, 简化格式)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  fieldIds?: string[];

  @ApiPropertyOptional({ description: '字段排序列表 (完整格式)', type: [ReorderFieldItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReorderFieldItemDto)
  items?: ReorderFieldItemDto[];
}
