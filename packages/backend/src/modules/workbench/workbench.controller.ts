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
import { WorkbenchService } from './workbench.service';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@ApiTags('个人工作台')
@ApiBearerAuth('access-token')
@Controller('workbench')
export class WorkbenchController {
  constructor(private readonly workbenchService: WorkbenchService) {}

  @Get('profile')
  @ApiOperation({ summary: '工作台个人信息（头像/姓名/部门/可切换考勤范围）' })
  profile(@CurrentUser() user: AuthenticatedUser) {
    return this.workbenchService.profile(user);
  }

  @Get('todos')
  @ApiOperation({ summary: '我的待办：待办工单 + 待我审批' })
  todos(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: number) {
    return this.workbenchService.todos(user, limit ? Number(limit) : 6);
  }

  @Patch('profile/avatar')
  @ApiOperation({ summary: '更新我的头像（data URL，传空字符串清空）' })
  updateAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { avatar?: string | null },
  ) {
    return this.workbenchService.updateAvatar(user, body ?? {});
  }

  @Get('hr')
  @ApiOperation({ summary: '我的考勤/本周班表/请假/工资/绩效（原员工门户内容）' })
  hr(@CurrentUser() user: AuthenticatedUser) {
    return this.workbenchService.hr(user);
  }

  @Post('clock')
  @ApiOperation({ summary: '工作台打卡（截图 + 定位，复用统一考勤会话）' })
  clock(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.workbenchService.clock(user, body);
  }

  @Get('attendance')
  @ApiOperation({ summary: '我的考勤 / 部门考勤' })
  attendance(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: string,
    @Query('month') month?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.workbenchService.attendance(user, { scope, month, departmentId });
  }

  @Get('attendance/daily')
  @ApiOperation({ summary: '我的本月考勤明细（含打卡截图可用性）' })
  attendanceDaily(@CurrentUser() user: AuthenticatedUser, @Query('month') month?: string) {
    return this.workbenchService.attendanceDaily(user, month);
  }

  @Get('attendance/image/:sessionId/:action')
  @ApiOperation({ summary: '查看本人打卡截图' })
  sessionImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId') sessionId: string,
    @Param('action') action: string,
  ) {
    return this.workbenchService.sessionImage(user, sessionId, action);
  }

  @Post('clock/image')
  @ApiOperation({ summary: '补传今日打卡截图' })
  retakeImage(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.workbenchService.retakeImage(user, body);
  }

  @Get('knowledge')
  @ApiOperation({ summary: '知识库最近更新' })
  knowledge(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: number) {
    return this.workbenchService.recentKnowledge(user, limit ? Number(limit) : 6);
  }

  @Get('schedules')
  @ApiOperation({ summary: '我的日程' })
  schedules(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.workbenchService.listSchedules(user, from, to);
  }

  @Post('schedules')
  @ApiOperation({ summary: '新建日程' })
  createSchedule(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    body: {
      title?: string;
      note?: string;
      startAt?: string;
      endAt?: string | null;
      allDay?: boolean;
      color?: string;
    },
  ) {
    return this.workbenchService.createSchedule(user, body);
  }

  @Patch('schedules/:id')
  @ApiOperation({ summary: '更新日程' })
  updateSchedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body()
    body: {
      title?: string;
      note?: string;
      startAt?: string;
      endAt?: string | null;
      allDay?: boolean;
      color?: string;
      done?: boolean;
    },
  ) {
    return this.workbenchService.updateSchedule(user, id, body);
  }

  @Delete('schedules/:id')
  @ApiOperation({ summary: '删除日程' })
  removeSchedule(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.workbenchService.removeSchedule(user, id);
  }

  @Get('notes')
  @ApiOperation({ summary: '我的便签' })
  notes(@CurrentUser() user: AuthenticatedUser) {
    return this.workbenchService.listNotes(user);
  }

  @Post('notes')
  @ApiOperation({ summary: '新建便签' })
  createNote(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { content?: string; color?: string },
  ) {
    return this.workbenchService.createNote(user, body);
  }

  @Patch('notes/:id')
  @ApiOperation({ summary: '更新便签' })
  updateNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { content?: string; color?: string; pinned?: boolean },
  ) {
    return this.workbenchService.updateNote(user, id, body);
  }

  @Delete('notes/:id')
  @ApiOperation({ summary: '删除便签' })
  removeNote(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.workbenchService.removeNote(user, id);
  }
}
