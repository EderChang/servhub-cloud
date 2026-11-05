import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class SessionSecuritySettingsDto {
  @IsInt()
  @Min(5)
  @Max(1440)
  accessTokenMinutes!: number;

  @IsInt()
  @Min(1)
  @Max(30)
  sessionValidityDays!: number;

  @IsBoolean()
  autoRefreshEnabled!: boolean;

  @IsBoolean()
  idleLogoutEnabled!: boolean;

  @IsInt()
  @Min(5)
  @Max(1440)
  idleTimeoutMinutes!: number;

  @IsOptional()
  @IsBoolean()
  allowExternalPasswordLogin?: boolean;

  /** 允许同时在线设备数；0 表示不限制 */
  @IsOptional()
  @IsInt({ message: '同时在线设备数必须是整数' })
  @Min(0, { message: '同时在线设备数不能小于 0' })
  @Max(50, { message: '同时在线设备数不能超过 50' })
  maxDevicesPerUser?: number;
}
