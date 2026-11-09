import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** 与 BiShop.platform 保持一致 */
const PLATFORMS = ['tmall', 'taobao', 'jd', 'pdd', 'douyin', 'other'] as const;

export class IngestPeriodDto {
  @ApiProperty({ description: '统计起始日 YYYY-MM-DD', example: '2026-11-02' })
  @IsString()
  start!: string;

  @ApiProperty({ description: '统计截止日 YYYY-MM-DD', example: '2026-11-08' })
  @IsString()
  end!: string;
}

/**
 * 采集器（shop-insight）回传的通用结构。
 *
 * 一个「分组」在 servhub 里对应一个承载店铺（shopKey = group:<group>），
 * 分组下的多个真实店铺作为数据里的「店铺」维度存在，不单独建 BiShop。
 */
export class IngestDatasetDto {
  @ApiProperty({ description: '采集分组标识（同一分组合并成一个承载店铺）', example: 'ufeel' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  group!: string;

  @ApiPropertyOptional({ description: '分组显示名，默认同 group' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  groupName?: string;

  @ApiPropertyOptional({
    description: '平台代码，默认 douyin',
    enum: PLATFORMS,
  })
  @IsOptional()
  @IsIn(PLATFORMS as unknown as string[])
  platform?: (typeof PLATFORMS)[number];

  @ApiPropertyOptional({ description: '挂到指定项目（HRMS 项目ID）' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiProperty({ description: '本次数据的统计区间', type: IngestPeriodDto })
  @IsObject()
  @ValidateNested()
  @Type(() => IngestPeriodDto)
  period!: IngestPeriodDto;

  @ApiPropertyOptional({ description: '是否覆盖同区间旧数据，默认 true' })
  @IsOptional()
  @IsBoolean()
  replace?: boolean;

  @ApiProperty({
    description: '数据行。店铺汇总每行含 date/店铺/各指标；客服汇总每行含 店铺/客服昵称/各指标',
    type: 'array',
    items: { type: 'object' },
  })
  @IsArray()
  rows!: Record<string, unknown>[];
}
