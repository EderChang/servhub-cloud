import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PLATFORM_TENANT_REFS } from '../../../common/tenant';

/** 租户短码：小写字母/数字/中划线，可作为子域名，也用于登录时标识租户 */
const CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
/** 平台主租户别名不可被普通租户占用，否则登录时无法区分主账号与租户账号 */
export const RESERVED_TENANT_CODES = new Set<string>([
  'www', 'app', 'api', 'admin', 'static', 'cdn', 'system',
  ...PLATFORM_TENANT_REFS,
]);

export class CreateTenantDto {
  @ApiProperty({ description: '租户短码（子域名 / 登录标识）', example: 'acme' })
  @IsString()
  @Matches(CODE_PATTERN, { message: '租户短码只能包含小写字母、数字和中划线，长度 3-32' })
  code!: string;

  @ApiProperty({ description: '租户名称', example: '某某项目管理公司' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @ApiPropertyOptional({ description: '套餐：trial | standard | enterprise', example: 'trial' })
  @IsOptional()
  @IsString()
  plan?: string;

  @ApiPropertyOptional({ description: '已废弃（保留兼容）：账号数量仅受实例授权席位限制，传入值会被忽略' })
  @IsOptional()
  @IsInt()
  @Min(0)
  seatsLimit?: number;

  @ApiPropertyOptional({ description: '到期时间（ISO 8601）' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({ description: '租户管理员用户名（默认 admin）', example: 'admin' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  adminUsername?: string;

  @ApiPropertyOptional({ description: '租户管理员初始密码；不填则生成随机密码（仅创建时返回一次）' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  adminPassword?: string;

  @ApiPropertyOptional({ description: '租户管理员邮箱' })
  @IsOptional()
  @IsString()
  adminEmail?: string;
}

export class UpdateTenantDto {
  @ApiPropertyOptional({ description: '租户名称' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ description: '状态：active | suspended | archived' })
  @IsOptional()
  @IsString()
  status?: string;
}

export class UpdateTenantSubscriptionDto {
  @ApiPropertyOptional({ description: '套餐：trial | standard | enterprise' })
  @IsOptional()
  @IsString()
  plan?: string;

  @ApiPropertyOptional({ description: '已废弃（保留兼容）：账号数量仅受实例授权席位限制，传入值会被忽略' })
  @IsOptional()
  @IsInt()
  @Min(0)
  seatsLimit?: number;

  @ApiPropertyOptional({ description: '已开通模块（JSON 数组字符串）' })
  @IsOptional()
  @IsString()
  modules?: string;

  @ApiPropertyOptional({ description: '订阅状态：active | expired | suspended' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: '到期时间；传空字符串表示改为长期有效' })
  @IsOptional()
  @IsString()
  expiresAt?: string;
}

export class ResetTenantAdminPasswordDto {
  @ApiPropertyOptional({ description: '新密码；不填则生成随机密码（仅本次返回）' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  newPassword?: string;
}

export class SetTenantUserStatusDto {
  @ApiProperty({ description: '账号状态：active | inactive | suspended' })
  @IsString()
  @IsIn(['active', 'inactive', 'suspended'])
  status!: string;
}
