import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsArray,
  IsDateString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiUserScopeDto } from './api-user-scope.dto';

// 创建 API 用户 DTO
export class CreateApiUserDto {
  @ApiProperty({ description: 'API 用户名称' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ description: '描述' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: '过期时间 (ISO8601)' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({ description: '权限范围', type: [ApiUserScopeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApiUserScopeDto)
  scopes?: ApiUserScopeDto[];
}
