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
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeFeishuService } from './knowledge-feishu.service';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('知识库')
@ApiBearerAuth('access-token')
@Controller('knowledge')
export class KnowledgeController {
  constructor(
    private readonly knowledgeService: KnowledgeService,
    private readonly feishuService: KnowledgeFeishuService,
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
  findAll(
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('parentId') parentId?: string,
    @Query('projectId') projectId?: string,
    @Query('source') source?: string,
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
    }>,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.update(id, data, user as AuthenticatedUser);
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
