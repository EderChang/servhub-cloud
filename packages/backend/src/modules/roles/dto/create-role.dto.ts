import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export type DataScope = 'self' | 'team' | 'all';

export class CreateRoleDto {
  @ApiProperty({ description: '角色唯一标识', example: 'admin' })
  @IsString()
  @MinLength(2, { message: '角色标识至少 2 位' })
  @MaxLength(50, { message: '角色标识最多 50 位' })
  name!: string;

  @ApiProperty({ description: '显示名称', example: '管理员' })
  @IsString()
  @MinLength(1, { message: '显示名称不能为空' })
  @MaxLength(100)
  label!: string;

  @ApiPropertyOptional({ description: '描述', example: '系统管理员角色' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    description:
      '角色级默认数据范围，可留空；留空后由每个权限项单独决定范围',
    enum: ['self', 'team', 'all'],
    nullable: true,
  })
  @IsOptional()
  @IsEnum(['self', 'team', 'all'], { message: '数据范围值无效' })
  dataScope?: DataScope | null;

  @ApiPropertyOptional({
    description: '是否系统预置角色 (创建时通常为 false)',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  isSystem?: boolean;
}
