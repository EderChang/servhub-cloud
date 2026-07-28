import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export type PermissionAction =
  | 'create'
  | 'read'
  | 'update'
  | 'delete'
  | 'export'
  | 'assign'
  | 'share';

export type PermissionScope = 'self' | 'team' | 'all';

export class PermissionItemDto {
  @ApiProperty({ description: '实体名称', example: 'Ticket' })
  @IsString()
  @MinLength(1, { message: '实体名称不能为空' })
  @MaxLength(100)
  entity!: string;

  @ApiProperty({
    description: '操作',
    enum: ['create', 'read', 'update', 'delete', 'export', 'assign', 'share'],
    example: 'read',
  })
  @IsEnum(['create', 'read', 'update', 'delete', 'export', 'assign', 'share'], {
    message: '操作类型无效',
  })
  action!: PermissionAction;

  @ApiPropertyOptional({
    description: '作用范围',
    enum: ['self', 'team', 'all'],
    default: 'self',
  })
  @IsOptional()
  @IsEnum(['self', 'team', 'all'], { message: '范围值无效' })
  scope?: PermissionScope;
}

export class SetPermissionsDto {
  @ApiProperty({
    description: '完整权限列表 (整体替换)',
    type: [PermissionItemDto],
    example: [
      { entity: 'Ticket', action: 'read', scope: 'all' },
      { entity: 'Ticket', action: 'create', scope: 'team' },
    ],
  })
  @IsArray()
  @ArrayMinSize(0)
  @ValidateNested({ each: true })
  @Type(() => PermissionItemDto)
  permissions!: PermissionItemDto[];
}
