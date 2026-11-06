import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  Max,
  MaxLength,
  Min,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaginationDto } from '../../../common/dto/pagination.dto';

// 通知查询 DTO
export class QueryNotificationDto extends PaginationDto {
  @ApiPropertyOptional({ description: '是否已读' })
  @IsOptional()
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional({ description: '通知类型' })
  @IsOptional()
  @IsString()
  type?: string;
}

// 批量标记已读 DTO
export class MarkReadDto {
  @ApiPropertyOptional({ description: '通知 ID 列表 (为空则全部标记已读)' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ids?: string[];
}

export class ReminderConditionDto {
  @IsString()
  field!: string;

  @IsIn(['equals', 'notEquals', 'includes', 'notIncludes', 'isEmpty', 'isNotEmpty'])
  operator!: 'equals' | 'notEquals' | 'includes' | 'notIncludes' | 'isEmpty' | 'isNotEmpty';

  @IsOptional()
  value?: unknown;
}

export class UpsertTicketReminderRuleDto {
  @IsString()
  name!: string;

  @IsIn(['teams', 'users'])
  recipientType!: 'teams' | 'users';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  teamIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  userIds?: string[];

  @IsOptional()
  @IsIn(['all', 'any'])
  conditionMode?: 'all' | 'any';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReminderConditionDto)
  conditions?: ReminderConditionDto[];

  @IsOptional()
  @IsString()
  soundAttachmentId?: string | null;

  @IsOptional()
  @IsString()
  toastTitle?: string;

  @IsOptional()
  @IsString()
  toastMessage?: string;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class PresenceHeartbeatDto {
  @IsOptional()
  @IsString()
  currentPath?: string;
}

export class SendHelpRequestDto {
  @IsString()
  recipientUserId!: string;

  @IsString()
  description!: string;

  @IsString()
  sourcePage!: string;
}

export class BrowserPushKeysDto {
  @IsString()
  @MaxLength(1000)
  p256dh!: string;

  @IsString()
  @MaxLength(1000)
  auth!: string;
}

export class SaveBrowserPushSubscriptionDto {
  @IsString()
  @MaxLength(4000)
  endpoint!: string;

  @IsOptional()
  expirationTime?: number | null;

  @ValidateNested()
  @Type(() => BrowserPushKeysDto)
  keys!: BrowserPushKeysDto;
}

export class RemoveBrowserPushSubscriptionDto {
  @IsString()
  @MaxLength(4000)
  endpoint!: string;
}

/**
 * 通知弹窗显示设置。
 * 通用通知一律持久显示（等人工关闭）；工单提醒可单独选择持久或浮动 N 秒。
 */
export class NotificationPopupSettingsDto {
  @IsIn(['persistent', 'timed'])
  ticketReminderMode!: 'persistent' | 'timed';

  @IsInt()
  @Min(3)
  @Max(300)
  ticketReminderSeconds!: number;
}
