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

import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { PaginationDto } from '../../common/dto/pagination.dto';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  AssignUserRolesDto,
  AssignUserTeamsDto,
  CreateUserDto,
  UpdateUserDto,
  UpdateUserStatusDto,
} from './dto';
import { UsersService } from './users.service';

@ApiTags('用户管理')
@ApiBearerAuth('access-token')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @ApiOperation({ summary: '用户分页列表' })
  @RequirePermissions({ entity: 'User', action: 'read' })
  findAll(@Query() query: PaginationDto) {
    return this.usersService.findAll(query);
  }

  @Get('me/profile')
  @ApiOperation({ summary: '获取当前用户完整 profile' })
  findMyProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.findMyProfile(user.id);
  }

  @Get('username-availability')
  @ApiOperation({ summary: '检查用户名是否可用，并在重复时返回推荐用户名' })
  @RequirePermissions({ entity: 'User', action: 'read' }, { entity: 'User', action: 'create' })
  checkUsername(@Query('username') username: string, @Query('excludeId') excludeId?: string) {
    return this.usersService.checkUsernameAvailability(username, excludeId);
  }

  @Get(':id')
  @ApiOperation({ summary: '用户详情 (包含 roles 和 teams)' })
  @RequirePermissions({ entity: 'User', action: 'read' })
  findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: '创建用户' })
  @RequirePermissions({ entity: 'User', action: 'create' })
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新用户资料与密码' })
  @RequirePermissions({ entity: 'User', action: 'update' })
  update(@Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.usersService.update(id, dto);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: '更新用户状态' })
  @RequirePermissions({ entity: 'User', action: 'update' })
  updateStatus(@Param('id') id: string, @Body() dto: UpdateUserStatusDto) {
    return this.usersService.updateStatus(id, dto);
  }

  @Patch(':id/roles')
  @ApiOperation({ summary: '分配角色 (整体替换 roleIds)' })
  @RequirePermissions({ entity: 'User', action: 'assign' })
  assignRoles(@Param('id') id: string, @Body() dto: AssignUserRolesDto) {
    return this.usersService.assignRoles(id, dto);
  }

  @Patch(':id/teams')
  @ApiOperation({ summary: '加入团队 (整体替换 [{teamId, role}])' })
  @RequirePermissions({ entity: 'User', action: 'assign' })
  assignTeams(@Param('id') id: string, @Body() dto: AssignUserTeamsDto) {
    return this.usersService.assignTeams(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '软删除用户' })
  @RequirePermissions({ entity: 'User', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.usersService.remove(id);
  }
}
