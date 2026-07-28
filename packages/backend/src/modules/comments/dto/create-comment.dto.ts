import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsBoolean, IsOptional, MinLength, MaxLength } from 'class-validator';

// 创建评论 DTO
export class CreateCommentDto {
  @ApiProperty({ description: '评论内容' })
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  body!: string;

  @ApiPropertyOptional({ description: '是否为内部备注', default: false })
  @IsOptional()
  @IsBoolean()
  isInternal?: boolean;
}

// 回复评论 DTO (复用创建结构)
export class ReplyCommentDto extends CreateCommentDto {}
