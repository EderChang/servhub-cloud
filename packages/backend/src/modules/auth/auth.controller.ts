import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import {
  DomainLoginDto,
  LoginDto,
  ChangePasswordDto,
  RefreshTokenDto,
  VerifyTwoFactorDto,
  BindConfirmDto,
  ResendEmailCodeDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  AdminResetPasswordDto,
  TwoFactorSetupDto,
  TwoFactorActivateDto,
  PasswordConfirmDto,
} from './dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { isMultiTenant } from '../../common/tenant';
import { getClientIp } from '../../common/security/client-ip';

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get('tenant-mode')
  @ApiOperation({ summary: '运行模式：是否多租户（登录页据此决定是否显示租户标识）' })
  async tenantMode() {
    return { multi: isMultiTenant() };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: '用户登录' })
  async login(@Req() request: Request, @Body() dto: LoginDto) {
    return this.authService.login(dto, request);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: '刷新令牌' })
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Public()
  @Post('domain-login')
  @HttpCode(200)
  @ApiOperation({ summary: '域登录（AD/LDAP）：由服务端向域控制器校验账号密码并签发会话' })
  async domainLogin(@Req() request: Request, @Body() dto: DomainLoginDto) {
    return this.authService.domainLogin(dto, request);
  }

  @Public()
  @Get('domain-config')
  @ApiOperation({ summary: '域登录配置探测：是否启用域登录与默认登录域' })
  async domainConfig() {
    return this.authService.domainConfig();
  }

  // ─────────────── 两步验证（登录第二步） ───────────────

  @Public()
  @Post('2fa/verify')
  @HttpCode(200)
  @ApiOperation({ summary: '两步验证：校验动态码 / 邮箱验证码 / 恢复码换取令牌' })
  async verifyTwoFactor(@Req() request: Request, @Body() dto: VerifyTwoFactorDto) {
    return this.authService.verifyTwoFactor(
      dto.challengeId,
      dto.code,
      dto.method ?? 'totp',
      dto.deviceId,
      this.requestContext(request),
    );
  }

  @Public()
  @Post('2fa/email-code')
  @HttpCode(200)
  @ApiOperation({ summary: '两步验证：向账号邮箱发送验证码' })
  async sendTwoFactorEmail(@Body() dto: ResendEmailCodeDto) {
    return this.authService.sendTwoFactorEmailCode(dto.challengeId);
  }

  @Public()
  @Post('2fa/bind')
  @HttpCode(200)
  @ApiOperation({ summary: '强制绑定：获取 TOTP 密钥与 otpauth 链接' })
  async beginTwoFactorBind(@Body() dto: ResendEmailCodeDto) {
    return this.authService.beginTwoFactorBind(dto.challengeId);
  }

  @Public()
  @Post('2fa/bind/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: '强制绑定：校验动态码完成绑定并登录' })
  async confirmTwoFactorBind(@Req() request: Request, @Body() dto: BindConfirmDto) {
    return this.authService.confirmTwoFactorBind(
      dto.challengeId,
      dto.code,
      dto.deviceId,
      this.requestContext(request),
    );
  }

  // ─────────────── 忘记密码 ───────────────

  @Public()
  @Post('forgot-password')
  @HttpCode(200)
  @ApiOperation({ summary: '忘记密码：向绑定邮箱发送重置验证码' })
  async forgotPassword(@Req() request: Request, @Body() dto: ForgotPasswordDto) {
    return this.authService.requestPasswordReset(dto.account, getClientIp(request));
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: '忘记密码：用邮箱验证码重置密码' })
  async resetPassword(@Req() request: Request, @Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.account, dto.code, dto.newPassword, getClientIp(request));
  }

  @Post('admin/reset-password')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @RequirePermissions({ entity: 'User', action: 'update' })
  @ApiOperation({ summary: '管理员重置指定账号密码' })
  async adminResetPassword(@Body() dto: AdminResetPasswordDto) {
    return this.authService.adminResetPassword(dto.userId, dto.newPassword);
  }

  // ─────────────── 账号自身的两步验证设置 ───────────────

  @Get('2fa/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '获取当前账号两步验证状态' })
  async twoFactorStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getTwoFactorStatus(user.id);
  }

  @Post('2fa/setup')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '开启两步验证：获取密钥 / 发送邮箱验证码' })
  async setupTwoFactor(@CurrentUser() user: AuthenticatedUser, @Body() dto: TwoFactorSetupDto) {
    return this.authService.setupTwoFactor(user.id, dto.method);
  }

  @Post('2fa/activate')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '开启两步验证：校验验证码完成绑定' })
  async activateTwoFactor(@CurrentUser() user: AuthenticatedUser, @Body() dto: TwoFactorActivateDto) {
    return this.authService.activateTwoFactor(user.id, dto.method, dto.code);
  }

  @Post('2fa/disable')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '关闭两步验证' })
  async disableTwoFactor(@CurrentUser() user: AuthenticatedUser, @Body() dto: PasswordConfirmDto) {
    return this.authService.disableTwoFactor(user.id, dto.password);
  }

  @Post('2fa/recovery-codes')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '重新生成恢复码' })
  async regenerateRecoveryCodes(@CurrentUser() user: AuthenticatedUser, @Body() dto: PasswordConfirmDto) {
    return this.authService.regenerateRecoveryCodes(user.id, dto.password);
  }

  @Post('logout')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '退出登录' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { refreshToken?: string },
  ) {
    return this.authService.logout(user.sessionId, body.refreshToken);
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '获取当前用户信息' })
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.me(user.id);
  }

  @Get('session-policy')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '获取当前账号会话策略' })
  async sessionPolicy() {
    return this.authService.getSessionPolicy();
  }

  @Get('sessions')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '我的登录设备列表' })
  async sessions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.listSessions(user);
  }

  @Delete('sessions/:id')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '下线指定登录设备' })
  async revokeSession(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.authService.revokeSessionById(user, id);
  }

  @Delete('sessions')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '下线其他所有设备' })
  async revokeOtherSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.revokeOtherSessions(user);
  }

  /** 登录来源：IP 与 UA，仅用于设备列表 */
  private requestContext(request: Request) {
    const raw = request?.headers?.['user-agent'];
    const userAgent = Array.isArray(raw) ? raw[0] : raw;
    return {
      ip: request?.ip,
      userAgent: userAgent ? String(userAgent).slice(0, 500) : undefined,
    };
  }

  @Post('activity')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '更新当前登录会话活动时间' })
  async activity() {
    // JwtAuthGuard 已完成会话校验并按节流策略刷新 lastActivityAt。
    return { success: true };
  }

  @Post('change-password')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: '修改密码' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(user.id, dto);
  }
}
