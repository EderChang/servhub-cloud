import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { EntitiesService } from './entities.service';
import {
  CreateEntityDto,
  UpdateEntityDto,
  CreateFieldDto,
  UpdateFieldDto,
  CreateLayoutDto,
  UpdateLayoutDto,
  ReorderFieldsDto,
} from './dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('实体管理')
@ApiBearerAuth('access-token')
@Controller('entities')
export class EntitiesController {
  constructor(private readonly entitiesService: EntitiesService) {}
  @Get()
  @ApiOperation({ summary: '实体列表' })
  // 角色授权页需要读取实体目录，但不应因此获得实体编辑权限。
  @RequirePermissions(
    { entity: 'Entity', action: 'read' },
    { entity: 'Role', action: 'read' },
    { entity: 'Role', action: 'create' },
    { entity: 'Role', action: 'update' },
    { entity: 'Workflow', action: 'read' },
    { entity: 'Workflow', action: 'create' },
    { entity: 'Workflow', action: 'update' },
  )
  findEntities(@Query() query: PaginationDto) {
    return this.entitiesService.findEntities(query);
  }

  @Get('catalog')
  @ApiOperation({ summary: '当前用户可访问的实体目录 (含页面字段和布局)' })
  findAccessibleEntities(
    @Query() query: PaginationDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.entitiesService.findAccessibleEntities(query, user);
  }

  @Get('by-name/:name')
  @ApiOperation({ summary: '通过名称查询实体 (含字段和布局)' })
  findEntityByName(
    @Param('name') name: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.entitiesService.findAccessibleEntityByName(name, user);
  }

  @Get(':id')
  @ApiOperation({ summary: '实体详情 (包含字段和布局)' })
  @RequirePermissions({ entity: 'Entity', action: 'read' })
  findEntityById(@Param('id') id: string) {
    return this.entitiesService.findEntityById(id);
  }

  @Post()
  @ApiOperation({ summary: '创建实体' })
  @RequirePermissions({ entity: 'Entity', action: 'create' })
  createEntity(@Body() dto: CreateEntityDto) {
    return this.entitiesService.createEntity(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新实体' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  updateEntity(@Param('id') id: string, @Body() dto: UpdateEntityDto) {
    return this.entitiesService.updateEntity(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除实体 (系统预置不可删除)' })
  @RequirePermissions({ entity: 'Entity', action: 'delete' })
  deleteEntity(@Param('id') id: string) {
    return this.entitiesService.deleteEntity(id);
  }
@Get(':id/fields')
  @ApiOperation({ summary: '字段列表' })
  @RequirePermissions({ entity: 'Entity', action: 'read' })
  findFields(@Param('id') id: string) {
    return this.entitiesService.findFields(id);
  }

  @Post(':id/fields')
  @ApiOperation({ summary: '添加字段' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  createField(@Param('id') id: string, @Body() dto: CreateFieldDto) {
    return this.entitiesService.createField(id, dto);
  }
  @Patch(':id/fields/reorder')
  @ApiOperation({ summary: '重排字段顺序' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  reorderFields(@Param('id') id: string, @Body() dto: ReorderFieldsDto) {
    return this.entitiesService.reorderFields(id, dto);
  }

  @Patch(':id/fields/:fieldId')
  @ApiOperation({ summary: '更新字段' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  updateField(
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Body() dto: UpdateFieldDto,
  ) {
    return this.entitiesService.updateField(id, fieldId, dto);
  }

  @Delete(':id/fields/:fieldId')
  @ApiOperation({ summary: '删除字段 (系统预置不可删除, 同步清理记录数据)' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  deleteField(
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
  ) {
    return this.entitiesService.deleteField(id, fieldId);
  }
@Get(':id/layouts')
  @ApiOperation({ summary: '布局列表' })
  @RequirePermissions({ entity: 'Entity', action: 'read' })
  findLayouts(@Param('id') id: string) {
    return this.entitiesService.findLayouts(id);
  }

  @Post(':id/layouts')
  @ApiOperation({ summary: '添加布局' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  createLayout(@Param('id') id: string, @Body() dto: CreateLayoutDto) {
    return this.entitiesService.createLayout(id, dto);
  }
  @Patch(':id/layouts/:layoutId/default')
  @ApiOperation({ summary: '设为默认布局' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  setDefaultLayout(
    @Param('id') id: string,
    @Param('layoutId') layoutId: string,
  ) {
    return this.entitiesService.setDefaultLayout(id, layoutId);
  }

  @Patch(':id/layouts/:layoutId')
  @ApiOperation({ summary: '更新布局' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  updateLayout(
    @Param('id') id: string,
    @Param('layoutId') layoutId: string,
    @Body() dto: UpdateLayoutDto,
  ) {
    return this.entitiesService.updateLayout(id, layoutId, dto);
  }

  @Delete(':id/layouts/:layoutId')
  @ApiOperation({ summary: '删除布局' })
  @RequirePermissions({ entity: 'Entity', action: 'update' })
  deleteLayout(
    @Param('id') id: string,
    @Param('layoutId') layoutId: string,
  ) {
    return this.entitiesService.deleteLayout(id, layoutId);
  }
}
