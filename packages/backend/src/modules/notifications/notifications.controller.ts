import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import {
  NotificationPopupSettingsDto,
  PresenceHeartbeatDto,
  QueryNotificationDto,
  RemoveBrowserPushSubscriptionDto,
  SaveBrowserPushSubscriptionDto,
  SendHelpRequestDto,
  UpsertTicketReminderRuleDto,
} from './dto';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('通知')
@ApiBearerAuth('access-token')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('reminder-rules')
  @ApiOperation({ summary: '工单提醒规则列表' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  listReminderRules(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.listReminderRules(user);
  }

  @Post('reminder-rules')
  @ApiOperation({ summary: '新增工单提醒规则' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  createReminderRule(
    @Body() dto: UpsertTicketReminderRuleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.createReminderRule(dto, user);
  }

  @Patch('reminder-rules/:id')
  @ApiOperation({ summary: '修改工单提醒规则' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateReminderRule(
    @Param('id') id: string,
    @Body() dto: UpsertTicketReminderRuleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.updateReminderRule(id, dto, user);
  }

  @Delete('reminder-rules/:id')
  @ApiOperation({ summary: '删除工单提醒规则' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  removeReminderRule(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.removeReminderRule(id, user);
  }

  @Get('reminder-history')
  @ApiOperation({ summary: '工单提醒发送记录' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  reminderHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.notificationsService.reminderHistory(user, page, pageSize);
  }

  /**
   * 弹窗显示设置：GET 不限制权限，成员也要按这个设置决定弹窗停留多久；
   * 修改仍然只允许有 Setting:update 的管理员。
   */
  @Get('popup-settings')
  @ApiOperation({ summary: '通知弹窗显示设置（工单提醒持久化 / 浮动秒数）' })
  popupSettings() {
    return this.notificationsService.getPopupSettings();
  }

  @Put('popup-settings')
  @ApiOperation({ summary: '保存通知弹窗显示设置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updatePopupSettings(
    @Body() dto: NotificationPopupSettingsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.updatePopupSettings(dto, user);
  }

  @Get('push/config')
  @ApiOperation({ summary: '获取浏览器推送订阅配置' })
  browserPushConfig() {
    return this.notificationsService.browserPushConfig();
  }

  @Post('push/subscribe')
  @ApiOperation({ summary: '订阅当前浏览器的 Windows 桌面通知' })
  subscribeBrowserPush(
    @Body() dto: SaveBrowserPushSubscriptionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.subscribeBrowserPush(user.id, dto);
  }

  @Post('push/unsubscribe')
  @ApiOperation({ summary: '取消当前浏览器的桌面通知订阅' })
  unsubscribeBrowserPush(
    @Body() dto: RemoveBrowserPushSubscriptionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.unsubscribeBrowserPush(user.id, dto.endpoint);
  }

  @Post('presence/heartbeat')
  @ApiOperation({ summary: '更新在线状态' })
  heartbeat(
    @Body() dto: PresenceHeartbeatDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.heartbeat(user.id, dto);
  }

  @Get('presence/online')
  @ApiOperation({ summary: '在线同事列表' })
  onlineColleagues(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.onlineColleagues(user.id);
  }

  @Post('help')
  @ApiOperation({ summary: '发送在线求助' })
  sendHelp(
    @Body() dto: SendHelpRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.sendHelpRequest(dto, user);
  }

  @Get()
  @ApiOperation({ summary: '当前用户的通知列表 (分页)' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryNotificationDto,
  ) {
    return this.notificationsService.findAll(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: '未读通知数量' })
  unreadCount(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.unreadCount(user.id);
  }

  @Patch('read-all')
  @ApiOperation({ summary: '全部标记已读' })
  markAllAsRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.markAllAsRead(user.id);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: '标记单条通知已读' })
  markAsRead(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.markAsRead(id, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除通知' })
  remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.remove(id, user);
  }
}
