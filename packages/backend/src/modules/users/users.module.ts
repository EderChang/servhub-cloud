import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module';
import { LicenseModule } from '../license/license.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [PrismaModule, LicenseModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
