import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto, ChangePasswordDto, RefreshTokenDto } from './dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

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
