import { Module } from '@nestjs/common';
import { SeedsService } from './seeds.service';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [SeedsService],
})
export class SeedsModule {}
