import { Controller, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { EmbedService } from './embed.service';

@ApiTags('嵌入页兼容模式')
@Controller('embed')
export class EmbedController {
  constructor(private readonly embedService: EmbedService) {}

  @Post(':pageKey/session')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '创建短期兼容嵌入会话' })
  createSession(@Param('pageKey') pageKey: string, @CurrentUser() user: AuthenticatedUser) {
    return this.embedService.createSession(pageKey, user);
  }
}
