import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

// 支持的布局类型
export const LAYOUT_TYPES = ['detail', 'edit', 'list', 'massUpdate'] as const;

export class CreateLayoutDto {
  @ApiProperty({ description: '布局类型', enum: LAYOUT_TYPES, example: 'detail' })
  @IsString()
  type!: string;

  @ApiProperty({ description: '布局名称', example: '默认详情布局' })
  @IsString()
  @MinLength(1, { message: '布局名称不能为空' })
  @MaxLength(50)
  name!: string;

  @ApiProperty({
    description: '布局面板配置 (panels 数组)',
    example: [
      {
        label: '基本信息',
        columns: 2,
        rows: [{ cells: [{ field: 'subject' }, { field: 'status' }] }],
      },
    ],
  })
  panels!: unknown;

  @ApiPropertyOptional({ description: '详情/编辑页侧边栏配置' })
  @IsOptional()
  sidebar?: unknown;

  @ApiPropertyOptional({ description: '是否设为默认', default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
export class UpdateLayoutDto extends PartialType(CreateLayoutDto) {}
