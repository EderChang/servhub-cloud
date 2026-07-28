import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsIn } from 'class-validator';

// 设置支持的类型
export type SettingType = 'string' | 'number' | 'boolean' | 'json';

// 更新设置 DTO (PUT /settings/:key)
export class UpdateSettingDto {
  @ApiProperty({ description: '设置值 (类型由 type 决定, json 类型传 JSON 字符串)' })
  @IsString()
  value!: string;

  @ApiPropertyOptional({
    description: '值类型',
    enum: ['string', 'number', 'boolean', 'json'],
    default: 'string',
  })
  @IsOptional()
  @IsIn(['string', 'number', 'boolean', 'json'])
  type?: SettingType;
}
