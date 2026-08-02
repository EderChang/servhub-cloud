import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength, MaxLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ description: '用户名', example: 'admin' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  username!: string;

  @ApiProperty({ description: '密码', example: 'admin@123456' })
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiProperty({ description: '浏览器设备标识', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  deviceId?: string;
}
