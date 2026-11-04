import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TenantsService, type TenantSummary } from './tenants.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import {
  CreateTenantDto,
  ResetTenantAdminPasswordDto,
  SetTenantUserStatusDto,
  UpdateTenantDto,
  UpdateTenantSubscriptionDto,
} from './dto/tenants.dto';

/**
 * 平台租户管理（仅 DEPLOY_MODE=multi）。
 *
 * 权限模型：JWT 认证（全局守卫）+ PlatformAdminGuard（归属 _default 租户的
 * admin 账号）。业务租户自己的 admin 无权访问这些接口。
 */
@ApiTags('租户管理')
@ApiBearerAuth()
@Controller('tenants')
@UseGuards(PlatformAdminGuard)
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get()
  @ApiOperation({ summary: '租户列表（含订阅与席位用量）' })
  async list(): Promise<TenantSummary[]> {
    return this.tenantsService.list();
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: '开通租户（自动播种角色与管理员账号）' })
  async create(@Body() dto: CreateTenantDto) {
    return this.tenantsService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: '租户详情（订阅 / 席位 / 数据规模 / 管理员）' })
  async detail(@Param('id') id: string) {
    return this.tenantsService.detail(id);
  }

  @Get(':id/users')
  @ApiOperation({ summary: '租户内账号列表' })
  async users(@Param('id') id: string, @Query('keyword') keyword?: string) {
    return this.tenantsService.users(id, keyword);
  }

  @Patch(':id/users/:userId')
  @ApiOperation({ summary: '启用 / 停用租户内账号' })
  async setUserStatus(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: SetTenantUserStatusDto,
  ) {
    return this.tenantsService.setUserStatus(id, userId, dto.status);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新租户（名称 / 暂停 / 恢复 / 归档）' })
  async update(@Param('id') id: string, @Body() dto: UpdateTenantDto) {
    return this.tenantsService.update(id, dto);
  }

  @Patch(':id/subscription')
  @ApiOperation({ summary: '调整订阅（套餐 / 席位 / 模块 / 到期）' })
  async updateSubscription(
    @Param('id') id: string,
    @Body() dto: UpdateTenantSubscriptionDto,
  ) {
    return this.tenantsService.updateSubscription(id, dto);
  }

  @Post(':id/reset-admin-password')
  @HttpCode(200)
  @ApiOperation({ summary: '重置租户管理员密码（并解绑 2FA）' })
  async resetAdminPassword(
    @Param('id') id: string,
    @Body() dto: ResetTenantAdminPasswordDto,
  ) {
    return this.tenantsService.resetAdminPassword(id, dto);
  }
}
