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
import { AnnouncementsService, CreateAnnouncementInput } from './announcements.service';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('通知公告')
@ApiBearerAuth('access-token')
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  @Get('active')
  @ApiOperation({ summary: '我收到的通知动态（首页）' })
  active(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: number) {
    return this.announcementsService.active(user, limit ? Number(limit) : 20);
  }

  @Get('pending')
  @ApiOperation({ summary: '待我阅读确认的强通知' })
  pending(@CurrentUser() user: AuthenticatedUser) {
    return this.announcementsService.pending(user);
  }

  @Post(':id/ack')
  @ApiOperation({ summary: '确认阅读（强通知回执）' })
  ack(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.announcementsService.ack(id, user);
  }

  @Get()
  @ApiOperation({ summary: '通知公告列表（管理端，含已读统计）' })
  @RequirePermissions({ entity: 'Announcement', action: 'read' })
  list(
    @Query('page') page: number,
    @Query('pageSize') pageSize: number,
    @Query('status') status: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.announcementsService.list({ page, pageSize, status }, user);
  }

  @Post()
  @ApiOperation({ summary: '下发通知公告' })
  @RequirePermissions({ entity: 'Announcement', action: 'create' })
  create(@Body() body: CreateAnnouncementInput, @CurrentUser() user: AuthenticatedUser) {
    return this.announcementsService.create(body, user);
  }

  @Get(':id')
  @ApiOperation({ summary: '通知公告详情' })
  detail(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.announcementsService.detail(id, user);
  }

  @Get(':id/stats')
  @ApiOperation({ summary: '阅读状态明细' })
  @RequirePermissions({ entity: 'Announcement', action: 'read' })
  stats(
    @Param('id') id: string,
    @Query('page') page: number,
    @Query('pageSize') pageSize: number,
    @Query('status') status: 'all' | 'acked' | 'pending',
    @Query('search') search: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.announcementsService.stats(id, { page, pageSize, status, search }, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: '修改通知公告' })
  @RequirePermissions({ entity: 'Announcement', action: 'update' })
  update(
    @Param('id') id: string,
    @Body() body: Partial<CreateAnnouncementInput>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.announcementsService.update(id, body, user);
  }

  @Post(':id/revoke')
  @ApiOperation({ summary: '撤回通知公告' })
  @RequirePermissions({ entity: 'Announcement', action: 'update' })
  revoke(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.announcementsService.revoke(id, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除通知公告' })
  @RequirePermissions({ entity: 'Announcement', action: 'delete' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.announcementsService.remove(id, user);
  }
}
