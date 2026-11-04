import { Controller, Get, Post, Body, HttpException, HttpStatus, Logger, Req } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { LicenseService } from './license.service';
import { ActivateEmergencyLicenseDto, ActivateLicenseDto, UnlockLicenseConfigDto } from './dto';
import { LicenseConfigLockService } from './license-config-lock.service';

@ApiTags('授权')
@Controller('license')
export class LicenseController {
  private readonly logger = new Logger(LicenseController.name);

  constructor(
    private readonly licenseService: LicenseService,
    private readonly licenseConfig: LicenseConfigLockService,
  ) {}

  @Public()
  @ApiOperation({ summary: '获取授权状态' })
  @Get('status')
  async getStatus() {
    const security = this.licenseConfig.getSecurityStatus();
    if (security.locked) {
      return {
        activated: false,
        status: 'config_locked' as const,
        lockedAt: security.lockedAt,
        unlockRequired: true,
      };
    }
    try {
      return await this.licenseService.getStatus();
    } catch {
      const afterFailure = this.licenseConfig.getSecurityStatus();
      if (afterFailure.locked) {
        return {
          activated: false,
          status: 'config_locked' as const,
          lockedAt: afterFailure.lockedAt,
          unlockRequired: true,
        };
      }
      return { activated: false, status: 'config_invalid' as const };
    }
  }

  @ApiOperation({ summary: '授权运行时信息（激活码 / 席位 / 服务器 IP）' })
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  @Get('runtime')
  async runtime() {
    return this.licenseService.getRuntimeInfo();
  }

  @Public()
  @ApiOperation({ summary: '使用厂商维护口令解除授权配置篡改锁' })
  @Post('config/unlock')
  unlockConfig(@Body() dto: UnlockLicenseConfigDto, @Req() request: Request) {
    try {
      this.licenseConfig.unlock(dto.maintenancePassword, {
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      });
      return { success: true, unlocked: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '授权配置解锁失败';
      throw new HttpException(
        { success: false, code: 'LICENSE_CONFIG_UNLOCK_FAILED', message },
        /稍后再试/.test(message) ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Public()
  @ApiOperation({ summary: '激活授权码' })
  @Post('activate')
  async activate(@Body() dto: ActivateLicenseDto) {
    try {
      const result = await this.licenseService.activate(dto.code, dto.deviceInfo);
      return {
        success: true,
        codeType: result.codeType,
        seatsLimit: result.seatsLimit,
        usedSeats: result.usedSeats,
        remainingSeats: result.remainingSeats,
        expiresAt: result.expiresAt.toISOString(),
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : '激活失败';
      this.logger.warn(`激活失败: ${msg}`);
      const upstreamStatus = Number((error as { statusCode?: unknown })?.statusCode);
      const errorCode = (error as NodeJS.ErrnoException)?.code;
      const unavailable =
        upstreamStatus >= 500 ||
        ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT'].includes(errorCode ?? '') ||
        /请求超时|授权服务响应异常|解析响应失败/.test(msg);
      throw new HttpException(
        {
          success: false,
          code: unavailable ? 'LICENSE_SERVICE_UNAVAILABLE' : 'LICENSE_ACTIVATION_FAILED',
          message: unavailable ? `授权服务暂时不可用：${msg}` : msg,
        },
        unavailable ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Public()
  @ApiOperation({ summary: '获取应急离线授权安装标识' })
  @Get('emergency/challenge')
  async getEmergencyChallenge() {
    return this.licenseService.getEmergencyChallenge();
  }

  @Public()
  @ApiOperation({ summary: '授权服务器不可达时兑换应急离线授权' })
  @Post('emergency/activate')
  async activateEmergency(@Body() dto: ActivateEmergencyLicenseDto, @Req() request: Request) {
    const result = await this.licenseService.activateEmergency(dto.code, {
      ipAddress: request.ip,
      userAgent: request.get('user-agent')?.slice(0, 500),
    });
    return {
      success: true,
      codeType: result.codeType,
      seatsLimit: result.seatsLimit,
      usedSeats: result.usedSeats,
      remainingSeats: result.remainingSeats,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  @ApiOperation({ summary: '手动验证授权（管理员）' })
  @Post('verify')
  async verify() {
    return this.licenseService.verify(true);
  }
}
