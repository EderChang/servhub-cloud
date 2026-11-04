import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module';
import { LicenseModule } from '../license/license.module';
import { TenantsModule } from '../tenants/tenants.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [PrismaModule, LicenseModule, TenantsModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
