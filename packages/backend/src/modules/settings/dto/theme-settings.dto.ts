import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';

/** 三套方案：原主题（默认）、Meta、Meta 液态玻璃 */
export type ThemeScheme = 'original' | 'meta' | 'meta-glass';

export const THEME_SCHEME_VALUES: ThemeScheme[] = ['original', 'meta', 'meta-glass'];

export class ThemeSettingsDto {
  @ApiProperty({
    description: '主题方案',
    enum: THEME_SCHEME_VALUES,
    default: 'original',
  })
  @IsIn(THEME_SCHEME_VALUES)
  @IsOptional()
  scheme: ThemeScheme = 'original';

  @ApiProperty({
    description: '是否显示左侧导航栏的 SVG 图标（关闭后仅隐藏导航菜单图标，页面内其它图标不受影响）',
    default: true,
  })
  @IsBoolean()
  @IsOptional()
  svgIconsEnabled: boolean = true;
}
