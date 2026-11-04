import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { StorageService } from './storage.service';
import { PlatformAdminGuard } from '../tenants/platform-admin.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

class ValidateStorageDto {
  @IsString()
  path!: string;
}

class SetStorageDto {
  @IsString()
  path!: string;

  /** true = 先把旧目录内容复制到新目录再切换 */
  @IsOptional()
  @IsBoolean()
  migrate?: boolean;
}

/**
 * 文件存储设置（实例级，仅平台管理员）。
 *
 * 只负责「应用文件」根目录：附件、导出、临时文件。
 * 数据库数据目录由 PostgreSQL 容器的卷决定，接口不涉及。
 */
@ApiTags('系统存储')
@ApiBearerAuth()
@Controller('system/storage')
@UseGuards(PlatformAdminGuard)
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Get()
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  @ApiOperation({ summary: '当前文件存储目录、容量与可用挂载点' })
  info() {
    return this.storage.getInfo();
  }

  @Post('validate')
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  @ApiOperation({ summary: '校验目录是否可用' })
  validate(@Body() dto: ValidateStorageDto) {
    return this.storage.validate(dto.path);
  }

  @Put()
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  @ApiOperation({ summary: '切换文件存储目录（可选迁移历史文件）' })
  set(@Body() dto: SetStorageDto) {
    return this.storage.setRoot(dto.path, dto.migrate === true);
  }

  @Get('migration')
  @RequirePermissions({ entity: 'Setting', action: 'read' })
  @ApiOperation({ summary: '迁移进度' })
  migration() {
    return this.storage.getMigration();
  }
}
