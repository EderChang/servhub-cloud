import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export type ThemeScheme = 'original' | 'current' | 'meta' | 'starbucks';

export const THEME_SCHEME_VALUES: ThemeScheme[] = ['original', 'current', 'meta', 'starbucks'];

export class ThemeSettingsDto {
  @ApiProperty({
    description: '主题方案',
    enum: THEME_SCHEME_VALUES,
    default: 'current',
  })
  @IsIn(THEME_SCHEME_VALUES)
  @IsOptional()
  scheme: ThemeScheme = 'current';
}
