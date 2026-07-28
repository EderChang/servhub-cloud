import { Module } from '@nestjs/common';
import { ApiUsersController } from './api-users.controller';
import { ApiUsersService } from './api-users.service';

@Module({
  controllers: [ApiUsersController],
  providers: [ApiUsersService],
  // 导出 ApiUsersService, 供 JwtAuthGuard / 其他模块调用 validateToken
  exports: [ApiUsersService],
})
export class ApiUsersModule {}
