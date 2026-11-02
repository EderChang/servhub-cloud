import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { HrmsLeaveService } from './hrms-leave.service';

@ApiTags('请假')
@Controller('hrms/leave')
export class HrmsLeaveController {
  constructor(private readonly service: HrmsLeaveService) {}

  @Get('types')
  @ApiOperation({ summary: '请假类型列表（含计薪规则）' })
  types() {
    return this.service.listTypes();
  }

  @Post('types')
  @ApiOperation({ summary: '新增请假类型' })
  @RequirePermissions({ entity: 'HrmsManagement', action: 'create' })
  createType(@Body() body: unknown) {
    return this.service.saveType(body);
  }

  @Patch('types/:id')
  @ApiOperation({ summary: '编辑请假类型与工资计算方式' })
  @RequirePermissions({ entity: 'HrmsManagement', action: 'update' })
  updateType(@Param('id') id: string, @Body() body: unknown) {
    return this.service.saveType(body, id);
  }

  @Delete('types/:id')
  @ApiOperation({ summary: '删除请假类型' })
  @RequirePermissions({ entity: 'HrmsManagement', action: 'delete' })
  removeType(@Param('id') id: string) {
    return this.service.deleteType(id);
  }

  @Get('mine')
  @ApiOperation({ summary: '我的请假记录与可用额度' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user);
  }

  @Post('apply')
  @ApiOperation({ summary: '申请请假（自动发起审批并同步班表）' })
  apply(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser) {
    return this.service.apply(user, body);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: '撤回请假申请' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.cancel(user, id);
  }
}
