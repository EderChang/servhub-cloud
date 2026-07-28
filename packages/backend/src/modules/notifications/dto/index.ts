import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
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
