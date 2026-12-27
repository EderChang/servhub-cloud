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
  'bi_center',
  'bi_dashboard',
  'external_api',
  'feishu',
  'dingtalk',
  'api',
] as const;
const METRIC_ROLES = ['business', 'reception', 'combined'] as const;
const SHOP_SCOPES = ['all', 'selected'] as const;
const DIMENSIONS = ['daily', 'weekly', 'monthly'] as const;
export const HRMS_INDUSTRIES = ['ecommerce', 'call_center', 'online_service', 'general'] as const;
const BINDING_INDUSTRIES = HRMS_INDUSTRIES;

export class CreateHrmsBindingDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ enum: SOURCE_KINDS })
  @IsIn(SOURCE_KINDS)
  sourceKind!: (typeof SOURCE_KINDS)[number];

  @ApiPropertyOptional({ enum: BINDING_INDUSTRIES, description: '适用行业场景（每个接入项属于一个行业，数据集可重复绑定到多个行业）' })
  @IsOptional()
  @IsIn(BINDING_INDUSTRIES)
  industry?: (typeof BINDING_INDUSTRIES)[number];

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

  @ApiPropertyOptional({ description: '新版 BI 中心数据集 ID（sourceKind=bi_center 时必填）' })
  @IsOptional()
  @IsString()
  tableId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  apiSourceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dateField?: string;

  @ApiPropertyOptional({ description: '分组字段：品牌/渠道/队列/技能组/业务线' })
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

  @ApiPropertyOptional({ description: '业务量字段：接待量/话务量/工单量/会话量' })
  @IsOptional()
  @IsString()
  receptionField?: string;

  @ApiPropertyOptional({ description: '平均处理时长字段（历史参考）' })
  @IsOptional()
  @IsString()
  handleTimeField?: string;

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
  @IsIn(BINDING_INDUSTRIES)
  industry?: (typeof BINDING_INDUSTRIES)[number];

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
  tableId?: string | null;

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
  @IsString()
  handleTimeField?: string | null;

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
  tableId?: string;

  @IsOptional()
  @IsString()
  apiSourceId?: string;
}

export class HrmsHistoryQueryDto {
  @IsOptional()
  @IsIn(DIMENSIONS)
  dimension?: (typeof DIMENSIONS)[number];

  @IsOptional()
  @IsIn(HRMS_INDUSTRIES)
  industry?: (typeof HRMS_INDUSTRIES)[number];
}

export class HrmsPredictDto {
  @ApiProperty({ enum: DIMENSIONS })
  @IsIn(DIMENSIONS)
  dimension!: (typeof DIMENSIONS)[number];

  @ApiPropertyOptional({ enum: HRMS_INDUSTRIES, default: 'ecommerce' })
  @IsOptional()
  @IsIn(HRMS_INDUSTRIES)
  industry?: (typeof HRMS_INDUSTRIES)[number];

  @ApiPropertyOptional({ description: '电商客服：预估总销售额（元）' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  estimatedSales?: number;

  @ApiPropertyOptional({ description: '非电商行业：预估业务量（呼入量/工单量/会话量等）' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  estimatedVolume?: number;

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

  @ApiPropertyOptional({ description: '弹性缓冲/出勤损耗率，0~1' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  bufferRate?: number;

  @ApiPropertyOptional({ description: '平均处理时长（秒），呼叫中心/在线客服/通用容量法使用' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(86400)
  avgHandleTimeSeconds?: number;

  @ApiPropertyOptional({ description: '呼叫中心服务水平目标，0~1（如 0.8 表示 80%）' })
  @IsOptional()
  @IsNumber()
  @Min(0.05)
  @Max(1)
  serviceLevelTarget?: number;

  @ApiPropertyOptional({ description: '呼叫中心服务水平应答时限（秒）' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(600)
  serviceLevelSeconds?: number;

  @ApiPropertyOptional({ description: '班次有效工时（小时/人/天）' })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(24)
  shiftEffectiveHours?: number;

  @ApiPropertyOptional({ description: '每日服务时长（小时）' })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(24)
  operatingHours?: number;

  @ApiPropertyOptional({ description: '忙时话务系数（峰值小时相对日均小时倍数）' })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(5)
  peakFactor?: number;

  @ApiPropertyOptional({ description: '人均并发（在线客服/通用容量法）' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  concurrency?: number;
}

export class UpdateHrmsSettingsDto {
  @IsOptional()
  @IsIn(HRMS_INDUSTRIES)
  industry?: (typeof HRMS_INDUSTRIES)[number];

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

  @IsOptional()
  @IsNumber()
  @Min(0.05)
  @Max(1)
  serviceLevelTarget?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  serviceLevelSeconds?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(86400)
  avgHandleTimeSeconds?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(24)
  shiftEffectiveHours?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(24)
  operatingHours?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(5)
  peakFactor?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  concurrency?: number;
}
