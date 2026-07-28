import { PartialType, OmitType, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';
import { CreateRecordDto } from './create-record.dto';

// 更新记录: name 与 assignedToId 可选, data 可选 (局部更新由 service 合并)
export class UpdateRecordDto extends PartialType(
  OmitType(CreateRecordDto, ['data'] as const),
) {
  // data 在更新时可选, 仅校验传入的字段
  // 必须加 @IsOptional + @IsObject, 否则全局 ValidationPipe 的 whitelist:true 会移除此属性
  @ApiPropertyOptional({
    description: '字段数据 (键值对, 仅传入的字段会被更新)',
    example: { status: 'inProgress' },
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}
