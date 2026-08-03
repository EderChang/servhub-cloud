import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CreateRoleDto, DataScope } from './create-role.dto';

export class UpdateRoleDto implements Partial<Omit<CreateRoleDto, 'isSystem'>> {
  @ApiPropertyOptional({ description: '显示名称', example: '管理员' })
  @IsOptional()
  @IsString()
  @MinLength(1, { message: '显示名称不能为空' })
  @MaxLength(100)
  label?: string;

  @ApiPropertyOptional({ description: '描述', example: '系统管理员角色' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    description: '数据范围',
    enum: ['self', 'team', 'all'],
    nullable: true,
  })
  @IsOptional()
  @IsEnum(['self', 'team', 'all'], { message: '数据范围值无效' })
  dataScope?: DataScope | null;

  // name 字段: 系统预置角色不允许修改, 非 system 角色可修改
  @ApiPropertyOptional({ description: '角色唯一标识 (系统预置角色不可修改)' })
  @IsOptional()
  @IsString()
  @MinLength(2, { message: '角色标识至少 2 位' })
  @MaxLength(50, { message: '角色标识最多 50 位' })
  name?: string;

  @ApiPropertyOptional({ description: '是否系统预置角色' })
  @IsOptional()
  @IsBoolean()
  isSystem?: boolean;
}
