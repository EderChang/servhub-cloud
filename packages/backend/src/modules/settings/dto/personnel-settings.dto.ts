import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/** 人员管理相关设置 */
export class PersonnelSettingsDto {
  @ApiProperty({
    description: '姓名是否分开填写：true 为「姓 + 名」两个输入框，false 为单个「姓名」输入框',
    default: false,
  })
  @IsBoolean()
  @IsOptional()
  nameSplitEnabled: boolean = false;
}
