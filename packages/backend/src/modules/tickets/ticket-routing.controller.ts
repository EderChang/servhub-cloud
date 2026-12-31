import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { TicketRoutingService } from './ticket-routing.service';

@ApiTags('工单路由')
@ApiBearerAuth('access-token')
@Controller('tickets/routing')
export class TicketRoutingController {
  constructor(private readonly routingService: TicketRoutingService) {}

  @Get('rules')
  @RequirePermissions({ entity: 'Ticket', action: 'read' })
  @ApiOperation({ summary: '获取工单路由规则列表' })
  listRules() {
    return this.routingService.listRules();
  }

  @Post('rules')
  @RequirePermissions({ entity: 'Ticket', action: 'update' })
  @ApiOperation({ summary: '新增工单路由规则' })
  createRule(@Body() body: unknown) {
    return this.routingService.createRule(body);
  }

  @Patch('rules/:id')
  @RequirePermissions({ entity: 'Ticket', action: 'update' })
  @ApiOperation({ summary: '更新工单路由规则（支持只改启停/排序字段）' })
  updateRule(@Param('id') id: string, @Body() body: unknown) {
    return this.routingService.updateRule(id, body);
  }

  @Delete('rules/:id')
  @RequirePermissions({ entity: 'Ticket', action: 'update' })
  @ApiOperation({ summary: '删除工单路由规则' })
  deleteRule(@Param('id') id: string) {
    return this.routingService.deleteRule(id);
  }

  @Post('rules/reorder')
  @RequirePermissions({ entity: 'Ticket', action: 'update' })
  @ApiOperation({ summary: '保存路由规则顺序' })
  reorderRules(@Body() body: unknown) {
    return this.routingService.reorderRules(body);
  }

  @Get('logs')
  @RequirePermissions({ entity: 'Ticket', action: 'read' })
  @ApiOperation({ summary: '分页查询工单路由/命中日志' })
  listLogs(@Query() query: Record<string, unknown>) {
    return this.routingService.listLogs(query);
  }

  @Get('options')
  @RequirePermissions({ entity: 'Ticket', action: 'read' })
  @ApiOperation({ summary: '获取路由规则配置选项（条件字段、团队与成员）' })
  getOptions() {
    return this.routingService.getOptions();
  }
}
