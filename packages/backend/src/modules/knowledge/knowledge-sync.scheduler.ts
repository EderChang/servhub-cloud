import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { KnowledgeFeishuService } from './knowledge-feishu.service';
import { isMultiTenant } from '../../common/tenant/tenant.types';
import { runWithTenant } from '../../common/tenant/tenant-context';

/** 定时同步用系统身份，不绑定具体账号 */
const SYSTEM_USER = {
  id: 'system',
  username: 'system',
  email: '',
  firstName: '系统',
  lastName: '同步',
  roles: [],
  permissions: [],
  type: 'user',
  tenantId: '_default',
} as unknown as AuthenticatedUser;

/**
 * 飞书知识库定时同步。
 *
 * 之前只能人手点「同步」，文档会慢慢失真。这里每 N 分钟检查一次：
 * 集成状态是 active 才跑，且只同步 source=feishu 的文档，跑完记一条日志。
 * 间隔由 KNOWLEDGE_FEISHU_SYNC_MINUTES 控制，设 0 即关闭。
 */
@Injectable()
export class KnowledgeSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KnowledgeSyncScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly feishu: KnowledgeFeishuService,
  ) {}

  onModuleInit(): void {
    const minutes = Number(process.env.KNOWLEDGE_FEISHU_SYNC_MINUTES ?? 30);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      this.logger.log('飞书知识库定时同步未启用（KNOWLEDGE_FEISHU_SYNC_MINUTES<=0）');
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, minutes * 60_000);
    // 不阻止进程退出
    this.timer.unref?.();
    this.logger.log(`飞书知识库定时同步已启用：每 ${minutes} 分钟检查一次`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (isMultiTenant()) {
        const tenants = await this.prisma.tenant.findMany({
          where: { status: 'active' },
          select: { id: true, name: true },
        });
        for (const tenant of tenants) {
          await runWithTenant(
            tenant.id,
            async () => {
              await this.syncCurrentTenant(tenant.name);
            },
            { source: 'explicit' },
          );
        }
      } else {
        await this.syncCurrentTenant('single');
      }
    } catch (error) {
      this.logger.warn(
        `飞书定时同步异常：${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async syncCurrentTenant(label: string): Promise<void> {
    const integration = await this.prisma.knowledgeIntegration.findFirst({
      where: { type: 'feishu' },
      select: { status: true },
    });
    if (!integration || integration.status !== 'active') return;

    const result = await this.feishu.syncAll(SYSTEM_USER);
    if (result.synced > 0 || result.failures.length > 0) {
      this.logger.log(
        `[${label}] 飞书同步完成：成功 ${result.synced}/${result.total}，失败 ${result.failures.length}`,
      );
    }
  }
}
