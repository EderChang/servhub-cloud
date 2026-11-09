import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ApiUsersService } from './api-users.service';
import {
  ApiCapabilitiesService,
  type ApiCapabilitiesResult,
} from './api-capabilities.service';
import { CreateApiUserDto, UpdateApiUserDto, ApiUserScopeDto } from './dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('API 用户')
@ApiBearerAuth('access-token')
@Controller('api-users')
export class ApiUsersController {
  constructor(
    private readonly apiUsersService: ApiUsersService,
    private readonly apiCapabilitiesService: ApiCapabilitiesService,
  ) {}

  /**
   * 全平台可接入能力清单（运行时从已注册路由自动发现）。
   * 必须声明在 @Get(':id') 之前，否则 'capabilities' 会被当作 id。
   */
  @Get('capabilities')
  @ApiOperation({
    summary: '全平台 API 接入能力清单 (自动发现所有已注册接口与权限实体)',
  })
  @RequirePermissions({ entity: 'ApiUser', action: 'read' })
  capabilities(): ApiCapabilitiesResult {
    return this.apiCapabilitiesService.list();
  }

  @Get()
  @ApiOperation({ summary: 'API 用户列表 (分页, 不返回 tokenHash)' })
  @RequirePermissions({ entity: 'ApiUser', action: 'read' })
  async findAll(@Query() pagination: PaginationDto) {
    return this.apiUsersService.findAll(
      pagination.page ?? 1,
      pagination.pageSize ?? 20,
    );
  }

  @Get(':id/logs')
  @ApiOperation({ summary: 'API 用户使用日志' })
  @RequirePermissions({ entity: 'ApiUser', action: 'read' })
  async getLogs(@Param('id') id: string) {
    return this.apiUsersService.getLogs(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'API 用户详情 (不返回 tokenHash)' })
  @RequirePermissions({ entity: 'ApiUser', action: 'read' })
  async findOne(@Param('id') id: string) {
    return this.apiUsersService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: '创建 API 用户 (生成 token, 仅返回一次)' })
  @RequirePermissions({ entity: 'ApiUser', action: 'create' })
  async create(@Body() dto: CreateApiUserDto) {
    return this.apiUsersService.create(dto);
  }

  @Post(':id/regenerate')
  @ApiOperation({ summary: '重新生成 token (返回新 token)' })
  @RequirePermissions({ entity: 'ApiUser', action: 'update' })
  async regenerate(@Param('id') id: string) {
    return this.apiUsersService.regenerate(id);
  }

  @Patch(':id/toggle')
  @ApiOperation({ summary: '启用 / 禁用 API 用户' })
  @RequirePermissions({ entity: 'ApiUser', action: 'update' })
  async toggle(@Param('id') id: string) {
    return this.apiUsersService.toggle(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新 API 用户 (name/description/isActive/expiresAt)' })
  @RequirePermissions({ entity: 'ApiUser', action: 'update' })
  async update(@Param('id') id: string, @Body() dto: UpdateApiUserDto) {
    return this.apiUsersService.update(id, dto);
  }

  @Put(':id/scopes')
  @ApiOperation({ summary: '设置权限范围 (整体替换)' })
  @RequirePermissions({ entity: 'ApiUser', action: 'update' })
  async setScopes(
    @Param('id') id: string,
    @Body() scopes: ApiUserScopeDto[],
  ) {
    return this.apiUsersService.setScopes(id, scopes);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除 API 用户' })
  @RequirePermissions({ entity: 'ApiUser', action: 'delete' })
  async remove(@Param('id') id: string) {
    return this.apiUsersService.remove(id);
  }
}
