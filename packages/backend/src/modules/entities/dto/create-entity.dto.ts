import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  ValidateIf,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateEntityDto {
  @ApiProperty({ description: '实体唯一标识 (大驼峰)', example: 'Ticket' })
  @IsString()
  @MinLength(2, { message: '名称至少 2 位' })
  @MaxLength(50, { message: '名称最多 50 位' })
  @Matches(/^[A-Z][a-zA-Z0-9]*$/, {
    message: '名称必须以大写字母开头, 仅包含字母和数字',
  })
  name!: string;

  @ApiProperty({ description: '显示标签', example: '工单' })
  @IsString()
  @MinLength(1, { message: '标签不能为空' })
  @MaxLength(50)
  label!: string;

  @ApiPropertyOptional({ description: '单数标签, 未提供时默认使用 label', example: '工单' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  labelSingular?: string;

  @ApiPropertyOptional({ description: '复数标签, 未提供时默认使用 label', example: '工单' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  labelPlural?: string;

  @ApiPropertyOptional({ description: '描述' })
  @IsOptional()
  @IsString()
  @MaxLength(50000)
  description?: string;

  @ApiPropertyOptional({ description: '图标标识', example: 'ticket' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  icon?: string;

  @ApiPropertyOptional({ description: '主题色', example: '#1890ff' })
  @IsOptional()
  @ValidateIf((o) => o.color !== null)
  @IsString()
  @MaxLength(20)
  color?: string | null;

  @ApiPropertyOptional({ description: '是否激活', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: '实体选项配置 (JSON)' })
  @IsOptional()
  options?: Record<string, unknown>;
}
