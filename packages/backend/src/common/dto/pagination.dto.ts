import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Transform, Type } from 'class-transformer';
import { Allow, IsInt, IsOptional, IsString, Max, Min, IsIn, IsArray, ValidateNested } from 'class-validator';

export class FilterRuleDto {
  @ApiProperty({ description: '字段名' })
  @IsString()
  field!: string;

  @ApiProperty({
    description: '操作符',
    enum: ['equals', 'notEqual', 'contains', 'notContains', 'startsWith', 'endsWith', 'greaterThan', 'lessThan', 'greaterThanOrEqual', 'lessThanOrEqual', 'isEmpty', 'isNotEmpty', 'in', 'notIn', 'between'],
  })
  @IsString()
  operator!: string;

  @ApiProperty({ description: '值', required: false })
  @Allow()
  value?: unknown;
}

export class PaginationDto {
  @ApiPropertyOptional({ description: '页码', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '页码必须是整数' })
  @Min(1, { message: '页码不能小于 1' })
  page?: number = 1;

  @ApiPropertyOptional({ description: '每页数量', default: 20, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '每页数量必须是整数' })
  @Min(1, { message: '每页数量不能小于 1' })
  @Max(200, { message: '每页数量不能超过 200' })
  pageSize?: number = 20;

  @ApiPropertyOptional({ description: '搜索关键词' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: '所属项目ID（BI 店铺按项目过滤）' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ description: '排序字段' })
  @IsOptional()
  @IsString()
  orderBy?: string;

  @ApiPropertyOptional({ description: '排序方向', enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  orderDir?: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({ description: '过滤器', type: [FilterRuleDto] })
  @IsOptional()
  @Transform(({ value }) => {
    let items: unknown = value;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      items = Object.values(value);
    } else if (typeof value === 'string' && value.trim()) {
      try {
        items = JSON.parse(value);
      } catch {
        return value;
      }
    }
    return Array.isArray(items)
      ? plainToInstance(FilterRuleDto, items)
      : items;
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilterRuleDto)
  filters?: FilterRuleDto[];
}
