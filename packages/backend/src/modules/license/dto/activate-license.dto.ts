import { IsString, IsOptional, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ActivateLicenseDto {
  @ApiProperty({ description: '激活码', example: 'ABCD-1234-EFGH-5678' })
  @IsString()
  @MinLength(4)
  @MaxLength(100)
  code!: string;

  @ApiProperty({ description: '设备信息（可选）', required: false })
  @IsOptional()
  @IsString()
  deviceInfo?: string;
}
