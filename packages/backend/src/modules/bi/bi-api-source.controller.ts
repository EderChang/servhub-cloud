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
import { BiApiSourceService } from './bi-api-source.service';
import { CreateApiSourceDto, UpdateApiSourceDto } from './dto/api-source.dto';

@ApiTags('BI 数据源')
@ApiBearerAuth('access-token')
@Controller('bi/api-sources')
export class BiApiSourceController {
  constructor(private readonly biApiSourceService: BiApiSourceService) {}

  @Get()
  @ApiOperation({ summary: '外部数据源列表' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'read' })
  listSources(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.biApiSourceService.listSources(
      shopId,
      dashboardType,
      Number(limit) || 100,
      Number(offset) || 0,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: '数据源详情' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'read' })
  getSource(@Param('id') id: string) {
    return this.biApiSourceService.getSource(id);
  }

  @Post()
  @ApiOperation({ summary: '创建数据源' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'create' })
  createSource(
    @Body() dto: CreateApiSourceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biApiSourceService.createSource(dto as any, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新数据源' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'update' })
  updateSource(
    @Param('id') id: string,
    @Body() dto: UpdateApiSourceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biApiSourceService.updateSource(id, dto as any, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除数据源' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'delete' })
  deleteSource(@Param('id') id: string) {
    return this.biApiSourceService.deleteSource(id);
  }

  @Post(':id/sync')
  @ApiOperation({ summary: '触发同步' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'update' })
  syncSource(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biApiSourceService.syncSource(id, user);
  }

  @Post('sync-stale')
  @ApiOperation({
    summary: '过期数据源自动同步',
    description:
      '打开看板时调用：只有超过最小间隔（默认 30 分钟）未同步的数据源才会真正拉取，' +
      '避免每次刷新都去请求飞书。仅要求登录，不要求数据源管理权限。',
  })
  syncStaleSources(
    @Body()
    dto: {
      shopId?: string;
      dashboardType?: string;
      minIntervalMinutes?: number;
    },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biApiSourceService.syncSourcesIfStale(dto ?? {}, user);
  }

  @Post(':id/test')
  @ApiOperation({ summary: '测试连接并预览字段' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'update' })
  testSource(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biApiSourceService.testSource(id, user);
  }

  @Get(':id/sync-history')
  @ApiOperation({ summary: '同步历史' })
  @RequirePermissions({ entity: 'BiApiSource', action: 'read' })
  getSyncHistory(@Param('id') id: string) {
    return this.biApiSourceService.getSyncHistory(id);
  }
}
