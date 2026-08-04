import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CreateUserDto, UserStatus } from './create-user.dto';

export class UpdateUserDto implements Partial<Omit<CreateUserDto, 'username' | 'email'>> {
  @ApiPropertyOptional({ description: '邮箱 (唯一)', example: 'admin@example.com' })
  @IsOptional()
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(100)
  email?: string;

  @ApiPropertyOptional({ description: '名', example: '管理' })
  @IsOptional()
  @IsString()
  @MinLength(1, { message: '名不能为空' })
  @MaxLength(50)
  firstName?: string;

  @ApiPropertyOptional({ description: '姓', example: '员' })
  @IsOptional()
  @IsString()
  @MinLength(1, { message: '姓不能为空' })
  @MaxLength(50)
  lastName?: string;

  @ApiPropertyOptional({ description: '头像 URL', example: 'https://example.com/avatar.png' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatar?: string;

  @ApiPropertyOptional({ description: '新密码 (至少 8 位；留空表示不修改)' })
  @IsOptional()
  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({
    description: '状态',
    enum: ['active', 'inactive', 'suspended'],
  })
  @IsOptional()
  @IsEnum(['active', 'inactive', 'suspended'], { message: '状态值无效' })
  status?: UserStatus;
}

export class UpdateUserStatusDto {
  @ApiProperty({
    description: '用户状态',
    enum: ['active', 'inactive', 'suspended'],
    example: 'active',
  })
  @IsEnum(['active', 'inactive', 'suspended'], { message: '状态值无效' })
  status!: UserStatus;
}

export class AssignUserRolesDto {
  @ApiPropertyOptional({
    description: '角色 ID 列表 (整体替换)',
    type: [String],
    example: ['role_id_1', 'role_id_2'],
  })
  @IsOptional()
  @IsString({ each: true })
  roleIds?: string[];
}

export class AssignUserTeamsDto {
  @ApiPropertyOptional({
    description: '团队成员列表 (整体替换)',
    type: 'array',
    example: [{ teamId: 'team_id_1', role: 'member' }],
  })
  @IsOptional()
  teams?: Array<{
    teamId: string;
    role?: 'member' | 'leader';
  }>;
}
