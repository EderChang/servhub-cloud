import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }

  async onModuleInit() {
    await this.$connect();
    this.logger.log('数据库连接已建立');

    // SQLite 启用 WAL 模式提升并发
    // 注意: PRAGMA journal_mode 返回结果, 用 queryRaw 而非 executeRaw
    if (process.env.DATABASE_URL?.startsWith('file:')) {
      try {
        await this.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
        await this.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
      } catch (err) {
        this.logger.warn(`SQLite PRAGMA 设置失败: ${err}`);
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
    this.logger.log('数据库连接已关闭');
  }
}
