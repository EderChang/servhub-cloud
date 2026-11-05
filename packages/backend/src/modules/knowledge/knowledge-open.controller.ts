import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ApiUserOnly, ApiUserOnlyGuard } from '../../common/guards/api-user-only.guard';
import { KnowledgeService, toPlainText } from './knowledge.service';
import { KnowledgeAiService } from './knowledge-ai.service';

/**
 * 知识库对外开放接口。
 *
 * 收口原则：对外一律走「API 用户」——
 * 令牌用 X-API-Token（在「API 用户」页签生成），权限用 ApiUserScope 的
 * KnowledgeBase.read 控制，数据范围支持 all / self。内部登录用户调不到这里，
 * 免得对外开放面和后台管理面混用。
 *
 * 这组接口只读：搜索、问答、目录树、文档详情、标签。写操作仍留在后台管理接口里，
 * 由内部用户的角色权限控制。
 */
@ApiTags('知识库开放接口（API 用户）')
@ApiBearerAuth('access-token')
@Controller('knowledge/open')
@ApiUserOnly()
@UseGuards(ApiUserOnlyGuard)
export class KnowledgeOpenController {
  constructor(
    private readonly knowledgeService: KnowledgeService,
    private readonly aiService: KnowledgeAiService,
  ) {}

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '知识检索（按关键词召回，返回摘要与得分）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  search(
    @Body() body: { q?: string; projectId?: string; limit?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.suggest(
      {
        q: body?.q,
        projectId: body?.projectId,
        limit: body?.limit,
        scene: 'open-api',
      },
      user as AuthenticatedUser,
    );
  }

  @Post('ask')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '基于知识库回答（回答带资料引用，资料不足返回 no_knowledge）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  ask(
    @Body() body: { q?: string; projectId?: string; mode?: 'answer' | 'reply' },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.aiService.ask(
      { ...(body ?? {}), scene: 'open-api' },
      user as AuthenticatedUser,
    );
  }

  @Get('tree')
  @ApiOperation({ summary: '知识目录树（不下发正文）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  tree(
    @Query('projectId') projectId?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.getTreeForApi(
      user as AuthenticatedUser,
      projectId,
    );
  }

  @Get('docs/:id')
  @ApiOperation({ summary: '文档详情（同时返回 html 与纯文本，便于外部渲染或喂模型）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  async doc(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const detail = await this.knowledgeService.findOneForApi(
      id,
      user as AuthenticatedUser,
    );
    return {
      id: detail.id,
      title: detail.title,
      content: detail.content ?? '',
      text: toPlainText(detail.content ?? ''),
      excerpt: detail.excerpt ?? '',
      category: detail.category ?? null,
      tags: detail.tags ?? [],
      projectId: detail.projectId ?? null,
      version: detail.version ?? 1,
      updatedAt: detail.updatedAt,
    };
  }

  @Get('tags')
  @ApiOperation({ summary: '全部标签及文档数（做筛选器用）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  tags(@CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.listTags(user as AuthenticatedUser);
  }
}
