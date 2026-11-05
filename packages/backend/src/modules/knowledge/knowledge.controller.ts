import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeFeishuService } from './knowledge-feishu.service';
import { KnowledgeAiService } from './knowledge-ai.service';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';
import {
  SessionUserOnly,
  SessionUserOnlyGuard,
} from '../../common/guards/api-user-only.guard';

@ApiTags('知识库')
@ApiBearerAuth('access-token')
@Controller('knowledge')
@SessionUserOnly()
@UseGuards(SessionUserOnlyGuard)
export class KnowledgeController {
  constructor(
    private readonly knowledgeService: KnowledgeService,
    private readonly feishuService: KnowledgeFeishuService,
    private readonly aiService: KnowledgeAiService,
  ) {}

  @Get('tree')
  @ApiOperation({ summary: '获取知识库文件树（可按项目过滤，不下发正文）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  getTree(
    @Query('projectId') projectId?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.getTree(user as AuthenticatedUser, {
      projectId: projectId ?? 'all',
    });
  }

  @Get('projects')
  @ApiOperation({ summary: '知识库项目维度概览（含文档数与最近更新时间）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  getProjectOverview(@CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.getProjectOverview(user as AuthenticatedUser);
  }

  @Get()
  @ApiOperation({ summary: '知识库列表（支持分页、搜索、分类、项目筛选）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'category', required: false, type: String })
  @ApiQuery({ name: 'parentId', required: false, type: String })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  @ApiQuery({ name: 'source', required: false, type: String })
  @ApiQuery({ name: 'tags', required: false, type: String, description: '标签筛选，逗号分隔' })
  findAll(
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('parentId') parentId?: string,
    @Query('projectId') projectId?: string,
    @Query('source') source?: string,
    @Query('tags') tags?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    let normalizedParentId: string | null | undefined = undefined;
    if (parentId !== undefined) {
      normalizedParentId = parentId === 'null' ? null : parentId;
    }
    return this.knowledgeService.findAll(
      {
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        search,
        category,
        parentId: normalizedParentId,
        projectId,
        source,
        tags: tags
          ? tags
              .split(',')
              .map((tag) => tag.trim())
              .filter(Boolean)
          : undefined,
      },
      user as AuthenticatedUser,
    );
  }

  @Get('categories')
  @ApiOperation({ summary: '获取所有知识分类' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  getCategories(@CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.getCategories(user as AuthenticatedUser);
  }

  // ────────────────────── 飞书集成 ──────────────────────

  /**
   * 飞书文档里的图片：同步时落盘，正文用 <img src> 引用。
   * 文件名含随机串、不可枚举，故不额外鉴权（img 标签无法带 Authorization 头）。
   */
  @Public()
  @Get('media/:name')
  @ApiOperation({ summary: '读取知识库图片（飞书同步落盘）' })
  async media(@Param('name') name: string, @Res() res: Response) {
    const { absolutePath, mimeType } = await this.feishuService.readMedia(name);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(absolutePath);
  }

  @Get('feishu/config')
  @ApiOperation({ summary: '获取飞书集成配置（密钥不回显）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  getFeishuConfig() {
    return this.feishuService.getConfig();
  }

  @Put('feishu/config')
  @ApiOperation({ summary: '保存飞书集成配置' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  saveFeishuConfig(
    @Body()
    body: {
      appId?: string;
      appSecret?: string;
      apiBase?: 'feishu' | 'larksuite';
      webBase?: string;
      clearSecret?: boolean;
    },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.feishuService.saveConfig(body, user as AuthenticatedUser);
  }

  @Post('feishu/test')
  @ApiOperation({ summary: '测试飞书连接' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  testFeishu(@CurrentUser() user?: AuthenticatedUser) {
    return this.feishuService.testConnection(user as AuthenticatedUser);
  }

  @Get('feishu/spaces')
  @ApiOperation({ summary: '飞书知识空间列表' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  listFeishuSpaces() {
    return this.feishuService.listSpaces();
  }

  @Get('feishu/nodes')
  @ApiOperation({ summary: '飞书知识空间节点（懒加载一层）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'spaceId', required: true, type: String })
  @ApiQuery({ name: 'parentToken', required: false, type: String })
  listFeishuNodes(
    @Query('spaceId') spaceId: string,
    @Query('parentToken') parentToken?: string,
  ) {
    return this.feishuService.listNodes(spaceId, parentToken);
  }

  @Post('feishu/import')
  @ApiOperation({ summary: '从飞书导入节点（含子结构）到知识库' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  importFeishu(
    @Body()
    body: {
      spaceId: string;
      tokens: string[];
      parentId?: string | null;
      projectId?: string | null;
      includeDescendants?: boolean;
    },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.feishuService.importNodes(body, user as AuthenticatedUser);
  }

  @Post('feishu/import-link')
  @ApiOperation({ summary: '从飞书文档链接导入（不依赖知识空间列表）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  importFeishuByLink(
    @Body()
    body: {
      url: string;
      parentId?: string | null;
      projectId?: string | null;
      includeDescendants?: boolean;
    },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.feishuService.importByLink(body, user as AuthenticatedUser);
  }

  @Post('feishu/sync-all')
  @ApiOperation({ summary: '重新同步所有飞书来源文档' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  syncAllFeishu(@CurrentUser() user?: AuthenticatedUser) {
    return this.feishuService.syncAll(user as AuthenticatedUser);
  }

  // ────────────────────── 检索 / 埋点 / 上传 ──────────────────────
  // 注意：这些静态路由必须声明在 @Get(':id') 之前，否则会被当成 id 匹配

  @Get('suggest')
  @ApiOperation({
    summary: '知识速查（工单侧边栏用）：按工单标题/客户描述召回相关知识',
  })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'q', required: true, type: String })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'ticketId', required: false, type: String })
  @ApiQuery({ name: 'scene', required: false, type: String })
  suggest(
    @Query('q') q: string,
    @Query('projectId') projectId?: string,
    @Query('limit') limit?: string,
    @Query('ticketId') ticketId?: string,
    @Query('scene') scene?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.suggest(
      { q, projectId, limit: limit ? Number(limit) : undefined, ticketId, scene },
      user as AuthenticatedUser,
    );
  }

  @Post('usage')
  @ApiOperation({ summary: '知识使用埋点（曝光/点击/插入/反馈）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  logUsage(
    @Body()
    body: {
      event?: string;
      docId?: string;
      query?: string;
      scene?: string;
      ticketId?: string;
      helpful?: boolean;
    },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.logUsage(body, user as AuthenticatedUser);
  }

  @Post('ask')
  @ApiOperation({
    summary: '基于知识库的 AI 问答 / 建议回复（先关键词召回，再让模型依据资料作答）',
  })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  ask(
    @Body()
    body: { q?: string; projectId?: string; ticketId?: string; mode?: 'answer' | 'reply' },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.aiService.ask(body ?? {}, user as AuthenticatedUser);
  }

  @Get('tags')
  @ApiOperation({ summary: '全部标签及使用次数（列表页筛选用）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  listTags(@CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.listTags(user as AuthenticatedUser);
  }

  @Post('upload')
  @ApiOperation({ summary: '上传知识库正文图片（返回可直接插入的 URL）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    }),
  )
  async uploadImage(
    @UploadedFile() file?: { buffer?: Buffer; mimetype?: string; originalname?: string },
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('未接收到图片文件');
    }
    return this.feishuService.saveLocalImage(file.buffer, file.mimetype);
  }

  // ────────────────────── 回收站 ──────────────────────

  @Get('insights')
  @ApiOperation({ summary: '知识运营概览：新鲜度、命中率、无结果词、高频引用' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'days', required: false, type: Number })
  insights(@Query('days') days?: string) {
    return this.knowledgeService.insights({ days: days ? Number(days) : undefined });
  }

  @Get('trash')
  @ApiOperation({ summary: '回收站列表（已软删的知识条目）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'delete' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  listDeleted(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.knowledgeService.listDeleted({
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Post('restore')
  @ApiOperation({ summary: '从回收站恢复（自动恢复父级链与子节点）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'delete' })
  restore(
    @Body() body: { ids?: string[] },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.restore(body?.ids ?? [], user as AuthenticatedUser);
  }

  @Delete('trash/:id')
  @ApiOperation({ summary: '彻底删除（连带子节点与历史版本）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'delete' })
  purge(@Param('id') id: string) {
    return this.knowledgeService.purge(id);
  }

  // ────────────────────── 版本 ──────────────────────

  @Get(':id/versions')
  @ApiOperation({ summary: '历史版本列表' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  listVersions(@Param('id') id: string) {
    return this.knowledgeService.listVersions(id);
  }

  @Get(':id/versions/:versionId')
  @ApiOperation({ summary: '历史版本详情（含正文）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  getVersion(@Param('id') id: string, @Param('versionId') versionId: string) {
    return this.knowledgeService.getVersion(id, versionId);
  }

  @Post(':id/rollback/:versionId')
  @ApiOperation({ summary: '回滚到指定历史版本' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  rollback(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.rollback(id, versionId, user as AuthenticatedUser);
  }

  // ────────────────────── 文档 CRUD ──────────────────────

  @Get(':id')
  @ApiOperation({ summary: '知识条目详情（含正文）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.findOne(id, user as AuthenticatedUser);
  }

  @Post()
  @ApiOperation({ summary: '创建知识条目（文件夹或文档）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  create(
    @Body()
    data: {
      title: string;
      content?: string;
      category?: string;
      tags?: string[];
      parentId?: string | null;
      projectId?: string | null;
      icon?: string;
      type?: 'folder' | 'document';
    },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.create(data, user as AuthenticatedUser);
  }

  @Post('import')
  @ApiOperation({ summary: '批量导入知识条目（文本解析，每行：标题|分类|内容）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  importText(
    @Body() body: { text: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.importText(body.text, user as AuthenticatedUser);
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: '复制文档' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  duplicate(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.duplicate(id, user as AuthenticatedUser);
  }

  @Post(':id/sync-feishu')
  @ApiOperation({ summary: '重新从飞书同步该文档内容' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  syncFeishu(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.feishuService.syncDoc(id, user as AuthenticatedUser);
  }

  @Put(':id')
  @ApiOperation({ summary: '更新知识条目' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  update(
    @Param('id') id: string,
    @Body()
    data: Partial<{
      title: string;
      content: string;
      category: string;
      tags: string[];
      parentId: string | null;
      projectId: string | null;
      icon: string | null;
      isPinned: boolean;
      type: 'folder' | 'document';
      sortOrder: number;
      /** 打开文档时拿到的版本号；传了就会做乐观锁校验 */
      expectedVersion: number;
    }>,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const { expectedVersion, ...patch } = data;
    return this.knowledgeService.update(id, patch, user as AuthenticatedUser, {
      expectedVersion,
    });
  }

  @Put(':id/move')
  @ApiOperation({ summary: '移动文档到其它父级' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  move(
    @Param('id') id: string,
    @Body() body: { parentId: string | null; sortOrder?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.move(id, body.parentId, body.sortOrder, user as AuthenticatedUser);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除知识条目（含子节点）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'delete' })
  remove(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.remove(id, user as AuthenticatedUser);
  }
}
