import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const DOMAIN_LDAP_SECURITY_VALUES = ['none', 'starttls', 'ldaps'] as const;
export type DomainLdapSecurityValue = (typeof DOMAIN_LDAP_SECURITY_VALUES)[number];

export const DOMAIN_LOGIN_PROVIDER_VALUES = ['builtin', 'external'] as const;
export type DomainLoginProviderValue = (typeof DOMAIN_LOGIN_PROVIDER_VALUES)[number];

/**
 * 后台「系统设置 → 域登录」保存的配置。
 * bindPassword 留空表示沿用已保存的检索密码；其余字段覆盖数据库中的域登录配置。
 */
export class DomainLoginSettingsDto {
  @ApiPropertyOptional({ description: '目录来源：builtin=内置 OpenLDAP；external=客户自有 AD/LDAP 域控制器' })
  @IsOptional()
  @IsIn(DOMAIN_LOGIN_PROVIDER_VALUES as unknown as string[])
  provider?: DomainLoginProviderValue;

  @ApiProperty({ description: '是否启用域登录' })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ description: '域控制器地址', example: 'dc01.corp.example.com' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  host?: string;

  @ApiPropertyOptional({ description: '连接方式：none / starttls / ldaps' })
  @IsOptional()
  @IsIn(DOMAIN_LDAP_SECURITY_VALUES as unknown as string[])
  security?: DomainLdapSecurityValue;

  @ApiPropertyOptional({ description: '域控制器端口；不传按连接方式取 389 / 636' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiPropertyOptional({ description: '目录根（Base DN）', example: 'dc=corp,dc=example,dc=com' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  baseDn?: string;

  @ApiPropertyOptional({ description: '检索账号 DN，留空为匿名检索' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  bindDn?: string;

  @ApiPropertyOptional({ description: '检索密码；留空沿用已保存的密码' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  bindPassword?: string;

  @ApiPropertyOptional({ description: '用户过滤器，支持 {{username}} / {{domain}}' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  userFilter?: string;

  @ApiPropertyOptional({ description: '默认登录域（如 CORP）' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  domain?: string;

  @ApiPropertyOptional({ description: '域账号首次登录时自动创建本地账号' })
  @IsOptional()
  @IsBoolean()
  autoProvision?: boolean;

  @ApiPropertyOptional({ description: '是否保留本地账号密码登录' })
  @IsOptional()
  @IsBoolean()
  allowLocal?: boolean;

  @ApiPropertyOptional({ description: '是否信任域控制器的自签 / 过期证书' })
  @IsOptional()
  @IsBoolean()
  tlsInsecure?: boolean;

  @ApiPropertyOptional({ description: '连接超时（毫秒）' })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(60000)
  timeoutMs?: number;
}

/** 内置目录：新建用户 */
export class BuiltinDirectoryUserDto {
  @ApiProperty({ description: '登录账号（2-64 位，字母开头，可含字母数字 . _ -）', example: 'zhangsan' })
  @IsString()
  @MaxLength(64)
  uid!: string;

  @ApiPropertyOptional({ description: '显示姓名' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  displayName?: string;

  @ApiPropertyOptional({ description: '邮箱' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  email?: string;

  @ApiProperty({ description: '手机号码（必填，11 位；缺失或格式错误由服务层返回中文提示）', example: '13800138000' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  mobile?: string;

  @ApiPropertyOptional({ description: '是否开启账号；false 时创建后无法登录，可稍后在列表开启', default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiProperty({ description: '初始密码（至少 8 位）' })
  @IsString()
  @MaxLength(128)
  password!: string;
}

/** 内置目录：开启 / 停用用户 */
export class BuiltinDirectoryEnabledDto {
  @ApiProperty({ description: '是否开启（false=停用，停用后无法通过域登录）' })
  @IsBoolean()
  enabled!: boolean;
}

/** 内置目录：重置密码 */
export class BuiltinDirectoryPasswordDto {
  @ApiProperty({ description: '新密码（至少 8 位）' })
  @IsString()
  @MaxLength(128)
  password!: string;
}

/** 内置目录：从系统已有用户批量导入 */
export class BuiltinImportUsersDto {
  @ApiProperty({
    description: '要导入的系统用户名列表（沿用原账号名、姓名、邮箱；已在目录中的会自动跳过）',
    type: [String],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  usernames!: string[];

  @ApiProperty({ description: '统一初始密码（至少 8 位；原系统密码为不可逆哈希，无法还原）' })
  @IsString()
  @MaxLength(128)
  password!: string;
}
