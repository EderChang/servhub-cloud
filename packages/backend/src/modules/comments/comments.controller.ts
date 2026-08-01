import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { CommentsService } from './comments.service';
import { CreateCommentDto, UpdateCommentDto, ReplyCommentDto } from './dto';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { DynamicEntityPermission } from '../../common/decorators/permissions.decorator';

@ApiTags('评论')
@ApiBearerAuth('access-token')
@Controller('comments')
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @Get(':entityType/:entityId')
  @ApiOperation({ summary: '评论列表 (按时间正序, 包含 replies)' })
  @DynamicEntityPermission('read')
  findAll(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.findAll(entityType, entityId, user);
  }

  @Post(':id/reply')
  @ApiOperation({ summary: '回复评论' })
  reply(
    @Param('id') id: string,
    @Body() dto: ReplyCommentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.reply(id, dto, user);
  }

  @Post(':entityType/:entityId')
  @ApiOperation({ summary: '创建评论' })
  @DynamicEntityPermission('update')
  create(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Body() dto: CreateCommentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.create(entityType, entityId, dto, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新评论内容 (仅作者或管理员)' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCommentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除评论 (仅作者或管理员, 级联删除 replies)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.commentsService.remove(id, user);
  }

}
