import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsDateString } from 'class-validator';

// 更新 API 用户 DTO (仅 name / description / isActive / expiresAt, scopes 走单独接口)
export class UpdateApiUserDto {
  @ApiPropertyOptional({ description: '名称' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: '描述' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: '是否启用' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: '过期时间 (ISO8601), 传 null 清空' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
