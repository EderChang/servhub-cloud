import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const SOURCE_KINDS = [
  'bi_dashboard',
  'external_api',
  'feishu',
  'dingtalk',
  'api',
] as const;
const METRIC_ROLES = ['business', 'reception', 'combined'] as const;
const SHOP_SCOPES = ['all', 'selected'] as const;
const DIMENSIONS = ['daily', 'weekly', 'monthly'] as const;

export class CreateHrmsBindingDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ enum: SOURCE_KINDS })
  @IsIn(SOURCE_KINDS)
  sourceKind!: (typeof SOURCE_KINDS)[number];

  @ApiProperty({ enum: METRIC_ROLES })
  @IsIn(METRIC_ROLES)
  metricRole!: (typeof METRIC_ROLES)[number];

  @ApiPropertyOptional({ enum: SHOP_SCOPES, default: 'all' })
  @IsOptional()
  @IsIn(SHOP_SCOPES)
  shopScope?: (typeof SHOP_SCOPES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dashboardType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  apiSourceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dateField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  brandField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  salesField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ordersField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  receptionField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class UpdateHrmsBindingDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(SOURCE_KINDS)
  sourceKind?: (typeof SOURCE_KINDS)[number];

  @IsOptional()
  @IsIn(METRIC_ROLES)
  metricRole?: (typeof METRIC_ROLES)[number];

  @IsOptional()
  @IsIn(SHOP_SCOPES)
  shopScope?: (typeof SHOP_SCOPES)[number];

  @IsOptional()
  @IsString()
  shopId?: string | null;

  @IsOptional()
  @IsString()
  dashboardType?: string | null;

  @IsOptional()
  @IsString()
  apiSourceId?: string | null;

  @IsOptional()
  @IsString()
  dateField?: string | null;

  @IsOptional()
  @IsString()
  brandField?: string | null;

  @IsOptional()
  @IsString()
  salesField?: string;

  @IsOptional()
  @IsString()
  ordersField?: string | null;

  @IsOptional()
  @IsString()
  receptionField?: string;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class HrmsSourceFieldsQueryDto {
  @IsIn(SOURCE_KINDS)
  sourceKind!: (typeof SOURCE_KINDS)[number];

  @IsOptional()
  @IsIn(SHOP_SCOPES)
  shopScope?: (typeof SHOP_SCOPES)[number];

  @IsOptional()
  @IsString()
  shopId?: string;

  @IsOptional()
  @IsString()
  dashboardType?: string;

  @IsOptional()
  @IsString()
  apiSourceId?: string;
}

export class HrmsHistoryQueryDto {
  @IsOptional()
  @IsIn(DIMENSIONS)
  dimension?: (typeof DIMENSIONS)[number];
}

export class HrmsPredictDto {
  @ApiProperty({ enum: DIMENSIONS })
  @IsIn(DIMENSIONS)
  dimension!: (typeof DIMENSIONS)[number];

  @ApiProperty()
  @IsNumber()
  @Min(0.01)
  estimatedSales!: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24)
  periods?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  maxPerPerson?: number;

  @ApiPropertyOptional({ description: '客单价法权重，0~1' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  priceWeight?: number;

  @ApiPropertyOptional({ description: '弹性缓冲率，0~1' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  bufferRate?: number;
}

export class UpdateHrmsSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(365)
  dailyHistoryDays?: number;

  @IsOptional()
  @IsInt()
  @Min(14)
  @Max(730)
  monthlyHistoryDays?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  maxPerPerson?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  bufferRate?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  priceWeight?: number;
}
