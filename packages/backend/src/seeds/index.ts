import { ConfigService } from '@nestjs/config';
import { config } from 'dotenv';
import { PrismaService } from '../prisma/prisma.service';
import { SeedsService } from '../modules/seeds/seeds.service';

config({ path: '../../.env' });
config();

async function main() {
  const prisma = new PrismaService();
  await prisma.onModuleInit();

  try {
    const seeds = new SeedsService(prisma, new ConfigService());
    await seeds.onModuleInit();
  } finally {
    await prisma.onModuleDestroy();
  }
}

main().catch((error) => {
  console.error('种子数据初始化失败:', error);
  process.exitCode = 1;
});
