import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { BiCenterConnectorsService } from './bi-center-connectors.service';
import { BiCenterTablesService } from './bi-center-tables.service';
import { BiCenterQueryService } from './bi-center-query.service';
import { BiCenterChartsService } from './bi-center-charts.service';
import { BiCenterBoardsService } from './bi-center-boards.service';
import { BiCenterSharesService } from './bi-center-shares.service';
import { BiCenterWorkbenchService } from './bi-center-workbench.service';
import { BiCenterAiService } from './bi-center-ai.service';
import type { QueryInput } from './bi-center.types';

function sendDownload(res: Response, file: { filename: string; mimeType: string; content: Buffer }, disposition: 'attachment' | 'inline' = 'attachment') {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(file.filename)}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(file.content);
}

// ─────────────────────────────────────────────────────────────
// 数据源连接
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 数据源')
@ApiBearerAuth('access-token')
@Controller('bi-center/connectors')
export class BiCenterConnectorsController {
  constructor(private readonly service: BiCenterConnectorsService) {}

  @Get()
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  list() {
    return this.service.list();
  }

  @Post()
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  create(@Body() dto: any, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(dto, user.id);
  }

  @Get(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Patch(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  update(@Param('id') id: string, @Body() dto: any) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Post(':id/test')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  test(@Param('id') id: string) {
    return this.service.test(id);
  }

  @Get(':id/tables')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  remoteTables(@Param('id') id: string) {
    return this.service.remoteTables(id);
  }
}

// ─────────────────────────────────────────────────────────────
// 数据集（上传 / 导入 / 字段 / 预览 / 导出）
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 数据集')
@ApiBearerAuth('access-token')
@Controller('bi-center/tables')
export class BiCenterTablesController {
  constructor(private readonly service: BiCenterTablesService) {}

  @Get()
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  list(@Query('search') search?: string) {
    return this.service.list(search);
  }

  @Post('upload')
  @ApiOperation({ summary: '上传 Excel / CSV 创建数据集' })
  @ApiConsumes('multipart/form-data')
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 30 * 1024 * 1024, files: 1 } }))
  upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { name?: string; description?: string; sheetName?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.createFromUpload(file, body ?? {}, user.id);
  }

  @Post('import')
  @ApiOperation({ summary: '从数据源（数据库表 / SQL / HTTP API / 在线文档多维表格）导入为数据集' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  importFromConnector(@Body() dto: any, @CurrentUser() user: AuthenticatedUser) {
    return this.service.createFromConnector(dto, user.id);
  }

  @Post(':id/refresh')
  @ApiOperation({ summary: '刷新数据集（重新从数据源拉取数据）' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  refresh(@Param('id') id: string) {
    return this.service.refresh(id);
  }

  @Get(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Patch(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  update(@Param('id') id: string, @Body() dto: any) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Get(':id/rows')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  preview(
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
  ) {
    return this.service.preview(id, {
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 20,
      search,
    });
  }

  @Get(':id/export')
  @RequirePermissions({ entity: 'BiDashboard', action: 'export' })
  async exportXlsx(@Param('id') id: string, @Res() res: Response) {
    const file = await this.service.exportXlsx(id);
    sendDownload(res, file);
  }

  @Post(':id/fields')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  addField(@Param('id') id: string, @Body() dto: any) {
    return this.service.addCalculatedField(id, dto);
  }

  @Post(':id/fields/validate')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  validateExpression(@Param('id') id: string, @Body() body: { expression?: string }) {
    return this.service.validateExpression(id, String(body?.expression ?? ''));
  }

  @Patch(':id/fields/:fieldId')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  updateField(@Param('id') id: string, @Param('fieldId') fieldId: string, @Body() dto: any) {
    return this.service.updateField(id, fieldId, dto);
  }

  @Delete(':id/fields/:fieldId')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  deleteField(@Param('id') id: string, @Param('fieldId') fieldId: string) {
    return this.service.deleteField(id, fieldId);
  }
}

// ─────────────────────────────────────────────────────────────
// 查询引擎（图表设计器实时预览）
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 查询')
@ApiBearerAuth('access-token')
@Controller('bi-center/query')
export class BiCenterQueryController {
  constructor(private readonly service: BiCenterQueryService) {}

  @Post()
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  run(@Body() body: QueryInput) {
    return this.service.runQuery(body);
  }

  @Post('validate-measure')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  validateMeasure(@Body() body: { tableId?: string; formula?: string }) {
    return this.service.validateMeasure(String(body?.tableId ?? ''), String(body?.formula ?? ''));
  }
}

// ─────────────────────────────────────────────────────────────
// 图表
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 图表')
@ApiBearerAuth('access-token')
@Controller('bi-center/charts')
export class BiCenterChartsController {
  constructor(private readonly service: BiCenterChartsService) {}

  @Get()
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  list(@Query('search') search?: string, @Query('tableId') tableId?: string) {
    return this.service.list(search, tableId);
  }

  @Post()
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  create(@Body() dto: any, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(dto, user.id);
  }

  @Get(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Patch(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  update(@Param('id') id: string, @Body() dto: any) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Post(':id/duplicate')
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.duplicate(id, user.id);
  }

  @Post(':id/data')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  data(@Param('id') id: string) {
    return this.service.getData(id);
  }

  @Get(':id/export')
  @RequirePermissions({ entity: 'BiDashboard', action: 'export' })
  async exportXlsx(@Param('id') id: string, @Res() res: Response) {
    const file = await this.service.exportXlsx(id);
    sendDownload(res, file);
  }
}

// ─────────────────────────────────────────────────────────────
// 仪表板 / 数据大屏（草稿 → 发布快照）
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 仪表板')
@ApiBearerAuth('access-token')
@Controller('bi-center/boards')
export class BiCenterBoardsController {
  constructor(private readonly service: BiCenterBoardsService) {}

  @Get()
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  list(@Query('kind') kind?: string, @Query('search') search?: string) {
    return this.service.list({ kind, search });
  }

  @Post()
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  create(@Body() dto: any, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(dto, user.id);
  }

  @Get(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Patch(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  update(@Param('id') id: string, @Body() dto: any) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Post(':id/publish')
  @RequirePermissions({ entity: 'BiDashboard', action: 'share' })
  publish(@Param('id') id: string) {
    return this.service.publish(id);
  }

  @Post(':id/restore-published')
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  restorePublished(@Param('id') id: string) {
    return this.service.restorePublished(id);
  }

  @Post(':id/duplicate')
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.duplicate(id, user.id);
  }
}

// ─────────────────────────────────────────────────────────────
// 分享管理
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 分享')
@ApiBearerAuth('access-token')
@Controller('bi-center/shares')
export class BiCenterSharesController {
  constructor(private readonly service: BiCenterSharesService) {}

  @Get()
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  list() {
    return this.service.list();
  }

  @Post()
  @RequirePermissions({ entity: 'BiDashboard', action: 'share' })
  create(@Body() dto: any, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(dto, user.id);
  }

  @Patch(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'share' })
  update(@Param('id') id: string, @Body() dto: any) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions({ entity: 'BiDashboard', action: 'share' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}

// ─────────────────────────────────────────────────────────────
// 公开分享访问（免登录）
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 公开分享')
@Controller('bi-center/public')
@Public()
export class BiCenterPublicController {
  constructor(private readonly service: BiCenterSharesService) {}

  @Get('shares/:token')
  access(@Param('token') token: string, @Query('password') password?: string) {
    return this.service.publicAccess(token, password);
  }

  @Post('shares/:token/query')
  query(
    @Param('token') token: string,
    @Body() body: { password?: string; query?: QueryInput },
  ) {
    return this.service.publicQuery(token, body?.password, body?.query as QueryInput);
  }

  @Post('shares/:token/ai')
  ai(
    @Param('token') token: string,
    @Body() body: { password?: string; tableId?: string; question?: string },
  ) {
    return this.service.publicAi(token, body?.password, body ?? {});
  }
}

// ─────────────────────────────────────────────────────────────
// 智能体（数据洞察摘要）
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 智能体')
@ApiBearerAuth('access-token')
@Controller('bi-center/ai')
export class BiCenterAiController {
  constructor(private readonly service: BiCenterAiService) {}

  @Post('insight')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  insight(@Body() body: { tableId?: string; question?: string }) {
    return this.service.generate(body ?? {});
  }
}

// ─────────────────────────────────────────────────────────────
// 工作台（统计 / 最近 / 收藏 / 模板）
// ─────────────────────────────────────────────────────────────
@ApiTags('BI 中心 · 工作台')
@ApiBearerAuth('access-token')
@Controller('bi-center')
export class BiCenterWorkbenchController {
  constructor(private readonly service: BiCenterWorkbenchService) {}

  @Get('overview')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.service.overview(user.id);
  }

  @Post('visits')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  touchVisit(@Body() body: any, @CurrentUser() user: AuthenticatedUser) {
    return this.service.touchVisit(user.id, body ?? {});
  }

  @Get('templates')
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  templates() {
    return this.service.listTemplates();
  }

  @Post('templates/:key/apply')
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  applyTemplate(@Param('key') key: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.applyTemplate(key, user.id);
  }
}
