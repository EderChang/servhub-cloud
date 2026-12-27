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
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { BadRequestException } from '@nestjs/common';
import { GuideService, type GuideFlowInput } from './guide.service';
import { CurrentUser, type AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('流程编排')
@Controller('guide')
export class GuideController {
  constructor(private readonly guideService: GuideService) {}

  // ────────────────────── 成员端 ──────────────────────

  @Get('available')
  @ApiOperation({ summary: '我能用的流程（按全员/角色/团队下发）与执行进度' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  available(@CurrentUser() user?: AuthenticatedUser) {
    return this.guideService.available(user as AuthenticatedUser);
  }

  @Post('flows/:id/start')
  @ApiOperation({ summary: '开始（或继续）一条流程，返回执行记录' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  start(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.guideService.startRun(id, user as AuthenticatedUser);
  }

  @Post('runs/:runId/advance')
  @ApiOperation({ summary: '推进到某一步' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  advance(
    @Param('runId') runId: string,
    @Body() body: { index: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.guideService.advanceRun(runId, body?.index ?? 0, user as AuthenticatedUser);
  }

  @Post('runs/:runId/finish')
  @ApiOperation({ summary: '结束流程：completed / abandoned' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  finish(
    @Param('runId') runId: string,
    @Body() body: { status: 'completed' | 'abandoned' },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.guideService.finishRun(
      runId,
      body?.status === 'abandoned' ? 'abandoned' : 'completed',
      user as AuthenticatedUser,
    );
  }

  // ────────────────────── 管理端 ──────────────────────

  @Get('template')
  @ApiOperation({ summary: '下载流程导入模板（Excel）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  async template(@Res() res: Response) {
    const buffer = await this.guideService.buildTemplate();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      "attachment; filename*=UTF-8''" + encodeURIComponent('流程导入模板.xlsx'),
    );
    res.send(buffer);
  }

  @Post('import')
  @ApiOperation({ summary: '导入流程（Excel，一行一个步骤，同名合并为一条流程）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'create' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  importExcel(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('请选择要导入的 Excel 文件');
    }
    return this.guideService.importFlows(file.buffer, user as AuthenticatedUser);
  }

  @Get('options')
  @ApiOperation({ summary: '下发范围可选项：角色、团队' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  options() {
    return this.guideService.options();
  }

  @Get('flows')
  @ApiOperation({ summary: '流程列表（含步骤数与执行概况）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  list(@Query('status') status?: string, @Query('search') search?: string) {
    return this.guideService.listFlows({ status, search });
  }

  @Post('flows')
  @ApiOperation({ summary: '新建流程' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'create' })
  create(@Body() body: GuideFlowInput, @CurrentUser() user?: AuthenticatedUser) {
    return this.guideService.createFlow(body, user as AuthenticatedUser);
  }

  // 批量路由必须排在 flows/:id 之前，否则 "batch" 会被当成流程 id 命中单条接口
  @Post('flows/batch/publish')
  @ApiOperation({ summary: '批量发布 / 下架' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'update' })
  batchPublish(@Body() body: { ids?: string[]; published?: boolean }) {
    return this.guideService.batchPublish(body?.ids ?? [], Boolean(body?.published));
  }

  @Post('flows/batch/delete')
  @ApiOperation({ summary: '批量删除流程（下架并软删）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'delete' })
  batchRemove(@Body() body: { ids?: string[] }) {
    return this.guideService.batchRemove(body?.ids ?? []);
  }

  @Get('flows/:id')
  @ApiOperation({ summary: '流程详情（含步骤）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  detail(@Param('id') id: string) {
    return this.guideService.getFlow(id);
  }

  @Put('flows/:id')
  @ApiOperation({ summary: '编辑流程（整体覆盖步骤）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'update' })
  update(
    @Param('id') id: string,
    @Body() body: GuideFlowInput,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.guideService.updateFlow(id, body, user as AuthenticatedUser);
  }

  @Delete('flows/:id')
  @ApiOperation({ summary: '删除流程（下架并软删）' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.guideService.removeFlow(id);
  }

  @Post('flows/:id/publish')
  @ApiOperation({ summary: '发布 / 下架' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'update' })
  publish(@Param('id') id: string, @Body() body: { published: boolean }) {
    return this.guideService.publish(id, Boolean(body?.published));
  }

  @Get('flows/:id/stats')
  @ApiOperation({ summary: '执行情况：完成率、卡点步骤' })
  @RequirePermissions({ entity: 'GuideFlow', action: 'read' })
  stats(@Param('id') id: string) {
    return this.guideService.stats(id);
  }
}
