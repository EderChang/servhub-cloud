import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SaveLicenseClientKeyDto {
  @ApiProperty({ description: '厂商提供的授权客户端密钥（Client Key），需与官方签名配置指纹一致' })
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  clientKey!: string;
}
