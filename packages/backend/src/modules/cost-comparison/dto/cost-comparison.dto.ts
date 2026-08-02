import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsIn,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class CostComparisonCustomItemDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsString()
  @MaxLength(100)
  label!: string;

  @IsNumber()
  @Min(0)
  @Max(100000000)
  perCapita!: number;
}

export class CostComparisonCustomCategoryDto {
  @IsString()
  @MaxLength(80)
  key!: string;

  @IsString()
  @MaxLength(100)
  label!: string;

  @IsIn(['self', 'outsourced'])
  side!: 'self' | 'outsourced';

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CostComparisonCustomItemDto)
  items!: CostComparisonCustomItemDto[];
}

export class CostComparisonCalcDto {
  @IsOptional() @IsIn(['comparison', 'mixed']) calculationMode?: 'comparison' | 'mixed';
  @IsOptional() @IsInt() @Min(1) @Max(100000) headcount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100000) selfOperatedHeadcount?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(31) monthlyPayDays?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(24) dailyWorkHours?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(10) scheduleFactor?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) annualAttritionRate?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) outsourcedMonthlyFee?: number;

  @IsOptional() @IsNumber() @Min(0) @Max(100000000) fixedSalary?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) socialInsuranceHousingFund?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) employeeBenefits?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) annualBonusAllocation?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) recruitmentAllocation?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) trainingAllocation?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) managementAllocation?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) computerEquipment?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) systemCrmFee?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) phoneSupplies?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) workstationRent?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) utilitiesProperty?: number;

  @IsOptional() @IsNumber() @Min(0) @Max(100000000) foodAccommodationSubsidy?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) outsourceCoordinationManagement?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) outsourceFacilitySystemSupport?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CostComparisonCustomCategoryDto)
  customCategories?: CostComparisonCustomCategoryDto[];
}

export class UpdateCostComparisonSettingDto extends CostComparisonCalcDto {
}

export class CreateCostComparisonRunDto extends CostComparisonCalcDto {
  @IsString()
  @Matches(MONTH_PATTERN, { message: 'periodMonth 必须为 YYYY-MM 格式' })
  periodMonth!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ListCostComparisonRunsQueryDto {
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'periodMonth 必须为 YYYY-MM 格式' })
  periodMonth?: string;

  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(9999)
  periodYear?: number;
}

export class CompareRunsQueryDto {
  @Transform(({ value }) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      return value.split(',').map((item) => item.trim()).filter(Boolean);
    }
    return [];
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(24)
  @Matches(MONTH_PATTERN, {
    each: true,
    message: 'months 中的月份必须为 YYYY-MM 格式',
  })
  months!: string[];
}
