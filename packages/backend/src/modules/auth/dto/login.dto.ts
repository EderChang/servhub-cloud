import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength, MaxLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ description: '用户名', example: 'admin' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  username!: string;

  @ApiProperty({ description: '密码', example: 'Admin@ServHub2026' })
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiProperty({ description: '浏览器设备标识', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  deviceId?: string;

  /**
   * 多租户模式下的租户标识（短码 / 名称 / 租户 ID）。
   * 登录阶段不能只依赖 X-Tenant-Id：部分外层反向代理会丢弃自定义请求头，
   * 导致请求被当成「未指定租户」而反复提示账号存在于多个租户。
   */
  @ApiProperty({ description: '租户标识（短码 / 名称 / ID），多租户登录时用于精确定位账号', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tenantCode?: string;
}
