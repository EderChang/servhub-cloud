import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ActivateEmergencyLicenseDto {
  @ApiProperty({ description: '由离线签发工具生成的应急授权码' })
  @IsString()
  @MinLength(64)
  @MaxLength(4096)
  code!: string;
}
