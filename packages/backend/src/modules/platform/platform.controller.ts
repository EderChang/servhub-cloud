import { Body, Controller, Get, HttpCode, Post, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { PlatformService } from './platform.service';
import { PlatformAdminGuard } from '../tenants/platform-admin.guard';

class SetModeDto {
  @IsString()
  @IsIn(['single', 'multi'])
  mode!: 'single' | 'multi';

  /** 切回 single 且存在其他租户残留数据时，是否跳过前置检查强制切换 */
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

/**
 * 平台控制台接口（运行模式 / 平台总览）。
 *
 * 与 /tenants 一样只对「归属 _default 租户的平台管理员」开放；
 * 但与租户 CRUD 不同，这里在 single 模式下也可访问 —— 否则就没有
 * 任何可视化入口把实例从单租户切到多租户。
 */
@ApiTags('平台控制台')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
export class PlatformController {
  constructor(private readonly platformService: PlatformService) {}

  @Get('runtime')
  @ApiOperation({ summary: '运行模式与平台资源概况' })
  runtime() {
    return this.platformService.runtime();
  }

  @Patch('runtime/mode')
  @ApiOperation({ summary: '切换部署模式（重启后生效）' })
  setMode(@Body() dto: SetModeDto) {
    return this.platformService.setMode(dto.mode, dto.force === true);
  }

  @Post('runtime/restart')
  @HttpCode(200)
  @ApiOperation({ summary: '重启后端使模式生效' })
  restart() {
    return this.platformService.scheduleRestart();
  }

  @Get('overview')
  @ApiOperation({ summary: '平台总览：租户/坐席/数据规模/到期提醒' })
  overview() {
    return this.platformService.overview();
  }
}
