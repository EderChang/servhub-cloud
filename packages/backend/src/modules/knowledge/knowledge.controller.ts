import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { KnowledgeService } from './knowledge.service';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('知识库')
@ApiBearerAuth('access-token')
@Controller('knowledge')
export class KnowledgeController {
  constructor(private readonly knowledgeService: KnowledgeService) {}

  @Get('tree')
  @ApiOperation({ summary: '获取知识库文件树结构' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  getTree(@CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.getTree(user as AuthenticatedUser);
  }

  @Get()
  @ApiOperation({ summary: '知识库列表（支持分页、搜索、分类筛选）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'category', required: false, type: String })
  @ApiQuery({ name: 'parentId', required: false, type: String })
  findAll(
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('parentId') parentId?: string,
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

  @Get(':id')
  @ApiOperation({ summary: '知识条目详情' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'read' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.findOne(id, user as AuthenticatedUser);
  }

  @Post()
  @ApiOperation({ summary: '创建知识条目（文件夹或文档）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'create' })
  create(
    @Body() data: {
      title: string;
      content?: string;
      category?: string;
      tags?: string[];
      parentId?: string | null;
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

  @Put(':id')
  @ApiOperation({ summary: '更新知识条目' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'update' })
  update(
    @Param('id') id: string,
    @Body() data: Partial<{
      title: string;
      content: string;
      category: string;
      tags: string[];
      parentId: string | null;
      type: 'folder' | 'document';
      sortOrder: number;
    }>,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.knowledgeService.update(id, data, user as AuthenticatedUser);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除知识条目（含子节点）' })
  @RequirePermissions({ entity: 'KnowledgeBase', action: 'delete' })
  remove(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.knowledgeService.remove(id, user as AuthenticatedUser);
  }
}
