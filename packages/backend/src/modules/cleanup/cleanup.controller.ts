import { Body, Controller, Post, Get } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { CleanupService } from './cleanup.service';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('系统清理')
@ApiBearerAuth('access-token')
@Controller('cleanup')
export class CleanupController {
  constructor(private readonly cleanupService: CleanupService) {}

  @Get('settings')
  @ApiOperation({ summary: '获取清理相关设置' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  async getSettings() {
    // 返回当前清理设置
    return {
      activityRetentionDays: 90,
      notificationRetentionDays: 30,
      ticketArchiveDays: 180,
      imageAttachmentDays: 90,
    };
  }

  @Post('run')
  @ApiOperation({ summary: '手动执行全部清理（仅超级管理员）' })
  @RequirePermissions({ entity: 'Setting', action: 'delete' })
  async runCleanup() {
    return this.cleanupService.runAutoCleanup();
  }

  @Post('activities')
  @ApiOperation({ summary: '清理老旧活动日志' })
  @RequirePermissions({ entity: 'Setting', action: 'delete' })
  async cleanActivities(@Body() dto: { retentionDays?: number }) {
    return this.cleanupService.cleanOldActivities(dto?.retentionDays);
  }

  @Post('notifications')
  @ApiOperation({ summary: '清理老旧通知' })
  @RequirePermissions({ entity: 'Setting', action: 'delete' })
  async cleanNotifications(@Body() dto: { retentionDays?: number }) {
    return this.cleanupService.cleanOldNotifications(dto?.retentionDays);
  }

  @Post('tickets')
  @ApiOperation({ summary: '归档历史工单' })
  @RequirePermissions({ entity: 'Setting', action: 'delete' })
  async archiveTickets(@Body() dto: { retentionDays?: number }) {
    return this.cleanupService.archiveOldTickets(dto?.retentionDays);
  }

  @Post('attachments/images')
  @ApiOperation({ summary: '清理超期图片附件' })
  @RequirePermissions({ entity: 'Setting', action: 'delete' })
  async cleanImages() {
    return this.cleanupService.cleanOldImageAttachments();
  }

  @Post('attachments/category')
  @ApiOperation({ summary: '按分类清理附件' })
  @RequirePermissions({ entity: 'Setting', action: 'delete' })
  async cleanByCategory(@Body() dto: { category: 'image' | 'document' | 'video' | 'audio' | 'other'; olderThanDays?: number }) {
    return this.cleanupService.cleanAttachmentsByCategory(dto.category, dto.olderThanDays);
  }
}
