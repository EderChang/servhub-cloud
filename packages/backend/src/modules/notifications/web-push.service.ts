import { currentTenantId } from '../../common/tenant';
import { Injectable, Logger } from '@nestjs/common';
import webPush from 'web-push';
import { PrismaService } from '../../prisma/prisma.service';
import type { SaveBrowserPushSubscriptionDto } from './dto';

interface WebPushPayload {
  title: string;
  message: string;
  type: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class WebPushService {
  private readonly logger = new Logger(WebPushService.name);
  private vapidPromise?: Promise<{ publicKey: string; privateKey: string }>;

  constructor(private readonly prisma: PrismaService) {}

  private ensureVapidKeys() {
    this.vapidPromise ??= this.loadOrCreateVapidKeys().catch((error) => {
      this.vapidPromise = undefined;
      throw error;
    });
    return this.vapidPromise;
  }

  private async loadOrCreateVapidKeys() {
    const settings = await this.prisma.setting.findMany({
      where: { key: { in: ['webPush.vapid.publicKey', 'webPush.vapid.privateKey'] } },
    });
    const values = new Map(settings.map((item) => [item.key, item.value]));
    let publicKey = values.get('webPush.vapid.publicKey');
    let privateKey = values.get('webPush.vapid.privateKey');
    if (!publicKey || !privateKey) {
      const generated = webPush.generateVAPIDKeys();
      publicKey = generated.publicKey;
      privateKey = generated.privateKey;
      await this.prisma.$transaction([
        this.prisma.setting.upsert({
          where: { tenantId_key: { tenantId: currentTenantId(), key: 'webPush.vapid.publicKey' } },
          create: { key: 'webPush.vapid.publicKey', value: publicKey, type: 'string' },
          update: { value: publicKey, type: 'string' },
        }),
        this.prisma.setting.upsert({
          where: { tenantId_key: { tenantId: currentTenantId(), key: 'webPush.vapid.privateKey' } },
          create: { key: 'webPush.vapid.privateKey', value: privateKey, type: 'string' },
          update: { value: privateKey, type: 'string' },
        }),
      ]);
    }
    webPush.setVapidDetails(
      process.env.WEB_PUSH_SUBJECT || 'mailto:support@servhub.local',
      publicKey,
      privateKey,
    );
    return { publicKey, privateKey };
  }

  async getConfig() {
    const { publicKey } = await this.ensureVapidKeys();
    return { supported: true, publicKey };
  }

  async subscribe(
    userId: string,
    dto: SaveBrowserPushSubscriptionDto,
    userAgent?: string,
  ) {
    await this.ensureVapidKeys();
    await this.prisma.browserPushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: {
        userId,
        endpoint: dto.endpoint,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        userAgent: userAgent?.slice(0, 500) || null,
      },
      update: {
        userId,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        userAgent: userAgent?.slice(0, 500) || null,
      },
    });
    return { subscribed: true };
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.prisma.browserPushSubscription.deleteMany({
      where: { userId, endpoint },
    });
    return { subscribed: false };
  }

  async sendToUsers(userIds: string[], payload: WebPushPayload) {
    const uniqueUserIds = Array.from(new Set(userIds));
    if (uniqueUserIds.length === 0) return;
    await this.ensureVapidKeys();
    const subscriptions = await this.prisma.browserPushSubscription.findMany({
      where: { userId: { in: uniqueUserIds } },
    });
    const body = JSON.stringify(payload);
    await Promise.all(subscriptions.map(async (subscription) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          body,
          { TTL: 60 * 60, urgency: 'high' },
        );
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await this.prisma.browserPushSubscription.delete({
            where: { id: subscription.id },
          }).catch(() => undefined);
          return;
        }
        this.logger.warn(
          `浏览器推送失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }));
  }
}
