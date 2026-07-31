import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** 清理老旧活动日志 */
  async cleanOldActivities(retentionDays?: number): Promise<{ deleted: number }> {
    const days = retentionDays ?? await this.settings.get('cleanup.activityRetentionDays', 90);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const result = await this.prisma.activity.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    this.logger.log(`清理活动日志: 删除 ${result.count} 条（${days}天前）`);
    return { deleted: result.count };
  }

  /** 清理老旧通知 */
  async cleanOldNotifications(retentionDays?: number): Promise<{ deleted: number }> {
    const days = retentionDays ?? await this.settings.get('cleanup.notificationRetentionDays', 30);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const result = await this.prisma.notification.deleteMany({
      where: { createdAt: { lt: cutoff }, isRead: true },
    });
    this.logger.log(`清理通知: 删除 ${result.count} 条（${days}天前已读）`);
    return { deleted: result.count };
  }

  /** 归档历史工单：标记已关闭超过N天的工单为归档 */
  async archiveOldTickets(retentionDays?: number): Promise<{ archived: number }> {
    const days = retentionDays ?? await this.settings.get('cleanup.ticketArchiveDays', 180);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    // 查找已关闭/已解决且超期的工单记录
    const tickets = await this.prisma.record.findMany({
      where: {
        entity: { name: 'Ticket' },
        deletedAt: null,
        updatedAt: { lt: cutoff },
        data: { contains: '"status":"closed"' },
      },
      select: { id: true },
    });
    if (tickets.length === 0) return { archived: 0 };
    // 软删除（归档）
    const result = await this.prisma.record.updateMany({
      where: { id: { in: tickets.map((t) => t.id) } },
      data: { deletedAt: new Date() },
    });
    this.logger.log(`归档历史工单: ${result.count} 条（${days}天前已关闭）`);
    return { archived: result.count };
  }

  /** 清理超过3个月的图片附件 */
  async cleanOldImageAttachments(): Promise<{ deleted: number }> {
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000); // 3个月
    const images = await this.prisma.attachment.findMany({
      where: {
        createdAt: { lt: cutoff },
        mimeType: { startsWith: 'image/' },
      },
      select: { id: true },
    });
    if (images.length === 0) return { deleted: 0 };
    // 删除数据库记录（文件由存储层处理或残留）
    const result = await this.prisma.attachment.deleteMany({
      where: { id: { in: images.map((i) => i.id) } },
    });
    this.logger.log(`清理图片附件: 删除 ${result.count} 个（3个月前）`);
    return { deleted: result.count };
  }

  /** 按分类清理附件 */
  async cleanAttachmentsByCategory(
    category: 'image' | 'document' | 'video' | 'audio' | 'other',
    olderThanDays: number = 0,
  ): Promise<{ deleted: number }> {
    const cutoff = olderThanDays > 0
      ? new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000)
      : undefined;
    const mimeTypeCondition: Record<string, string> = {
      image: 'image/',
      document: 'application/',
      video: 'video/',
      audio: 'audio/',
    };
    const where: Record<string, unknown> = {};
    if (category === 'other') {
      where.NOT = [
        { mimeType: { startsWith: 'image/' } },
        { mimeType: { startsWith: 'application/' } },
        { mimeType: { startsWith: 'video/' } },
        { mimeType: { startsWith: 'audio/' } },
      ];
    } else {
      where.mimeType = { startsWith: mimeTypeCondition[category] };
    }
    if (cutoff) where.createdAt = { lt: cutoff };
    const result = await this.prisma.attachment.deleteMany({ where });
    this.logger.log(`按分类[${category}]清理附件: 删除 ${result.count} 个`);
    return { deleted: result.count };
  }

  /** 执行全部自动清理 */
  async runAutoCleanup(): Promise<{
    activities: { deleted: number };
    notifications: { deleted: number };
    tickets: { archived: number };
    images: { deleted: number };
  }> {
    this.logger.log('开始自动清理任务...');
    const [activities, notifications, tickets, images] = await Promise.all([
      this.cleanOldActivities(),
      this.cleanOldNotifications(),
      this.archiveOldTickets(),
      this.cleanOldImageAttachments(),
    ]);
    this.logger.log('自动清理任务完成');
    return { activities, notifications, tickets, images };
  }
}
