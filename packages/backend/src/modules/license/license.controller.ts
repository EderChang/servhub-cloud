import { Controller, Get, Post, Body, HttpException, HttpStatus, Logger, Req } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { LicenseService } from './license.service';
import { ActivateEmergencyLicenseDto, ActivateLicenseDto } from './dto';

@ApiTags('授权')
@Controller('license')
export class LicenseController {
  private readonly logger = new Logger(LicenseController.name);

  constructor(private readonly licenseService: LicenseService) {}

  @Public()
  @ApiOperation({ summary: '获取授权状态' })
  @Get('status')
  async getStatus() {
    try {
      return await this.licenseService.getStatus();
    } catch {
      return { activated: false, status: 'config_invalid' as const };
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
