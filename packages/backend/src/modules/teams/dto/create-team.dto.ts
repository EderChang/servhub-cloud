import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateTeamDto {
  @ApiProperty({ description: '团队名称 (唯一)', example: '技术团队' })
  @IsString()
  @MinLength(1, { message: '团队名称不能为空' })
  @MaxLength(100, { message: '团队名称最多 100 位' })
  name!: string;

  @ApiPropertyOptional({ description: '描述', example: '负责技术研发' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
