import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ApprovalService } from './approval.service';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('分级审批')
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
  @ApiOperation({ summary: '创建/更新审批流程定义' })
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
  @ApiOperation({ summary: '提交审批申请' })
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
  @ApiOperation({ summary: '我提交的审批列表' })
  @RequirePermissions({ entity: 'Approval', action: 'read' })
  submitted(@CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.getMySubmitted(user);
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
  @ApiOperation({ summary: '退回上一级' })
  @RequirePermissions({ entity: 'Approval', action: 'update' })
  rollback(
    @Param('id') id: string,
    @Body() body: { comment?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.rollback(id, body?.comment, user);
  }

  // 撤回由申请人自己发起，不做实体权限校验（服务内校验本人或管理员）
  @Post(':id/cancel')
  @ApiOperation({ summary: '申请人撤回审批' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.approvalService.cancel(id, user);
  }
}
