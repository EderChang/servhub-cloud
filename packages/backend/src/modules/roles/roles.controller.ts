import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { PaginationDto } from '../../common/dto/pagination.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  CreateRoleDto,
  SetPermissionsDto,
  UpdateRoleDto,
} from './dto';
import { RolesService } from './roles.service';

@ApiTags('角色管理')
@ApiBearerAuth('access-token')
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @ApiOperation({ summary: '角色列表' })
  @RequirePermissions({ entity: 'Role', action: 'read' })
  findAll(@Query() query: PaginationDto) {
    return this.rolesService.findAll(query);
  }

  @Get('permission-catalog')
  @ApiOperation({ summary: '自动扫描的权限目录（所有 @RequirePermissions 实体与动作）' })
  @RequirePermissions({ entity: 'Role', action: 'read' })
  permissionCatalog() {
    return this.rolesService.buildPermissionCatalog();
  }

  @Get(':id')
  @ApiOperation({ summary: '角色详情 (包含 permissions)' })
  @RequirePermissions({ entity: 'Role', action: 'read' })
  findOne(@Param('id') id: string) {
    return this.rolesService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: '创建角色' })
  @RequirePermissions({ entity: 'Role', action: 'create' })
  create(@Body() dto: CreateRoleDto) {
    return this.rolesService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新角色 (系统预置角色不可修改 name)' })
  @RequirePermissions({ entity: 'Role', action: 'update' })
  update(@Param('id') id: string, @Body() dto: UpdateRoleDto) {
    return this.rolesService.update(id, dto);
  }

  @Put(':id/permissions')
  @ApiOperation({ summary: '设置角色权限 (整体替换)' })
  @RequirePermissions({ entity: 'Role', action: 'update' })
  setPermissions(@Param('id') id: string, @Body() dto: SetPermissionsDto) {
    return this.rolesService.setPermissions(id, dto);
  }

  @Get(':id/users')
  @ApiOperation({ summary: '拥有此角色的用户列表' })
  @RequirePermissions({ entity: 'Role', action: 'read' })
  findUsers(@Param('id') id: string, @Query() query: PaginationDto) {
    return this.rolesService.findUsersByRole(id, query);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除角色 (仅超级管理员角色不可删除)' })
  @RequirePermissions({ entity: 'Role', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.rolesService.remove(id);
  }
}
