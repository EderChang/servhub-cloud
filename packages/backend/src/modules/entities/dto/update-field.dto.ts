import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateFieldDto } from './create-field.dto';

// 更新时不允许修改字段类型与字段名 (避免数据不一致)
export class UpdateFieldDto extends PartialType(
  OmitType(CreateFieldDto, ['name', 'type'] as const),
) {}
