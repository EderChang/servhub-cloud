import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ApiUsersController } from './api-users.controller';
import { ApiUsersService } from './api-users.service';
import { ApiCapabilitiesService } from './api-capabilities.service';

@Module({
  imports: [DiscoveryModule],
  controllers: [ApiUsersController],
  providers: [ApiUsersService, ApiCapabilitiesService],
  exports: [ApiUsersService, ApiCapabilitiesService],
})
export class ApiUsersModule {}
