import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ApprovalService } from './approval.service';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('OA审批')
@ApiBearerAuth('access-token')
@Controller('approval')
export class ApprovalController {
  constructor(private readonly approvalService: ApprovalService) {}

  @Get('flows')
  @ApiOperation({ summary: '获取审批流程定义列表' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  getFlows() {
    return this.approvalService.getFlows();
  }

  @Post('flows')
  @ApiOperation({ summary: '创建/更新审批流程定义（含自定义字段与流程设置）' })
  @RequirePermissions(
    { entity: 'Approval', action: 'create' },
    { entity: 'Approval', action: 'update' },
  )
  createFlow(@Body() body: any) {
    return this.approvalService.createFlow(body);
  }

  @Delete('flows/:id')
  @ApiOperation({ summary: '删除审批流程定义' })
  @RequirePermissions({ entity: 'Approval', action: 'delete' })
  deleteFlow(@Param('id') id: string) {
    return this.approvalService.deleteFlow(id);
  }

  @Post('submit')
  @ApiOperation({ summary: '提交审批申请（支持草稿、优先级、自定义字段、抄送）' })
  @RequirePermissions({ entity: 'Approval', action: 'create' })
  submit(@Body() body: any, @CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.submitApproval(body, user);
  }

  @Get('pending')
  @ApiOperation({ summary: '待我审批列表' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  pending(@CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.getMyPending(user);
  }

  @Get('submitted')
  @ApiOperation({ summary: '我提交的审批列表（含草稿）' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  submitted(@CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.getMySubmitted(user);
  }

  @Get('cc-me')
  @ApiOperation({ summary: '抄送我的审批列表' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  ccMe(@CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.getCcToMe(user);
  }

  @Get('instances')
  @ApiOperation({ summary: '全部审批实例（支持状态/关键字筛选）' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  instances(@Query('status') status?: string, @Query('keyword') keyword?: string) {
    return this.approvalService.listInstances({ status, keyword });
  }

  @Get(':id')
  @ApiOperation({ summary: '审批详情（含自定义表单、抄送与完整时间线）' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  detail(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.getInstance(id, user);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: '提交草稿' })
  @RequirePermissions({ entity: 'Approval', action: 'create' })
  submitDraft(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.submitDraft(id, user);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: '同意当前级别' })
  @RequirePermissions({ entity: 'Approval', action: 'update' })
  approve(
    @Param('id') id: string,
    @Body() body: { comment?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.approve(id, body?.comment, user);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: '拒绝' })
  @RequirePermissions({ entity: 'Approval', action: 'update' })
  reject(
    @Param('id') id: string,
    @Body() body: { comment?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.reject(id, body?.comment, user);
  }

  @Post(':id/rollback')
  @ApiOperation({ summary: '退回（默认上一级，可指定退回级别）' })
  @RequirePermissions({ entity: 'Approval', action: 'update' })
  rollback(
    @Param('id') id: string,
    @Body() body: { comment?: string; targetLevel?: number },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.rollback(id, body?.comment, user, body?.targetLevel);
  }

  @Post(':id/transfer')
  @ApiOperation({ summary: '转交当前审批给其他成员' })
  @RequirePermissions({ entity: 'Approval', action: 'update' })
  transfer(
    @Param('id') id: string,
    @Body() body: { toUserId: string; comment?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.transfer(id, body?.toUserId, body?.comment, user);
  }

  @Post(':id/add-sign')
  @ApiOperation({ summary: '加签（before=加入当前节点会签；after=加入下一节点）' })
  @RequirePermissions({ entity: 'Approval', action: 'update' })
  addSign(
    @Param('id') id: string,
    @Body() body: { userIds: string[]; position?: 'before' | 'after'; comment?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.addSign(id, body?.userIds ?? [], body?.position === 'after' ? 'after' : 'before', body?.comment, user);
  }

  @Post(':id/comment')
  @ApiOperation({ summary: '添加审批评论/回复' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  comment(
    @Param('id') id: string,
    @Body() body: { content: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.addComment(id, body?.content, user);
  }

  @Post(':id/urge')
  @ApiOperation({ summary: '催办当前审批人' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  urge(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.urge(id, user);
  }

  // 撤回由申请人自己发起，不做实体权限校验（服务内校验本人或管理员）
  @Post(':id/cancel')
  @ApiOperation({ summary: '申请人撤回审批 / 删除草稿' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.cancel(id, user);
  }
}
