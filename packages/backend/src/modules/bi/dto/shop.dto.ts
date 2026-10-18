import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

const PLATFORMS = ['tmall', 'taobao', 'jd', 'pdd', 'douyin', 'other'] as const;
type Platform = (typeof PLATFORMS)[number];

export class CreateShopDto {
  @ApiPropertyOptional({ description: '所属项目ID（HRMS 项目）' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiProperty({ description: '店铺名称' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: '店铺唯一标识' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  shopKey!: string;

  @ApiProperty({ description: '平台', enum: PLATFORMS })
  @IsString()
  @IsIn(PLATFORMS)
  platform!: Platform;

  @ApiPropertyOptional({ description: '状态', default: 'active' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: '店铺配置' })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

export class UpdateShopDto {
  @ApiPropertyOptional({ description: '所属项目ID（HRMS 项目，传 null 解除关联）' })
  @IsOptional()
  @IsString()
  projectId?: string | null;

  @ApiPropertyOptional({ description: '店铺名称' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: '平台', enum: PLATFORMS })
  @IsOptional()
  @IsString()
  @IsIn(PLATFORMS)
  platform?: Platform;

  @ApiPropertyOptional({ description: '状态' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: '店铺配置' })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}
