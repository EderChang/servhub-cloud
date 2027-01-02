import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const IFRAME_PAGE_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,39}$/;
export const IFRAME_PAGE_GROUP_PATTERN = /^(root|[a-z0-9][a-z0-9_-]{0,39})$/;

export class NavigationItemSettingDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  label!: string;

  @IsBoolean()
  visible!: boolean;

  @IsInt()
  @Min(-1000)
  @Max(1000)
  sortOrder!: number;
}

export class HeaderAnnouncementDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  id!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(300)
  text!: string;

  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  createdAt!: string;
}

export class IframePageSettingDto {
  @IsString()
  @Matches(IFRAME_PAGE_KEY_PATTERN, {
    message: 'iframe 页面标识必须以小写字母开头，仅包含小写字母、数字、下划线或短横线',
  })
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(2000)
  url!: string;

  @IsIn(['link', 'global', 'file', 'app', 'dashboard'])
  icon!: string;

  @IsString()
  @Matches(IFRAME_PAGE_GROUP_PATTERN, {
    message: 'iframe 页面分组必须是 root 或合法的导航分组标识',
  })
  group!: string;

  @IsInt()
  @Min(-1000)
  @Max(1000)
  sortOrder!: number;

  @IsBoolean()
  enabled!: boolean;

  @IsBoolean()
  adminOnly!: boolean;

  @IsOptional()
  @IsIn(['all', 'admin', 'roles'])
  accessMode?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  allowedRoles?: string[];

  @IsBoolean()
  sandbox!: boolean;

  @IsBoolean()
  allowFullscreen!: boolean;

  @IsOptional()
  @IsBoolean()
  compatibilityMode?: boolean;
}

export class NavigationSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  brandTitle!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(10)
  collapsedTitle!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000000)
  logoUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000000)
  logoDarkUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000000)
  loginLogoUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(20)
  @Max(80)
  logoSize?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  browserTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000000)
  faviconUrl?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => HeaderAnnouncementDto)
  announcements?: HeaderAnnouncementDto[];

  @IsInt()
  @Min(180)
  @Max(320)
  sidebarWidth!: number;

  @IsInt()
  @Min(48)
  @Max(100)
  collapsedWidth!: number;

  @IsBoolean()
  defaultCollapsed!: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => NavigationItemSettingDto)
  items?: NavigationItemSettingDto[];
@IsOptional()
  @IsString()
  @MaxLength(100)
  loginSubtitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(9000000)
  loginBackgroundUrl?: string;

  @IsOptional()
  @IsBoolean()
  loginShowDefaultHint?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  loginDemoHint?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  loginButtonText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  agreementVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  userAgreementContent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  privacyPolicyContent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  copyrightStatementContent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  helpNotificationSoundAttachmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  ticketNotificationSoundAttachmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  announcementNotificationSoundAttachmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  todoNotificationSoundAttachmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  ticketReminderSoundAttachmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  callRingtoneSoundAttachmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  callHoldSoundAttachmentId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => IframePageSettingDto)
  iframePages?: IframePageSettingDto[];
@IsOptional()
  @IsString()
  @MaxLength(200)
  copyright?: string;
}
