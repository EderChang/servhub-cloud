import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

// 动态记录查询参数, 复用通用分页 (page / pageSize / search / orderBy / orderDir / filters)
export class QueryRecordsDto extends PaginationDto {
  @ApiPropertyOptional({ description: '数据范围 (self | team | all), 默认按用户权限推导' })
  @IsOptional()
  @IsString()
  scope?: 'self' | 'team' | 'all';
}
