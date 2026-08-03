import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ActivitiesService } from './activities.service';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('活动')
@ApiBearerAuth('access-token')
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly activitiesService: ActivitiesService) {}

  @Get()
  @ApiOperation({ summary: '全局活动列表 (分页, 支持按 type 过滤)' })
  @RequirePermissions({ entity: 'Activity', action: 'read' })
  @ApiQuery({ name: 'type', required: false, description: '按类型过滤 (create/update/delete/comment/assign/workflow 等)' })
  async findAll(@Query() pagination: PaginationDto, @Query('type') type?: string) {
    return this.activitiesService.findAll(
      pagination.page ?? 1,
      pagination.pageSize ?? 20,
      type,
    );
  }

  @Get('entity/:entityType/:entityId')
  @ApiOperation({ summary: '某实体的活动历史' })
  @RequirePermissions({ entity: 'Activity', action: 'read' })
  async findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.activitiesService.findByEntity(
      entityType,
      entityId,
      pagination.page ?? 1,
      pagination.pageSize ?? 20,
    );
  }
}
