import {
  BadRequestException,
  Controller,
  Get,
  Put,
  Delete,
  HttpCode,
  Param,
  Body,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { SettingsService } from './settings.service';
import {
  DomainLoginSettingsDto,
  BuiltinDirectoryUserDto,
  BuiltinDirectoryPasswordDto,
  BuiltinDirectoryEnabledDto,
  BuiltinImportUsersDto,
  NavigationSettingsDto,
  SessionSecuritySettingsDto,
  TwoFactorPolicyDto,
  ThemeSettingsDto,
  PersonnelSettingsDto,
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

  @Public()
  @Get('watermark')
  @ApiOperation({ summary: '公开读取页面水印开关（管理员配置）' })
  getWatermarkSettings() {
    return this.settingsService.getWatermarkSettings();
  }

  @Put('watermark')
  @ApiOperation({ summary: '开启/关闭全局页面水印（显示操作人姓名与账号）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateWatermarkSettings(@Body() body: { enabled?: boolean }) {
    return this.settingsService.updateWatermarkSettings(body);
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

  @Get('personnel')
  @ApiOperation({ summary: '获取人员管理设置（姓名是否分开填写）' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  getPersonnelSettings() {
    return this.settingsService.getPersonnelSettings();
  }

  @Put('personnel')
  @ApiOperation({ summary: '更新人员管理设置（姓名是否分开填写，管理员设置，全员生效）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updatePersonnelSettings(@Body() dto: PersonnelSettingsDto) {
    return this.settingsService.updatePersonnelSettings(dto);
  }

  // ─────────────── 域登录（AD / LDAP）：安装后也可在系统设置中可视化开启与修改 ───────────────

  @Get('security/domain-login')
  @ApiOperation({ summary: '获取域登录设置（密码不回显，仅返回是否已保存）' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  getDomainLoginSettings() {
    return this.settingsService.getDomainLoginSettings();
  }

  @Put('security/domain-login')
  @ApiOperation({ summary: '保存域登录设置（立即生效，优先于环境变量配置）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateDomainLoginSettings(@Body() dto: DomainLoginSettingsDto) {
    return this.settingsService.updateDomainLoginSettings(dto);
  }

  @Post('security/domain-login/test')
  @HttpCode(200)
  @ApiOperation({ summary: '测试域控制器连接（按表单内容，密码留空沿用已保存密码）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  testDomainLoginSettings(@Body() dto: DomainLoginSettingsDto) {
    return this.settingsService.testDomainLoginSettings(dto);
  }

  @Delete('security/domain-login')
  @ApiOperation({ summary: '清除系统设置中的域登录配置，恢复为环境变量配置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  resetDomainLoginSettings() {
    return this.settingsService.resetDomainLoginSettings();
  }

  @Get('security/domain-login/builtin-users')
  @ApiOperation({ summary: '列出内置目录（OpenLDAP）用户' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  listDomainBuiltinUsers(@Query('keyword') keyword?: string) {
    return this.settingsService.listDomainBuiltinUsers(keyword);
  }

  @Post('security/domain-login/builtin-users')
  @ApiOperation({ summary: '在内置目录（OpenLDAP）中新建用户' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  createDomainBuiltinUser(@Body() dto: BuiltinDirectoryUserDto) {
    return this.settingsService.createDomainBuiltinUser(dto);
  }

  @Get('security/domain-login/builtin-users/import-candidates')
  @ApiOperation({ summary: '列出可导入内置目录的系统已有用户（标注已导入 / 不可导入原因）' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  listDomainBuiltinImportCandidates(@Query('keyword') keyword?: string) {
    return this.settingsService.listDomainBuiltinImportCandidates(keyword);
  }

  @Post('security/domain-login/builtin-users/import')
  @ApiOperation({ summary: '把系统已有用户批量导入内置目录（统一初始密码，沿用原账号与角色）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  importDomainBuiltinUsers(@Body() dto: BuiltinImportUsersDto) {
    return this.settingsService.importDomainBuiltinUsers(dto);
  }

  @Put('security/domain-login/builtin-users/:uid/enabled')
  @ApiOperation({ summary: '开启 / 停用内置目录用户（停用后无法通过域登录）' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  setDomainBuiltinUserEnabled(@Param('uid') uid: string, @Body() dto: BuiltinDirectoryEnabledDto) {
    return this.settingsService.setDomainBuiltinUserEnabled(uid, dto);
  }

  @Put('security/domain-login/builtin-users/:uid/password')
  @ApiOperation({ summary: '重置内置目录用户密码' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  resetDomainBuiltinUserPassword(@Param('uid') uid: string, @Body() dto: BuiltinDirectoryPasswordDto) {
    return this.settingsService.resetDomainBuiltinUserPassword(uid, dto);
  }

  @Delete('security/domain-login/builtin-users/:uid')
  @ApiOperation({ summary: '删除内置目录用户' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  deleteDomainBuiltinUser(@Param('uid') uid: string) {
    return this.settingsService.deleteDomainBuiltinUser(uid);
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
