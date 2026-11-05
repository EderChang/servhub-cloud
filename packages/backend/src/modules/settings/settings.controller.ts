import {
  BadRequestException,
  Controller,
  Get,
  Put,
  Delete,
  Param,
  Body,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { SettingsService } from './settings.service';
import {
  NavigationSettingsDto,
  SessionSecuritySettingsDto,
  TwoFactorPolicyDto,
  ThemeSettingsDto,
  UpdateSettingDto,
} from './dto';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('系统设置')
@ApiBearerAuth('access-token')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Public()
  @Get('public')
  @ApiOperation({ summary: '公开设置 (无需认证, 系统名称、logo 等)' })
  getPublicSettings() {
    return this.settingsService.getPublicSettings();
  }

  @Public()
  @Get('branding')
  @ApiOperation({ summary: '公开品牌设置 (登录页和浏览器标签页)' })
  getPublicBranding() {
    return this.settingsService.getPublicBranding();
  }

  @Public()
  @Get('theme')
  @ApiOperation({ summary: '公开主题方案设置 (登录页与全局生效)' })
  getThemeSettings() {
    return this.settingsService.getThemeSettings();
  }

  @Get()
  @ApiOperation({ summary: '所有设置 (key-value 对象)' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  getAll() {
    return this.settingsService.getAll();
  }

  @Get('navigation/layout')
  @ApiOperation({ summary: '获取左侧导航和 iframe 页面配置' })
  getNavigationSettings() {
    return this.settingsService.getNavigationSettings();
  }

  @Put('navigation/layout')
  @ApiOperation({ summary: '更新左侧导航和 iframe 页面配置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateNavigationSettings(@Body() dto: NavigationSettingsDto) {
    return this.settingsService.updateNavigationSettings(dto);
  }

  @Get('navigation/iframe/template')
  @ApiOperation({ summary: '下载 iframe 页面导入模板' })
  async iframeTemplate(@Res() res: Response) {
    const result = await this.settingsService.getIframeImportTemplate();
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(result.filename)}"`,
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(result.content);
  }

  @Post('navigation/iframe/import')
  @ApiOperation({ summary: '从 Excel 批量导入 iframe 页面配置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  @UseInterceptors(FileInterceptor('file'))
  importIframe(@UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer?.length) throw new BadRequestException('请选择要导入的 Excel 文件');
    return this.settingsService.importIframePages(file.buffer);
  }

  @Get('security/session')
  @ApiOperation({ summary: '获取账号会话安全设置' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  getSessionSecuritySettings() {
    return this.settingsService.getSessionSecuritySettings();
  }

  @Put('security/session')
  @ApiOperation({ summary: '更新账号会话安全设置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateSessionSecuritySettings(@Body() dto: SessionSecuritySettingsDto) {
    return this.settingsService.updateSessionSecuritySettings(dto);
  }

  @Get('security/two-factor')
  @ApiOperation({ summary: '获取两步验证策略' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  getTwoFactorPolicy() {
    return this.settingsService.getTwoFactorPolicy();
  }

  @Put('security/two-factor')
  @ApiOperation({ summary: '更新两步验证策略（全局开关 + 按角色强制）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateTwoFactorPolicy(@Body() dto: TwoFactorPolicyDto) {
    return this.settingsService.updateTwoFactorPolicy(dto);
  }

  @Put('theme')
  @ApiOperation({ summary: '更新主题方案设置 (管理员设置, 全员生效)' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateThemeSettings(@Body() dto: ThemeSettingsDto) {
    return this.settingsService.updateThemeSettings(dto);
  }

  @Get(':key')
  @ApiOperation({ summary: '获取单个设置' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  getOne(@Param('key') key: string) {
    return this.settingsService.getOne(key);
  }

  @Put(':key')
  @ApiOperation({ summary: '更新设置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  update(
    @Param('key') key: string,
    @Body() dto: UpdateSettingDto,
  ) {
    return this.settingsService.update(key, dto.value, dto.type);
  }

  @Delete(':key')
  @ApiOperation({ summary: '删除设置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  remove(@Param('key') key: string) {
    return this.settingsService.remove(key);
  }
}
