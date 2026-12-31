import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DomainLoginDto {
  @ApiProperty({ description: '域账号（可带 CORP\\ 前缀或 @domain 后缀）', example: 'zhangsan' })
  @IsString()
  @MaxLength(128)
  username!: string;

  @ApiProperty({ description: '域密码（仅用于向域控制器校验，不落库）', example: 'Zhang@12345' })
  @IsString()
  @MaxLength(256)
  password!: string;

  @ApiProperty({ description: '登录域名（可选，兼容域账号里的前缀）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  domain?: string;

  @ApiProperty({ description: '设备标识，用于会话与设备绑定', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  deviceId?: string;
}
