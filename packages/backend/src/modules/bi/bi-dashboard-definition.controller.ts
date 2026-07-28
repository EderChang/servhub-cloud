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

import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { BiDashboardDefinitionService } from './bi-dashboard-definition.service';
import {
  CreateDashboardDefinitionDto,
  UpdateDashboardDefinitionDto,
} from './dto/dashboard-definition.dto';

@ApiTags('BI 看板实体')
@ApiBearerAuth('access-token')
@Controller('bi/dashboard-definitions')
export class BiDashboardDefinitionController {
  constructor(private readonly service: BiDashboardDefinitionService) {}

  @Get()
  @ApiOperation({ summary: '看板实体列表' })
  @RequirePermissions({ entity: 'BiDashboardLayout', action: 'read' })
  list(@Query('includeInactive') includeInactive?: string) {
    return this.service.list(includeInactive === 'true');
  }

  @Get(':key')
  @ApiOperation({ summary: '按标识获取看板实体' })
  @RequirePermissions({ entity: 'BiDashboardLayout', action: 'read' })
  getByKey(@Param('key') key: string) {
    return this.service.getByKey(key);
  }

  @Post()
  @ApiOperation({ summary: '创建看板实体' })
  @RequirePermissions({ entity: 'BiDashboardLayout', action: 'create' })
  create(
    @Body() dto: CreateDashboardDefinitionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.create(dto, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新看板实体' })
  @RequirePermissions({ entity: 'BiDashboardLayout', action: 'update' })
  update(@Param('id') id: string, @Body() dto: UpdateDashboardDefinitionDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除自定义看板实体' })
  @RequirePermissions({ entity: 'BiDashboardLayout', action: 'delete' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
