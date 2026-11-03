import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class VerifyTwoFactorDto {
  @ApiProperty({ description: '登录第一步返回的挑战 ID' })
  @IsString()
  @MinLength(1)
  challengeId!: string;

  @ApiProperty({ description: '动态验证码 / 邮箱验证码 / 恢复码' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  code!: string;

  @ApiProperty({ description: '验证方式', required: false, enum: ['totp', 'email', 'recovery'] })
  @IsOptional()
  @IsIn(['totp', 'email', 'recovery'])
  method?: 'totp' | 'email' | 'recovery';

  @ApiProperty({ description: '浏览器设备标识', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  deviceId?: string;
}

export class BindConfirmDto {
  @ApiProperty({ description: '登录第一步返回的挑战 ID' })
  @IsString()
  @MinLength(1)
  challengeId!: string;

  @ApiProperty({ description: '验证器 App 中的 6 位动态码' })
  @IsString()
  @MinLength(6)
  @MaxLength(10)
  code!: string;

  @ApiProperty({ description: '浏览器设备标识', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  deviceId?: string;
}

export class ResendEmailCodeDto {
  @ApiProperty({ description: '登录第一步返回的挑战 ID' })
  @IsString()
  @MinLength(1)
  challengeId!: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ description: '用户名或注册邮箱' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  account!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: '用户名或注册邮箱' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  account!: string;

  @ApiProperty({ description: '邮箱收到的 6 位验证码' })
  @IsString()
  @MinLength(4)
  @MaxLength(16)
  code!: string;

  @ApiProperty({ description: '新密码（至少 8 位）' })
  @IsString()
  @MinLength(8, { message: '新密码至少 8 位' })
  @MaxLength(128)
  newPassword!: string;
}

export class AdminResetPasswordDto {
  @ApiProperty({ description: '目标用户 ID' })
  @IsString()
  @MinLength(1)
  userId!: string;

  @ApiProperty({ description: '指定新密码；不填则生成一次性临时密码', required: false })
  @IsOptional()
  @IsString()
  @MinLength(8, { message: '新密码至少 8 位' })
  @MaxLength(128)
  newPassword?: string;
}

export class TwoFactorSetupDto {
  @ApiProperty({ description: '验证方式', enum: ['totp', 'email'] })
  @IsIn(['totp', 'email'])
  method!: 'totp' | 'email';
}

export class TwoFactorActivateDto {
  @ApiProperty({ description: '验证方式', enum: ['totp', 'email'] })
  @IsIn(['totp', 'email'])
  method!: 'totp' | 'email';

  @ApiProperty({ description: '动态码或邮箱验证码' })
  @IsString()
  @MinLength(4)
  @MaxLength(16)
  code!: string;
}

export class PasswordConfirmDto {
  @ApiProperty({ description: '当前登录密码，用于敏感操作二次确认' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}
