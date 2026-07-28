import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class SyncRecordTargetDto {
  @ApiProperty({ description: '目标实体标识', example: 'Customer' })
  @IsString()
  entityName!: string;

  @ApiProperty({
    description: '同步到目标实体的字段数据',
    example: { customerName: '示例客户', phone: '13800000000' },
  })
  @IsObject()
  data!: Record<string, unknown>;
}

export class CreateRecordDto {
  @ApiPropertyOptional({ description: '记录名称 (不传则自动生成)' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiProperty({
    description: '字段数据 (键值对, 键为字段名)',
    example: { subject: '登录异常', priority: 'high' },
  })
  @IsObject()
  data!: Record<string, unknown>;

  @ApiPropertyOptional({ description: '负责团队 ID' })
  @IsOptional()
  @IsString()
  assignedTeamId?: string;

  @ApiPropertyOptional({ description: '分配给用户 ID' })
  @IsOptional()
  @IsString()
  assignedToId?: string;

  @ApiPropertyOptional({
    description: '保存当前记录时同步创建的其他实体记录',
    type: [SyncRecordTargetDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SyncRecordTargetDto)
  syncTargets?: SyncRecordTargetDto[];
}

// 批量创建单项
export class BatchCreateRecordItemDto {
  @ApiPropertyOptional({ description: '记录名称' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiProperty({ description: '字段数据', example: { subject: '系统错误' } })
  @IsObject()
  data!: Record<string, unknown>;

  @ApiPropertyOptional({ description: '负责团队 ID' })
  @IsOptional()
  @IsString()
  assignedTeamId?: string;

  @ApiPropertyOptional({ description: '分配给用户 ID' })
  @IsOptional()
  @IsString()
  assignedToId?: string;
}

export class BatchCreateRecordsDto {
  @ApiProperty({ description: '记录列表', type: [BatchCreateRecordItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BatchCreateRecordItemDto)
  items!: BatchCreateRecordItemDto[];
}

export class BatchDeleteRecordsDto {
  @ApiProperty({ description: '记录 ID 列表', type: [String] })
  @IsArray()
  @IsString({ each: true })
  ids!: string[];
}

export class AssignRecordDto {
  @ApiProperty({
    description: '负责团队 ID (传 null 取消团队分配)',
    example: 'team_xxx',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  assignedTeamId?: string | null;

  @ApiProperty({
    description: '分配给用户 ID (传 null 取消分配)',
    example: 'usr_xxx',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  assignedToId?: string | null;
}
