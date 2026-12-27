import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export type UserStatus = 'active' | 'inactive' | 'suspended';

export class CreateUserDto {
  @ApiProperty({ description: '用户名 (唯一)', example: 'admin' })
  @IsString()
  @MinLength(2, { message: '用户名至少 2 位' })
  @MaxLength(50, { message: '用户名最多 50 位' })
  @Matches(/^[a-zA-Z0-9_.-]+$/, {
    message: '用户名只能包含字母、数字、下划线、点和短横线',
  })
  username!: string;

  @ApiProperty({ description: '邮箱 (唯一)', example: 'admin@example.com' })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(100)
  email!: string;

  @ApiProperty({ description: '密码 (至少 8 位)', example: 'Admin@ServHub2026' })
  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(128)
  password!: string;

  @ApiProperty({ description: '名', example: '管理' })
  @IsString()
  @MinLength(1, { message: '名不能为空' })
  @MaxLength(50)
  firstName!: string;

  @ApiProperty({ description: '姓', example: '员' })
  @IsString()
  @MinLength(1, { message: '姓不能为空' })
  @MaxLength(50)
  lastName!: string;

  @ApiPropertyOptional({ description: '头像 URL', example: 'https://example.com/avatar.png' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatar?: string;

  @ApiPropertyOptional({
    description: '状态',
    enum: ['active', 'inactive', 'suspended'],
    default: 'active',
  })
  @IsOptional()
  @IsEnum(['active', 'inactive', 'suspended'], { message: '状态值无效' })
  status?: UserStatus;
}
