import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class MailServerConfigDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  host?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsOptional()
  @IsBoolean()
  secure?: boolean;

  @IsOptional()
  @IsBoolean()
  rejectUnauthorized?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  password?: string;
}

export class MailSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  fromName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  fromAddress?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => MailServerConfigDto)
  smtp?: MailServerConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => MailServerConfigDto)
  imap?: MailServerConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => MailServerConfigDto)
  pop3?: MailServerConfigDto;
}

export class TestMailConnectionDto {
  @IsIn(['smtp', 'imap', 'pop3'])
  protocol!: 'smtp' | 'imap' | 'pop3';
}

export class SendMailDto {
  @IsString()
  @MaxLength(2000)
  to!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  cc?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  bcc?: string;

  @IsString()
  @MaxLength(500)
  subject!: string;

  @IsString()
  @MaxLength(200000)
  body!: string;

  @IsOptional()
  @IsString()
  entityName?: string;

  @IsOptional()
  @IsString()
  recordId?: string;
}
