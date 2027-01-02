import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

// 动态记录查询参数, 复用通用分页 (page / pageSize / search / orderBy / orderDir / filters)
export class QueryRecordsDto extends PaginationDto {
  @ApiPropertyOptional({ description: '数据范围 (self | team | all), 默认按用户权限推导' })
  @IsOptional()
  @IsString()
  scope?: 'self' | 'team' | 'all';
  @ApiPropertyOptional({ description: '认领池状态 (unclaimed=池内待认领 | claimed=已认领)，仅对含指派字段的实体生效', enum: ['unclaimed', 'claimed'] })
  @IsOptional()
  @IsIn(['unclaimed', 'claimed'])
  poolState?: 'unclaimed' | 'claimed';
}
