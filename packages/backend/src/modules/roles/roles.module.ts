import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import { PrismaModule } from '../../prisma/prisma.module';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  // DiscoveryModule：权限目录自动扫描需要 DiscoveryService / MetadataScanner / Reflector
  imports: [PrismaModule, DiscoveryModule],
  controllers: [RolesController],
  providers: [RolesService],
  exports: [RolesService],
})
export class RolesModule {}
