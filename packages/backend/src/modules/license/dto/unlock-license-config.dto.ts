import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class UnlockLicenseConfigDto {
  @ApiProperty({ description: '厂商维护口令', writeOnly: true })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  maintenancePassword!: string;
}
