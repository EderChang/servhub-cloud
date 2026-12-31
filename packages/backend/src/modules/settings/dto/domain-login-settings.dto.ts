import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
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

/**
 * 后台「系统设置 → 域登录」保存的配置。
 * bindPassword 留空表示沿用已保存的检索密码；其余字段覆盖数据库中的域登录配置。
 */
export class DomainLoginSettingsDto {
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
