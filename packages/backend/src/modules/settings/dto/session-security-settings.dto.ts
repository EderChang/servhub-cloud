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

  @IsBoolean()
  singleDeviceLogin!: boolean;

  @IsOptional()
  @IsBoolean()
  allowExternalPasswordLogin?: boolean;
}
