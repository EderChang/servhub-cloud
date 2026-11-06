import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TodoService, type CreateTodoInput } from './todo.service';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('待办任务')
@ApiBearerAuth('access-token')
@Controller('todos')
export class TodoController {
  constructor(private readonly todoService: TodoService) {}

  @Get('my')
  @ApiOperation({ summary: '我的待办（按日期，含已完成/未完成）' })
  my(@CurrentUser() user: AuthenticatedUser, @Query('date') date?: string) {
    return this.todoService.myDay(user, date);
  }

  @Patch('items/:id')
  @ApiOperation({ summary: '勾选完成 / 取消完成' })
  toggle(
    @Param('id') id: string,
    @Body() body: { done?: boolean },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.todoService.toggleItem(id, user, body?.done !== false);
  }

  @Get('tasks')
  @RequirePermissions({ entity: 'Todo', action: 'read' })
  @ApiOperation({ summary: '我下发的待办（含完成进度）' })
  tasks(@CurrentUser() user: AuthenticatedUser) {
    return this.todoService.listTasks(user);
  }

  @Post('tasks')
  @RequirePermissions({ entity: 'Todo', action: 'create' })
  @ApiOperation({ summary: '下发待办（单次 / 每日循环，可设当日循环次数）' })
  create(@Body() body: CreateTodoInput, @CurrentUser() user: AuthenticatedUser) {
    return this.todoService.createTask(body, user);
  }

  @Post('tasks/batch')
  @RequirePermissions({ entity: 'Todo', action: 'create' })
  @ApiOperation({ summary: '批量下发待办（一行一条，通知合并）' })
  createBatch(
    @Body() body: { items?: CreateTodoInput[] },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.todoService.createTasksBatch(body?.items ?? [], user);
  }

  @Post('tasks/:id/stop')
  @RequirePermissions({ entity: 'Todo', action: 'update' })
  @ApiOperation({ summary: '停止循环下发' })
  stop(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.todoService.stopTask(id, user);
  }

  @Delete('tasks/:id')
  @RequirePermissions({ entity: 'Todo', action: 'delete' })
  @ApiOperation({ summary: '删除待办（含已生成的待办记录）' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.todoService.deleteTask(id, user);
  }

  @Get('logs')
  @RequirePermissions({ entity: 'Todo', action: 'read' })
  @ApiOperation({ summary: '待办操作日志' })
  logs(
    @CurrentUser() user: AuthenticatedUser,
    @Query('taskId') taskId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.todoService.listLogs(user, {
      taskId,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }
}
