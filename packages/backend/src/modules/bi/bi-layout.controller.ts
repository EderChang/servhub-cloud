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

import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { BiLayoutService } from './bi-layout.service';

@ApiTags('BI 看板布局')
@ApiBearerAuth('access-token')
@Controller('bi/layouts')
export class BiLayoutController {
  constructor(private readonly biLayoutService: BiLayoutService) {}

  @Get()
  @ApiOperation({ summary: '布局列表' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  listLayouts(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biLayoutService.listLayouts(shopId, dashboardType, user.id);
  }

  @Get('default')
  @ApiOperation({ summary: '默认布局' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getDefaultLayout(
    @Query('dashboardType') dashboardType: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: string,
    @Query('projectId') projectId?: string,
    @Query('shopId') shopId?: string,
  ) {
    return this.biLayoutService.getDefaultLayout(
      shopId ?? '',
      dashboardType,
      user.id,
      scope,
      projectId || null,
    );
  }

  @Get('settings')
  @ApiOperation({ summary: 'BI 全局设置' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getSettings() {
    return this.biLayoutService.getSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: '更新 BI 全局设置（管理员）' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  updateSettings(
    @Body() dto: { adminTemplateEnabled?: boolean },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biLayoutService.updateSettings(Boolean(dto.adminTemplateEnabled), user.id);
  }

  @Post('publish')
  @ApiOperation({ summary: '下发看板模板（管理员）' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  publishTemplate(
    @Body() dto: {
      shopId?: string;
      projectId?: string;
      dashboardType: string;
      name?: string;
      layout?: Record<string, unknown>;
      widgets?: Array<Record<string, unknown>>;
    },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biLayoutService.publishTemplate(dto as any, user.roles?.includes('admin') ?? false);
  }

  @Get(':id')
  @ApiOperation({ summary: '布局详情' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'read' })
  getLayout(@Param('id') id: string) {
    return this.biLayoutService.getLayout(id);
  }

  @Post()
  @ApiOperation({ summary: '创建布局' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'create' })
  createLayout(
    @Body() dto: {
      shopId?: string;
      projectId?: string;
      dashboardType: string;
      name: string;
      layout?: Record<string, unknown>;
      widgets?: Array<Record<string, unknown>>;
      isDefault?: boolean;
    },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biLayoutService.createLayout(dto as any, user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新布局' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  updateLayout(
    @Param('id') id: string,
    @Body() dto: {
      name?: string;
      layout?: Record<string, unknown>;
      widgets?: Array<Record<string, unknown>>;
      isDefault?: boolean;
    },
  ) {
    return this.biLayoutService.updateLayout(id, dto as any);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除布局' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'delete' })
  deleteLayout(@Param('id') id: string) {
    return this.biLayoutService.deleteLayout(id);
  }

  @Post(':id/default')
  @ApiOperation({ summary: '设为默认' })
  @RequirePermissions({ entity: 'BiDashboard', action: 'update' })
  setDefault(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biLayoutService.setDefault(id, user.id);
  }
}
