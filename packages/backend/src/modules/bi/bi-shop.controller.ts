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

import { PaginationDto } from '../../common/dto/pagination.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CreateShopDto, UpdateShopDto } from './dto';
import { BiShopService } from './bi-shop.service';

@ApiTags('BI 店铺管理')
@ApiBearerAuth('access-token')
@Controller('bi/shops')
export class BiShopController {
  constructor(private readonly biShopService: BiShopService) {}

  @Get()
  @ApiOperation({ summary: '店铺列表' })
  @RequirePermissions({ entity: 'BiShop', action: 'read' })
  findAll(@Query() query: PaginationDto) {
    return this.biShopService.findAll(query);
  }

  @Get('project-options')
  @RequirePermissions({ entity: 'BiShop', action: 'read' })
  projectOptions() {
    return this.biShopService.projectOptions();
  }

  @Get('projects')
  @ApiOperation({ summary: '项目总览（项目下店铺/数据集数量）' })
  @RequirePermissions({ entity: 'BiShop', action: 'read' })
  projectOverview() {
    return this.biShopService.projectOverview();
  }

  @Get(':id')
  @ApiOperation({ summary: '店铺详情' })
  @RequirePermissions({ entity: 'BiShop', action: 'read' })
  findOne(@Param('id') id: string) {
    return this.biShopService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: '创建店铺' })
  @RequirePermissions({ entity: 'BiShop', action: 'create' })
  create(
    @Body() dto: CreateShopDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biShopService.create(dto, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新店铺' })
  @RequirePermissions({ entity: 'BiShop', action: 'update' })
  update(@Param('id') id: string, @Body() dto: UpdateShopDto) {
    return this.biShopService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除店铺（默认拒绝删除仍挂着数据集的店铺）' })
  @RequirePermissions({ entity: 'BiShop', action: 'delete' })
  remove(@Param('id') id: string, @Query('force') force?: string) {
    return this.biShopService.remove(id, { force: force === 'true' || force === '1' });
  }
}
