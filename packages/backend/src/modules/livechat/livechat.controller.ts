import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  LivechatService,
  type AgentMessageInput,
  type QuickReplyInput,
  type SessionListQuery,
} from './livechat.service';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { buildMulterStorage, decodeFilename } from '../attachments/attachments.service';

const uploadOptions = {
  storage: buildMulterStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
};

/**
 * 客服接待窗口（坐席端）接口。
 * 权限实体 LiveChat：read 查看排队与会话，update 回复/转接/结束，create 维护快捷回复，delete 删除快捷回复。
 */
@ApiTags('在线咨询-客服接待')
@ApiBearerAuth('access-token')
@Controller('chat')
export class LivechatController {
  constructor(private readonly livechatService: LivechatService) {}

  @Get('overview')
  @ApiOperation({ summary: '接待台顶部指标（排队/接待中/今日受理/首响/满意度）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.livechatService.overview(user);
  }

  @Get('sessions')
  @ApiOperation({ summary: '会话列表：待接入 / 接待中 / 已结束' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  listSessions(@CurrentUser() user: AuthenticatedUser, @Query() query: SessionListQuery) {
    return this.livechatService.listSessions(user, query);
  }

  @Get('sessions/:id')
  @ApiOperation({ summary: '会话详情（含消息与访客历史）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  sessionDetail(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.livechatService.sessionDetail(user, id);
  }

  @Get('customer-fields')
  @ApiOperation({ summary: '客户实体可选字段（窗口表单映射用）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  customerFields() {
    return this.livechatService.customerFieldCatalog();
  }

  @Get('lookup')
  @ApiOperation({ summary: '按工单号 / 客户名称 / 手机号联想客户与工单' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  lookup(@Query('keyword') keyword?: string) {
    return this.livechatService.lookup(keyword);
  }

  @Post('sessions/:id/tickets')
  @ApiOperation({ summary: '按当前会话发起工单（自动关联客户）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  createTicket(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    body: {
      subject?: string;
      priority?: string;
      type?: string;
      description?: string;
      dueDate?: string;
    },
  ) {
    return this.livechatService.createTicketForSession(user, id, body);
  }

  @Post('sessions/:id/ticket-link')
  @ApiOperation({ summary: '引用已有工单（按工单号或客户名称）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  linkTicket(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { keyword?: string; ticketId?: string },
  ) {
    return this.livechatService.linkTicketForSession(user, id, body);
  }

  @Post('sessions/:id/accept')
  @ApiOperation({ summary: '接入会话' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  accept(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.livechatService.acceptSession(user, id);
  }

  @Post('sessions/:id/messages')
  @ApiOperation({ summary: '坐席回复访客' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: AgentMessageInput,
  ) {
    return this.livechatService.agentSend(user, id, body);
  }

  @Post('sessions/:id/transfer')
  @ApiOperation({ summary: '转接给其他客服' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  transfer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { agentId?: string; note?: string },
  ) {
    return this.livechatService.transferSession(user, id, body);
  }

  @Post('sessions/:id/close')
  @ApiOperation({ summary: '结束会话（可写小结与标签）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { reason?: string; summary?: string; tags?: string[] },
  ) {
    return this.livechatService.closeSession(user, id, body);
  }

  @Patch('sessions/:id')
  @ApiOperation({ summary: '补充会话小结与标签' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { summary?: string; tags?: string[] },
  ) {
    return this.livechatService.updateSession(user, id, body);
  }

  @Get('reports')
  @ApiOperation({ summary: '客服中心报表：会话量、服务水平、坐席绩效' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  reports(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('agentId') agentId?: string,
  ) {
    return this.livechatService.reports(user, { from, to, agentId });
  }

  @Get('reports/sessions')
  @ApiOperation({ summary: '客服报表数据明细：逐条会话记录' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  reportSessions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('agentId') agentId?: string,
    @Query('status') status?: string,
    @Query('rating') rating?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.livechatService.reportSessions(user, {
      from,
      to,
      agentId,
      status,
      rating,
      keyword,
      page,
      pageSize,
    });
  }

  @Get('agents')
  @ApiOperation({ summary: '在线客服与负载（用于转接选择）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  agents(@CurrentUser() user: AuthenticatedUser) {
    return this.livechatService.agents(user);
  }

  @Post('presence')
  @ApiOperation({ summary: '坐席在线心跳 / 修改同时接待上限' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  presence(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { online?: boolean; maxSessions?: number | string },
  ) {
    return this.livechatService.heartbeat(user, body);
  }

  @Get('quick-replies')
  @ApiOperation({ summary: '快捷回复列表' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  quickReplies(@CurrentUser() user: AuthenticatedUser) {
    return this.livechatService.quickReplies(user);
  }

  @Post('quick-replies')
  @ApiOperation({ summary: '新增快捷回复' })
  @RequirePermissions({ entity: 'LiveChat', action: 'create' })
  createQuickReply(@CurrentUser() user: AuthenticatedUser, @Body() body: QuickReplyInput) {
    return this.livechatService.saveQuickReply(user, body);
  }

  @Patch('quick-replies/:id')
  @ApiOperation({ summary: '修改快捷回复' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  updateQuickReply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: QuickReplyInput,
  ) {
    return this.livechatService.saveQuickReply(user, body, id);
  }

  @Delete('quick-replies/:id')
  @ApiOperation({ summary: '删除快捷回复' })
  @RequirePermissions({ entity: 'LiveChat', action: 'delete' })
  deleteQuickReply(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.livechatService.deleteQuickReply(user, id);
  }

  @Post('quick-replies/:id/used')
  @ApiOperation({ summary: '标记快捷回复被使用一次' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  usedQuickReply(@Param('id') id: string) {
    return this.livechatService.markQuickReplyUsed(id);
  }

  @Get('settings')
  @ApiOperation({ summary: '客户咨询窗口配置' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  getSettings() {
    return this.livechatService.getSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: '修改客户咨询窗口配置' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  updateSettings(@Body() body: Record<string, unknown>) {
    return this.livechatService.updateSettings(body);
  }

  @Post('files')
  @ApiOperation({ summary: '坐席上传图片或文档' })
  @RequirePermissions({ entity: 'LiveChat', action: 'update' })
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  uploadFile(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('未提供文件');
    }
    return this.livechatService.saveFile(
      { ...file, originalname: decodeFilename(file.originalname) },
      'agent',
    );
  }

  @Get('workbench-link')
  @ApiOperation({ summary: '前台窗口访问地址（用于生成嵌入代码）' })
  @RequirePermissions({ entity: 'LiveChat', action: 'read' })
  workbenchLink(@Req() req: Request) {
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https').split(',')[0];
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    const base = String(process.env.PUBLIC_BASE_URL ?? '').trim();
    const origin = base || (host ? `${proto}://${host}` : '');
    return { origin, consultPath: '/consult' };
  }
}
