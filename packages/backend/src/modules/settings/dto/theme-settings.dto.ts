import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';

/** 三套方案：经典蓝绿（默认）、原主题、Meta；「Meta 液态玻璃」已下架 */
export type ThemeScheme = 'classic' | 'original' | 'meta';

export const THEME_SCHEME_VALUES: ThemeScheme[] = ['classic', 'original', 'meta'];

export class ThemeSettingsDto {
  @ApiProperty({
    description: '主题方案',
    enum: THEME_SCHEME_VALUES,
    default: 'classic',
  })
  @IsIn(THEME_SCHEME_VALUES)
  @IsOptional()
  scheme: ThemeScheme = 'classic';

  @ApiProperty({
    description: '是否显示左侧导航栏的 SVG 图标（关闭后仅隐藏导航菜单图标，页面内其它图标不受影响）',
    default: true,
  })
  @IsBoolean()
  @IsOptional()
  svgIconsEnabled: boolean = true;
}
