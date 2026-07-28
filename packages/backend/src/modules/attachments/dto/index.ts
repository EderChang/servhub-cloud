import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

// 附件查询 DTO
export class QueryAttachmentDto extends PaginationDto {
  @ApiPropertyOptional({ description: '关联实体类型' })
  @IsOptional()
  @IsString()
  relatedEntityType?: string;

  @ApiPropertyOptional({ description: '关联实体 ID' })
  @IsOptional()
  @IsString()
  relatedEntityId?: string;

  @ApiPropertyOptional({ description: '上传者 ID' })
  @IsOptional()
  @IsString()
  uploadedById?: string;
}

// 上传附件 DTO (form-data 字段校验)
export class UploadAttachmentDto {
  @ApiPropertyOptional({ description: '关联实体类型' })
  @IsOptional()
  @IsString()
  relatedEntityType?: string;

  @ApiPropertyOptional({ description: '关联实体 ID' })
  @IsOptional()
  @IsString()
  relatedEntityId?: string;
}

export class UpdateAttachmentConfigDto {
  @ApiProperty({ description: '单个附件最大大小（MB）', minimum: 1, maximum: 200 })
  @IsInt()
  @Min(1)
  @Max(200)
  maxSizeMb!: number;
}
