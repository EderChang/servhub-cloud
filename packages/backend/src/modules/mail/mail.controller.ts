import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { RecordsService } from '../records/records.service';
import { MailSettingsDto, SendMailDto, TestMailConnectionDto } from './dto/mail.dto';
import { MailService } from './mail.service';

@ApiTags('共享邮件服务')
@ApiBearerAuth('access-token')
@Controller('mail')
export class MailController {
  constructor(
    private readonly mailService: MailService,
    private readonly recordsService: RecordsService,
  ) {}

  @Get('settings')
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  @ApiOperation({ summary: '读取共享 SMTP、IMAP、POP3 设置（密码脱敏）' })
  getSettings() {
    return this.mailService.getPublicSettings();
  }

  @Put('settings')
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  @ApiOperation({ summary: '更新共享 SMTP、IMAP、POP3 设置' })
  updateSettings(@Body() dto: MailSettingsDto) {
    return this.mailService.updateSettings(dto);
  }

  @Post('test')
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  @ApiOperation({ summary: '测试邮件协议连接和账号认证' })
  test(@Body() dto: TestMailConnectionDto) {
    return this.mailService.testConnection(dto.protocol);
  }

  @Post('send')
  @ApiOperation({ summary: '使用管理员配置的共享邮箱发送邮件' })
  async send(
    @Body() dto: SendMailDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (dto.entityName && dto.recordId) {
      this.assertPermission(user, dto.entityName, 'update');
      await this.recordsService.assertRecordAccess(
        dto.entityName,
        dto.recordId,
        user,
        'update',
      );
    } else {
      this.assertPermission(user, 'Setting', 'update');
    }
    return this.mailService.send(dto);
  }

  private assertPermission(
    user: AuthenticatedUser,
    entity: string,
    action: string,
  ) {
    if (user.roles.includes('admin')) return;
    const allowed = user.permissions.some(
      (permission) =>
        (permission.entity === entity || permission.entity === '*') &&
        (permission.action === action || permission.action === '*'),
    );
    if (!allowed) {
      throw new ForbiddenException('权限不足，无法发送邮件');
    }
  }
}
