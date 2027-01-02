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
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  AddMemberDto,
  CreateTeamDto,
  UpdateMemberRoleDto,
  UpdateTeamDto,
} from './dto';
import { TeamsService } from './teams.service';

@ApiTags('团队管理')
@ApiBearerAuth('access-token')
@Controller('teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Get('mine')
  @ApiOperation({ summary: '我所在的团队（按成员关系过滤，用于工单处理台等场景）' })
  findMine(@CurrentUser() user: AuthenticatedUser) {
    return this.teamsService.findTeamsOfUser(user.id);
  }

  @Get()
  @ApiOperation({ summary: '团队列表' })
  @RequirePermissions({ entity: 'Team', action: 'read' })
  findAll(@Query() query: PaginationDto) {
    return this.teamsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: '团队详情 (包含 members)' })
  @RequirePermissions({ entity: 'Team', action: 'read' })
  findOne(@Param('id') id: string) {
    return this.teamsService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: '创建团队' })
  @RequirePermissions({ entity: 'Team', action: 'create' })
  create(@Body() dto: CreateTeamDto) {
    return this.teamsService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新团队' })
  @RequirePermissions({ entity: 'Team', action: 'update' })
  update(@Param('id') id: string, @Body() dto: UpdateTeamDto) {
    return this.teamsService.update(id, dto);
  }

  @Post(':id/members')
  @ApiOperation({ summary: '添加成员' })
  @RequirePermissions({ entity: 'Team', action: 'assign' })
  addMember(@Param('id') id: string, @Body() dto: AddMemberDto) {
    return this.teamsService.addMember(id, dto);
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: '移除成员' })
  @RequirePermissions({ entity: 'Team', action: 'assign' })
  removeMember(
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.teamsService.removeMember(id, userId);
  }

  @Patch(':id/members/:userId')
  @ApiOperation({ summary: '更新成员角色 (member/leader)' })
  @RequirePermissions({ entity: 'Team', action: 'assign' })
  updateMemberRole(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.teamsService.updateMemberRole(id, userId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除团队' })
  @RequirePermissions({ entity: 'Team', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.teamsService.remove(id);
  }
}
